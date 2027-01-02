import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { Q } from './db.js';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export type Role = 'owner' | 'editor' | 'viewer';
export type RelType = 'parent_child' | 'spouse';

export interface PersonRow {
  id: string;
  tree_id: string;
  first_name: string;
  last_name: string;
  gender: string;
  birth_date: string;
  death_date: string;
  is_living: boolean;
  birth_place: string;
  occupation: string;
  notes: string;
  photo: string;
}
export interface RelRow {
  id: string;
  tree_id: string;
  type: RelType;
  person1_id: string;
  person2_id: string;
}

const MAX_PHOTO = 600_000; // characters of data URL (~450 KB image)
export const MAX_PEOPLE_PER_TREE = 5000;

const photoSchema = z
  .string()
  .max(MAX_PHOTO, 'Photo is too large')
  .refine((s) => s === '' || /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s), 'Photo must be an image');

export const personInput = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(80),
  lastName: z.string().trim().max(80).default(''),
  gender: z.enum(['male', 'female', 'other', 'unknown']).default('unknown'),
  birthDate: z.string().trim().max(40).default(''),
  deathDate: z.string().trim().max(40).default(''),
  isLiving: z.boolean().default(true),
  birthPlace: z.string().trim().max(120).default(''),
  occupation: z.string().trim().max(120).default(''),
  notes: z.string().max(4000).default(''),
  photo: photoSchema.default(''),
});
export type PersonInput = z.infer<typeof personInput>;

export const relationInput = z.object({
  type: z.enum(['child', 'parent', 'partner', 'sibling']),
  toPersonId: z.string(),
  otherParentId: z.string().optional(),
});
export type RelationInput = z.infer<typeof relationInput>;

/**
 * Validates an edit to a person and keeps only the fields that were sent.
 * (`personInput.partial()` alone fills every missing field with its default, which would blank them.)
 */
export function parsePersonPatch(raw: unknown): Partial<PersonInput> {
  const given = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const parsed = personInput.partial().parse(given);
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => given[k] !== undefined)) as Partial<PersonInput>;
}

export const relinkInput = z.object({ personId: z.string(), otherId: z.string(), as: z.enum(['parent', 'partner', 'child', 'sibling']) });
export type RelinkAs = z.infer<typeof relinkInput>['as'];

export function personOut(p: PersonRow) {
  return {
    id: p.id,
    firstName: p.first_name,
    lastName: p.last_name,
    gender: p.gender,
    birthDate: p.birth_date,
    deathDate: p.death_date,
    isLiving: !!p.is_living,
    birthPlace: p.birth_place,
    occupation: p.occupation,
    notes: p.notes,
    photo: p.photo,
  };
}
export function relOut(r: RelRow) {
  return { id: r.id, type: r.type, person1Id: r.person1_id, person2Id: r.person2_id };
}

export function fullName(p: { first_name: string; last_name: string }) {
  return `${p.first_name} ${p.last_name}`.trim();
}

export async function logActivity(q: Q, treeId: string, userId: string | null, action: string, detail = '') {
  await q.run('INSERT INTO activity (tree_id, user_id, action, detail) VALUES ($1,$2,$3,$4)', [treeId, userId, action, detail.slice(0, 300)]);
  await q.run('UPDATE trees SET updated_at = now() WHERE id = $1', [treeId]);
}

/** Take the tree's row lock so concurrent edits to one tree are applied one after another. */
export const lockTree = (q: Q, treeId: string) => q.one('SELECT id FROM trees WHERE id = $1 FOR UPDATE', [treeId]);

export const getPeople = (q: Q, treeId: string) => q.rows<PersonRow>('SELECT * FROM people WHERE tree_id = $1 ORDER BY seq', [treeId]);
export const getRels = (q: Q, treeId: string) => q.rows<RelRow>('SELECT * FROM relationships WHERE tree_id = $1 ORDER BY seq', [treeId]);

export async function getPerson(q: Q, treeId: string, id: string): Promise<PersonRow> {
  const p = await q.one<PersonRow>('SELECT * FROM people WHERE id = $1 AND tree_id = $2', [id, treeId]);
  if (!p) throw new HttpError(404, 'That person is not in this tree');
  return p;
}

export async function parentsOf(q: Q, childId: string): Promise<string[]> {
  return (await q.rows<{ person1_id: string }>("SELECT person1_id FROM relationships WHERE type='parent_child' AND person2_id = $1 ORDER BY seq", [childId])).map((r) => r.person1_id);
}

