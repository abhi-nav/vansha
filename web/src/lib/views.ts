import { layoutTree, type FamilyNode, type LPerson, type LRel, type LinkPath, type TreeLayout } from './layout.ts';

/** The tree turned on its side: oldest generation on the left, brothers and sisters stacked. */
export function layoutSideways(people: LPerson[], rels: LRel[]): TreeLayout {
  const cardW = 172;
  const cardH = 68;
  const t = layoutTree(people, rels, { cardW: cardH, cardH: cardW, hGap: 14, partnerGap: 18, vGap: 76 });
  return {
    ...t,
    cardW,
    cardH,
    width: t.height,
    height: t.width,
    pos: new Map([...t.pos].map(([id, p]) => [id, { x: p.y, y: p.x }])),
    links: t.links.map((l) => ({ ...l, d: flip(l.d) })),
    unions: t.unions.map((u) => ({ ...u, x: u.y, y: u.x })),
    looseBlock: t.looseBlock && { ...t.looseBlock, x: t.looseBlock.y, y: t.looseBlock.x },
  };
}

/** Swap x and y in a path made of absolute M, L, H, V, Q and C commands. */
function flip(d: string): string {
  return d.replace(/([MLHVQC])([^MLHVQC]*)/g, (_m, cmd: string, args: string) => {
    if (cmd === 'H') return 'V' + args;
    if (cmd === 'V') return 'H' + args;
    const n = args.trim().split(/[\s,]+/);
    for (let i = 0; i + 1 < n.length; i += 2) [n[i], n[i + 1]] = [n[i + 1], n[i]];
    return cmd + n.join(' ');
  });
}

const BUBBLE_W = 96;
const BUBBLE_H = 92;
/** centres this far apart can never overlap, whatever the angle between them */
const SPACING = Math.ceil(Math.hypot(BUBBLE_W, BUBBLE_H)) + 4;
const RING_GAP = SPACING + 26;

