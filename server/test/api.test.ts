import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { openDb, type DB } from '../src/db.js';
import type { Mail } from '../src/mailer.js';
import { createApp } from '../src/app.js';

// Needs a reachable Postgres. Each run works in its own throwaway schema and drops it afterwards.
const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || 'postgres://abhinav@127.0.0.1:5433/appdb';
const schema = `vansha_test_${Date.now().toString(36)}`;

let server: Server;
let db: DB;
let base = '';
let aiCalls: any[] = [];
let aiScript: any[] = [];
const ANT_KEY = 'sk-ant-test-0000000000000000-OWNR';
const OAI_KEY = 'sk-proj-test-000000000000000-COUS';
const outbox: Mail[] = [];
const lastMail = (to: string) => [...outbox].reverse().find((m) => m.to === to);
const tokenIn = (mail: Mail | undefined, kind: string) => mail?.text.match(new RegExp(`/${kind}/([A-Za-z0-9_-]+)`))?.[1] ?? '';

before(async () => {
  db = await openDb(DATABASE_URL, { schema });
  const app = createApp(db, {
    jwtSecret: 'test-secret',
    disableRateLimit: true,
    keySecret: 'test-key-secret',
    appUrl: 'https://tree.test',
    mailer: { enabled: true, send: async (m) => void outbox.push(m) },
    // stands in for both AI providers: model lists are answered here, replies come from aiScript
    fetchImpl: (async (url: string, init: any) => {
      const key = init.headers['x-api-key'] ?? init.headers.authorization?.replace('Bearer ', '');
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (key.includes('revoked')) return json({ error: { code: 'invalid_api_key', message: `Incorrect API key provided: ${key}` } }, 401);
      if (url.endsWith('openrouter.ai/api/v1/models/user')) {
        const m = (id: string, tools = true, out = ['text']) => ({ id, supported_parameters: tools ? ['tools'] : [], architecture: { output_modalities: out } });
        return json({ data: [m('z-ai/glm-9:free'), m('~anthropic/claude-sonnet-latest'), m('old/no-tools', false), m('x/draws', true, ['text', 'image']), m('openai/gpt-6.3-astra:batch')] });
      }
      if (url.includes('/models')) {
        return json({ data: (url.includes('openai') ? ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.2-sol-2026-11-17', 'gpt-4o', 'gpt-image-2', 'whisper-1'] : ['claude-opus-5-6', 'claude-sonnet-5-6']).map((id) => ({ id })) });
      }
      aiCalls.push({ url, key, ...JSON.parse(init.body) });
      return json(aiScript.shift());
    }) as any,
  });
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.close();
  await db.run(`DROP SCHEMA ${schema} CASCADE`);
  await db.close();
});

function client() {
  let cookie = '';
  return async (method: string, url: string, body?: unknown, headers: Record<string, string> = { 'x-requested-with': 'vansha-web' }) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json: json as any };
  };
}

const person = (firstName: string, extra: Record<string, unknown> = {}) => ({ firstName, lastName: 'Paudel', ...extra });

test('sign up, sign in, and reject bad input', async () => {
  const a = client();
  let r = await a('POST', '/api/auth/signup', { name: 'Asha Paudel', email: 'Asha@Example.com', password: 'longenough1' });
  assert.equal(r.status, 201);
  assert.equal(r.json.user.email, 'asha@example.com');
  assert.equal(r.json.organizations[0].name, 'Paudel family');
  assert.equal(r.json.organizations[0].role, 'owner');
  assert.deepEqual([r.json.emailEnabled, r.json.verificationSent, r.json.user.emailVerified], [true, true, false]);
  assert.equal((await a('GET', '/api/auth/me')).json.user.name, 'Asha Paudel');

  // confirm the address with the emailed link; the link works once
  const mail = lastMail('asha@example.com');
  assert.ok(mail && mail.text.includes('https://tree.test/verify/') && mail.html.includes('Confirm email'));
  const token = tokenIn(mail, 'verify');
  assert.equal((await client()('POST', '/api/auth/verify', { token: 'x'.repeat(40) })).status, 400);
  assert.equal((await client()('POST', '/api/auth/verify', { token })).status, 200);
  assert.equal((await client()('POST', '/api/auth/verify', { token })).status, 400);
  assert.equal((await a('GET', '/api/auth/me')).json.user.emailVerified, true);

  const b = client();
  assert.equal((await b('POST', '/api/auth/signup', { name: 'X', email: 'asha@example.com', password: 'longenough1' })).status, 409);
  assert.equal((await b('POST', '/api/auth/signup', { name: 'X', email: 'x@example.com', password: 'short' })).status, 400);
  assert.equal((await b('POST', '/api/auth/login', { email: 'asha@example.com', password: 'wrong-password' })).status, 401);
  assert.equal((await b('POST', '/api/auth/login', { email: 'asha@example.com', password: 'longenough1' })).status, 200);
  assert.equal((await b('GET', '/api/trees')).status, 200);
  await b('POST', '/api/auth/logout');
  assert.equal((await b('GET', '/api/trees')).status, 401);
});

test('state-changing requests without the client header are blocked', async () => {
  const a = client();
  const r = await a('POST', '/api/auth/signup', { name: 'Eve', email: 'eve@example.com', password: 'longenough1' }, {});
  assert.equal(r.status, 403);
});

test('build a tree: relatives, validation, insights', async () => {
  const a = client();
  await a('POST', '/api/auth/login', { email: 'asha@example.com', password: 'longenough1' });
  const tree = (await a('POST', '/api/trees', { name: 'Paudel family tree' })).json.id;
  const add = async (p: unknown, relation?: unknown) => {
    const r = await a('POST', `/api/trees/${tree}/people`, { person: p, relation });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r.json.person.id as string;
  };
  const me = await add(person('Asha', { gender: 'female', birthDate: '1990' }));
  // sibling before a parent exists is refused and must not leave a stray person behind
  assert.equal((await a('POST', `/api/trees/${tree}/people`, { person: person('Bina'), relation: { type: 'sibling', toPersonId: me } })).status, 400);
  const dad = await add(person('Hari', { gender: 'male' }), { type: 'parent', toPersonId: me });
  const mum = await add(person('Sita', { gender: 'female' }), { type: 'partner', toPersonId: dad });
  const sib = await add(person('Bina'), { type: 'sibling', toPersonId: me });
  const kid = await add(person('Nanu'), { type: 'child', toPersonId: me });

  let t = (await a('GET', `/api/trees/${tree}`)).json;
  assert.equal(t.people.length, 5);
  assert.equal(t.role, 'owner');
  const has = (type: string, p1: string, p2: string) => t.relationships.some((r: any) => r.type === type && ((r.person1Id === p1 && r.person2Id === p2) || (type === 'spouse' && r.person1Id === p2 && r.person2Id === p1)));
  assert.ok(has('parent_child', dad, me) && has('parent_child', dad, sib) && has('spouse', dad, mum) && has('parent_child', me, kid));

  // insight: Sita is Hari's partner but not recorded as a parent of his two children
  const insights = (await a('GET', `/api/trees/${tree}/insights`)).json.insights;
  const sp = insights.find((i: any) => i.kind === 'second_parent');
  assert.ok(sp && sp.personIds.length === 2 && sp.title.includes('Sita'));

  const link = (type: string, person1Id: string, person2Id: string) => a('POST', `/api/trees/${tree}/relationships`, { type, person1Id, person2Id });
  assert.equal((await link('parent_child', mum, me)).status, 201);
  assert.equal((await link('parent_child', mum, me)).status, 409, 'duplicate');
  assert.equal((await link('parent_child', kid, me)).status, 400, 'third parent / cycle');
  assert.equal((await link('parent_child', kid, dad)).status, 400, 'descendant cannot be a parent of an ancestor');
  assert.equal((await link('spouse', dad, me)).status, 400, 'parent and child cannot be partners');
  assert.equal((await link('spouse', mum, dad)).status, 409, 'same couple in the other direction');
  assert.equal((await link('spouse', me, me)).status, 400);

  assert.equal((await a('PATCH', `/api/trees/${tree}/people/${kid}`, { birthDate: '2015', isLiving: true })).json.person.birthDate, '2015');
  assert.equal((await a('PATCH', `/api/trees/${tree}/people/${kid}`, { photo: 'javascript:alert(1)' })).status, 400);
  // a partial edit leaves the other fields alone
  await a('PATCH', `/api/trees/${tree}/people/${kid}`, { notes: 'likes kites', isLiving: false, gender: 'male' });
  const edited = (await a('PATCH', `/api/trees/${tree}/people/${kid}`, { occupation: 'Pilot' })).json.person;
  assert.deepEqual([edited.lastName, edited.birthDate, edited.notes, edited.isLiving, edited.gender, edited.occupation], ['Paudel', '2015', 'likes kites', false, 'male', 'Pilot']);

  // fixing a mistake: Indra was entered as Asha's child (with Asha's partner as the other parent) but is her sister
  const relink = (personId: string, otherId: string, as: string) => a('POST', `/api/trees/${tree}/relink`, { personId, otherId, as });
  const husband = await add(person('Ram'), { type: 'partner', toPersonId: me });
  const indra = await add(person('Indra'), { type: 'child', toPersonId: me, otherParentId: husband });
  const parentsNow = async (id: string) => ((await a('GET', `/api/trees/${tree}`)).json.relationships as any[]).filter((r) => r.type === 'parent_child' && r.person2Id === id).map((r) => r.person1Id).sort();
  let fixed = await relink(indra, me, 'sibling');
  assert.equal(fixed.status, 200, JSON.stringify(fixed.json));
  assert.deepEqual(await parentsNow(indra), [dad, mum].sort(), 'takes over the same parents');
  assert.equal((await relink(indra, me, 'sibling')).status, 409, 'already siblings');
  // and back again: a sibling who is really a child
  assert.equal((await relink(indra, me, 'child')).status, 200);
  assert.deepEqual(await parentsNow(indra), [me]);
  // the other way round, asked from the parent's side
  assert.equal((await relink(me, indra, 'sibling')).status, 200);
  assert.deepEqual(await parentsNow(indra), [dad, mum].sort());
  // a refused change keeps the old link: Ram has no parents, so Nanu cannot become his sibling
  assert.equal((await link('parent_child', husband, kid)).status, 201);
  assert.equal((await relink(kid, husband, 'sibling')).status, 400);
  assert.deepEqual(await parentsNow(kid), [me, husband].sort());
  assert.equal((await relink(kid, kid, 'sibling')).status, 400);
  for (const id of [indra, husband]) assert.equal((await a('DELETE', `/api/trees/${tree}/people/${id}`)).status, 200);
  assert.equal((await a('DELETE', `/api/trees/${tree}/people/${sib}`)).status, 200);
  t = (await a('GET', `/api/trees/${tree}`)).json;
  assert.equal(t.people.length, 4);
  assert.ok(!t.relationships.some((r: any) => r.person2Id === sib), 'links go with the person');
  const acts = (await a('GET', `/api/trees/${tree}/activity`)).json.activity;
  assert.ok(acts.length >= 8 && acts[0].userName === 'Asha Paudel');
});

test('sharing: invite link, viewer vs editor, removal, isolation', async () => {
  const owner = client();
  await owner('POST', '/api/auth/login', { email: 'asha@example.com', password: 'longenough1' });
  const tree = (await owner('GET', '/api/trees')).json.trees[0].id;
  const orgId = (await owner('GET', '/api/auth/me')).json.organizations[0].id;

  const ravi = client();
  await ravi('POST', '/api/auth/signup', { name: 'Ravi Sharma', email: 'ravi@example.com', password: 'longenough1' });
  assert.equal((await ravi('GET', `/api/trees/${tree}`)).status, 404, 'strangers cannot see the tree');
  assert.equal((await ravi('POST', `/api/trees/${tree}/people`, { person: person('Hack') })).status, 404);
  assert.equal((await ravi('POST', `/api/trees/${tree}/invites`, { email: 'z@example.com', role: 'editor' })).status, 404);
  assert.equal((await ravi('POST', '/api/trees', { name: 'Sneaky', orgId })).status, 403, "cannot create trees in someone else's space");

  // an unconfirmed account cannot use our mail server to invite people
  const raviTree = (await ravi('POST', '/api/trees', { name: "Ravi's tree" })).json.id;
  assert.equal((await ravi('POST', `/api/trees/${raviTree}/invites`, { email: 'someone@example.com', role: 'viewer' })).status, 403);

  const sent = (await owner('POST', `/api/trees/${tree}/invites`, { email: 'Ravi@Example.com', role: 'viewer' })).json;
  const inv = sent.invite;
  const inviteMail = lastMail('ravi@example.com');
  assert.ok(sent.emailed && inviteMail && inviteMail.subject.includes('Asha Paudel') && tokenIn(inviteMail, 'invite') === inv.token);
  // the link only works for the address it was sent to
  const stranger = client();
  await stranger('POST', '/api/auth/signup', { name: 'Mallory', email: 'mallory@example.com', password: 'longenough1' });
  assert.equal((await stranger('POST', `/api/invites/${inv.token}/accept`)).status, 403);
  const info = (await client()('GET', `/api/invites/${inv.token}`)).json;
  assert.deepEqual([info.treeName, info.inviterName, info.role, info.status], ['Paudel family tree', 'Asha Paudel', 'viewer', 'open']);
  assert.equal((await client()('POST', `/api/invites/${inv.token}/accept`)).status, 401, 'must be signed in');
  assert.equal((await ravi('POST', `/api/invites/${inv.token}/accept`)).json.treeId, tree);
  assert.equal((await ravi('POST', `/api/invites/${inv.token}/accept`)).status, 410, 'single use');

  assert.equal((await ravi('GET', '/api/auth/me')).json.user.emailVerified, true, 'opening an emailed invitation confirms the address');
  // Ravi is now in the organization and can view but not change
  assert.ok((await ravi('GET', '/api/auth/me')).json.organizations.some((o: any) => o.id === orgId && o.role === 'member'));
  const view = (await ravi('GET', `/api/trees/${tree}`)).json;
  assert.equal(view.role, 'viewer');
  assert.equal((await ravi('POST', `/api/trees/${tree}/people`, { person: person('Nope') })).status, 403);
  assert.equal((await ravi('DELETE', `/api/trees/${tree}/people/${view.people[0].id}`)).status, 403);
  assert.equal((await ravi('POST', `/api/trees/${tree}/public-link`, { enabled: true })).status, 403);
  assert.equal((await ravi('DELETE', `/api/trees/${tree}`)).status, 403);
  assert.equal((await ravi('GET', `/api/trees/${tree}/members`)).json.invites.length, 0, 'viewers never see invite tokens');

  const raviId = (await ravi('GET', '/api/auth/me')).json.user.id;
  assert.equal((await ravi('PATCH', `/api/trees/${tree}/members/${raviId}`, { role: 'editor' })).status, 403, 'no self-promotion');
  assert.equal((await owner('PATCH', `/api/trees/${tree}/members/${raviId}`, { role: 'editor' })).status, 200);
  assert.equal((await ravi('POST', `/api/trees/${tree}/people`, { person: person('Added by editor') })).status, 201);
  assert.equal((await ravi('POST', `/api/trees/${tree}/invites`, { email: 'z@example.com', role: 'editor' })).status, 403, 'editors cannot share');

  const members = (await owner('GET', `/api/orgs/${orgId}/members`)).json.members;
  assert.deepEqual(members.map((m: any) => m.name).sort(), ['Asha Paudel', 'Ravi Sharma']);
  assert.equal((await owner('DELETE', `/api/trees/${tree}/members/${raviId}`)).status, 200);
  assert.equal((await ravi('GET', `/api/trees/${tree}`)).status, 404);
});

test('public link shows the tree without notes and can be switched off', async () => {
  const owner = client();
  await owner('POST', '/api/auth/login', { email: 'asha@example.com', password: 'longenough1' });
  const tree = (await owner('GET', '/api/trees')).json.trees[0].id;
  const first = (await owner('GET', `/api/trees/${tree}`)).json.people[0].id;
  await owner('PATCH', `/api/trees/${tree}/people/${first}`, { notes: 'private family note' });
  const token = (await owner('POST', `/api/trees/${tree}/public-link`, { enabled: true })).json.publicToken;
  const pub = await client()('GET', `/api/public/${token}`);
  assert.equal(pub.status, 200);
  assert.ok(pub.json.people.length >= 4);
  assert.ok(pub.json.people.every((p: any) => p.notes === ''));
  await owner('POST', `/api/trees/${tree}/public-link`, { enabled: false });
  assert.equal((await client()('GET', `/api/public/${token}`)).status, 404);
});

test('import a FamTreeMaker-style export and round-trip our own export', async () => {
  const a = client();
  await a('POST', '/api/auth/login', { email: 'asha@example.com', password: 'longenough1' });
  const data = {
    familyTree: { name: 'Demo_Tree (Imported)', description: 'd' },
    people: [
      { originalId: 'p1', firstName: 'Ram', lastName: 'K', gender: 'male', lifeStatus: 'deceased', birthDate: { isEstimate: false, note: '' }, profilePhoto: 'data:image/png;base64,AAAA' },
      { originalId: 'p2', firstName: 'Gita', gender: 'female', lifeStatus: 'alive', birthPlace: { city: 'Pokhara', country: 'Nepal', state: '', address: '' } },
      { originalId: 'p3', firstName: 'Bad photo', profilePhoto: 'http://example.com/x.png' },
    ],
    relationships: [
      { relationshipType: 'spouse', person1Id: 'p1', person2Id: 'p2', isActive: true },
      { relationshipType: 'parent_child', person1Id: 'p1', person2Id: 'p3' },
      { relationshipType: 'parent_child', person1Id: 'p1', person2Id: 'missing' },
    ],
  };
  const r = await a('POST', '/api/trees/import', { data });
  assert.equal(r.status, 201);
  assert.deepEqual([r.json.people, r.json.relationships, r.json.skipped.length], [3, 2, 2]);
  const t = (await a('GET', `/api/trees/${r.json.treeId}`)).json;
  assert.equal(t.tree.name, 'Demo Tree (Imported)');
  const ram = t.people.find((p: any) => p.firstName === 'Ram');
  assert.deepEqual([ram.isLiving, ram.photo, t.people.find((p: any) => p.firstName === 'Gita').birthPlace], [false, 'data:image/png;base64,AAAA', 'Pokhara, Nepal']);

  const exported = (await a('GET', `/api/trees/${r.json.treeId}/export`)).json;
  const again = await a('POST', '/api/trees/import', { data: exported, name: 'Copy' });
  assert.deepEqual([again.json.people, again.json.relationships, again.json.skipped.length], [3, 2, 0]);
  assert.equal((await a('POST', '/api/trees/import', { data: { nope: true } })).status, 400);
});

test('assistant: uses tools for editors, is read-only for viewers', async () => {
  const owner = client();
  await owner('POST', '/api/auth/login', { email: 'asha@example.com', password: 'longenough1' });
  const tree = (await owner('POST', '/api/trees', { name: 'AI tree' })).json.id;
  const meId = (await owner('POST', `/api/trees/${tree}/people`, { person: person('Asha') })).json.person.id;

  assert.equal((await owner('PUT', '/api/ai/key', { provider: 'anthropic', apiKey: ANT_KEY })).status, 200);
  aiCalls = [];
  aiScript = [
    {
      stop_reason: 'tool_use',
      content: [
        { type: 'text', text: 'Adding your father.' },
        { type: 'tool_use', id: 't1', name: 'add_person', input: { first_name: 'Hari', last_name: 'Paudel', gender: 'male', birth_date: '1955', relation_type: 'parent', relative_id: meId, relative_name: 'Asha' } },
        { type: 'tool_use', id: 't2', name: 'link_people', input: { type: 'spouse', person1_id: meId, person1_name: 'Asha Paudel', person2_id: 'does-not-exist', person2_name: 'Ghost' } },
      ],
    },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'I added Hari Paudel as your father.' }] },
  ];
  const r = await owner('POST', `/api/trees/${tree}/assistant`, { message: 'My father is Hari Paudel, born 1955' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.mode, r.json.changed, r.json.reply], ['ai', true, 'I added Hari Paudel as your father.']);
  assert.ok(aiCalls[0].system.includes(meId) && aiCalls[0].tools.length === 3 && aiCalls[0].key === ANT_KEY);
  const results = aiCalls[1].messages.at(-1).content;
  assert.equal(results[0].tool_use_id, 't1');
  assert.ok(!results[0].is_error && results[1].is_error, 'a failed tool call is reported back, not thrown');
  const t = (await owner('GET', `/api/trees/${tree}`)).json;
  const hari = t.people.find((p: any) => p.firstName === 'Hari');
  assert.ok(hari && hari.birthDate === '1955' && t.relationships.some((x: any) => x.person1Id === hari.id && x.person2Id === meId));

  // a viewer gets no tools, and a tool call the model makes anyway is refused
  const inv = (await owner('POST', `/api/trees/${tree}/invites`, { email: 'v@example.com', role: 'viewer' })).json.invite;
  const viewer = client();
  await viewer('POST', '/api/auth/signup', { name: 'Vee', email: 'v@example.com', password: 'longenough1' });
  await viewer('POST', `/api/invites/${inv.token}/accept`);
  assert.equal((await owner('POST', `/api/trees/${tree}/ai-sharing`, { enabled: true })).status, 200);
  aiCalls = [];
  aiScript = [
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't9', name: 'add_person', input: { first_name: 'Intruder' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'You have view-only access.' }] },
  ];
  const v = await viewer('POST', `/api/trees/${tree}/assistant`, { message: 'add Intruder' });
  assert.deepEqual([v.status, v.json.changed], [200, false]);
  assert.equal(aiCalls[0].tools, undefined);
  assert.equal((await owner('GET', `/api/trees/${tree}`)).json.people.length, 2);
});

