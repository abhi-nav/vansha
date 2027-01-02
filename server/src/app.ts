import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { nanoid } from 'nanoid';
import { z, ZodError } from 'zod';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import type { DB, Q } from './db.js';
import {
  HttpError,
  addPerson,
  addRelationship,
  buildInsights,
  deletePerson,
  deleteRelationship,
  fullName,
  getPeople,
  getPerson,
  getRels,
  lockTree,
  logActivity,
  parsePersonPatch,
  personInput,
  personOut,
  relOut,
  relationInput,
  relink,
  relinkInput,
  updatePerson,
  type RelRow,
  type Role,
} from './trees.js';
import { importTree } from './importer.js';
import { runAssistant } from './assistant.js';
import { emails, type Mailer } from './mailer.js';
import { PROVIDERS, listModels, providerName, providerOfKey, type Provider } from './providers.js';
import { createSecretBox } from './secrets.js';

export interface AppConfig {
  jwtSecret: string;
  appName?: string;
  secureCookies?: boolean;
  /** encrypts personal AI keys at rest */
  keySecret: string;
  webDir?: string;
  disableRateLimit?: boolean;
  trustProxy?: boolean | number;
  fetchImpl?: typeof fetch;
  mailer: Mailer;
  /** public address of the web app, used for links in emails */
  appUrl?: string;
}

interface User {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
}
type AuthedRequest = Request & { user: User; treeRole?: Role; tree?: { id: string; name: string; org_id: string; description: string; public_token: string | null } };

const COOKIE = 'vansha_session';
const RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 11);

const signupBody = z.object({
  name: z.string().trim().min(1, 'Your name is required').max(80),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(200),
  password: z.string().min(8, 'Use at least 8 characters').max(200),
  familyName: z.string().trim().max(80).optional(),
});
const loginBody = z.object({ email: z.string().trim().toLowerCase().email().max(200), password: z.string().min(1).max(200) });
const treeBody = z.object({ name: z.string().trim().min(1, 'Give the tree a name').max(120), description: z.string().trim().max(1000).default(''), orgId: z.string().optional() });
const inviteBody = z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email address').max(200), role: z.enum(['editor', 'viewer']) });
const chatBody = z.object({ message: z.string().trim().min(1, 'Type a message first').max(4000) });
const CHAT_KEPT = 200;

