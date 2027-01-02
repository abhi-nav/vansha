import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { fullName, type Person, type Relationship } from '../types';
import { Avatar } from './ui';

interface Props {
  people: Person[];
  relationships: Relationship[];
  selectedId: string | null;
  highlightIds: Set<string>;
  onSelect: (id: string) => void;
}
interface Row {
  p: Person;
  name: string;
  parents: string;
  partners: string;
  children: number;
  linked: boolean;
}
type Key = 'name' | 'born' | 'parents' | 'partners' | 'children';
type Show = 'all' | 'living' | 'deceased' | 'unlinked' | 'undated';

/** Everyone in a sortable table, handy for finding gaps. */
export function ListView({ people, relationships, selectedId, highlightIds, onSelect }: Props) {
  const [sort, setSort] = useState<{ key: Key; up: boolean }>({ key: 'name', up: true });
  const [show, setShow] = useState<Show>('all');
  const box = useRef<HTMLDivElement>(null);

  const rows = useMemo<Row[]>(() => {
    const byId = new Map(people.map((p) => [p.id, p]));
    const add = (m: Map<string, string[]>, k: string, v: string) => m.set(k, [...(m.get(k) ?? []), v]);
    const parents = new Map<string, string[]>();
    const partners = new Map<string, string[]>();
    const kids = new Map<string, number>();
    const linked = new Set<string>();
    for (const r of relationships) {
      const a = byId.get(r.person1Id);
      const b = byId.get(r.person2Id);
      if (!a || !b) continue;
      linked.add(a.id).add(b.id);
      if (r.type === 'parent_child') {
        add(parents, b.id, fullName(a));
        kids.set(a.id, (kids.get(a.id) ?? 0) + 1);
      } else {
        add(partners, a.id, fullName(b));
        add(partners, b.id, fullName(a));
      }
    }
    return people.map((p) => ({ p, name: fullName(p), parents: (parents.get(p.id) ?? []).join(', '), partners: (partners.get(p.id) ?? []).join(', '), children: kids.get(p.id) ?? 0, linked: linked.has(p.id) }));
  }, [people, relationships]);

  const keep: Record<Show, (r: Row) => boolean> = {
    all: () => true,
    living: (r) => r.p.isLiving,
    deceased: (r) => !r.p.isLiving,
    unlinked: (r) => !r.linked,
    undated: (r) => !r.p.birthDate,
  };
  const labels: Record<Show, string> = { all: 'Everyone', living: 'Living', deceased: 'Deceased', unlinked: 'Not connected', undated: 'No birth date' };

  const shown = useMemo(() => {
    const val = (r: Row) => (sort.key === 'born' ? (r.p.birthDate.match(/\d{4}/)?.[0] ?? '') : sort.key === 'children' ? r.children : r[sort.key]);
    return rows.filter(keep[show]).sort((a, b) => {
      const x = val(a);
      const y = val(b);
      // blanks go last whichever way the column is sorted
      if (x === '' || y === '') return x === y ? a.name.localeCompare(b.name) : x === '' ? 1 : -1;
      const c = typeof x === 'number' ? x - (y as number) : x.localeCompare(y as string);
      return (sort.up ? c : -c) || a.name.localeCompare(b.name);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, show, sort]);

  useEffect(() => {
    if (selectedId) box.current?.querySelector(`[data-row="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  const head = (key: Key, label: string, cls = '') => (
    <th scope="col" className={`px-3 py-2.5 font-medium ${cls}`} aria-sort={sort.key === key ? (sort.up ? 'ascending' : 'descending') : 'none'}>
      <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSort((s) => ({ key, up: s.key === key ? !s.up : key !== 'children' }))}>
        {label}
        {sort.key === key && (sort.up ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
      </button>
    </th>
  );

  return (
    <div ref={box} className={`h-full overflow-auto bg-paper p-3 sm:p-6 ${selectedId ? 'max-sm:pb-[70vh] lg:pr-[400px]' : ''}`}>
      <div className="mx-auto max-w-5xl">
        <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Filter people">
          {(Object.keys(labels) as Show[]).map((k) => (
            <button key={k} aria-pressed={show === k} onClick={() => setShow(k)} className={`rounded-full border px-3 py-1 text-xs font-medium ${show === k ? 'border-forest-500 bg-forest-500 text-white' : 'border-sand-300 bg-white text-ink-soft hover:bg-sand-100'}`}>
              {labels[k]} <span className="tabular-nums opacity-70">{rows.filter(keep[k]).length}</span>
            </button>
          ))}
        </div>
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-sand-200 text-xs text-ink-mute">
              <tr>
                {head('name', 'Name')}
                {head('born', 'Born')}
                {head('parents', 'Parents', 'hidden md:table-cell')}
                {head('partners', 'Partner', 'hidden md:table-cell')}
                {head('children', 'Children')}
              </tr>
            </thead>
            <tbody className="divide-y divide-sand-200">
              {shown.map((r) => (
                <tr key={r.p.id} data-row={r.p.id} onClick={() => onSelect(r.p.id)} className={`cursor-pointer ${r.p.id === selectedId ? 'bg-forest-50' : highlightIds.has(r.p.id) ? 'bg-clay-50' : 'hover:bg-sand-100/60'}`}>
                  <td className="px-3 py-2">
                    <button className="flex items-center gap-2.5 text-left" aria-pressed={r.p.id === selectedId}>
                      <Avatar name={r.name} photo={r.p.photo} gender={r.p.gender} size={32} muted={!r.p.isLiving} />
                      <span>
                        <span className="block font-medium leading-tight">{r.name}</span>
                        {(!r.p.isLiving || !r.linked) && <span className="block text-xs text-ink-mute">{[!r.p.isLiving && 'Deceased', !r.linked && 'Not connected'].filter(Boolean).join(', ')}</span>}
                      </span>
                    </button>
                  </td>
                  <td className="px-3 py-2 text-ink-soft">{r.p.birthDate || <span className="text-ink-mute">–</span>}</td>
                  <td className="hidden px-3 py-2 text-ink-soft md:table-cell">{r.parents || <span className="text-ink-mute">–</span>}</td>
                  <td className="hidden px-3 py-2 text-ink-soft md:table-cell">{r.partners || <span className="text-ink-mute">–</span>}</td>
                  <td className="px-3 py-2 tabular-nums text-ink-soft">{r.children || <span className="text-ink-mute">–</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p className="px-4 py-8 text-center text-sm text-ink-mute">No one matches this filter.</p>}
        </div>
      </div>
    </div>
  );
}