/** True if `ancestorId` is `personId` or one of their ancestors. */
async function isAncestorOrSelf(q: Q, ancestorId: string, personId: string): Promise<boolean> {
  const row = await q.one(
    `WITH RECURSIVE up(id) AS (
       SELECT $2::text
       UNION
       SELECT r.person1_id FROM relationships r JOIN up ON r.person2_id = up.id WHERE r.type = 'parent_child'
     ) SELECT 1 AS hit FROM up WHERE id = $1 LIMIT 1`,
    [ancestorId, personId],
  );
  return !!row;
}

export async function addRelationship(q: Q, treeId: string, type: RelType, person1Id: string, person2Id: string): Promise<RelRow> {
  if (person1Id === person2Id) throw new HttpError(400, 'A person cannot be related to themselves');
  const a = await getPerson(q, treeId, person1Id);
  const b = await getPerson(q, treeId, person2Id);
  const insert = async (p1: string, p2: string): Promise<RelRow> => {
    const id = nanoid();
    await q.run('INSERT INTO relationships (id, tree_id, type, person1_id, person2_id) VALUES ($1,$2,$3,$4,$5)', [id, treeId, type, p1, p2]);
    return { id, tree_id: treeId, type, person1_id: p1, person2_id: p2 };
  };
  if (type === 'spouse') {
    // store with a stable order so the pair is unique regardless of direction
    const [x, y] = [person1Id, person2Id].sort();
    if (await q.one("SELECT 1 FROM relationships WHERE type='spouse' AND person1_id=$1 AND person2_id=$2", [x, y])) {
      throw new HttpError(409, `${fullName(a)} and ${fullName(b)} are already partners`);
    }
    if ((await isAncestorOrSelf(q, x, y)) || (await isAncestorOrSelf(q, y, x))) throw new HttpError(400, `${fullName(a)} and ${fullName(b)} are parent and child or grandparent and grandchild, so they cannot be partners`);
    return insert(x, y);
  }
  // parent_child: person1 is the parent, person2 the child
  const existing = await parentsOf(q, person2Id);
  if (existing.includes(person1Id)) throw new HttpError(409, `${fullName(a)} is already a parent of ${fullName(b)}`);
  if (existing.length >= 2) throw new HttpError(400, `${fullName(b)} already has two parents`);
  if (await q.one("SELECT 1 FROM relationships WHERE type='spouse' AND ((person1_id=$1 AND person2_id=$2) OR (person1_id=$2 AND person2_id=$1))", [person1Id, person2Id])) {
    throw new HttpError(400, `${fullName(a)} and ${fullName(b)} are recorded as partners. Remove that link first`);
  }
  if (await isAncestorOrSelf(q, person2Id, person1Id)) throw new HttpError(400, `${fullName(b)} is an ancestor of ${fullName(a)}, so cannot also be their child`);
  return insert(person1Id, person2Id);
}

/**
 * Corrects how two people are related: whatever links them now is replaced so that
 * `personId` becomes `otherId`'s parent, partner, child or sibling. Call inside a transaction,
 * so a refused change leaves the old links in place. Returns a short description for the activity log.
 */
export async function relink(q: Q, treeId: string, personId: string, otherId: string, as: RelinkAs): Promise<string> {
  if (personId === otherId) throw new HttpError(400, 'A person cannot be related to themselves');
  const a = await getPerson(q, treeId, personId);
  const b = await getPerson(q, treeId, otherId);
  const [an, bn] = [fullName(a), fullName(b)];
  const direct = await q.rows<RelRow>('SELECT * FROM relationships WHERE tree_id = $1 AND ((person1_id = $2 AND person2_id = $3) OR (person1_id = $3 AND person2_id = $2))', [treeId, a.id, b.id]);
  const [pa, pb] = [await parentsOf(q, a.id), await parentsOf(q, b.id)];
  const shared = pa.filter((p) => pb.includes(p));
  const dropParents = (childId: string, parentIds: string[]) =>
    q.run("DELETE FROM relationships WHERE tree_id = $1 AND type = 'parent_child' AND person2_id = $2 AND person1_id = ANY($3)", [treeId, childId, parentIds]);

  for (const r of direct) await q.run('DELETE FROM relationships WHERE id = $1 AND tree_id = $2', [r.id, treeId]);

  if (as === 'sibling') {
    // siblings are people with the same parents, so one of the two takes over the other's parents
    const wasChild = direct.find((r) => r.type === 'parent_child');
    let mover: PersonRow;
    if (wasChild) {
      mover = wasChild.person2_id === a.id ? a : b;
    } else {
      if (shared.length) throw new HttpError(409, `${an} and ${bn} are already siblings`);
      if (pa.length && pb.length) throw new HttpError(400, `${an} and ${bn} have different parents recorded. Remove the parent links of one of them first`);
      mover = pa.length ? b : a;
    }
    const anchor = mover === a ? b : a;
    const parents = await parentsOf(q, anchor.id);
    if (!parents.length) throw new HttpError(400, `Add a parent for ${fullName(anchor)} first. Siblings are people who share a parent`);
    await dropParents(mover.id, await parentsOf(q, mover.id));
    for (const p of parents) await addRelationship(q, treeId, 'parent_child', p, mover.id);
    return `${an} and ${bn} as siblings`;
  }

  // they were siblings: the one who becomes the child (or the person being corrected) leaves the shared parents
  if (shared.length) await dropParents(as === 'parent' ? b.id : a.id, shared);
  if (as === 'partner') {
    await addRelationship(q, treeId, 'spouse', a.id, b.id);
    return `${an} and ${bn} as partners`;
  }
  const [parent, child] = as === 'parent' ? [a, b] : [b, a];
  await addRelationship(q, treeId, 'parent_child', parent.id, child.id);
  return `${fullName(parent)} as parent of ${fullName(child)}`;
}

