import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { layoutTree, type FamilyNode } from '../lib/layout';
import { fullName, lifespan, type Person, type Relationship } from '../types';
import { Avatar } from './ui';

interface Props {
  people: Person[];
  relationships: Relationship[];
  selectedId: string | null;
  highlightIds: Set<string>;
  onSelect: (id: string) => void;
}

const countBelow = (n: FamilyNode): number => n.children.reduce((s, c) => s + 1 + countBelow(c.sub), 0);

/** The family as an indented, foldable list. */
export function OutlineView({ people, relationships, selectedId, highlightIds, onSelect }: Props) {
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const forest = useMemo(() => layoutTree(people, relationships).forest, [people, relationships]);
  const parentOf = useMemo(() => {
    const m = new Map<string, string>();
    const walk = (n: FamilyNode, above: string[]) => {
      for (const id of n.group) m.set(id, above.join('/'));
      for (const c of n.children) walk(c.sub, [...above, n.focus]);
    };
    forest.forEach((n) => walk(n, []));
    return m;
  }, [forest]);
  const loose = people.filter((p) => !parentOf.has(p.id));
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const box = useRef<HTMLDivElement>(null);

  // unfold down to whoever is selected, then bring them into view
  useEffect(() => {
    if (!selectedId) return;
    const above = (parentOf.get(selectedId) ?? '').split('/').filter(Boolean);
    setClosed((c) => (above.some((id) => c.has(id)) ? new Set([...c].filter((id) => !above.includes(id))) : c));
    requestAnimationFrame(() => box.current?.querySelector(`[data-row="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [selectedId, parentOf]);

  const toggle = (id: string) =>
    setClosed((c) => {
      const n = new Set(c);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const foldable: string[] = [];
  const collect = (n: FamilyNode) => {
    if (n.children.length) foldable.push(n.focus);
    n.children.forEach((c) => collect(c.sub));
  };
  forest.forEach(collect);

  const chip = (id: string) => {
    const p = byId.get(id);
    if (!p) return null;
    const dates = lifespan(p);
    return (
      <button
        key={id}
        data-row={id}
        onClick={() => onSelect(id)}
        aria-pressed={id === selectedId}
        className={`flex min-w-0 items-center gap-2 rounded-lg py-1 pl-1 pr-2.5 text-left hover:bg-sand-100 ${id === selectedId ? 'bg-forest-50 ring-1 ring-forest-400' : highlightIds.has(id) ? 'bg-clay-50 ring-1 ring-clay-400' : ''}`}
      >
        <Avatar name={fullName(p)} photo={p.photo} gender={p.gender} size={28} muted={!p.isLiving} />
        <span className="truncate text-sm font-medium">{fullName(p)}</span>
        {dates && <span className="shrink-0 text-xs text-ink-mute">{dates}</span>}
      </button>
    );
  };

  const branch = (n: FamilyNode) => {
    const open = !closed.has(n.focus);
    const below = countBelow(n);
    const names = n.group.map((id) => (byId.get(id) ? fullName(byId.get(id)!) : '')).join(' and ');
    return (
      <li key={n.focus}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-1 py-0.5">
          {below > 0 ? (
            <button onClick={() => toggle(n.focus)} className="rounded p-1 text-ink-mute hover:bg-sand-100 hover:text-ink" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} the children of ${names}`}>
              <ChevronRight size={15} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
            </button>
          ) : (
            <span className="w-[23px]" />
          )}
          {n.group.map((id, i) => (
            <span key={id} className="flex min-w-0 items-center gap-1">
              {i > 0 && <span className="text-xs text-clay-500">with</span>}
              {chip(id)}
            </span>
          ))}
          {!open && <span className="text-xs text-ink-mute">{below} below</span>}
        </div>
        {open && n.children.length > 0 && <ul className="ml-[11px] border-l border-sand-300 pl-3 sm:pl-5">{n.children.map((c) => branch(c.sub))}</ul>}
      </li>
    );
  };

  return (
    <div ref={box} className={`h-full overflow-auto bg-paper p-3 sm:p-6 ${selectedId ? 'max-sm:pb-[70vh] lg:pr-[400px]' : ''}`}>
      <div className="mx-auto max-w-4xl">
        {foldable.length > 0 && (
          <div className="mb-3 flex gap-4 text-xs font-medium text-forest-600">
            <button className="hover:underline" onClick={() => setClosed(new Set())}>Open all</button>
            <button className="hover:underline" onClick={() => setClosed(new Set(foldable))}>Fold all</button>
          </div>
        )}
        <ul className="card space-y-1 p-3 sm:p-5">{forest.map(branch)}</ul>
        {loose.length > 0 && (
          <>
            <h2 className="mb-2 mt-6 font-sans text-sm font-semibold tracking-normal text-ink-soft">Not connected yet ({loose.length})</h2>
            <div className="card flex flex-wrap gap-1 p-3">{loose.map((p) => chip(p.id))}</div>
          </>
        )}
      </div>
    </div>
  );
}
