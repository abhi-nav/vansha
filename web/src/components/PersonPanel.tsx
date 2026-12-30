import { useMemo, useState } from 'react';
import { Baby, Heart, Link2, Pencil, Trash2, Users, UserPlus, X } from 'lucide-react';
import { api, errorText } from '../api';
import { kinOf } from '../lib/family';
import { fullName, lifespan, type Person, type RelationKind, type Relationship } from '../types';
import { Avatar, useToast } from './ui';

interface Props {
  treeId: string;
  person: Person;
  people: Person[];
  relationships: Relationship[];
  canEdit: boolean;
  onClose: () => void;
  onSelect: (id: string) => void;
  onAddRelative: (kind: RelationKind) => void;
  onEdit: () => void;
  onChanged: () => Promise<void>;
}

export function PersonPanel({ treeId, person, people, relationships, canEdit, onClose, onSelect, onAddRelative, onEdit, onChanged }: Props) {
  const toast = useToast();
  const kin = useMemo(() => kinOf(person.id, people, relationships), [person.id, people, relationships]);
  const [linking, setLinking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const name = fullName(person);
  const dates = lifespan(person);

  const unlink = async (relId: string) => {
    try {
      await api('DELETE', `/trees/${treeId}/relationships/${relId}`);
      await onChanged();
      toast('Link removed');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const remove = async () => {
    try {
      await api('DELETE', `/trees/${treeId}/people/${person.id}`);
      onClose();
      await onChanged();
      toast(`${name} was removed`);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const add = [
    { kind: 'parent' as const, label: 'Parent', icon: Users, off: kin.parents.length >= 2 ? 'Both parents are recorded' : '' },
    { kind: 'partner' as const, label: 'Partner', icon: Heart, off: '' },
    { kind: 'child' as const, label: 'Child', icon: Baby, off: '' },
    { kind: 'sibling' as const, label: 'Sibling', icon: UserPlus, off: kin.parents.length === 0 ? 'Add a parent first' : '' },
  ];

  const Row = ({ p, relId, note }: { p: Person; relId?: string | null; note?: string }) => (
    <li className="group flex items-center gap-2">
      <button onClick={() => onSelect(p.id)} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-sand-100">
        <Avatar name={fullName(p)} photo={p.photo} gender={p.gender} size={30} muted={!p.isLiving} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{fullName(p)}</span>
          {(note || lifespan(p)) && <span className="block truncate text-xs text-ink-mute">{note || lifespan(p)}</span>}
        </span>
      </button>
      {canEdit && relId && (
        <button onClick={() => void unlink(relId)} className="rounded-md p-1.5 text-ink-mute opacity-0 hover:bg-clay-50 hover:text-clay-600 focus:opacity-100 group-hover:opacity-100" aria-label={`Remove link to ${fullName(p)}`} title="Remove this link (keeps the person)">
          <X size={14} />
        </button>
      )}
    </li>
  );
  const Section = ({ title, children, count }: { title: string; children: React.ReactNode; count: number }) =>
    count ? (
      <div>
        <h4 className="mb-1 px-2 font-sans text-[11px] font-semibold uppercase tracking-wider text-ink-mute">{title}</h4>
        <ul className="space-y-0.5">{children}</ul>
      </div>
    ) : null;

  return (
    <aside className="animate-pop absolute inset-y-0 right-0 z-20 flex w-full max-w-[380px] flex-col border-l border-sand-200 bg-white shadow-pop" aria-label={`Details for ${name}`}>
      <div className="flex items-start gap-4 border-b border-sand-200 p-5">
        <Avatar name={name} photo={person.photo} gender={person.gender} size={64} muted={!person.isLiving} />
        <div className="min-w-0 flex-1 pt-1">
          <h3 className="truncate text-xl font-semibold leading-tight">{name}</h3>
          <p className="mt-0.5 text-sm text-ink-mute">{dates || (person.isLiving ? 'Living' : 'Deceased')}</p>
        </div>
        <button onClick={onClose} className="rounded-lg p-1.5 text-ink-mute hover:bg-sand-100 hover:text-ink" aria-label="Close details">
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        {canEdit && (
          <div>
            <h4 className="mb-2 font-sans text-[11px] font-semibold uppercase tracking-wider text-ink-mute">Add a relative</h4>
            <div className="grid grid-cols-4 gap-2">
              {add.map((a) => (
                <button
                  key={a.kind}
                  disabled={!!a.off}
                  title={a.off || `Add a ${a.label.toLowerCase()} of ${person.firstName}`}
                  onClick={() => onAddRelative(a.kind)}
                  className="flex flex-col items-center gap-1.5 rounded-xl border border-sand-200 px-1 py-3 text-xs font-medium text-ink-soft transition-colors hover:border-forest-400 hover:bg-forest-50 hover:text-forest-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-sand-200 disabled:hover:bg-white disabled:hover:text-ink-soft"
                >
                  <a.icon size={18} />
                  {a.label}
                </button>
              ))}
            </div>
            <button onClick={() => setLinking((l) => !l)} className="mt-2.5 flex items-center gap-1.5 text-xs font-medium text-forest-600 hover:text-forest-700" aria-expanded={linking}>
              <Link2 size={13} /> Connect to someone already in the tree
            </button>
            {linking && <LinkExisting treeId={treeId} person={person} people={people} kin={kin} onDone={async () => { setLinking(false); await onChanged(); }} />}
          </div>
        )}

        <Section title="Parents" count={kin.parents.length}>{kin.parents.map((k) => <Row key={k.person.id} p={k.person} relId={k.relId} />)}</Section>
        <Section title="Partners" count={kin.partners.length}>{kin.partners.map((k) => <Row key={k.person.id} p={k.person} relId={k.relId} note={k.relId ? undefined : 'Co-parent'} />)}</Section>
        <Section title="Children" count={kin.children.length}>{kin.children.map((k) => <Row key={k.person.id} p={k.person} relId={k.relId} />)}</Section>
        <Section title="Siblings" count={kin.siblings.length}>{kin.siblings.map((p) => <Row key={p.id} p={p} />)}</Section>

        {(person.birthPlace || person.occupation || person.birthDate || person.deathDate || person.notes) && (
          <dl className="space-y-2.5 rounded-xl bg-sand-100 p-4 text-sm">
            {person.birthDate && <Fact k="Born" v={person.birthDate} />}
            {person.deathDate && <Fact k="Died" v={person.deathDate} />}
            {person.birthPlace && <Fact k="Birthplace" v={person.birthPlace} />}
            {person.occupation && <Fact k="Occupation" v={person.occupation} />}
            {person.notes && (
              <div>
                <dt className="text-xs text-ink-mute">Notes</dt>
                <dd className="mt-0.5 whitespace-pre-wrap text-ink-soft">{person.notes}</dd>
              </div>
            )}
          </dl>
        )}
      </div>

      {canEdit && (
        <div className="flex items-center justify-between gap-2 border-t border-sand-200 p-4">
          {confirmDelete ? (
            <>
              <span className="text-sm text-ink-soft">Remove {person.firstName} and their links?</span>
              <span className="flex gap-2">
                <button className="btn-ghost !px-3 !py-1.5" onClick={() => setConfirmDelete(false)}>Keep</button>
                <button className="btn-danger !px-3 !py-1.5" onClick={() => void remove()}>Remove</button>
              </span>
            </>
          ) : (
            <>
              <button className="btn-ghost !text-clay-600 hover:!bg-clay-50" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={15} /> Delete
              </button>
              <button className="btn-secondary" onClick={onEdit}>
                <Pencil size={15} /> Edit details
              </button>
            </>
          )}
        </div>
      )}
    </aside>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-xs text-ink-mute">{k}</dt>
      <dd className="text-right text-ink-soft">{v}</dd>
    </div>
  );
}

function LinkExisting({ treeId, person, people, kin, onDone }: { treeId: string; person: Person; people: Person[]; kin: ReturnType<typeof kinOf>; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [as, setAs] = useState<'parent' | 'partner' | 'child'>('parent');
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const taken = new Set([person.id, ...kin.parents.map((k) => k.person.id), ...kin.children.map((k) => k.person.id), ...kin.partners.filter((k) => k.relId).map((k) => k.person.id)]);
  const options = people.filter((p) => !taken.has(p.id)).sort((a, b) => fullName(a).localeCompare(fullName(b)));

  const save = async () => {
    if (!other) return;
    setBusy(true);
    try {
      const body = as === 'partner' ? { type: 'spouse', person1Id: person.id, person2Id: other } : as === 'parent' ? { type: 'parent_child', person1Id: other, person2Id: person.id } : { type: 'parent_child', person1Id: person.id, person2Id: other };
      await api('POST', `/trees/${treeId}/relationships`, body);
      toast('Connected');
      await onDone();
    } catch (e) {
      toast(errorText(e), 'error');
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 space-y-2 rounded-xl border border-sand-200 bg-sand-100 p-3">
      <div className="flex gap-2">
        <select className="input" value={other} onChange={(e) => setOther(e.target.value)} aria-label="Person to connect">
          <option value="">Choose a person…</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>{fullName(p)}{lifespan(p) ? ` (${lifespan(p)})` : ''}</option>
          ))}
        </select>
      </div>
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-xs text-ink-soft">is {person.firstName}'s</span>
        <select className="input !py-1.5" value={as} onChange={(e) => setAs(e.target.value as typeof as)} aria-label="Relationship">
          <option value="parent">parent</option>
          <option value="partner">partner</option>
          <option value="child">child</option>
        </select>
        <button className="btn-primary !py-1.5" disabled={!other || busy} onClick={() => void save()}>Connect</button>
      </div>
    </div>
  );
}
