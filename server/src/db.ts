import pg from 'pg';

// COUNT(*) and other bigint values come back as numbers, not strings
pg.types.setTypeParser(20, (v) => Number(v));

export interface Q {
  rows<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  /** runs a statement and returns the number of affected rows */
  run(sql: string, params?: unknown[]): Promise<number>;
}
export interface DB extends Q {
  /** Runs `fn` in one transaction; rolls back if it throws. */
  tx<T>(fn: (q: Q) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  email_verified_at TIMESTAMPTZ,
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('verify','reset')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_tokens_user ON email_tokens(user_id, kind);

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS org_members (
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE IF NOT EXISTS trees (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  public_token TEXT UNIQUE,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tree_members (
  tree_id TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tree_id, user_id)
);
CREATE INDEX IF NOT EXISTS tree_members_user ON tree_members(user_id);

CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('editor','viewer')),
  token TEXT NOT NULL UNIQUE,
  invited_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS invites_tree ON invites(tree_id);

CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY,
  seq BIGINT GENERATED ALWAYS AS IDENTITY,
  tree_id TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT 'unknown' CHECK (gender IN ('male','female','other','unknown')),
  birth_date TEXT NOT NULL DEFAULT '',
  death_date TEXT NOT NULL DEFAULT '',
  is_living BOOLEAN NOT NULL DEFAULT TRUE,
  birth_place TEXT NOT NULL DEFAULT '',
  occupation TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  photo TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS people_tree ON people(tree_id);

CREATE TABLE IF NOT EXISTS relationships (
  id TEXT PRIMARY KEY,
  seq BIGINT GENERATED ALWAYS AS IDENTITY,
  tree_id TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('parent_child','spouse')),
  person1_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  person2_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (type, person1_id, person2_id)
);
CREATE INDEX IF NOT EXISTS rel_tree ON relationships(tree_id);
CREATE INDEX IF NOT EXISTS rel_p2 ON relationships(person2_id);

CREATE TABLE IF NOT EXISTS activity (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS activity_tree ON activity(tree_id, id DESC);

-- one AI key per person, encrypted by the server before it is stored
CREATE TABLE IF NOT EXISTS ai_keys (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  key_sealed TEXT NOT NULL,
  last4 TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- replaced on every start, so databases made before a provider was added accept it too
ALTER TABLE ai_keys DROP CONSTRAINT IF EXISTS ai_keys_provider_check;
ALTER TABLE ai_keys ADD CONSTRAINT ai_keys_provider_check CHECK (provider IN ('openai','anthropic','openrouter'));
-- each person's own conversation with the assistant, per tree
CREATE TABLE IF NOT EXISTS assistant_messages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  -- what was really changed in the tree by this reply
  actions JSONB NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_messages_chat ON assistant_messages(tree_id, user_id, id DESC);
-- the tree owner decides whether members may use the assistant with the owner's key
ALTER TABLE trees ADD COLUMN IF NOT EXISTS ai_shared BOOLEAN NOT NULL DEFAULT FALSE;
`;

function wrap(runner: { query: (sql: string, params?: unknown[]) => Promise<pg.QueryResult> }): Q {
  return {
    rows: async <T>(sql: string, params?: unknown[]) => (await runner.query(sql, params)).rows as T[],
    one: async <T>(sql: string, params?: unknown[]) => (await runner.query(sql, params)).rows[0] as T | undefined,
    run: async (sql, params) => (await runner.query(sql, params)).rowCount ?? 0,
  };
}

/** Creates the database named in the URL if the server does not have it yet. */
async function ensureDatabase(url: string) {
  const probe = new pg.Client({ connectionString: url });
  try {
    await probe.connect();
    await probe.end();
    return;
  } catch (e) {
    await probe.end().catch(() => {});
    if ((e as { code?: string }).code !== '3D000') throw e; // 3D000 = database does not exist
  }
  const target = new URL(url);
  const name = decodeURIComponent(target.pathname.slice(1));
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`Database name "${name}" must contain only letters, digits and underscores`);
  let lastError: unknown;
  for (const maintenance of ['postgres', 'appdb', 'template1']) {
    const admin = new URL(url);
    admin.pathname = `/${maintenance}`;
    const c = new pg.Client({ connectionString: admin.toString() });
    try {
      await c.connect();
      await c.query(`CREATE DATABASE "${name}"`);
      await c.end();
      console.log(`Created database "${name}"`);
      return;
    } catch (e) {
      lastError = e;
      await c.end().catch(() => {});
      if ((e as { code?: string }).code === '42P04') return; // created by someone else meanwhile
    }
  }
  throw lastError;
}

export async function openDb(url: string, opts: { schema?: string } = {}): Promise<DB> {
  await ensureDatabase(url);
  if (opts.schema && !/^[a-z0-9_]+$/.test(opts.schema)) throw new Error('Invalid schema name');
  const pool = new pg.Pool({ connectionString: url, max: 10, ...(opts.schema ? { options: `-c search_path=${opts.schema}` } : {}) });
  pool.on('error', (e) => console.error('postgres pool error', e.message));

  const c = await pool.connect();
  try {
    // serialise schema setup when several instances start together
    await c.query('SELECT pg_advisory_lock(727274)');
    if (opts.schema) await c.query(`CREATE SCHEMA IF NOT EXISTS ${opts.schema}`);
    await c.query(SCHEMA);
  } finally {
    await c.query('SELECT pg_advisory_unlock(727274)').catch(() => {});
    c.release();
  }

  return {
    ...wrap(pool),
    tx: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(wrap(client));
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}