/** Oldest couple in the middle, each generation on a ring around them. */
export function layoutCircle(people: LPerson[], rels: LRel[]): TreeLayout {
  const base = layoutTree(people, rels);
  const roots = base.forest;
  // a single family sits in the centre; several unrelated ones share the first ring
  const centred = roots.length === 1;
  const firstRing = centred ? 0 : 1;

  // Share of the circle each family needs. Inner rings are shorter, so a place there costs more.
  const weight = new Map<FamilyNode, number>();
  const weigh = (n: FamilyNode, ring: number): number => {
    const w = Math.max(n.group.length / Math.max(ring, 1), n.children.reduce((s, c) => s + weigh(c.sub, ring + 1), 0));
    weight.set(n, w);
    return w;
  };
  const total = roots.reduce((s, r) => s + weigh(r, firstRing), 0) || 1;

  const rings: { node: FamilyNode; angle: number }[][] = [];
  const spread = (n: FamilyNode, from: number, to: number, ring: number) => {
    (rings[ring] ??= []).push({ node: n, angle: (from + to) / 2 });
    const unit = (to - from) / weight.get(n)!;
    let at = (from + to) / 2 - (n.children.reduce((s, c) => s + weight.get(c.sub)!, 0) * unit) / 2;
    for (const c of n.children) {
      const w = weight.get(c.sub)! * unit;
      spread(c.sub, at, at + w, ring + 1);
      at += w;
    }
  };
  let start = -Math.PI / 2;
  for (const r of roots) {
    const w = (weight.get(r)! / total) * Math.PI * 2;
    spread(r, start, start + w, firstRing);
    start += w;
  }

  // each ring is just large enough to keep neighbouring families apart, with partners side by side
  const radius: number[] = [0];
  const middle = centred ? roots[0].group.length : 0;
  const polar = new Map<string, { ring: number; angle: number }>();
  if (centred) roots[0].group.forEach((id) => polar.set(id, { ring: 0, angle: 0 }));
  for (let i = 1; i < rings.length; i++) {
    const on = (rings[i] ?? []).sort((x, y) => x.angle - y.angle);
    let r = radius[i - 1] + RING_GAP + (i === 1 && middle > 1 ? ((middle - 1) * SPACING) / 2 : 0);
    on.forEach((f, j) => {
      const next = on[(j + 1) % on.length];
      const gap = on.length === 1 ? Math.PI * 2 : j + 1 < on.length ? next.angle - f.angle : next.angle + Math.PI * 2 - f.angle;
      // places between the two family centres: half of each group plus the step between them
      const steps = (f.node.group.length + next.node.group.length) / 2;
      r = Math.max(r, SPACING / (2 * Math.sin(Math.min(gap / steps, Math.PI) / 2)));
    });
    radius[i] = r;
    const step = 2 * Math.asin(Math.min(1, SPACING / (2 * r)));
    for (const f of on) f.node.group.forEach((id, k) => polar.set(id, { ring: i, angle: f.angle + (k - (f.node.group.length - 1) / 2) * step }));
  }

  const R = radius[radius.length - 1] ?? 0;
  const hw = Math.max(R + BUBBLE_W / 2, (middle * SPACING) / 2);
  const hh = R + BUBBLE_H / 2;
  const centre = new Map<string, { x: number; y: number }>();
  for (const [id, p] of polar) {
    if (centred && p.ring === 0) centre.set(id, { x: hw + (roots[0].group.indexOf(id) - (middle - 1) / 2) * SPACING, y: hh });
    else centre.set(id, { x: hw + Math.cos(p.angle) * radius[p.ring], y: hh + Math.sin(p.angle) * radius[p.ring] });
  }

  const n1 = (n: number) => Math.round(n * 10) / 10;
  const links: LinkPath[] = [];
  const unions: TreeLayout['unions'] = [];
  const seen = new Set<string>();
  for (const l of base.links) {
    const pa = centre.get(l.a);
    const pb = centre.get(l.b);
    if (!pa || !pb) continue;
    if (l.kind === 'child') {
      const p2 = l.a2 ? centre.get(l.a2) : undefined;
      const from = p2 ? { x: (pa.x + p2.x) / 2, y: (pa.y + p2.y) / 2 } : pa;
      if (p2 && !seen.has(`${l.a}|${l.a2}`)) {
        seen.add(`${l.a}|${l.a2}`);
        unions.push({ ...from, a: l.a, b: l.a2! });
      }
      // leave the parent heading outwards, arrive at the child heading outwards
      const out = polar.get(l.b)!;
      const prev = polar.get(l.a)!;
      const m = (radius[prev.ring] + radius[out.ring]) / 2;
      const at = (angle: number) => `${n1(hw + Math.cos(angle) * m)} ${n1(hh + Math.sin(angle) * m)}`;
      const start = prev.ring === 0 ? out.angle : Math.atan2(from.y - hh, from.x - hw);
      links.push({ ...l, d: `M${n1(from.x)} ${n1(from.y)}C${at(start)} ${at(out.angle)} ${n1(pb.x)} ${n1(pb.y)}` });
    } else if (l.kind === 'partner') {
      links.push({ ...l, d: `M${n1(pa.x)} ${n1(pa.y)}L${n1(pb.x)} ${n1(pb.y)}` });
    } else {
      const q = { x: (pa.x + pb.x) / 2 + (hw - (pa.x + pb.x) / 2) * 0.35, y: (pa.y + pb.y) / 2 + (hh - (pa.y + pb.y) / 2) * 0.35 };
      links.push({ ...l, d: `M${n1(pa.x)} ${n1(pa.y)}Q${n1(q.x)} ${n1(q.y)} ${n1(pb.x)} ${n1(pb.y)}` });
    }
  }

  const pos = new Map([...centre].map(([id, c]) => [id, { x: c.x - BUBBLE_W / 2, y: c.y - BUBBLE_H / 2 }]));
  let width = centre.size ? hw * 2 : 0;
  let height = centre.size ? hh * 2 : 0;
  let looseBlock: TreeLayout['looseBlock'] = null;
  const loose = people.filter((p) => !centre.has(p.id));
  if (loose.length) {
    const step = BUBBLE_W + 18;
    const perRow = Math.max(1, Math.min(loose.length, Math.max(6, Math.floor(width / step))));
    const top = centre.size ? height + 90 : 0;
    const rowW = perRow * step - 18;
    const left = Math.max(0, (width - rowW) / 2);
    loose.forEach((p, i) => pos.set(p.id, { x: left + (i % perRow) * step, y: top + Math.floor(i / perRow) * (BUBBLE_H + 16) }));
    looseBlock = { x: left, y: top, count: loose.length };
    width = Math.max(width, rowW);
    height = top + Math.ceil(loose.length / perRow) * (BUBBLE_H + 16) - 16;
  }
  return { pos, links, unions, width, height, cardW: BUBBLE_W, cardH: BUBBLE_H, looseBlock, forest: roots };
}
