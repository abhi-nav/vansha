/**
 * Family tree layout.
 *
 * People are placed generation by generation. A person and their partners sit side by side as one
 * "group"; the children of that group are laid out underneath and the group is centred over them.
 * Anything that cannot be drawn as a plain parent-above-child connector (a partner who also has
 * parents elsewhere in the tree, for example) becomes a dashed "cross" link.
 */
export interface LPerson {
  id: string;
}
export interface LRel {
  type: 'parent_child' | 'spouse';
  person1Id: string;
  person2Id: string;
}
export interface LayoutOptions {
  cardW?: number;
  cardH?: number;
  hGap?: number;
  partnerGap?: number;
  vGap?: number;
}
export interface LinkPath {
  d: string;
  kind: 'child' | 'partner' | 'cross';
  a: string;
  b: string;
  /** second parent, when the connector starts from a couple */
  a2?: string;
}
export interface TreeLayout {
  pos: Map<string, { x: number; y: number }>;
  links: LinkPath[];
  width: number;
  height: number;
  cardW: number;
  cardH: number;
  /** top-left of the block of people with no links at all, if any */
  looseBlock: { x: number; y: number; count: number } | null;
  /** points on a couple's line where their children's connector starts */
  unions: { x: number; y: number; a: string; b: string }[];
  /** the same families as nested groups, for views that do not use coordinates */
  forest: FamilyNode[];
}

/** One person with their partners, and the families of their children. */
export interface FamilyNode {
  focus: string;
  group: string[];
  children: { sub: FamilyNode; anchors: string[] }[];
}

interface Sub {
  focus: string;
  group: string[];
  children: { sub: Sub; anchors: string[]; dx: number }[];
  /** x of the group, relative to this subtree's left edge */
  groupX: number;
  groupW: number;
  /** occupied [left, right] per generation below this one (index 0 = the group itself) */
  contour: { l: number; r: number }[];
  width: number;
}

/** Smallest shift that puts `next` to the right of `acc` at every generation they share. */
function fitRight(acc: { l: number; r: number }[], next: { l: number; r: number }[], gap: number) {
  let dx = 0;
  for (let d = 0; d < Math.min(acc.length, next.length); d++) dx = Math.max(dx, acc[d].r + gap - next[d].l);
  return dx;
}
function mergeContour(acc: { l: number; r: number }[], next: { l: number; r: number }[], dx: number) {
  next.forEach((c, d) => {
    if (acc[d]) acc[d] = { l: Math.min(acc[d].l, c.l + dx), r: Math.max(acc[d].r, c.r + dx) };
    else acc[d] = { l: c.l + dx, r: c.r + dx };
  });
}

