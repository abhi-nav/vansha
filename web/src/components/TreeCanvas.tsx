import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { layoutTree, type TreeLayout } from '../lib/layout';
import { layoutCircle, layoutSideways } from '../lib/views';
import { fullName, lifespan, type Person, type Relationship } from '../types';
import { Avatar } from './ui';

export interface CanvasHandle {
  /** `upper` puts the card near the top (for when a sheet covers the lower part); `keepZoom` leaves the zoom as it is */
  centerOn: (id: string, opts?: { upper?: boolean; keepZoom?: boolean }) => void;
  fit: () => void;
}
export type CanvasMode = 'tree' | 'sideways' | 'circle';
const LAYOUTS = { tree: layoutTree, sideways: layoutSideways, circle: layoutCircle };

interface Props {
  /** remount (change the key) when this changes */
  mode: CanvasMode;
  people: Person[];
  relationships: Relationship[];
  selectedId: string | null;
  highlightIds?: Set<string>;
  onSelect: (id: string | null) => void;
}
interface View {
  x: number;
  y: number;
  k: number;
}
const MIN_K = 0.1;
const MAX_K = 1.8;
const PAD = 60;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export const TreeCanvas = forwardRef<CanvasHandle, Props>(function TreeCanvas({ mode, people, relationships, selectedId, highlightIds, onSelect }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: PAD, y: PAD, k: 1 });
  const [animate, setAnimate] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const didInit = useRef(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // the selected person's direct line: ancestors, descendants, partners. Everyone else is dimmed.
  const lineage = useMemo(() => {
    if (!selectedId) return null;
    const up = new Map<string, string[]>();
    const down = new Map<string, string[]>();
    const set = new Set<string>([selectedId]);
    for (const r of relationships) {
      if (r.type === 'parent_child') {
        up.set(r.person2Id, [...(up.get(r.person2Id) ?? []), r.person1Id]);
        down.set(r.person1Id, [...(down.get(r.person1Id) ?? []), r.person2Id]);
      } else if (r.person1Id === selectedId) set.add(r.person2Id);
      else if (r.person2Id === selectedId) set.add(r.person1Id);
    }
    const walk = (start: string, m: Map<string, string[]>) => {
      const stack = [start];
      const seen = new Set<string>();
      while (stack.length) {
        const cur = stack.pop()!;
        if (seen.has(cur)) continue;
        seen.add(cur);
        set.add(cur);
        stack.push(...(m.get(cur) ?? []));
      }
    };
    walk(selectedId, up);
    walk(selectedId, down);
    return set;
  }, [selectedId, relationships]);

  // layout depends only on ids and links, so typing in a form does not reshuffle the tree
  const shapeKey = useMemo(() => people.map((p) => p.id).join(',') + '#' + relationships.map((r) => `${r.type[0]}${r.person1Id}>${r.person2Id}`).join(','), [people, relationships]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => LAYOUTS[mode](people, relationships), [shapeKey, mode]);

  const glide = useCallback((next: View | ((v: View) => View)) => {
    setAnimate(true);
    setView(next);
    window.setTimeout(() => setAnimate(false), 320);
  }, []);

  const fitView = useCallback(
    (minK: number): View => {
      const el = box.current;
      if (!el || !layout.width) return { x: PAD, y: PAD, k: 1 };
      const { clientWidth: cw, clientHeight: ch } = el;
      const k = clamp(Math.min((cw - PAD * 2) / layout.width, (ch - PAD * 2) / layout.height, 1), minK, 1);
      const fitsTall = layout.height * k <= ch - PAD * 2;
      return { k, x: (cw - layout.width * k) / 2, y: fitsTall ? (ch - layout.height * k) / 2 : PAD };
    },
    [layout],
  );

  useEffect(() => {
    if (didInit.current || !people.length) return;
    didInit.current = true;
    // open readable rather than tiny: a tree too big for the screen starts at its oldest generation
    const fit = fitView(0.6);
    const el = box.current;
    const root = layout.forest[0] && layout.pos.get(layout.forest[0].focus);
    if (el && root) {
      const cx = el.clientWidth / 2 - (root.x + layout.cardW / 2) * fit.k;
      const cy = el.clientHeight / 2 - (root.y + layout.cardH / 2) * fit.k;
      if (layout.width * fit.k > el.clientWidth - PAD * 2) fit.x = mode === 'sideways' ? PAD : cx;
      if (layout.height * fit.k > el.clientHeight - PAD * 2) fit.y = mode === 'tree' ? PAD : cy;
    }
    setView(fit);
  }, [people.length, fitView, layout, mode]);

  useImperativeHandle(
    ref,
    () => ({
      fit: () => glide(fitView(MIN_K)),
      centerOn: (id, opts) => {
        const p = layout.pos.get(id);
        const el = box.current;
        if (!p || !el) return;
        glide((v) => {
          const k = opts?.keepZoom ? v.k : Math.max(v.k, 0.85);
          return { k, x: el.clientWidth / 2 - (p.x + layout.cardW / 2) * k, y: el.clientHeight * (opts?.upper ? 0.16 : 0.5) - (p.y + layout.cardH / 2) * k };
        });
      },
    }),
    [layout, fitView, glide],
  );

  const zoomAt = useCallback((px: number, py: number, factor: number) => {
    setView((v) => {
      const k = clamp(v.k * factor, MIN_K, MAX_K);
      const f = k / v.k;
      return { k, x: px - (px - v.x) * f, y: py - (py - v.y) * f };
    });
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // drag to pan, pinch to zoom, tap to select
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ moved: false, downId: null as string | null, pinch: 0 });

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-nopan]')) return;
    box.current?.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) {
      gesture.current = { moved: false, downId: (e.target as HTMLElement).closest<HTMLElement>('[data-pid]')?.dataset.pid ?? null, pinch: 0 };
    } else {
      gesture.current.moved = true;
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (pointers.current.size === 1) {
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      if (!gesture.current.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      gesture.current.moved = true;
      pointers.current.set(e.pointerId, cur);
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    } else {
      pointers.current.set(e.pointerId, cur);
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const rect = box.current!.getBoundingClientRect();
      if (gesture.current.pinch) zoomAt((a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top, dist / gesture.current.pinch);
      gesture.current.pinch = dist;
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return;
    gesture.current.pinch = 0;
    if (pointers.current.size === 0 && !gesture.current.moved && e.type === 'pointerup') onSelect(gesture.current.downId);
  };

  const zoomButton = (factor: number) => {
    const el = box.current;
    if (!el) return;
    setAnimate(true);
    zoomAt(el.clientWidth / 2, el.clientHeight / 2, factor);
    window.setTimeout(() => setAnimate(false), 200);
  };

  return (
    <div
      ref={box}
      className="canvas-grid relative h-full w-full touch-none select-none overflow-hidden"
      style={{ cursor: pointers.current.size ? 'grabbing' : 'grab' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{ width: layout.width, height: layout.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transition: animate ? 'transform .28s ease' : undefined, willChange: 'transform' }}
      >
        <svg width={layout.width} height={layout.height} className="pointer-events-none absolute left-0 top-0 overflow-visible" aria-hidden>
          {layout.links.map((l, i) => {
            const hot = !!lineage && lineage.has(l.b) && (lineage.has(l.a) || (!!l.a2 && lineage.has(l.a2)));
            const faded = !!lineage && !hot;
            const common = { fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, opacity: faded ? 0.35 : 1 };
            if (l.kind === 'partner') return <path key={i} d={l.d} {...common} stroke={hot ? '#BE5F37' : '#D9906D'} strokeWidth={hot ? 3 : 2} />;
            if (l.kind === 'cross') return <path key={i} d={l.d} {...common} stroke={hot ? '#236650' : '#9AA89F'} strokeWidth={hot ? 2.2 : 1.5} strokeDasharray="5 5" />;
            return <path key={i} d={l.d} {...common} stroke={hot ? '#236650' : '#C2B59D'} strokeWidth={hot ? 2.4 : 1.6} />;
          })}
          {layout.unions.map((u, i) => {
            const hot = !!lineage && lineage.has(u.a) && lineage.has(u.b);
            return <circle key={i} cx={u.x} cy={u.y} r={4.5} fill="#fff" stroke={hot ? '#BE5F37' : '#D9906D'} strokeWidth={2} opacity={lineage && !hot ? 0.4 : 1} />;
          })}
        </svg>

        {layout.looseBlock && (
          <div className="absolute whitespace-nowrap text-xs font-medium uppercase tracking-wider text-ink-mute" style={{ left: layout.looseBlock.x, top: layout.looseBlock.y - 30 }}>
            Not connected yet · {layout.looseBlock.count}
          </div>
        )}

        {people.map((p) => {
          const at = layout.pos.get(p.id);
          if (!at) return null;
          const selected = p.id === selectedId;
          const marked = highlightIds?.has(p.id);
          const dim = !!lineage && !lineage.has(p.id);
          const dates = lifespan(p);
          const accent = p.gender === 'male' ? 'bg-sky-500' : p.gender === 'female' ? 'bg-clay-400' : p.gender === 'other' ? 'bg-forest-400' : 'bg-sand-300';
          const bubble = mode === 'circle';
          return (
            <button
              key={p.id}
              data-pid={p.id}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(p.id);
                }
              }}
              aria-pressed={selected}
              aria-label={`${fullName(p)}${dates ? `, ${dates}` : ''}`}
              className={`group absolute flex cursor-pointer items-center overflow-hidden rounded-2xl border bg-white transition-[box-shadow,opacity,transform] duration-200 hover:-translate-y-0.5 hover:shadow-pop ${bubble ? 'flex-col justify-center gap-1 px-1.5 text-center' : 'gap-2.5 pl-3.5 pr-2.5 text-left'} ${
                selected ? 'border-forest-500 shadow-pop ring-[3px] ring-forest-100' : marked ? 'border-clay-400 shadow-card ring-[3px] ring-clay-100' : 'border-sand-200 shadow-card'
              } ${dim ? 'opacity-40 hover:opacity-100' : ''}`}
              style={{ left: at.x, top: at.y, width: layout.cardW, height: layout.cardH }}
            >
              <span className={`absolute left-0 ${bubble ? 'inset-x-0 top-0 h-1' : 'inset-y-0 w-1'} ${accent} ${p.isLiving ? '' : 'opacity-40'}`} aria-hidden />
              <Avatar name={fullName(p)} photo={p.photo} gender={p.gender} size={bubble ? 38 : 44} muted={!p.isLiving} />
              <span className={bubble ? 'w-full min-w-0' : 'min-w-0 flex-1'}>
                <span className={`block truncate ${bubble ? 'text-[12px]' : 'text-[13.5px]'} font-semibold leading-tight ${p.isLiving ? 'text-ink' : 'text-ink-soft'}`}>{p.firstName}</span>
                {p.lastName && <span className={`block truncate leading-tight text-ink-soft ${bubble ? 'text-[10.5px]' : 'text-[12px]'}`}>{p.lastName}</span>}
                {dates && !bubble && <span className="mt-0.5 block truncate text-[11px] leading-tight text-ink-mute">{dates}</span>}
              </span>
            </button>
          );
        })}
      </div>

      <MiniMap layout={layout} view={view} size={size} selectedId={selectedId} onJump={(x, y) => glide((v) => ({ ...v, x: size.w / 2 - x * v.k, y: size.h / 2 - y * v.k }))} />

      <div data-nopan className="absolute bottom-3 left-3 flex cursor-default sm:bottom-4 sm:left-4 items-center gap-0.5 rounded-xl border border-sand-200 bg-white p-1 shadow-card">
        <button className="rounded-lg p-2 text-ink-soft hover:bg-sand-100" onClick={() => zoomButton(1 / 1.3)} aria-label="Zoom out">
          <Minus size={16} />
        </button>
        <span className="w-11 text-center text-xs tabular-nums text-ink-mute">{Math.round(view.k * 100)}%</span>
        <button className="rounded-lg p-2 text-ink-soft hover:bg-sand-100" onClick={() => zoomButton(1.3)} aria-label="Zoom in">
          <Plus size={16} />
        </button>
        <span className="mx-1 h-5 w-px bg-sand-200" />
        <button className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-ink-soft hover:bg-sand-100" onClick={() => glide(fitView(MIN_K))}>
          <Maximize2 size={14} /> Fit all
        </button>
      </div>
    </div>
  );
});