test('forgotten password: emailed single-use link, old sessions signed out', async () => {
  const u = client();
  await u('POST', '/api/auth/signup', { name: 'Gita Rai', email: 'gita@example.com', password: 'first-password' });
  assert.equal((await u('GET', '/api/trees')).status, 200);

  const before = outbox.length;
  assert.equal((await client()('POST', '/api/auth/forgot', { email: 'nobody@example.com' })).status, 200);
  assert.equal(outbox.length, before, 'no mail and no hint for unknown addresses');
  assert.equal((await client()('POST', '/api/auth/forgot', { email: 'GITA@example.com' })).status, 200);
  const token = tokenIn(lastMail('gita@example.com'), 'reset');
  assert.ok(token);

  assert.equal((await client()('POST', '/api/auth/reset', { token, password: 'short' })).status, 400);
  assert.equal((await client()('POST', '/api/auth/reset', { token, password: 'second-password' })).status, 200);
  assert.equal((await client()('POST', '/api/auth/reset', { token, password: 'third-password' })).status, 400, 'single use');
  assert.equal((await u('GET', '/api/trees')).status, 401, 'the old session no longer works');
  assert.equal((await client()('POST', '/api/auth/login', { email: 'gita@example.com', password: 'first-password' })).status, 401);
  const again = client();
  const login = await again('POST', '/api/auth/login', { email: 'gita@example.com', password: 'second-password' });
  assert.deepEqual([login.status, login.json.user.emailVerified], [200, true]);
});

