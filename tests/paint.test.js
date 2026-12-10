// Draw's Paint shape (web/paintwalls.js): painted faces become rows of walls, each cut
// to the paint, and a stretch the part refuses is halved rather than lost.
import { assert } from './_util.js';
const { PAINT, holdable, paintedLines } = await import('../web/paintwalls.js');
/** A flat rectangle x0..x1 by y0..y1 at height z as two triangles; `down` faces it down. */
function plate(x0, x1, y0, y1, z, down = true) {
  const q = down
    ? [[x0, y0], [x0, y1], [x1, y1], [x0, y0], [x1, y1], [x1, y0]]
    : [[x0, y0], [x1, y0], [x1, y1], [x0, y0], [x1, y1], [x0, y1]];
  return Float64Array.from(q.flatMap(([x, y]) => [x, y, z]));
}
const adjacent = { adjA: Int32Array.of(0), adjB: Int32Array.of(1) };
const lengthOf = ({ a, b }) => Math.hypot(b[0] - a[0], b[1] - a[1]);
Deno.test('paint: only down-facing faces off the plate are held', () => {
  assert(holdable(plate(0, 10, 0, 10, 5), 0), 'a down face at 5 mm is held');
  assert(!holdable(plate(0, 10, 0, 10, 5, false), 0), 'an up face is not');
  assert(!holdable(plate(0, 10, 0, 10, 0), 0), 'a down face on the plate is not');
});
Deno.test('paint: a long strip gets walls along its length, one row per pitch of width', () => {
  const tris = plate(0, 40, 0, 20, 8);   // 40 x 20 down face
  const lines = paintedLines(tris, [0, 1], adjacent, () => true).lines;
  assert(lines.length === Math.ceil(20 / PAINT.pitch), `rows: ${lines.length}`);
  for (const l of lines) {
    assert(Math.abs(l.a[1] - l.b[1]) < 1e-6, 'along X, the long side');
    assert(Math.abs(lengthOf(l) - 40) < 1e-6, `row spans the strip: ${lengthOf(l)}`);
    assert(l.a[2] === 8 && l.b[2] === 8, 'ends sit on the surface');
  }
});
Deno.test('paint: a strip long in Y runs its walls along Y', () => {
  const tris = plate(0, 12, 0, 50, 8);
  const [l] = paintedLines(tris, [0, 1], adjacent, () => true).lines;
  assert(Math.abs(l.a[0] - l.b[0]) < 1e-6 && lengthOf(l) > 49, 'along Y');
});
Deno.test('paint: a refused stretch is halved, so a wall stops short of an obstacle', () => {
  const tris = plate(0, 40, 0, 6, 8);
  // nothing may stand over x 25..30
  const clear = (a, b) => Math.max(a[0], b[0]) < 25 || Math.min(a[0], b[0]) > 30;
  const { lines, refused } = paintedLines(tris, [0, 1], adjacent, clear);
  assert(lines.length >= 2, `pieces kept: ${lines.length}`);
  for (const l of lines) assert(clear(l.a, l.b), 'a kept wall crosses the obstacle');
  assert(refused >= 1, 'the stretch over the obstacle is counted');
  assert(lines.some((l) => Math.min(l.a[0], l.b[0]) < 1), 'the left wall reaches the strip end');
});
Deno.test('paint: nothing holdable, or nothing buildable, gives no lines', () => {
  const up = plate(0, 20, 0, 20, 8, false);
  assert(paintedLines(up, [0, 1], adjacent, () => true).lines.length === 0, 'up faces');
  const down = plate(0, 20, 0, 20, 8);
  const r = paintedLines(down, [0, 1], adjacent, () => false);
  assert(r.lines.length === 0 && r.refused > 0, 'all refused');
});
Deno.test('paint: two separate patches each get their own walls', () => {
  const a = plate(0, 30, 0, 5, 8), b = plate(0, 30, 40, 45, 8);
  const tris = Float64Array.from([...a, ...b]);
  const topo = { adjA: Int32Array.of(0, 2), adjB: Int32Array.of(1, 3) };
  const { lines } = paintedLines(tris, [0, 1, 2, 3], topo, () => true);
  assert(lines.length === 2, `walls: ${lines.length}`);
});
Deno.test('paint: with a brush, rows are cut to its footprint, not the whole triangle', () => {
  // one big face (two triangles) 100 x 100, a dab of radius 4 in its middle
  const tris = plate(0, 100, 0, 100, 8);
  const { lines } = paintedLines(tris, [0, 1], adjacent, () => true, { dabs: [[50, 50, 8]], radius: 4 });
  assert(lines.length === 1, `one row for one dab: ${lines.length}`);
  const [l] = lines;
  assert(lengthOf(l) <= 8 + 1e-6 && lengthOf(l) > 7, `row is the brush's width: ${lengthOf(l)}`);
  for (const p of [l.a, l.b]) assert(Math.hypot(p[0] - 50, p[1] - 50) <= 4 + 1e-6, `end inside the brush: ${p}`);
});
Deno.test('paint: a stroke clipped to one arm of a face leaves the other arm bare', () => {
  const tris = plate(0, 100, 0, 10, 8);   // both arms' undersides as one face
  const dabs = [10, 14, 18, 22].map((x) => [x, 5, 8]);
  const { lines } = paintedLines(tris, [0, 1], adjacent, () => true, { dabs, radius: 4 });
  assert(lines.length >= 1, 'a wall');
  for (const { a, b } of lines) assert(Math.max(a[0], b[0]) <= 26 + 1e-6, `wall reaches past the stroke: ${a} ${b}`);
});
Deno.test('paint: dabs far apart across a face each get a row, even a small brush', () => {
  const tris = plate(0, 60, 0, 60, 8);
  const { lines } = paintedLines(tris, [0, 1], adjacent, () => true, { dabs: [[10, 5, 8], [10, 45, 8]], radius: 1 });
  assert(lines.length === 2, `rows: ${lines.length}`);
});
Deno.test('paint: stretches a wall already holds are left out, the rest kept', () => {
  const tris = plate(0, 40, 0, 6, 8);
  const held = (x) => x >= 10 && x <= 20;   // a wall stands over x 10..20
  const r = paintedLines(tris, [0, 1], adjacent, () => true, { occupied: (x) => held(x) });
  assert(r.covered >= 1, 'counted');
  for (const l of r.lines) {
    for (const x of [l.a[0], l.b[0]]) assert(!held(x), `a wall ends inside the held stretch: ${x}`);
  }
  assert(r.lines.length === 2, `pieces either side: ${r.lines.length}`);
  const all = paintedLines(tris, [0, 1], adjacent, () => true, { occupied: () => true });
  assert(all.lines.length === 0 && all.covered >= 1, 'everything already held');
});
