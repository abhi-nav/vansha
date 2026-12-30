import type { Person, Relationship } from '../types';

export interface Kin {
  parents: { person: Person; relId: string }[];
  partners: { person: Person; relId: string | null }[];
  children: { person: Person; relId: string }[];
  siblings: Person[];
}

/** Immediate family of one person. Co-parents are listed as partners even without a spouse link. */
export function kinOf(id: string, people: Person[], rels: Relationship[]): Kin {
  const byId = new Map(people.map((p) => [p.id, p]));
  const kin: Kin = { parents: [], partners: [], children: [], siblings: [] };
  const partnerIds = new Set<string>();
  for (const r of rels) {
    if (r.type === 'parent_child') {
      if (r.person2Id === id && byId.has(r.person1Id)) kin.parents.push({ person: byId.get(r.person1Id)!, relId: r.id });
      if (r.person1Id === id && byId.has(r.person2Id)) kin.children.push({ person: byId.get(r.person2Id)!, relId: r.id });
    } else if (r.person1Id === id || r.person2Id === id) {
      const other = r.person1Id === id ? r.person2Id : r.person1Id;
      if (byId.has(other) && !partnerIds.has(other)) {
        partnerIds.add(other);
        kin.partners.push({ person: byId.get(other)!, relId: r.id });
      }
    }
  }
  const childIds = new Set(kin.children.map((c) => c.person.id));
  const parentIds = new Set(kin.parents.map((p) => p.person.id));
  const sibs = new Set<string>();
  for (const r of rels) {
    if (r.type !== 'parent_child') continue;
    if (childIds.has(r.person2Id) && r.person1Id !== id && !partnerIds.has(r.person1Id) && byId.has(r.person1Id)) {
      partnerIds.add(r.person1Id);
      kin.partners.push({ person: byId.get(r.person1Id)!, relId: null });
    }
    if (parentIds.has(r.person1Id) && r.person2Id !== id && byId.has(r.person2Id)) sibs.add(r.person2Id);
  }
  kin.siblings = [...sibs].map((s) => byId.get(s)!);
  return kin;
}