/** A small overview of the whole tree with the visible area outlined. Click to jump. */
function MiniMap({ layout, view, size, selectedId, onJump }: { layout: TreeLayout; view: View; size: { w: number; h: number }; selectedId: string | null; onJump: (x: number, y: number) => void }) {
  const W = 190;
  const H = 110;
  // only worth showing when the tree does not fit on screen
  if (!layout.width || !size.w || (layout.width * view.k <= size.w && layout.height * view.k <= size.h)) return null;
  const s = Math.min(W / layout.width, H / layout.height);
  const ox = (W - layout.width * s) / 2;
  const oy = (H - layout.height * s) / 2;
  const clampN = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  const vx = clampN(-view.x / view.k, 0, layout.width);
  const vy = clampN(-view.y / view.k, 0, layout.height);
  const vw = clampN((size.w - view.x) / view.k, 0, layout.width) - vx;
  const vh = clampN((size.h - view.y) / view.k, 0, layout.height) - vy;
  return (
    <div
      data-nopan
      className="absolute bottom-4 right-4 hidden cursor-pointer rounded-xl border border-sand-200 bg-white/95 p-1.5 shadow-card md:block"
      title="Overview — click to jump"
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        onJump((e.clientX - rect.left - 6 - ox) / s, (e.clientY - rect.top - 6 - oy) / s);
      }}
    >
      <svg width={W} height={H} aria-hidden>
        {[...layout.pos.entries()].map(([id, p]) => (
          <rect key={id} x={ox + p.x * s} y={oy + p.y * s} width={Math.max(2, layout.cardW * s)} height={Math.max(1.5, layout.cardH * s)} rx={1} fill={id === selectedId ? '#236650' : '#C2B59D'} />
        ))}
        <rect x={ox + vx * s} y={oy + vy * s} width={Math.max(4, vw * s)} height={Math.max(4, vh * s)} rx={2} fill="rgba(35,102,80,.08)" stroke="#236650" strokeWidth={1.2} />
      </svg>
    </div>
  );
}
