export type Role = 'owner' | 'editor' | 'viewer';
export type Gender = 'male' | 'female' | 'other' | 'unknown';

export interface Person {
  id: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  birthDate: string;
  deathDate: string;
  isLiving: boolean;
  birthPlace: string;
  occupation: string;
  notes: string;
  photo: string;
}
export type PersonDraft = Omit<Person, 'id'>;

export interface Relationship {
  id: string;
  type: 'parent_child' | 'spouse';
  person1Id: string;
  person2Id: string;
}

export interface TreeData {
  tree: { id: string; name: string; description: string; orgId?: string; orgName: string; publicToken?: string | null; isPublic: boolean };
  role: Role;
  people: Person[];
  relationships: Relationship[];
}

export interface TreeSummary {
  id: string;
  name: string;
  description: string;
  updatedAt: string;
  orgId: string;
  orgName: string;
  role: Role;
  peopleCount: number;
  memberCount: number;
}

export interface Org {
  id: string;
  name: string;
  role: 'owner' | 'member';
}
export interface Me {
  user: { id: string; email: string; name: string; emailVerified: boolean } | null;
  organizations?: Org[];
  /** true when the server can send email (verification, invitations, password reset) */
  emailEnabled: boolean;
  appName: string;
}

export interface Insight {
  kind: 'empty' | 'odd_partner' | 'second_parent' | 'unconnected' | 'missing_dates' | 'duplicates';
  title: string;
  detail: string;
  personIds: string[];
  parentId?: string;
  relId?: string;
}

export type RelationKind = 'parent' | 'partner' | 'child' | 'sibling';

export const emptyDraft: PersonDraft = {
  firstName: '',
  lastName: '',
  gender: 'unknown',
  birthDate: '',
  deathDate: '',
  isLiving: true,
  birthPlace: '',
  occupation: '',
  notes: '',
  photo: '',
};

export const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

const year = (s: string) => s.match(/\d{4}/)?.[0] ?? '';
export function lifespan(p: Person): string {
  const b = year(p.birthDate);
  const d = year(p.deathDate);
  if (p.isLiving) return b ? `b. ${b}` : '';
  if (b || d) return `${b || '?'} – ${d || '?'}`;
  return 'Deceased';
}