test('two editors saving at once cannot give a child three parents', async () => {
  const a = client();
  await a('POST', '/api/auth/login', { email: 'asha@example.com', password: 'longenough1' });
  const tree = (await a('POST', '/api/trees', { name: 'Race' })).json.id;
  const add = async (n: string) => (await a('POST', `/api/trees/${tree}/people`, { person: person(n) })).json.person.id as string;
  const child = await add('Child');
  const parents = await Promise.all(['P1', 'P2', 'P3', 'P4'].map(add));
  const results = await Promise.all(parents.map((p) => a('POST', `/api/trees/${tree}/relationships`, { type: 'parent_child', person1Id: p, person2Id: child })));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 201, 400, 400]);
});

test('AI keys: personal, encrypted, and shared only when the owner says so', async () => {
  const owner = client();
  await owner('POST', '/api/auth/signup', { name: 'Om Rai', email: 'om@example.com', password: 'longenough1' });
  await owner('POST', '/api/auth/verify', { token: tokenIn(lastMail('om@example.com'), 'verify') });
  const tree = (await owner('POST', '/api/trees', { name: 'Keys' })).json.id;
  const other = (await owner('POST', '/api/trees', { name: 'Other' })).json.id;
  const ed = client();
  await ed('POST', '/api/auth/signup', { name: 'Edi', email: 'edi@example.com', password: 'longenough1' });
  for (const t of [tree, other]) {
    const inv = (await owner('POST', `/api/trees/${t}/invites`, { email: 'edi@example.com', role: 'editor' })).json.invite;
    assert.equal((await ed('POST', `/api/invites/${inv.token}/accept`)).status, 200);
  }
  const ask = (who: typeof owner, t = tree) => who('POST', `/api/trees/${t}/assistant`, { message: 'hello there' });
  const status = async (who: typeof owner, t = tree) => (await who('GET', `/api/trees/${t}/assistant`)).json;
  const say = (text: string) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });

  // no key anywhere: guide mode, and nothing to share
  aiCalls = [];
  assert.equal((await ask(owner)).json.mode, 'guide');
  assert.equal((await owner('POST', `/api/trees/${tree}/ai-sharing`, { enabled: true })).status, 400);

  // bad keys are refused, and the provider's message (which can repeat the key) is not passed on
  const bad = await owner('PUT', '/api/ai/key', { provider: 'openai', apiKey: 'sk-proj-revoked-0000000000' });
  assert.ok(bad.status === 400 && !JSON.stringify(bad.json).includes('revoked'));
  assert.equal((await owner('PUT', '/api/ai/key', { provider: 'openai', apiKey: ANT_KEY })).status, 400);
  assert.equal((await owner('GET', '/api/ai/key')).json.key, null);

  const saved = await owner('PUT', '/api/ai/key', { provider: 'anthropic', apiKey: ANT_KEY });
  assert.deepEqual(saved.json.key, { provider: 'anthropic', model: 'claude-sonnet-5-6', last4: 'OWNR' });
  const row = (await db.one<{ key_sealed: string }>('SELECT key_sealed FROM ai_keys WHERE last4 = $1 AND user_id = (SELECT id FROM users WHERE email = $2)', ['OWNR', 'om@example.com']))!;
  assert.ok(!row.key_sealed.includes('sk-ant'), 'encrypted in the database');

  // the owner has AI; the editor does not until it is shared
  assert.equal((await status(owner)).source, 'own');
  assert.deepEqual([(await status(ed)).source, (await ask(ed)).json.mode], [null, 'guide']);
  assert.equal((await ed('POST', `/api/trees/${tree}/ai-sharing`, { enabled: true })).status, 403, 'only the owner decides');
  await owner('POST', `/api/trees/${tree}/ai-sharing`, { enabled: true });
  aiScript = [say('hi')];
  assert.equal((await ask(ed)).json.mode, 'ai');
  assert.equal(aiCalls.at(-1).key, ANT_KEY);
  assert.deepEqual([(await status(ed)).source, (await status(ed, other)).source], ['owner', null], 'sharing is per tree');
  assert.equal((await ed('GET', '/api/ai/key')).json.key, null);
  assert.ok(!JSON.stringify(await status(ed)).includes('OWNR'));

  // the editor's own key comes first, and works in trees where nothing is shared
  assert.equal((await ed('PUT', '/api/ai/key', { provider: 'openai', apiKey: OAI_KEY })).json.key.model, 'gpt-6.2-sol');
  aiScript = [{ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'from openai' }] }] }];
  assert.equal((await ask(ed, other)).json.reply, 'from openai');
  assert.equal(aiCalls.at(-1).key, OAI_KEY);

  // removing the owner's key ends sharing, and adding one later does not silently restart it
  await ed('DELETE', '/api/ai/key');
  await owner('DELETE', '/api/ai/key');
  await owner('PUT', '/api/ai/key', { provider: 'anthropic', apiKey: ANT_KEY });
  assert.deepEqual([(await status(ed)).source, (await status(owner)).shared], [null, false]);
});

