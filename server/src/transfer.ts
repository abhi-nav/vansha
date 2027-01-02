// Moves accounts and trees between two copies of the app.
//   transfer export FILE   writes everything to FILE
//   transfer import        reads that file from standard input into an empty database
// Saved AI keys are left out: they are encrypted with a secret that belongs to one server.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { loadEnv } from './env.js';

// parents before children, so every reference exists when a row is inserted
const TABLES = ['users', 'organizations', 'org_members', 'trees', 'tree_members', 'invites', 'people', 'relationships', 'activity', 'assistant_messages'];
const IDENTITY: Record<string, string> = { people: 'seq', relationships: 'seq', activity: 'id', assistant_messages: 'id' };

loadEnv(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const db = await openDb(process.env.DATABASE_URL || 'postgres://abhinav@127.0.0.1:5433/familytree');
const [mode, file] = process.argv.slice(2);

try {
  if (mode === 'export' && file) {
    const tables: Record<string, string> = {};
    // one transaction, so the copy is consistent even while someone is editing
    await db.tx(async (q) => {
      await q.run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      for (const t of TABLES) tables[t] = (await q.one<{ j: string }>(`SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]')::text AS j FROM ${t} x`))!.j;
    });
    // contains password hashes: readable by this user only
    fs.rmSync(file, { force: true });
    fs.writeFileSync(file, JSON.stringify({ format: 'vansha-transfer', version: 1, tables }), { mode: 0o600 });
    const n = (t: string) => (JSON.parse(tables[t]) as unknown[]).length;
    console.log(`Copied ${n('users')} accounts, ${n('trees')} trees and ${n('people')} people.`);
  } else if (mode === 'import') {
    const data = JSON.parse(fs.readFileSync(0, 'utf8')) as { format?: string; tables: Record<string, string> };
    if (data.format !== 'vansha-transfer') throw new Error('This is not a transfer file.');
    await db.tx(async (q) => {
      if (await q.one('SELECT 1 FROM users LIMIT 1')) throw new Error('This database already has accounts, so nothing was imported.');
      for (const t of TABLES) {
        if (!data.tables[t]) continue; // made by an older version
        await q.run(`INSERT INTO ${t} OVERRIDING SYSTEM VALUE SELECT * FROM jsonb_populate_recordset(NULL::${t}, $1::jsonb)`, [data.tables[t]]);
        if (IDENTITY[t]) await q.run(`SELECT setval(pg_get_serial_sequence('${t}', '${IDENTITY[t]}'), (SELECT COALESCE(MAX(${IDENTITY[t]}), 0) + 1 FROM ${t}), false)`);
      }
      // the owner's AI key did not come along, so it cannot be shared
      await q.run('UPDATE trees SET ai_shared = FALSE');
    });
    const n = async (t: string) => (await db.one<{ c: number }>(`SELECT COUNT(*) AS c FROM ${t}`))!.c;
    console.log(`Imported ${await n('users')} accounts, ${await n('trees')} trees and ${await n('people')} people.`);
  } else {
    console.error('Usage: transfer export FILE | transfer import < FILE');
    process.exitCode = 1;
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await db.close();
}