export async function insertPerson(q: Q, treeId: string, input: PersonInput, id = nanoid()): Promise<PersonRow> {
  const { c } = (await q.one<{ c: number }>('SELECT COUNT(*) AS c FROM people WHERE tree_id = $1', [treeId]))!;
  if (c >= MAX_PEOPLE_PER_TREE) throw new HttpError(400, `A tree can hold at most ${MAX_PEOPLE_PER_TREE} people`);
  const row = await q.one<PersonRow>(
    `INSERT INTO people (id, tree_id, first_name, last_name, gender, birth_date, death_date, is_living, birth_place, occupation, notes, photo)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [id, treeId, input.firstName, input.lastName, input.gender, input.birthDate, input.deathDate, input.isLiving, input.birthPlace, input.occupation, input.notes, input.photo],
  );
  return row!;
}

/** Add a person and, optionally, connect them to someone already in the tree. Call inside a transaction. */
export async function addPerson(q: Q, treeId: string, input: PersonInput, relation?: RelationInput) {
  const created: RelRow[] = [];
  let target: PersonRow | undefined;
  if (relation) {
    target = await getPerson(q, treeId, relation.toPersonId);
    if (relation.type === 'sibling' && (await parentsOf(q, target.id)).length === 0) {
      throw new HttpError(400, `Add a parent for ${fullName(target)} first, then add siblings`);
    }
  }
  const person = await insertPerson(q, treeId, input);
  if (relation && target) {
    switch (relation.type) {
      case 'child':
        created.push(await addRelationship(q, treeId, 'parent_child', target.id, person.id));
        if (relation.otherParentId) created.push(await addRelationship(q, treeId, 'parent_child', relation.otherParentId, person.id));
        break;
      case 'parent':
        created.push(await addRelationship(q, treeId, 'parent_child', person.id, target.id));
        break;
      case 'partner':
        created.push(await addRelationship(q, treeId, 'spouse', target.id, person.id));
        break;
      case 'sibling':
        for (const parentId of await parentsOf(q, target.id)) created.push(await addRelationship(q, treeId, 'parent_child', parentId, person.id));
        break;
    }
  }
  return { person, relationships: created };
}

const COLUMNS: Record<string, string> = {
  firstName: 'first_name',
  lastName: 'last_name',
  gender: 'gender',
  birthDate: 'birth_date',
  deathDate: 'death_date',
  isLiving: 'is_living',
  birthPlace: 'birth_place',
  occupation: 'occupation',
  notes: 'notes',
  photo: 'photo',
};

export async function updatePerson(q: Q, treeId: string, id: string, patch: Partial<PersonInput>): Promise<PersonRow> {
  const cur = await getPerson(q, treeId, id);
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const [k, col] of Object.entries(COLUMNS)) {
    const v = (patch as Record<string, unknown>)[k];
    if (v === undefined) continue;
    vals.push(v);
    sets.push(`${col} = $${vals.length}`);
  }
  if (!sets.length) return cur;
  vals.push(id, treeId);
  const row = await q.one<PersonRow>(`UPDATE people SET ${sets.join(', ')}, updated_at = now() WHERE id = $${vals.length - 1} AND tree_id = $${vals.length} RETURNING *`, vals);
  return row!;
}

export async function deletePerson(q: Q, treeId: string, id: string): Promise<PersonRow> {
  const p = await getPerson(q, treeId, id);
  await q.run('DELETE FROM people WHERE id = $1 AND tree_id = $2', [id, treeId]);
  return p;
}

export async function deleteRelationship(q: Q, treeId: string, id: string) {
  if (!(await q.run('DELETE FROM relationships WHERE id = $1 AND tree_id = $2', [id, treeId]))) throw new HttpError(404, 'Relationship not found');
}

export interface Insight {
  kind: 'empty' | 'odd_partner' | 'second_parent' | 'unconnected' | 'missing_dates' | 'duplicates';
  title: string;
  detail: string;
  personIds: string[];
  /** for second_parent: the partner who could be linked as the other parent */
  parentId?: string;
  /** for odd_partner: the link that looks wrong */
  relId?: string;
}

/** Rule-based suggestions for making a tree more complete. No AI involved. */
export function buildInsights(people: PersonRow[], rels: RelRow[]): Insight[] {
  const out: Insight[] = [];
  if (people.length === 0) {
    return [{ kind: 'empty', title: 'Start with yourself', detail: 'Add your own name first, then add parents, a partner and children from your card.', personIds: [] }];
  }
  const byId = new Map(people.map((p) => [p.id, p]));
  const parents = new Map<string, string[]>();
  const partners = new Map<string, Set<string>>();
  const connected = new Set<string>();
  for (const r of rels) {
    connected.add(r.person1_id);
    connected.add(r.person2_id);
    if (r.type === 'parent_child') {
      parents.set(r.person2_id, [...(parents.get(r.person2_id) ?? []), r.person1_id]);
    } else {
      for (const [a, b] of [
        [r.person1_id, r.person2_id],
        [r.person2_id, r.person1_id],
      ]) {
        if (!partners.has(a)) partners.set(a, new Set());
        partners.get(a)!.add(b);
      }
    }
  }
  // someone linked as the partner of their own parent's partner: nearly always a slip
  const odd = new Set<string>();
  for (const r of rels) {
    if (r.type !== 'spouse') continue;
    for (const [child, other] of [
      [r.person1_id, r.person2_id],
      [r.person2_id, r.person1_id],
    ]) {
      const via = (parents.get(child) ?? []).find((p) => p !== other && partners.get(p)?.has(other));
      const [c, o, v] = [byId.get(child), byId.get(other), via && byId.get(via)];
      if (!c || !o || !v || odd.has(r.id)) continue;
      odd.add(r.id);
      out.push({
        kind: 'odd_partner',
        title: `Are ${fullName(c)} and ${fullName(o)} really partners?`,
        detail: `They are linked as partners, but ${fullName(o)} is also the partner of ${fullName(v)}, who is ${fullName(c)}'s parent.`,
        personIds: [child, other],
        relId: r.id,
      });
    }
  }
  // children with one recorded parent whose parent has exactly one partner
  const groups = new Map<string, string[]>();
  for (const [child, ps] of parents) {
    if (ps.length !== 1) continue;
    const sp = partners.get(ps[0]);
    if (sp && sp.size === 1) {
      const key = `${ps[0]}|${[...sp][0]}`;
      groups.set(key, [...(groups.get(key) ?? []), child]);
    }
  }
  for (const [key, children] of groups) {
    const [parentId, partnerId] = key.split('|');
    const parent = byId.get(parentId);
    const partner = byId.get(partnerId);
    if (!parent || !partner) continue;
    out.push({
      kind: 'second_parent',
      title: `Is ${fullName(partner)} also a parent?`,
      detail: `${children.length} ${children.length === 1 ? 'child' : 'children'} of ${fullName(parent)} ${children.length === 1 ? 'has' : 'have'} only one parent recorded. ${fullName(partner)} is ${fullName(parent)}'s partner.`,
      personIds: children,
      parentId: partnerId,
    });
  }
  const loose = people.filter((p) => !connected.has(p.id));
  if (loose.length && people.length > 1) {
    out.push({
      kind: 'unconnected',
      title: `${loose.length} ${loose.length === 1 ? 'person is' : 'people are'} not connected yet`,
      detail: `${loose.slice(0, 4).map(fullName).join(', ')}${loose.length > 4 ? ' and others' : ''} — open a card and link them to a parent, partner or child.`,
      personIds: loose.map((p) => p.id),
    });
  }
  const noBirth = people.filter((p) => !p.birth_date);
  if (noBirth.length) {
    out.push({
      kind: 'missing_dates',
      title: `${noBirth.length} of ${people.length} people have no birth date`,
      detail: 'Even a year helps relatives tell people with the same name apart.',
      personIds: noBirth.map((p) => p.id),
    });
  }
  const names = new Map<string, PersonRow[]>();
  for (const p of people) {
    const k = fullName(p).toLowerCase();
    names.set(k, [...(names.get(k) ?? []), p]);
  }
  const dups = [...names.values()].filter((g) => g.length > 1);
  if (dups.length) {
    out.push({
      kind: 'duplicates',
      title: `${dups.length} ${dups.length === 1 ? 'name appears' : 'names appear'} more than once`,
      detail: `${dups.slice(0, 4).map((g) => fullName(g[0])).join(', ')} — check whether these are the same person or add details to tell them apart.`,
      personIds: dups.flat().map((p) => p.id),
    });
  }
  return out;
}