test('OpenAI: model list is filtered, tools round-trip through the Responses API', async () => {
  const u = client();
  await u('POST', '/api/auth/signup', { name: 'Asha', email: 'openai@example.com', password: 'longenough1' });
  const tree = (await u('POST', '/api/trees', { name: 'OpenAI tree' })).json.id;
  const meId = (await u('POST', `/api/trees/${tree}/people`, { person: person('Asha') })).json.person.id;
  assert.deepEqual((await u('PUT', '/api/ai/key', { provider: 'openai', apiKey: OAI_KEY })).json.models, ['gpt-6.2-sol', 'gpt-6-luna']);
  assert.equal((await u('PATCH', '/api/ai/key', { model: 'gpt-6-luna' })).json.key.model, 'gpt-6-luna');

  const reasoning = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'abc' };
  const fn = (call_id: string, args: string) => ({ type: 'function_call', id: `fc_${call_id}`, call_id, name: 'add_person', arguments: args });
  aiCalls = [];
  aiScript = [
    { status: 'completed', output: [reasoning, fn('c1', JSON.stringify({ first_name: 'Hari', relation_type: 'parent', relative_id: meId, relative_name: 'Asha' })), fn('c2', '{broken')] },
    { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Added Hari.' }] }] },
  ];
  const r = await u('POST', `/api/trees/${tree}/assistant`, { message: 'My father is Hari' });
  assert.deepEqual([r.json.reply, r.json.changed], ['Added Hari.', true]);
  const [first, second] = aiCalls;
  assert.ok(first.url.endsWith('/v1/responses') && first.model === 'gpt-6-luna' && first.store === false && first.instructions.includes(meId));
  assert.ok(first.tools.every((t: any) => t.type === 'function' && t.strict === false && t.parameters.type === 'object'));
  assert.deepEqual(second.input[1], reasoning, 'reasoning goes back with the tool results');
  const outs = second.input.filter((i: any) => i.type === 'function_call_output');
  assert.deepEqual(outs.map((o: any) => [o.call_id, o.output.startsWith('Error')]), [['c1', false], ['c2', true]]);
  assert.deepEqual((await u('GET', `/api/trees/${tree}`)).json.people.map((p: any) => p.firstName), ['Asha', 'Hari']);
});