export function layoutTree(people: LPerson[], rels: LRel[], opts: LayoutOptions = {}): TreeLayout {
  const cardW = opts.cardW ?? 172;
  const cardH = opts.cardH ?? 68;
  const hGap = opts.hGap ?? 22;
  const partnerGap = opts.partnerGap ?? 20;
  const vGap = opts.vGap ?? 84;
  const rowH = cardH + vGap;

  const ids = new Set(people.map((p) => p.id));
  const order = new Map(people.map((p, i) => [p.id, i]));
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  const partners = new Map<string, string[]>();
  const linked = new Set<string>();
  const push = (m: Map<string, string[]>, k: string, v: string) => {
    const a = m.get(k);
    if (!a) m.set(k, [v]);
    else if (!a.includes(v)) a.push(v);
  };
  const valid = rels.filter((r) => ids.has(r.person1Id) && ids.has(r.person2Id) && r.person1Id !== r.person2Id);
  for (const r of valid) {
    linked.add(r.person1Id);
    linked.add(r.person2Id);
    if (r.type === 'parent_child') {
      push(parents, r.person2Id, r.person1Id);
      push(children, r.person1Id, r.person2Id);
    }
  }
  for (const r of valid) {
    if (r.type === 'spouse') {
      push(partners, r.person1Id, r.person2Id);
      push(partners, r.person2Id, r.person1Id);
    }
  }
  // co-parents count as partners for layout even without an explicit spouse link
  for (const ps of parents.values()) {
    for (const a of ps) for (const b of ps) if (a !== b) push(partners, a, b);
  }

  const descCache = new Map<string, number>();
  const descendants = (id: string, guard = new Set<string>()): number => {
    if (descCache.has(id)) return descCache.get(id)!;
    if (guard.has(id)) return 0;
    guard.add(id);
    let n = 0;
    for (const c of children.get(id) ?? []) n += 1 + descendants(c, guard);
    descCache.set(id, n);
    return n;
  };

  const placed = new Set<string>();
  /** child id -> the group members it hangs from */
  const hostAnchors = new Map<string, string[]>();

  const build = (id: string): Sub => {
    placed.add(id);
    const mates = (partners.get(id) ?? []).filter((q) => !placed.has(q));
    mates.forEach((q) => placed.add(q));
    // keep the focal person adjacent to both partners when there are exactly two
    const group = mates.length === 2 ? [mates[0], id, mates[1]] : [id, ...mates];
    const inGroup = new Set(group);

    const kids: string[] = [];
    for (const g of [id, ...mates]) for (const c of children.get(g) ?? []) if (!placed.has(c) && !kids.includes(c)) kids.push(c);
    // children of the same set of parents stay together, in the order they were entered
    const anchorKey = (c: string) => {
      const own = (parents.get(c) ?? []).filter((p) => inGroup.has(p));
      // A child recorded under one parent, whose parent has exactly one partner, is drawn as the
      // couple's child. This is how families read the tree; the stored data is not changed.
      if (own.length === 1 && (parents.get(c) ?? []).length === 1) {
        const mates = partners.get(own[0]) ?? [];
        if (mates.length === 1 && inGroup.has(mates[0])) own.push(mates[0]);
      }
      return own.sort((a, b) => group.indexOf(a) - group.indexOf(b));
    };
    const buckets = new Map<string, string[]>();
    for (const c of kids) push(buckets, anchorKey(c).join('|'), c);
    const sortedKeys = [...buckets.keys()].sort((a, b) => {
      const pos = (k: string) => {
        const parts = k.split('|').map((p) => group.indexOf(p));
        return parts.reduce((s, v) => s + v, 0) / parts.length;
      };
      return pos(a) - pos(b);
    });

    const subs: Sub['children'] = [];
    for (const key of sortedKeys) {
      for (const c of buckets.get(key)!.sort((a, b) => order.get(a)! - order.get(b)!)) {
        if (placed.has(c)) continue; // may have been absorbed as a sibling's partner
        const anchors = key.split('|');
        hostAnchors.set(c, anchors);
        subs.push({ sub: build(c), anchors, dx: 0 });
      }
    }
    const groupW = group.length * cardW + (group.length - 1) * partnerGap;
    if (!subs.length) return { focus: id, group, children: subs, groupX: 0, groupW, contour: [{ l: 0, r: groupW }], width: groupW };

    // pack child subtrees left to right; subtrees of different depth tuck under one another
    const below: { l: number; r: number }[] = [];
    for (const k of subs) {
      k.dx = below.length ? fitRight(below, k.sub.contour, hGap) : 0;
      mergeContour(below, k.sub.contour, k.dx);
    }
    const first = subs[0];
    const last = subs[subs.length - 1];
    const centre = (first.dx + first.sub.groupX + last.dx + last.sub.groupX + last.sub.groupW) / 2;
    let groupX = centre - groupW / 2;
    if (groupX < 0) {
      for (const k of subs) k.dx -= groupX;
      for (const c of below) {
        c.l -= groupX;
        c.r -= groupX;
      }
      groupX = 0;
    }
    const contour = [{ l: groupX, r: groupX + groupW }, ...below];
    return { focus: id, group, children: subs, groupX, groupW, contour, width: Math.max(...contour.map((c) => c.r)) };
  };

  const connected = people.filter((p) => linked.has(p.id)).map((p) => p.id);
  const loose = people.filter((p) => !linked.has(p.id)).map((p) => p.id);
  const hasParents = (id: string) => (parents.get(id)?.length ?? 0) > 0;
  const trueRoots = connected
    .filter((id) => !hasParents(id) && !(partners.get(id) ?? []).some(hasParents))
    .sort((a, b) => descendants(b) - descendants(a) || order.get(a)! - order.get(b)!);

  const forest: Sub[] = [];
  for (const id of trueRoots) if (!placed.has(id)) forest.push(build(id));
  // whatever is left (e.g. two in-laws who each married into the tree) still gets drawn
  for (const id of connected) {
    if (placed.has(id)) continue;
    if (hasParents(id) && (parents.get(id) ?? []).some((p) => !placed.has(p))) continue;
    forest.push(build(id));
  }
  for (const id of connected) if (!placed.has(id)) forest.push(build(id));

  const pos = new Map<string, { x: number; y: number }>();
  const links: LinkPath[] = [];
  const unions: TreeLayout['unions'] = [];
  let maxDepth = 0;

  const place = (sub: Sub, left: number, depth: number) => {
    maxDepth = Math.max(maxDepth, depth);
    const y = depth * rowH;
    const gx = left + sub.groupX;
    sub.group.forEach((id, i) => pos.set(id, { x: gx + i * (cardW + partnerGap), y }));
    for (const k of sub.children) place(k.sub, left + k.dx, depth + 1);

    // connectors from this group down to its children, one "bus" per set of parents
    const keys = [...new Set(sub.children.map((k) => k.anchors.join('|')))];
    keys.forEach((key, ki) => {
      const anchors = key.split('|');
      const a = pos.get(anchors[0])!;
      let ox = a.x + cardW / 2;
      let oy = y + cardH;
      if (anchors.length >= 2) {
        const b = pos.get(anchors[1])!;
        if (Math.abs(sub.group.indexOf(anchors[0]) - sub.group.indexOf(anchors[1])) === 1) {
          ox = (a.x + b.x + cardW) / 2;
          oy = y + cardH / 2;
          unions.push({ x: ox, y: oy, a: anchors[0], b: anchors[1] });
        }
      }
      const busY = y + cardH + vGap / 2 + (ki - (keys.length - 1) / 2) * 12;
      for (const k of sub.children) {
        if (k.anchors.join('|') !== key) continue;
        const childId = k.sub.focus;
        const c = pos.get(childId)!;
        const tx = c.x + cardW / 2;
        links.push({ kind: 'child', a: anchors[0], b: childId, a2: anchors[1], d: elbow(ox, oy, busY, tx, c.y) });
      }
    });
  };

  const all: { l: number; r: number }[] = [];
  for (const sub of forest) {
    const dx = all.length ? fitRight(all, sub.contour, hGap * 2.5) : 0;
    mergeContour(all, sub.contour, dx);
    place(sub, dx, 0);
  }
  let width = all.length ? Math.max(...all.map((c) => c.r)) : 0;
  let height = forest.length ? maxDepth * rowH + cardH : 0;

  // partner lines and anything that could not be drawn as a simple connector
  const drawnPairs = new Set<string>();
  const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const partnerLine = (a: string, b: string) => {
    const k = pairKey(a, b);
    if (drawnPairs.has(k)) return;
    drawnPairs.add(k);
    const pa = pos.get(a);
    const pb = pos.get(b);
    if (!pa || !pb) return;
    const [l, rt] = pa.x <= pb.x ? [pa, pb] : [pb, pa];
    if (pa.y === pb.y && rt.x - l.x <= (cardW + partnerGap) * 2 + 1) {
      links.push({ kind: 'partner', a, b, d: `M${r(l.x + cardW)} ${r(l.y + cardH / 2)}H${r(rt.x)}` });
    } else {
      links.push({ kind: 'cross', a, b, d: curve(pa.x + cardW / 2, pa.y + cardH, pb.x + cardW / 2, pb.y + cardH, 46) });
    }
  };
  for (const rel of valid) {
    if (rel.type === 'spouse') partnerLine(rel.person1Id, rel.person2Id);
  }
  for (const [child, ps] of parents) {
    if (ps.length === 2) partnerLine(ps[0], ps[1]);
    const hosted = hostAnchors.get(child) ?? [];
    for (const p of ps) {
      if (hosted.includes(p)) continue;
      const pp = pos.get(p);
      const pc = pos.get(child);
      if (!pp || !pc) continue;
      links.push({ kind: 'cross', a: p, b: child, d: curve(pp.x + cardW / 2, pp.y + cardH, pc.x + cardW / 2, pc.y, -Math.max(40, Math.abs(pc.y - pp.y - cardH) / 2)) });
    }
  }

  // people with no links: a tidy grid below the tree
  let looseBlock: TreeLayout['looseBlock'] = null;
  if (loose.length) {
    const perRow = Math.max(1, Math.min(loose.length, Math.max(4, Math.floor((Math.max(width, 900) + hGap) / (cardW + hGap)))));
    const top = forest.length ? height + vGap + 40 : 0;
    looseBlock = { x: 0, y: top, count: loose.length };
    loose.forEach((id, i) => pos.set(id, { x: (i % perRow) * (cardW + hGap), y: top + Math.floor(i / perRow) * (cardH + 22) }));
    width = Math.max(width, perRow * cardW + (perRow - 1) * hGap);
    height = top + Math.ceil(loose.length / perRow) * (cardH + 22) - 22;
  }

  return { pos, links, width, height, cardW, cardH, looseBlock, unions, forest };
}

