import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { layoutTree, type LRel } from '../src/lib/layout.ts';
import { layoutCircle, layoutSideways } from '../src/lib/views.ts';

function assertNoOverlap(l: ReturnType<typeof layoutTree>, n: number) {
  assert.equal(l.pos.size, n, 'everyone gets a position');
  const boxes = [...l.pos.entries()];
  for (let i = 0; i < boxes.length; i++) {
    const [ia, a] = boxes[i];
    assert.ok(a.x >= -0.01 && a.y >= -0.01 && a.x + l.cardW <= l.width + 0.01 && a.y + l.cardH <= l.height + 0.01, `${ia} inside bounds`);
    for (let j = i + 1; j < boxes.length; j++) {
      const [ib, b] = boxes[j];
      const overlap = a.x < b.x + l.cardW && b.x < a.x + l.cardW && a.y < b.y + l.cardH && b.y < a.y + l.cardH;
      assert.ok(!overlap, `${ia} overlaps ${ib}`);
    }
  }
}

const pc = (a: string, b: string): LRel => ({ type: 'parent_child', person1Id: a, person2Id: b });
const sp = (a: string, b: string): LRel => ({ type: 'spouse', person1Id: a, person2Id: b });
const P = (...ids: string[]) => ids.map((id) => ({ id }));

test('couple with children: parents side by side, children below and centred', () => {
  const l = layoutTree(P('dad', 'mum', 'a', 'b', 'c'), [sp('dad', 'mum'), pc('dad', 'a'), pc('mum', 'a'), pc('dad', 'b'), pc('mum', 'b'), pc('dad', 'c'), pc('mum', 'c')]);
  assertNoOverlap(l, 5);
  const g = (id: string) => l.pos.get(id)!;
  assert.equal(g('dad').y, g('mum').y);
  assert.ok(g('a').y > g('dad').y && g('a').y === g('b').y && g('b').y === g('c').y);
  const mid = (g('dad').x + g('mum').x + l.cardW) / 2;
  assert.ok(Math.abs(mid - (g('b').x + l.cardW / 2)) < 1, 'middle child sits under the couple');
  assert.equal(l.links.filter((k) => k.kind === 'child').length, 3);
  assert.equal(l.links.filter((k) => k.kind === 'partner').length, 1);
  assert.equal(l.links.filter((k) => k.kind === 'cross').length, 0);
});

test('children recorded under one parent hang from the couple when that parent has one partner', () => {
  const l = layoutTree(P('dad', 'mum', 'a', 'b'), [sp('dad', 'mum'), pc('dad', 'a'), pc('dad', 'b')]);
  assertNoOverlap(l, 4);
  const kids = l.links.filter((k) => k.kind === 'child');
  assert.ok(kids.length === 2 && kids.every((k) => k.a === 'dad' && k.a2 === 'mum'));
  assert.equal(l.unions.length, 1);
  const mid = (l.pos.get('dad')!.x + l.pos.get('mum')!.x + l.cardW) / 2;
  assert.ok(kids.every((k) => k.d.startsWith(`M${mid} `)), 'connector starts between the parents');
  assert.equal(l.links.filter((k) => k.kind === 'cross').length, 0);
  // with two partners it is not known whose children they are, so they stay under the one parent
  const two = layoutTree(P('dad', 'm1', 'm2', 'a'), [sp('dad', 'm1'), sp('dad', 'm2'), pc('dad', 'a')]);
  assert.equal(two.links.find((k) => k.kind === 'child')!.a2, undefined);
});

test('a marriage joining two families gets one cross link and no overlaps', () => {
  const l = layoutTree(P('g1', 'g2', 'h', 'x1', 'x2', 'w', 'kid', 'loner'), [sp('g1', 'g2'), pc('g1', 'h'), pc('g2', 'h'), sp('x1', 'x2'), pc('x1', 'w'), pc('x2', 'w'), sp('h', 'w'), pc('h', 'kid'), pc('w', 'kid')]);
  assertNoOverlap(l, 8);
  assert.equal(l.pos.get('h')!.y, l.pos.get('w')!.y);
  assert.equal(l.links.filter((k) => k.kind === 'cross').length, 2, 'both in-law parents link across');
  assert.ok(l.looseBlock && l.looseBlock.count === 1);
  assert.ok(l.pos.get('loner')!.y > l.pos.get('kid')!.y);
});