test('OpenRouter: key check, model list, tool calls and errors hidden in a 200', async () => {
  const KEY = 'sk-or-v1-test-00000000000000-ROUT';
  const u = client();
  await u('POST', '/api/auth/signup', { name: 'Router', email: 'router@example.com', password: 'longenough1' });
  const tree = (await u('POST', '/api/trees', { name: 'Router tree' })).json.id;
  const meId = (await u('POST', `/api/trees/${tree}/people`, { person: person('Asha') })).json.person.id;

  assert.equal((await u('PUT', '/api/ai/key', { provider: 'openrouter', apiKey: OAI_KEY })).status, 400, 'a key from elsewhere');
  assert.match((await u('PUT', '/api/ai/key', { provider: 'openai', apiKey: KEY })).json.error, /OpenRouter/);
  const saved = (await u('PUT', '/api/ai/key', { provider: 'openrouter', apiKey: KEY })).json;
  assert.deepEqual(saved.models, ['~anthropic/claude-sonnet-latest', 'z-ai/glm-9:free'], 'only text models with tools');
  assert.equal((await u('PATCH', '/api/ai/key', { model: 'z-ai/glm-9:free' })).json.key.model, 'z-ai/glm-9:free');

  const ask = () => u('POST', `/api/trees/${tree}/assistant`, { message: 'My father is Hari' });
  const reply = (message: unknown) => ({ choices: [{ finish_reason: 'stop', message }] });
  const details = [{ type: 'reasoning.encrypted', data: 'abc' }];
  const tool_calls = [
    { id: 'c1', type: 'function', function: { name: 'add_person', arguments: JSON.stringify({ first_name: 'Hari', relation_type: 'parent', relative_id: meId, relative_name: 'Asha' }) } },
    { id: 'c2', type: 'function', function: { name: 'add_person', arguments: '{broken' } },
  ];
  aiCalls = [];
  aiScript = [reply({ role: 'assistant', content: null, tool_calls, reasoning_details: details }), reply({ role: 'assistant', content: 'Added Hari.' })];
  const r = await ask();
  assert.deepEqual([r.json.reply, r.json.changed, r.json.mode], ['Added Hari.', true, 'ai']);
  const [first, second] = aiCalls;
  assert.ok(first.url === 'https://openrouter.ai/api/v1/chat/completions' && first.key === KEY && first.model === 'z-ai/glm-9:free');
  assert.ok(first.messages[0].role === 'system' && first.tools[0].function.name === 'add_person');
  assert.deepEqual(second.messages[2], { role: 'assistant', content: null, tool_calls, reasoning_details: details });
  assert.deepEqual(second.messages.slice(3).map((m: any) => [m.role, m.tool_call_id, m.content.startsWith('Error')]), [['tool', 'c1', false], ['tool', 'c2', true]]);

  aiScript = [{ error: { code: 402, message: 'x' } }];
  assert.match((await ask()).json.error, /no credit/);
  aiScript = [{ choices: [{ finish_reason: 'error', message: { content: 'par' }, error: { code: 502, message: 'x' } }] }];
  assert.equal((await ask()).status, 502);
});