export function createApp(db: DB, config: AppConfig) {
  const app = express();
  const appName = config.appName ?? 'Vansha';
  if (config.trustProxy !== undefined) app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          scriptSrc: ["'self'"],
          connectSrc: ["'self'"],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: null,
        },
      },
    }),
  );
  app.use(cookieParser());
  app.use('/api', express.json({ limit: '25mb' }));

  const limiter = (max: number, windowMs: number) =>
    config.disableRateLimit ? (_req: Request, _res: Response, next: NextFunction) => next() : rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please wait a little and try again.' } });
  app.use('/api', limiter(900, 60_000));
  const authLimiter = limiter(20, 15 * 60_000);
  const aiLimiter = limiter(30, 5 * 60_000);

  // CSRF: browsers cannot attach this header to cross-site form posts, and CORS is not enabled.
  app.use('/api', (req, _res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-requested-with') !== 'vansha-web') {
      return next(new HttpError(403, 'Request blocked'));
    }
    next();
  });

  const mailer = config.mailer;
  const appUrl = (config.appUrl ?? 'http://localhost:5173').replace(/\/$/, '');
  const hash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

  const setSession = (res: Response, userId: string, tokenVersion: number) => {
    const token = jwt.sign({ uid: userId, tv: tokenVersion }, config.jwtSecret, { expiresIn: '30d' });
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: !!config.secureCookies, maxAge: 30 * 24 * 3600 * 1000, path: '/' });
  };

  const currentUser = async (req: Request): Promise<User | null> => {
    const token = req.cookies?.[COOKIE];
    if (!token) return null;
    let payload: { uid: string; tv?: number };
    try {
      payload = jwt.verify(token, config.jwtSecret) as { uid: string; tv?: number };
    } catch {
      return null;
    }
    const row = await db.one<{ id: string; email: string; name: string; email_verified_at: Date | null; token_version: number }>('SELECT id, email, name, email_verified_at, token_version FROM users WHERE id = $1', [payload.uid]);
    // a password reset bumps token_version, which signs out every older session
    if (!row || row.token_version !== (payload.tv ?? 0)) return null;
    return { id: row.id, email: row.email, name: row.name, emailVerified: !!row.email_verified_at };
  };

  const auth = async (req: Request, _res: Response, next: NextFunction) => {
    const user = await currentUser(req);
    if (!user) return next(new HttpError(401, 'Please sign in'));
    (req as AuthedRequest).user = user;
    next();
  };

  const treeAccess = (min: Role) => async (req: Request, _res: Response, next: NextFunction) => {
    const r = req as AuthedRequest;
    const row = await db.one<NonNullable<AuthedRequest['tree']> & { role: Role }>(
      'SELECT t.id, t.name, t.org_id, t.description, t.public_token, m.role FROM trees t JOIN tree_members m ON m.tree_id = t.id AND m.user_id = $1 WHERE t.id = $2',
      [r.user.id, req.params.treeId],
    );
    // 404 rather than 403 so tree ids cannot be probed
    if (!row) return next(new HttpError(404, 'Tree not found'));
    if (RANK[row.role] < RANK[min]) return next(new HttpError(403, min === 'owner' ? 'Only the owner can do that' : 'You have view-only access to this tree'));
    r.tree = row;
    r.treeRole = row.role;
    next();
  };

  const orgsFor = (userId: string) => db.rows('SELECT o.id, o.name, m.role FROM organizations o JOIN org_members m ON m.org_id = o.id WHERE m.user_id = $1 ORDER BY m.joined_at', [userId]);

  const flags = { emailEnabled: mailer.enabled, appName };
  const me = async (user: User) => ({ user, organizations: await orgsFor(user.id), ...flags });

  /** Creates a single-use emailed token; only its hash is stored. */
  const issueToken = async (userId: string, kind: 'verify' | 'reset', hours: number) => {
    const token = nanoid(40);
    await db.run('DELETE FROM email_tokens WHERE user_id = $1 AND kind = $2', [userId, kind]);
    await db.run("INSERT INTO email_tokens (id, user_id, kind, token_hash, expires_at) VALUES ($1,$2,$3,$4, now() + make_interval(hours => $5))", [nanoid(), userId, kind, hash(token), hours]);
    return token;
  };
  const sendVerification = async (user: { id: string; email: string; name: string }) => {
    const token = await issueToken(user.id, 'verify', 24);
    await mailer.send(emails.verify(appName, user.email, user.name, `${appUrl}/verify/${token}`));
  };
  const trySend = async (fn: () => Promise<void>) => {
    try {
      await fn();
      return true;
    } catch (e) {
      console.error('email could not be sent:', e instanceof Error ? e.message : e);
      return false;
    }
  };

  // ---------- auth ----------
  app.post('/api/auth/signup', authLimiter, async (req, res) => {
    const body = signupBody.parse(req.body);
    if (await db.one('SELECT 1 FROM users WHERE email = $1', [body.email])) throw new HttpError(409, 'An account with this email already exists. Try signing in.');
    const passwordHash = await bcrypt.hash(body.password, 11);
    const user: User = { id: nanoid(), email: body.email, name: body.name, emailVerified: false };
    try {
      await db.tx(async (q) => {
        await q.run('INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,$3,$4)', [user.id, user.email, user.name, passwordHash]);
        const orgId = nanoid();
        const orgName = body.familyName || `${body.name.split(/\s+/).pop()} family`;
        await q.run('INSERT INTO organizations (id, name, created_by) VALUES ($1,$2,$3)', [orgId, orgName, user.id]);
        await q.run("INSERT INTO org_members (org_id, user_id, role) VALUES ($1,$2,'owner')", [orgId, user.id]);
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'An account with this email already exists. Try signing in.');
      throw e;
    }
    const verificationSent = await trySend(() => sendVerification(user));
    setSession(res, user.id, 0);
    res.status(201).json({ ...(await me(user)), verificationSent });
  });

  app.post('/api/auth/login', authLimiter, async (req, res) => {
    const body = loginBody.parse(req.body);
    const row = await db.one<{ id: string; email: string; name: string; password_hash: string; email_verified_at: Date | null; token_version: number }>('SELECT * FROM users WHERE email = $1', [body.email]);
    const ok = await bcrypt.compare(body.password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !ok) throw new HttpError(401, 'Email or password is incorrect');
    setSession(res, row.id, row.token_version);
    res.json(await me({ id: row.id, email: row.email, name: row.name, emailVerified: !!row.email_verified_at }));
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', async (req, res) => {
    const user = await currentUser(req);
    if (!user) return res.json({ user: null, ...flags });
    res.json(await me(user));
  });

  app.post('/api/auth/resend-verification', authLimiter, auth, async (req, res) => {
    const user = (req as AuthedRequest).user;
    if (user.emailVerified) return res.json({ ok: true, alreadyVerified: true });
    if (!(await trySend(() => sendVerification(user)))) throw new HttpError(502, 'We could not send the email just now. Please try again in a few minutes.');
    res.json({ ok: true });
  });

  const useToken = (token: string, kind: 'verify' | 'reset') =>
    db.one<{ user_id: string }>('UPDATE email_tokens SET used_at = now() WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now() RETURNING user_id', [hash(token), kind]);

  app.post('/api/auth/verify', authLimiter, async (req, res) => {
    const { token } = z.object({ token: z.string().min(10).max(200) }).parse(req.body);
    const row = await useToken(token, 'verify');
    if (!row) throw new HttpError(400, 'This confirmation link has expired or was already used. Sign in and ask for a new one.');
    await db.run('UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1', [row.user_id]);
    res.json({ ok: true });
  });

  app.post('/api/auth/forgot', authLimiter, async (req, res) => {
    const { email } = z.object({ email: z.string().trim().toLowerCase().email().max(200) }).parse(req.body);
    const user = await db.one<{ id: string; email: string; name: string }>('SELECT id, email, name FROM users WHERE email = $1', [email]);
    if (user) {
      await trySend(async () => {
        const token = await issueToken(user.id, 'reset', 1);
        await mailer.send(emails.reset(appName, user.email, user.name, `${appUrl}/reset/${token}`));
      });
    }
    // same answer whether or not the account exists, so addresses cannot be probed
    res.json({ ok: true });
  });

  app.post('/api/auth/reset', authLimiter, async (req, res) => {
    const body = z.object({ token: z.string().min(10).max(200), password: z.string().min(8, 'Use at least 8 characters').max(200) }).parse(req.body);
    const passwordHash = await bcrypt.hash(body.password, 11);
    const row = await useToken(body.token, 'reset');
    if (!row) throw new HttpError(400, 'This reset link has expired or was already used. Ask for a new one.');
    // the link reached their inbox, so the address is confirmed too
    await db.run('UPDATE users SET password_hash = $1, token_version = token_version + 1, email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $2', [passwordHash, row.user_id]);
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  // ---------- organizations ----------
  const orgRole = async (orgId: string, userId: string) => (await db.one<{ role: 'owner' | 'member' }>('SELECT role FROM org_members WHERE org_id = $1 AND user_id = $2', [orgId, userId]))?.role;

  app.get('/api/orgs/:orgId/members', auth, async (req, res) => {
    const r = req as AuthedRequest;
    const role = await orgRole(String(req.params.orgId), r.user.id);
    if (!role) throw new HttpError(404, 'Family space not found');
    const members = await db.rows(
      `SELECT u.id AS "userId", u.name, u.email, m.role, m.joined_at AS "joinedAt",
         (SELECT COUNT(*) FROM tree_members tm JOIN trees t ON t.id = tm.tree_id WHERE tm.user_id = u.id AND t.org_id = m.org_id) AS "treeCount"
       FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 ORDER BY m.role DESC, m.joined_at`,
      [req.params.orgId],
    );
    res.json({ role, members });
  });

  app.patch('/api/orgs/:orgId', auth, async (req, res) => {
    const r = req as AuthedRequest;
    if ((await orgRole(String(req.params.orgId), r.user.id)) !== 'owner') throw new HttpError(403, 'Only the owner can rename this family space');
    const { name } = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
    await db.run('UPDATE organizations SET name = $1 WHERE id = $2', [name, req.params.orgId]);
    res.json({ ok: true });
  });

  app.delete('/api/orgs/:orgId/members/:userId', auth, async (req, res) => {
    const r = req as AuthedRequest;
    const { orgId, userId } = req.params as { orgId: string; userId: string };
    const myRole = await orgRole(orgId, r.user.id);
    const theirRole = await orgRole(orgId, userId);
    if (!myRole || !theirRole) throw new HttpError(404, 'Member not found');
    if (theirRole === 'owner') throw new HttpError(400, 'The owner cannot be removed');
    if (myRole !== 'owner' && userId !== r.user.id) throw new HttpError(403, 'Only the owner can remove members');
    await db.tx(async (q) => {
      await q.run('DELETE FROM tree_members WHERE user_id = $1 AND tree_id IN (SELECT id FROM trees WHERE org_id = $2)', [userId, orgId]);
      await q.run('DELETE FROM org_members WHERE org_id = $1 AND user_id = $2', [orgId, userId]);
    });
    res.json({ ok: true });
  });

  // ---------- trees ----------
  app.get('/api/trees', auth, async (req, res) => {
    const r = req as AuthedRequest;
    const trees = await db.rows(
      `SELECT t.id, t.name, t.description, t.updated_at AS "updatedAt", t.org_id AS "orgId", o.name AS "orgName", m.role,
         (SELECT COUNT(*) FROM people p WHERE p.tree_id = t.id) AS "peopleCount",
         (SELECT COUNT(*) FROM tree_members x WHERE x.tree_id = t.id) AS "memberCount"
       FROM trees t JOIN tree_members m ON m.tree_id = t.id AND m.user_id = $1 JOIN organizations o ON o.id = t.org_id
       ORDER BY t.updated_at DESC`,
      [r.user.id],
    );
    res.json({ trees });
  });

  const ownedOrg = async (userId: string, orgId?: string) => {
    const row = orgId
      ? await db.one<{ org_id: string }>("SELECT org_id FROM org_members WHERE user_id = $1 AND org_id = $2 AND role = 'owner'", [userId, orgId])
      : await db.one<{ org_id: string }>("SELECT org_id FROM org_members WHERE user_id = $1 AND role = 'owner' ORDER BY joined_at LIMIT 1", [userId]);
    if (!row) throw new HttpError(403, 'You can only create trees in a family space you own');
    return row.org_id;
  };

  app.post('/api/trees', auth, async (req, res) => {
    const r = req as AuthedRequest;
    const body = treeBody.parse(req.body);
    const orgId = await ownedOrg(r.user.id, body.orgId);
    const id = nanoid();
    await db.tx(async (q) => {
      await q.run('INSERT INTO trees (id, org_id, name, description, created_by) VALUES ($1,$2,$3,$4,$5)', [id, orgId, body.name, body.description, r.user.id]);
      await q.run("INSERT INTO tree_members (tree_id, user_id, role) VALUES ($1,$2,'owner')", [id, r.user.id]);
      await logActivity(q, id, r.user.id, 'created tree', body.name);
    });
    res.status(201).json({ id });
  });

  app.post('/api/trees/import', auth, async (req, res) => {
    const r = req as AuthedRequest;
    const body = z.object({ data: z.unknown(), name: z.string().trim().max(120).optional(), orgId: z.string().optional() }).parse(req.body);
    const orgId = await ownedOrg(r.user.id, body.orgId);
    res.status(201).json(await importTree(db, orgId, r.user.id, body.data, body.name));
  });

  app.get('/api/trees/:treeId', auth, treeAccess('viewer'), async (req, res) => {
    const r = req as AuthedRequest;
    const t = r.tree!;
    const org = (await db.one<{ name: string }>('SELECT name FROM organizations WHERE id = $1', [t.org_id]))!;
    res.json({
      tree: { id: t.id, name: t.name, description: t.description, orgId: t.org_id, orgName: org.name, publicToken: r.treeRole === 'owner' ? t.public_token : undefined, isPublic: !!t.public_token },
      role: r.treeRole,
      people: (await getPeople(db, t.id)).map(personOut),
      relationships: (await getRels(db, t.id)).map(relOut),
    });
  });

  app.patch('/api/trees/:treeId', auth, treeAccess('editor'), async (req, res) => {
    const r = req as AuthedRequest;
    const body = treeBody.pick({ name: true, description: true }).partial().parse(req.body);
    if (body.name !== undefined) await db.run('UPDATE trees SET name = $1 WHERE id = $2', [body.name, r.tree!.id]);
    if (body.description !== undefined) await db.run('UPDATE trees SET description = $1 WHERE id = $2', [body.description, r.tree!.id]);
    await logActivity(db, r.tree!.id, r.user.id, 'renamed tree', body.name ?? '');
    res.json({ ok: true });
  });

  app.delete('/api/trees/:treeId', auth, treeAccess('owner'), async (req, res) => {
    await db.run('DELETE FROM trees WHERE id = $1', [(req as AuthedRequest).tree!.id]);
    res.json({ ok: true });
  });

  app.get('/api/trees/:treeId/export', auth, treeAccess('viewer'), async (req, res) => {
    const t = (req as AuthedRequest).tree!;
    res.setHeader('Content-Disposition', `attachment; filename="${t.name.replace(/[^\w\- ]+/g, '').trim() || 'family-tree'}.json"`);
    res.json({
      format: 'vansha-tree',
      version: 1,
      exportedAt: new Date().toISOString(),
      tree: { name: t.name, description: t.description },
      people: (await getPeople(db, t.id)).map(personOut),
      relationships: (await getRels(db, t.id)).map((x) => ({ type: x.type, person1Id: x.person1_id, person2Id: x.person2_id })),
    });
  });

  app.get('/api/trees/:treeId/insights', auth, treeAccess('viewer'), async (req, res) => {
    const t = (req as AuthedRequest).tree!;
    res.json({ insights: buildInsights(await getPeople(db, t.id), await getRels(db, t.id)) });
  });

  app.get('/api/trees/:treeId/activity', auth, treeAccess('viewer'), async (req, res) => {
    const rows = await db.rows(
      'SELECT a.id, a.action, a.detail, a.created_at AS at, u.name AS "userName" FROM activity a LEFT JOIN users u ON u.id = a.user_id WHERE a.tree_id = $1 ORDER BY a.id DESC LIMIT 60',
      [(req as AuthedRequest).tree!.id],
    );
    res.json({ activity: rows });
  });

  // ---------- people & relationships ----------
  // every edit runs in a transaction holding the tree's row lock, so rules such as
  // "at most two parents" hold even when two editors save at the same moment
  const edit = <T>(treeId: string, fn: (q: Q) => Promise<T>) =>
    db.tx(async (q) => {
      await lockTree(q, treeId);
      return fn(q);
    });

  const linkText = async (q: Q, treeId: string, rel: RelRow) => {
    const [a, b] = [fullName(await getPerson(q, treeId, rel.person1_id)), fullName(await getPerson(q, treeId, rel.person2_id))];
    return rel.type === 'spouse' ? `${a} and ${b} as partners` : `${a} as parent of ${b}`;
  };

  app.post('/api/trees/:treeId/people', auth, treeAccess('editor'), async (req, res) => {
    const r = req as AuthedRequest;
    const body = z.object({ person: personInput, relation: relationInput.optional() }).parse(req.body);
    const out = await edit(r.tree!.id, async (q) => {
      const made = await addPerson(q, r.tree!.id, body.person, body.relation);
      await logActivity(q, r.tree!.id, r.user.id, 'added person', fullName(made.person));
      return made;
    });
    res.status(201).json({ person: personOut(out.person), relationships: out.relationships.map(relOut) });
  });

  app.patch('/api/trees/:treeId/people/:personId', auth, treeAccess('editor'), async (req, res) => {
    const r = req as AuthedRequest;
    const patch = parsePersonPatch(req.body);
    const p = await edit(r.tree!.id, async (q) => {
      const updated = await updatePerson(q, r.tree!.id, String(req.params.personId), patch);
      await logActivity(q, r.tree!.id, r.user.id, 'updated person', fullName(updated));
      return updated;
    });
    res.json({ person: personOut(p) });
  });

  app.delete('/api/trees/:treeId/people/:personId', auth, treeAccess('editor'), async (req, res) => {
    const r = req as AuthedRequest;
    await edit(r.tree!.id, async (q) => {
      const p = await deletePerson(q, r.tree!.id, String(req.params.personId));
      await logActivity(q, r.tree!.id, r.user.id, 'deleted person', fullName(p));
    });
    res.json({ ok: true });
  });

  app.post('/api/trees/:treeId/relationships', auth, treeAccess('editor'), async (req, res) => {
    const r = req as AuthedRequest;
    const body = z.object({ type: z.enum(['parent_child', 'spouse']), person1Id: z.string(), person2Id: z.string() }).parse(req.body);
    const rel = await edit(r.tree!.id, async (q) => {
      const made = await addRelationship(q, r.tree!.id, body.type, body.person1Id, body.person2Id);
      await logActivity(q, r.tree!.id, r.user.id, 'linked people', await linkText(q, r.tree!.id, made));
      return made;
    });
    res.status(201).json({ relationship: relOut(rel) });
  });

  // correct a mistake: replace whatever links two people with the relationship that was meant
  app.post('/api/trees/:treeId/relink', auth, treeAccess('editor'), async (req, res) => {
    const r = req as AuthedRequest;
    const body = relinkInput.parse(req.body);
    const done = await edit(r.tree!.id, async (q) => {
      const text = await relink(q, r.tree!.id, body.personId, body.otherId, body.as);
      await logActivity(q, r.tree!.id, r.user.id, 'changed a link', text);
      return text;
    });
    res.json({ ok: true, done });
  });

  app.delete('/api/trees/:treeId/relationships/:relId', auth, treeAccess('editor'), async (req, res) => {
    const r = req as AuthedRequest;
    await edit(r.tree!.id, async (q) => {
      const rel = (await getRels(q, r.tree!.id)).find((x) => x.id === req.params.relId);
      const text = rel ? await linkText(q, r.tree!.id, rel) : '';
      await deleteRelationship(q, r.tree!.id, String(req.params.relId));
      await logActivity(q, r.tree!.id, r.user.id, 'removed a link', text);
    });
    res.json({ ok: true });
  });

  // ---------- sharing ----------
  app.get('/api/trees/:treeId/members', auth, treeAccess('viewer'), async (req, res) => {
    const r = req as AuthedRequest;
    const members = await db.rows(
      `SELECT u.id AS "userId", u.name, u.email, m.role FROM tree_members m JOIN users u ON u.id = m.user_id WHERE m.tree_id = $1
       ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, m.added_at`,
      [r.tree!.id],
    );
    const invites =
      r.treeRole === 'owner'
        ? await db.rows('SELECT id, email, role, token, expires_at AS "expiresAt" FROM invites WHERE tree_id = $1 AND accepted_at IS NULL AND expires_at > now() ORDER BY created_at DESC', [r.tree!.id])
        : [];
    res.json({ members, invites, publicToken: r.treeRole === 'owner' ? r.tree!.public_token : null });
  });

  app.post('/api/trees/:treeId/invites', auth, treeAccess('owner'), async (req, res) => {
    const r = req as AuthedRequest;
    const body = inviteBody.parse(req.body);
    // our mail server must not be usable for sending to strangers from an unconfirmed account
    if (mailer.enabled && !r.user.emailVerified) throw new HttpError(403, 'Confirm your own email address first. Check your inbox for the confirmation link.');
    if (await db.one('SELECT 1 FROM tree_members m JOIN users u ON u.id = m.user_id WHERE m.tree_id = $1 AND u.email = $2', [r.tree!.id, body.email])) {
      throw new HttpError(409, 'That person already has access to this tree');
    }
    const invite = { id: nanoid(), email: body.email, role: body.role, token: nanoid(32) };
    await db.tx(async (q) => {
      await q.run('DELETE FROM invites WHERE tree_id = $1 AND email = $2 AND accepted_at IS NULL', [r.tree!.id, body.email]);
      await q.run("INSERT INTO invites (id, tree_id, email, role, token, invited_by, expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + interval '14 days')", [
        invite.id,
        r.tree!.id,
        invite.email,
        invite.role,
        invite.token,
        r.user.id,
      ]);
      await logActivity(q, r.tree!.id, r.user.id, 'invited', `${invite.email} as ${invite.role}`);
    });
    const emailed = mailer.enabled && (await trySend(() => mailer.send(emails.invite(appName, invite.email, r.user.name, r.tree!.name, invite.role, `${appUrl}/invite/${invite.token}`))));
    res.status(201).json({ invite, emailed });
  });

  app.delete('/api/trees/:treeId/invites/:inviteId', auth, treeAccess('owner'), async (req, res) => {
    await db.run('DELETE FROM invites WHERE id = $1 AND tree_id = $2', [req.params.inviteId, (req as AuthedRequest).tree!.id]);
    res.json({ ok: true });
  });

  app.patch('/api/trees/:treeId/members/:userId', auth, treeAccess('owner'), async (req, res) => {
    const r = req as AuthedRequest;
    const { role } = z.object({ role: z.enum(['editor', 'viewer']) }).parse(req.body);
    if (req.params.userId === r.user.id) throw new HttpError(400, 'You cannot change your own role');
    if (!(await db.run("UPDATE tree_members SET role = $1 WHERE tree_id = $2 AND user_id = $3 AND role != 'owner'", [role, r.tree!.id, req.params.userId]))) throw new HttpError(404, 'Member not found');
    await logActivity(db, r.tree!.id, r.user.id, 'changed access', `to ${role}`);
    res.json({ ok: true });
  });

  app.delete('/api/trees/:treeId/members/:userId', auth, treeAccess('viewer'), async (req, res) => {
    const r = req as AuthedRequest;
    const target = String(req.params.userId);
    if (r.treeRole !== 'owner' && target !== r.user.id) throw new HttpError(403, 'Only the owner can remove people');
    if (!(await db.run("DELETE FROM tree_members WHERE tree_id = $1 AND user_id = $2 AND role != 'owner'", [r.tree!.id, target]))) throw new HttpError(400, 'The owner cannot be removed');
    await logActivity(db, r.tree!.id, r.user.id, 'removed access');
    res.json({ ok: true });
  });

  app.post('/api/trees/:treeId/public-link', auth, treeAccess('owner'), async (req, res) => {
    const r = req as AuthedRequest;
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    const token = enabled ? (r.tree!.public_token ?? nanoid(24)) : null;
    await db.run('UPDATE trees SET public_token = $1 WHERE id = $2', [token, r.tree!.id]);
    await logActivity(db, r.tree!.id, r.user.id, enabled ? 'turned on the public link' : 'turned off the public link');
    res.json({ publicToken: token });
  });

  app.get('/api/public/:token', async (req, res) => {
    const t = await db.one<{ id: string; name: string; description: string; orgName: string }>(
      'SELECT t.id, t.name, t.description, o.name AS "orgName" FROM trees t JOIN organizations o ON o.id = t.org_id WHERE t.public_token = $1',
      [req.params.token],
    );
    if (!t) throw new HttpError(404, 'This link is no longer active');
    res.json({
      tree: { id: t.id, name: t.name, description: t.description, orgName: t.orgName, isPublic: true },
      role: 'viewer',
      // private notes never leave through the public link
      people: (await getPeople(db, t.id)).map((p) => ({ ...personOut(p), notes: '' })),
      relationships: (await getRels(db, t.id)).map(relOut),
    });
  });

  interface InviteRow {
    id: string;
    tree_id: string;
    email: string;
    role: 'editor' | 'viewer';
    accepted_at: Date | null;
    expired: boolean;
    treeName: string;
    org_id: string;
    orgName: string;
    inviterName: string;
  }
  const findInvite = (q: Q, token: string, lock = false) =>
    q.one<InviteRow>(
      `SELECT i.id, i.tree_id, i.email, i.role, i.accepted_at, i.expires_at <= now() AS expired, t.name AS "treeName", t.org_id, o.name AS "orgName", u.name AS "inviterName"
       FROM invites i JOIN trees t ON t.id = i.tree_id JOIN organizations o ON o.id = t.org_id JOIN users u ON u.id = i.invited_by WHERE i.token = $1${lock ? ' FOR UPDATE OF i' : ''}`,
      [token],
    );

  app.get('/api/invites/:token', async (req, res) => {
    const inv = await findInvite(db, String(req.params.token));
    if (!inv) throw new HttpError(404, 'This invitation was not found. Ask for a new one.');
    res.json({ treeName: inv.treeName, orgName: inv.orgName, inviterName: inv.inviterName, email: inv.email, role: inv.role, status: inv.accepted_at ? 'used' : inv.expired ? 'expired' : 'open' });
  });

  app.post('/api/invites/:token/accept', auth, async (req, res) => {
    const r = req as AuthedRequest;
    const treeId = await db.tx(async (q) => {
      const inv = await findInvite(q, String(req.params.token), true);
      if (!inv) throw new HttpError(404, 'This invitation was not found. Ask for a new one.');
      if (inv.accepted_at) throw new HttpError(410, 'This invitation has already been used');
      if (inv.expired) throw new HttpError(410, 'This invitation has expired. Ask for a new one.');
      if (inv.email !== r.user.email) throw new HttpError(403, `This invitation was sent to ${inv.email}. Sign in with that address, or ask for an invitation to ${r.user.email}.`);
      await q.run("INSERT INTO org_members (org_id, user_id, role) VALUES ($1,$2,'member') ON CONFLICT DO NOTHING", [inv.org_id, r.user.id]);
      const cur = await q.one<{ role: Role }>('SELECT role FROM tree_members WHERE tree_id = $1 AND user_id = $2', [inv.tree_id, r.user.id]);
      if (!cur) await q.run('INSERT INTO tree_members (tree_id, user_id, role) VALUES ($1,$2,$3)', [inv.tree_id, r.user.id, inv.role]);
      else if (RANK[inv.role] > RANK[cur.role]) await q.run('UPDATE tree_members SET role = $1 WHERE tree_id = $2 AND user_id = $3', [inv.role, inv.tree_id, r.user.id]);
      await q.run('UPDATE invites SET accepted_at = now() WHERE id = $1', [inv.id]);
      // when invitations are emailed, holding the link shows the address is theirs
      if (mailer.enabled) await q.run('UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1', [r.user.id]);
      await logActivity(q, inv.tree_id, r.user.id, 'joined', `as ${inv.role}`);
      return inv.tree_id;
    });
    res.json({ treeId });
  });

  // ---------- AI keys ----------
  const box = createSecretBox(config.keySecret);
  const doFetch = config.fetchImpl ?? fetch;
  interface KeyRow {
    user_id: string;
    provider: Provider;
    model: string;
    key_sealed: string;
    last4: string;
  }
  const keyRow = (userId: string) => db.one<KeyRow>('SELECT * FROM ai_keys WHERE user_id = $1', [userId]);
  // the key itself never leaves the server, not even to the person who added it
  const keyOut = (k: KeyRow | undefined) => (k ? { provider: k.provider, model: k.model, last4: k.last4 } : null);
  const openKey = (k: KeyRow, own: boolean) => {
    try {
      return box.open(k.key_sealed, k.user_id);
    } catch {
      throw new HttpError(400, own ? 'Your saved AI key can no longer be read. Add it again in AI settings.' : "The owner's AI key can no longer be read. Ask them to add it again.");
    }
  };

  app.get('/api/ai/key', auth, async (req, res) => {
    res.json({ key: keyOut(await keyRow((req as AuthedRequest).user.id)) });
  });

  app.put('/api/ai/key', aiLimiter, auth, async (req, res) => {
    const userId = (req as AuthedRequest).user.id;
    const body = z
      .object({ provider: z.enum(PROVIDERS), apiKey: z.string().trim().min(20, 'That key looks too short').max(400).regex(/^[\x21-\x7e]+$/, 'A key cannot contain spaces') })
      .parse(req.body);
    const looksLike = providerOfKey(body.apiKey);
    if (looksLike && looksLike !== body.provider) throw new HttpError(400, `That is an ${providerName[looksLike]} key. Choose ${providerName[looksLike]} instead.`);
    const models = await listModels(body.provider, body.apiKey, doFetch);
    if (!models.length) throw new HttpError(400, 'This key works, but it has no access to a suitable text model.');
    await db.run(
      `INSERT INTO ai_keys (user_id, provider, model, key_sealed, last4) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id) DO UPDATE SET provider = $2, model = $3, key_sealed = $4, last4 = $5, updated_at = now()`,
      [userId, body.provider, models[0], box.seal(body.apiKey, userId), body.apiKey.slice(-4)],
    );
    res.json({ key: keyOut(await keyRow(userId)), models });
  });

  app.get('/api/ai/models', aiLimiter, auth, async (req, res) => {
    const k = await keyRow((req as AuthedRequest).user.id);
    if (!k) throw new HttpError(404, 'No AI key saved');
    res.json({ models: await listModels(k.provider, openKey(k, true), doFetch) });
  });

  app.patch('/api/ai/key', auth, async (req, res) => {
    const userId = (req as AuthedRequest).user.id;
    const { model } = z.object({ model: z.string().regex(/^[\w.:/~-]{1,150}$/) }).parse(req.body);
    if (!(await db.run('UPDATE ai_keys SET model = $1, updated_at = now() WHERE user_id = $2', [model, userId]))) throw new HttpError(404, 'No AI key saved');
    res.json({ key: keyOut(await keyRow(userId)) });
  });

  app.delete('/api/ai/key', auth, async (req, res) => {
    const userId = (req as AuthedRequest).user.id;
    await db.tx(async (q) => {
      await q.run('DELETE FROM ai_keys WHERE user_id = $1', [userId]);
      // a key added later must not be shared without asking again
      await q.run("UPDATE trees SET ai_shared = FALSE WHERE id IN (SELECT tree_id FROM tree_members WHERE user_id = $1 AND role = 'owner')", [userId]);
    });
    res.json({ ok: true });
  });

  /** Whose key answers for this person in this tree: their own first, then the owner's if shared. */
  const keyFor = async (treeId: string, userId: string) => {
    const own = await keyRow(userId);
    if (own) return { row: own, source: 'own' as const };
    const shared = await db.one<KeyRow>(
      "SELECT k.* FROM ai_keys k JOIN tree_members m ON m.user_id = k.user_id AND m.role = 'owner' JOIN trees t ON t.id = m.tree_id WHERE t.id = $1 AND t.ai_shared LIMIT 1",
      [treeId],
    );
    return shared ? { row: shared, source: 'owner' as const } : null;
  };

  // ---------- assistant ----------
  app.get('/api/trees/:treeId/assistant', auth, treeAccess('viewer'), async (req, res) => {
    const r = req as AuthedRequest;
    const k = await keyFor(r.tree!.id, r.user.id);
    const t = (await db.one<{ ai_shared: boolean }>('SELECT ai_shared FROM trees WHERE id = $1', [r.tree!.id]))!;
    res.json({ source: k?.source ?? null, provider: k?.row.provider ?? null, model: k?.source === 'own' ? k.row.model : null, shared: t.ai_shared });
  });

  app.post('/api/trees/:treeId/ai-sharing', auth, treeAccess('owner'), async (req, res) => {
    const r = req as AuthedRequest;
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    if (enabled && !(await keyRow(r.user.id))) throw new HttpError(400, 'Add your AI key first, then share it with this tree');
    await db.run('UPDATE trees SET ai_shared = $1 WHERE id = $2', [enabled, r.tree!.id]);
    await logActivity(db, r.tree!.id, r.user.id, enabled ? 'let members use the AI assistant' : 'stopped sharing the AI assistant');
    res.json({ shared: enabled });
  });

  // a conversation is private to the person who had it, also from the tree's owner
  app.get('/api/trees/:treeId/assistant/messages', auth, treeAccess('viewer'), async (req, res) => {
    const r = req as AuthedRequest;
    const rows = await db.rows('SELECT id, role, content, actions, note, created_at AS at FROM assistant_messages WHERE tree_id = $1 AND user_id = $2 ORDER BY id', [r.tree!.id, r.user.id]);
    res.json({ messages: rows });
  });

  app.delete('/api/trees/:treeId/assistant/messages', auth, treeAccess('viewer'), async (req, res) => {
    const r = req as AuthedRequest;
    await db.run('DELETE FROM assistant_messages WHERE tree_id = $1 AND user_id = $2', [r.tree!.id, r.user.id]);
    res.json({ ok: true });
  });

  app.post('/api/trees/:treeId/assistant', aiLimiter, auth, treeAccess('viewer'), async (req, res) => {
    const r = req as AuthedRequest;
    const { message } = chatBody.parse(req.body);
    const k = await keyFor(r.tree!.id, r.user.id);
    const earlier = await db.rows<{ role: 'user' | 'assistant'; content: string }>(
      'SELECT role, content FROM (SELECT id, role, content FROM assistant_messages WHERE tree_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 16) x ORDER BY id',
      [r.tree!.id, r.user.id],
    );
    const out = await runAssistant(db, appName, r.tree!, r.user.id, r.treeRole!, [...earlier, { role: 'user', content: message }], {
      ai: k ? { provider: k.row.provider, model: k.row.model, key: openKey(k.row, k.source === 'own') } : undefined,
      fetchImpl: doFetch,
    });
    // question and answer are kept together, so a failed request leaves nothing half-said
    await db.tx(async (q) => {
      await q.run("INSERT INTO assistant_messages (tree_id, user_id, role, content) VALUES ($1,$2,'user',$3)", [r.tree!.id, r.user.id, message]);
      await q.run("INSERT INTO assistant_messages (tree_id, user_id, role, content, actions, note) VALUES ($1,$2,'assistant',$3,$4,$5)", [r.tree!.id, r.user.id, out.reply, JSON.stringify(out.actions), out.note ?? '']);
      await q.run('DELETE FROM assistant_messages WHERE tree_id = $1 AND user_id = $2 AND id <= (SELECT id FROM assistant_messages WHERE tree_id = $1 AND user_id = $2 ORDER BY id DESC OFFSET $3 LIMIT 1)', [r.tree!.id, r.user.id, CHAT_KEPT]);
    });
    res.json(out);
  });

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

  // ---------- web app (production build) ----------
  if (config.webDir && fs.existsSync(path.join(config.webDir, 'index.html'))) {
    app.use(express.static(config.webDir, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(config.webDir!, 'index.html'));
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err instanceof ZodError) return res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid input' });
    const e = err as { type?: string; status?: number };
    if (e?.type === 'entity.too.large') return res.status(413).json({ error: 'That file is too large (25 MB limit)' });
    if (e?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });

  return app;
}
