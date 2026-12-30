import { nanoid } from 'nanoid';
import type { DB } from './db.js';
import { HttpError, addRelationship, insertPerson, personInput, MAX_PEOPLE_PER_TREE } from './trees.js';

function str(v: unknown, max = 200): string {
  // Postgres text cannot hold NUL bytes
  return typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, max) : '';
}

/** Dates arrive as strings or as objects such as { date, year, month, day, isEstimate }. */
function dateStr(v: unknown): string {
  if (typeof v === 'string') return v.trim().slice(0, 40);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    for (const k of ['date', 'value', 'iso']) if (typeof o[k] === 'string' && o[k]) return (o[k] as string).slice(0, 40);
    if (o.year) return [o.year, o.month, o.day].filter(Boolean).map((n) => String(n).padStart(2, '0')).join('-');
  }
  return '';
}

function placeStr(v: unknown): string {
  if (typeof v === 'string') return v.trim().slice(0, 120);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return [o.city, o.state, o.country].filter((x) => typeof x === 'string' && x).join(', ').slice(0, 120);
  }
  return '';
}

export interface ImportResult {
  treeId: string;
  people: number;
  relationships: number;
  skipped: string[];
}

/** Accepts this app's own export and FamTreeMaker-style exports ({ familyTree, people, relationships }). */
export async function importTree(db: DB, orgId: string, userId: string, data: unknown, nameOverride?: string): Promise<ImportResult> {
  if (!data || typeof data !== 'object') throw new HttpError(400, 'That file is not a family tree export');
  const d = data as Record<string, any>;
  if (!Array.isArray(d.people)) throw new HttpError(400, 'That file has no list of people');
  if (d.people.length > MAX_PEOPLE_PER_TREE) throw new HttpError(400, `Imports are limited to ${MAX_PEOPLE_PER_TREE} people`);
  const meta = (d.familyTree ?? d.tree ?? {}) as Record<string, unknown>;
  const name = (nameOverride || str(meta.name, 120) || str(meta.familyName, 120) || 'Imported tree').replace(/_/g, ' ');
  const skipped: string[] = [];

  return db.tx(async (q) => {
    const treeId = nanoid();
    await q.run('INSERT INTO trees (id, org_id, name, description, created_by) VALUES ($1,$2,$3,$4,$5)', [treeId, orgId, name, str(meta.description, 1000), userId]);
    await q.run("INSERT INTO tree_members (tree_id, user_id, role) VALUES ($1,$2,'owner')", [treeId, userId]);

    const idMap = new Map<string, string>();
    let people = 0;
    for (const raw of d.people as Record<string, unknown>[]) {
      const sourceId = str(raw.originalId) || str(raw.id);
      const photoRaw = str(raw.profilePhoto ?? raw.photo, 10_000_000);
      const base = {
        firstName: str(raw.firstName, 80) || str(raw.name, 80) || 'Unknown',
        lastName: str(raw.lastName, 80),
        gender: ['male', 'female', 'other'].includes(str(raw.gender)) ? str(raw.gender) : 'unknown',
        birthDate: dateStr(raw.birthDate),
        deathDate: dateStr(raw.deathDate),
        isLiving: typeof raw.isLiving === 'boolean' ? raw.isLiving : str(raw.lifeStatus) !== 'deceased',
        birthPlace: placeStr(raw.birthPlace),
        occupation: str(raw.occupation, 120),
        notes: [str(raw.biography, 2000), str(raw.notes, 2000)].filter(Boolean).join('\n\n').slice(0, 4000),
      };
      let parsed = personInput.safeParse({ ...base, photo: photoRaw });
      if (!parsed.success && photoRaw) {
        // an oversized or unsupported photo should not cost us the person
        parsed = personInput.safeParse(base);
        if (parsed.success) skipped.push(`${base.firstName} ${base.lastName}`.trim() + ': photo was too large or not an image, so it was left out');
      }
      if (!parsed.success) {
        skipped.push(`${base.firstName} ${base.lastName}`.trim() + ' could not be read and was skipped');
        continue;
      }
      const input = parsed.data;
      const row = await insertPerson(q, treeId, input);
      if (sourceId) idMap.set(sourceId, row.id);
      people++;
    }

    let relationships = 0;
    for (const raw of (Array.isArray(d.relationships) ? d.relationships : []) as Record<string, unknown>[]) {
      if (raw.isActive === false) continue;
      const type = str(raw.relationshipType) || str(raw.type);
      const a = idMap.get(str(raw.person1Id));
      const b = idMap.get(str(raw.person2Id));
      if (!a || !b || (type !== 'parent_child' && type !== 'spouse')) {
        skipped.push(`A "${type || 'unknown'}" link could not be matched to people in the file`);
        continue;
      }
      try {
        // a savepoint keeps one rejected link from aborting the whole import
        await q.run('SAVEPOINT link');
        await addRelationship(q, treeId, type, a, b);
        await q.run('RELEASE SAVEPOINT link');
        relationships++;
      } catch (e) {
        await q.run('ROLLBACK TO SAVEPOINT link');
        skipped.push(e instanceof HttpError ? e.message : 'A link could not be saved and was skipped');
      }
    }
    await q.run('INSERT INTO activity (tree_id, user_id, action, detail) VALUES ($1,$2,$3,$4)', [treeId, userId, 'imported', `${people} people, ${relationships} links`]);
    return { treeId, people, relationships, skipped };
  });
}