test('a database made before OpenRouter was added is upgraded on start', async () => {
  await db.run("ALTER TABLE ai_keys DROP CONSTRAINT ai_keys_provider_check");
  await db.run("DELETE FROM ai_keys WHERE provider = 'openrouter'");
  await db.run("ALTER TABLE ai_keys ADD CONSTRAINT ai_keys_provider_check CHECK (provider IN ('openai','anthropic'))");
  await (await openDb(DATABASE_URL, { schema })).close();
  const u = client();
  await u('POST', '/api/auth/login', { email: 'router@example.com', password: 'longenough1' });
  assert.equal((await u('PUT', '/api/ai/key', { provider: 'openrouter', apiKey: 'sk-or-v1-test-00000000000000-ROUT' })).status, 200);
});

test('assistant: a wrong id is refused, real changes are listed, false claims are flagged, chat is kept', async () => {
  const u = client();
  await u('POST', '/api/auth/signup', { name: 'Abhinav', email: 'abhi@example.com', password: 'longenough1' });
  await u('PUT', '/api/ai/key', { provider: 'anthropic', apiKey: ANT_KEY });
  const tree = (await u('POST', '/api/trees', { name: 'Smita' })).json.id;
  const add = async (n: string, relation?: unknown) => (await u('POST', `/api/trees/${tree}/people`, { person: person(n), relation })).json.person.id as string;
  const prakash = await add('Prakash');
  const nirmala = await add('Nirmala', { type: 'partner', toPersonId: prakash });
  const abhinav = await add('Abhinav', { type: 'child', toPersonId: prakash });
  const get = async () => (await u('GET', `/api/trees/${tree}`)).json;
  const ask = async (message: string) => (await u('POST', `/api/trees/${tree}/assistant`, { message })).json;
  const use = (name: string, input: unknown) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name, input }] });
  const say = (text: string) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });

  // the real mistake: Nirmala's id, Smita's name, and a cheerful claim of success
  const link = { type: 'spouse', person1_id: nirmala, person2_id: abhinav, person2_name: 'Abhinav Paudel' };
  aiCalls = [];
  aiScript = [use('link_people', { ...link, person1_name: 'Smita Neupane' }), say("I've linked Smita Neupane as the partner of Abhinav Paudel.")];
  let r = await ask('Put Smita Neupane as a partner to Abhinav');
  assert.deepEqual([r.changed, r.actions, !!r.note], [false, [], true]);
  assert.match(aiCalls[1].messages.at(-1).content[0].content, /belongs to Nirmala Paudel, not to Smita Neupane.*add_person/);
  // even with the matching name, a parent's partner is questioned
  aiScript = [use('link_people', { ...link, person1_name: 'Nirmala' }), say('Did you mean someone else?')];
  r = await ask('link them');
  assert.deepEqual([r.changed, r.note], [false, undefined]);
  assert.equal((await get()).relationships.length, 2);

  // done properly: the server lists what happened
  aiScript = [use('add_person', { first_name: 'Smita', last_name: 'Neupane', relation_type: 'partner', relative_id: abhinav, relative_name: 'Abhinav Paudel' }), say('Smita is now in the tree.')];
  r = await ask('Smita Neupane is his wife');
  assert.equal(r.actions[0].text, 'Added Smita Neupane as partner of Abhinav Paudel');
  assert.equal(r.actions[0].undo.kind, 'person');
  assert.equal((await get()).people.length, 4);

  // the conversation is stored, sent along next time, private, and can be cleared
  const chat = (await u('GET', `/api/trees/${tree}/assistant/messages`)).json.messages;
  assert.deepEqual([chat.length, chat[0].content, chat[5].actions.length, chat[1].note !== ''], [6, 'Put Smita Neupane as a partner to Abhinav', 1, true]);
  aiCalls = [];
  aiScript = [say('Yes.')];
  await ask('Is she there?');
  assert.equal(aiCalls[0].messages.length, 7);
  const inv = (await db.one<{ id: string }>("SELECT id FROM users WHERE email = 'asha@example.com'"))!;
  await db.run("INSERT INTO tree_members (tree_id, user_id, role) VALUES ($1,$2,'viewer')", [tree, inv.id]);
  const other = client();
  await other('POST', '/api/auth/login', { email: 'asha@example.com', password: 'longenough1' });
  assert.deepEqual((await other('GET', `/api/trees/${tree}/assistant/messages`)).json.messages, []);
  await u('DELETE', `/api/trees/${tree}/assistant/messages`);
  assert.equal((await u('GET', `/api/trees/${tree}/assistant/messages`)).json.messages.length, 0);

  // a wrong link that is already there is pointed out, together with the link to remove
  await u('POST', `/api/trees/${tree}/relationships`, { type: 'spouse', person1Id: nirmala, person2Id: abhinav });
  const odd = (await u('GET', `/api/trees/${tree}/insights`)).json.insights.filter((i: any) => i.kind === 'odd_partner');
  assert.equal(odd.length, 1);
  assert.match(odd[0].title, /Abhinav Paudel and Nirmala Paudel/);
  assert.equal((await u('POST', `/api/trees/${tree}/relationships`, { type: 'parent_child', person1Id: nirmala, person2Id: abhinav })).status, 400);
  assert.equal((await u('DELETE', `/api/trees/${tree}/relationships/${odd[0].relId}`)).status, 200);
  const last = (await u('GET', `/api/trees/${tree}/activity`)).json.activity[0];
  assert.ok(last.action === 'removed a link' && last.detail.includes('Nirmala Paudel') && last.detail.includes('as partners'));
});