const r = (n: number) => Math.round(n * 10) / 10;

/** Down from (x1,y1) to the bus, across, and down to (x2,y2), with rounded corners. */
function elbow(x1: number, y1: number, busY: number, x2: number, y2: number) {
  const dx = x2 - x1;
  const rad = Math.min(10, Math.abs(dx) / 2, (busY - y1) / 2, (y2 - busY) / 2);
  if (rad < 1) return `M${r(x1)} ${r(y1)}V${r(busY)}H${r(x2)}V${r(y2)}`;
  const s = Math.sign(dx);
  return `M${r(x1)} ${r(y1)}V${r(busY - rad)}Q${r(x1)} ${r(busY)} ${r(x1 + s * rad)} ${r(busY)}H${r(x2 - s * rad)}Q${r(x2)} ${r(busY)} ${r(x2)} ${r(busY + rad)}V${r(y2)}`;
}

/** A soft curve between two points; `bend` pushes the control points down (+) or up (-). */
function curve(x1: number, y1: number, x2: number, y2: number, bend: number) {
  if (bend > 0) return `M${r(x1)} ${r(y1)}C${r(x1)} ${r(y1 + bend)} ${r(x2)} ${r(y2 + bend)} ${r(x2)} ${r(y2)}`;
  return `M${r(x1)} ${r(y1)}C${r(x1)} ${r(y1 - bend)} ${r(x2)} ${r(y2 + bend)} ${r(x2)} ${r(y2)}`;
}
