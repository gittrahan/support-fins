// Keep out (local issue 084, GitHub #531): no support stands in an area the user drew
// on the plate, at any height, in any build; the overhang beside it is still held, and a
// build without one is untouched.
import { assert, assertEquals } from 'jsr:@std/assert';
import { buildTopology, analyze, IDENTITY3 } from '../web/overhangs.js';
import { buildFins } from '../web/fins.js';
import { areaLevel, clipLines, dropInside, nearArea, seatedAreas, trisInAreas, validAreas } from '../web/fins/keepout.js';
import { ledgeFixture } from './_ledge.js';

const topology = (pos) => buildTopology({ getAttribute: () => ({ array: pos }) });
const rotX = (d) => { const a = d * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, s, 0, -s, c]; };
const rotZ = (d) => { const a = d * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [c, s, 0, -s, c, 0, 0, 0, 1]; };
const area = (x0, y0, x1, y1) => ({ corners: [[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]], up: [0, 0, 1] });
const AREA = area(-6, 15, 12, 30);     // across the ledge fixture's 11 x 50 roof (y 0..50)

Deno.test('keep out: an area turns with the part about Z, and means nothing once it is tilted', () => {
  const off = { x: 1, y: 2, z: 0 };
  assertEquals(seatedAreas([AREA], IDENTITY3, off), [[[-5, 17], [13, 17], [13, 32], [-5, 32]]]);
  const [q] = seatedAreas([AREA], rotZ(90), { x: 0, y: 0, z: 0 });
  assert(nearArea(-20, 3, [q]) && !nearArea(3, 20, [q]), JSON.stringify(q));
  assert(areaLevel(AREA, rotZ(37)) && !areaLevel(AREA, rotX(5)));
  assertEquals(seatedAreas([AREA], rotX(5), off), null);
  assertEquals(seatedAreas([], IDENTITY3, off), null);
  assertEquals(seatedAreas(undefined, IDENTITY3, off), null);
  assert(validAreas([AREA]) && !validAreas([{ corners: [[0, 0, 0]], up: [0, 0, 1] }]) && !validAreas([{ corners: AREA.corners }]));
});

Deno.test('keep out: a triangle that spans an area with no corner in it still counts', () => {
  const polys = seatedAreas([area(0, 0, 10, 10)], IDENTITY3, { x: 0, y: 0, z: 0 });
  assert(trisInAreas([[-50, 5, 0], [50, 5, 0], [50, 5, 9]], polys), 'a wall face straight through');
  assert(trisInAreas([[-50, -50, 3], [60, -50, 3], [0, 90, 3]], polys), 'a triangle round it');
  assert(!trisInAreas([[10, 0, 0], [20, 0, 0], [20, 10, 0]], polys), 'touching the edge is outside');
  assertEquals(clipLines([[[-9, 5, 9], [-6, 5, 9], [3, 5, 9], [6, 5, 9], [14, 5, 9], [17, 5, 9]]], polys, () => 1).map((l) => l.map((p) => p[0])), [[-9, -6], [14, 17]]);
});

const builds = [['auto', {}], ['auto', { traced: false }], ['auto', { sway: { on: true } }], ['auto', { wavyFins: true }],
  ['full', {}], ['full', { separateWalls: true }], ['full', { curvedWalls: true }], ['prop', {}]];