test('sideways and circle views place everyone without overlaps', () => {
  // three generations, twelve grandchildren, two marriages into other families, two loose people
  const ids = ['g1', 'g2', 'x1', 'x2', 'l1', 'l2'];
  const rels: LRel[] = [sp('g1', 'g2'), sp('x1', 'x2')];
  for (let i = 0; i < 4; i++) {
    ids.push(`c${i}`, `s${i}`);
    rels.push(pc('g1', `c${i}`), pc('g2', `c${i}`), sp(`c${i}`, `s${i}`));
    for (let j = 0; j < 3; j++) {
      ids.push(`k${i}${j}`);
      rels.push(pc(`c${i}`, `k${i}${j}`), pc(`s${i}`, `k${i}${j}`));
    }
  }
  rels.push(pc('x1', 's0'), pc('x2', 's0'));
  for (const make of [layoutSideways, layoutCircle]) {
    const l = make(P(...ids), rels);
    assertNoOverlap(l, ids.length);
    assert.equal(l.looseBlock?.count, 2);
    assert.equal(l.links.filter((k) => k.kind === 'child').length, 16);
    assert.ok(l.links.every((k) => !/NaN|undefined/.test(k.d)));
  }
  const side = layoutSideways(P(...ids), rels);
  assert.ok(side.pos.get('g1')!.x < side.pos.get('c0')!.x && side.pos.get('c0')!.x < side.pos.get('k00')!.x, 'generations run left to right');
  assert.equal(side.pos.get('g1')!.x, side.pos.get('g2')!.x);
});

test('degenerate input does not crash', () => {
  for (const make of [layoutSideways, layoutCircle]) {
    assertNoOverlap(make([], []), 0);
    assertNoOverlap(make(P('a'), []), 1);
    assertNoOverlap(make(P('a', 'b'), [sp('a', 'b')]), 2);
    assertNoOverlap(make(P('a', 'b', 'c'), [pc('a', 'b'), pc('b', 'c')]), 3);
    assertNoOverlap(make(P('a', 'b'), [pc('a', 'b'), pc('b', 'a')]), 2);
    assertNoOverlap(make(P('a', 'b', 'c', 'd'), [sp('a', 'b'), sp('a', 'c'), sp('a', 'd'), sp('b', 'c')]), 4);
  }
  assertNoOverlap(layoutTree([], []), 0);
  assertNoOverlap(layoutTree(P('a'), []), 1);
  assertNoOverlap(layoutTree(P('a', 'b'), [pc('a', 'b'), pc('b', 'a'), pc('a', 'ghost'), sp('a', 'a')]), 2);
  assertNoOverlap(layoutTree(P('a', 'b', 'c', 'd'), [sp('a', 'b'), sp('a', 'c'), sp('a', 'd'), sp('b', 'c')]), 4);
});

const sample = process.env.SAMPLE_TREE;
test('real export lays out cleanly', { skip: !sample }, () => {
  const d = JSON.parse(fs.readFileSync(sample!, 'utf8'));
  const people = d.people.map((p: any) => ({ id: p.originalId }));
  const rels = d.relationships.map((x: any) => ({ type: x.relationshipType, person1Id: x.person1Id, person2Id: x.person2Id }));
  const l = layoutTree(people, rels);
  assertNoOverlap(l, people.length);
  for (const make of [layoutSideways, layoutCircle]) {
    const v = make(people, rels);
    assertNoOverlap(v, people.length);
    console.log({ view: make.name, width: Math.round(v.width), height: Math.round(v.height) });
  }
  console.log({ width: l.width, height: l.height, cross: l.links.filter((k) => k.kind === 'cross').length, loose: l.looseBlock?.count });
});