Deno.test('keep out: nothing stands in the area in any build, and the rest is still held', () => {
  const topo = topology(ledgeFixture());
  for (const rot of [IDENTITY3, rotZ(30)]) {
    const res = analyze(topo, 45, rot), polys = seatedAreas([AREA], rot, res.offset);
    for (const [mode, more] of builds) {
      const what = `${mode} ${JSON.stringify(more)}`, opts = { mode, bedPad: true, ...more };
      const plain = buildFins(topo, res, rot, opts), kept = buildFins(topo, res, rot, { ...opts, keepOut: [AREA] });
      assert(trisInAreas(plain.triangles, polys), `${what}: the area is where fins would stand`);
      assert(!trisInAreas(kept.triangles, polys), `${what}: a support stands in the area`);
      assertEquals(kept.keptOut, 0, `${what}: a builder walked in, and only the last check caught it`);
      const line = kept.fins.flatMap((f) => f.line ?? []);
      assert(line.length, `${what}: nothing left`);
      assertEquals(plain.keepOut, undefined);
      if (mode === 'prop') continue;
      assertEquals(kept.keepOut.count, 1);
      // (Full takes its leftover before the island walls, so the two differ by a hair)
      assert(kept.keepOut.bare > 0 && kept.keepOut.bare <= 1.05 * kept.bare.area, `${what}: ${kept.keepOut.bare} of ${kept.bare.area}`);
      assert(kept.bare.area < 0.75 * kept.bare.total, `${what}: ${kept.bare.area} of ${kept.bare.total} bare, the ends should be held`);
    }
  }
});

Deno.test('keep out: overhang an area leaves bare is counted as its doing', () => {
  const topo = topology(ledgeFixture()), res = analyze(topo, 45, IDENTITY3), all = area(-100, -100, 100, 100);
  const b = buildFins(topo, res, IDENTITY3, { mode: 'auto', bedPad: true, keepOut: [all] });
  assertEquals(b.fins.length, 0);
  assert(Math.abs(b.keepOut.bare - b.bare.area) < 1e-6, 'all of it is over the area');
  assert(b.unserved > 0 && b.keepOut.regions >= b.unserved, `${b.keepOut.regions} of ${b.unserved} put down to the area`);
  const away = buildFins(topo, res, IDENTITY3, { mode: 'auto', bedPad: true, keepOut: [area(200, 200, 210, 210)] });
  assertEquals([away.keepOut.bare, away.keepOut.regions], [0, 0]);
});

Deno.test('keep out: an area no support would use, a tilted one, and Draw change nothing', () => {
  const topo = topology(ledgeFixture()), res = analyze(topo, 45, IDENTITY3);
  const plain = buildFins(topo, res, IDENTITY3, { mode: 'auto', bedPad: true });
  for (const keepOut of [[], [area(200, 200, 210, 210)], [{ ...AREA, up: [0, 1, 0] }]]) {
    assertEquals(buildFins(topo, res, IDENTITY3, { mode: 'auto', bedPad: true, keepOut }).triangles, plain.triangles);
  }
  assertEquals(buildFins(topo, res, IDENTITY3, { mode: 'draw', bedPad: true, keepOut: [AREA] }).keepOut, undefined);
});

Deno.test('keep out: the last check drops a wall, or a rib alone, and keeps every range in step', () => {
  const tri = (x) => [[x, 0, 0], [x + 1, 0, 0], [x, 1, 0]];
  const built = { triangles: [...tri(0), ...tri(20), ...tri(40), ...tri(21), ...tri(60)], tines: 9, braceCount: 3,
    fins: [{ id: 0, tines: 2, triRanges: [[0, 3], [9, 12]] }, { id: 1, tines: 3, triRanges: [[3, 6]] }, { id: 2, tines: 4, triRanges: [[6, 9], [12, 15]] }],
    props: [{ triRanges: [[0, 3], [9, 12]] }, { triRanges: [[3, 6]] }, { triRanges: [[6, 9], [12, 15]] }] };
  dropInside(built, [[[19, -5], [30, -5], [30, 5], [19, 5]]]);
  assertEquals(built.triangles, [...tri(0), ...tri(40), ...tri(60)]);
  assertEquals(built.fins.map((f) => [f.id, f.triRanges]), [[0, [[0, 3]]], [2, [[3, 6], [6, 9]]]]);
  assertEquals(built.props.map((q) => q.triRanges), [[[0, 3]], [[3, 6], [6, 9]]]);
  assertEquals([built.keptOut, built.tines, built.braceCount], [2, 6, 2]);
});
