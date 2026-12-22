// prototype/slicecheck: what it calls printed-over-air, on G-code with known answers.
// No slicer is run; the fixture is hand-written in OrcaSlicer's shapes.
import { assert } from './_util.js';
import { insideAt, measure, parseGcode } from '../prototype/slicecheck/measure.js';

const near = (got, want, tol, what) => assert(Math.abs(got - want) <= tol, `${what}: ${got}, expected ${want} +-${tol}`);
const assertEquals = (got, want, what = '') => assert(JSON.stringify(got) === JSON.stringify(want),
  `${what} got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
const throwsWith = (fn, part) => {
  try { fn(); } catch (e) { return assert(e.message.includes(part), e.message); }
  throw new Error(`did not throw: ${part}`);
};
const read = () => Deno.readTextFileSync(new URL('./fixtures/slicecheck.gcode', import.meta.url));

/** Layers of straight lines at 0.2 mm, the lowest at z = 5 (well off the plate):
 *  [[line, ...], ...], line = [x0, y0, x1, y1, who?, path?] */
const stack = (...layers) => layers.map((lines, k) => ({ z: +(5 + 0.2 * k).toFixed(2), h: 0.2,
  segs: lines.map(([x0, y0, x1, y1, who = 'part', path], i) => ({ x0, y0, x1, y1, w: 0.42,
    feat: 'Outer wall', obj: who === 'fin' ? 'part supports' : 'part', path: path ?? k * 100 + i })) }));
const legs = [[0, 0, 0, 4], [20, 0, 20, 4]];
const deck = (y) => [0, y, 20, y];

Deno.test('slicecheck parses objects, layers, features; leaves start G-code and travels out', () => {
  const g = parseGcode(read());
  assertEquals(g.layers.map((l) => l.z), [0.2, 0.4, 0.6, 0.8]);
  assertEquals(g.time, 3723);
  assertEquals(g.layers[0].segs.map((s) => s.obj), ['part', 'part', 'part', 'part supports']);
  near(g.e.part.Bridge, 0.5, 1e-9, 'bridge E');
  near(g.e['part supports']['Outer wall'], 0.4, 1e-9, 'fin E');
  assertEquals(new Set(g.layers[0].segs.map((s) => s.path)).size, 4, 'each travel starts a new path');
});

Deno.test('slicecheck refuses absolute E and printed arcs', () => {
  throwsWith(() => parseGcode('M82\n'), 'absolute');
  throwsWith(() => parseGcode('; CHANGE_LAYER\n; Z_HEIGHT: 0.2\n; printing object a id:0 copy 0\nG2 X1 Y1 I1 J0 E.1\n'), 'arc');
});

Deno.test('slicecheck: a bridge over one wall, the support top one empty layer down', () => {
  const r = measure(parseGcode(read()).layers);
  // held: x 0..~0.3 (the leg), 4.5..5.5 (the wall, two layers down, reach 0.5), 9.7..10
  assertEquals(r.runs.length, 2);
  for (const q of r.runs) { near(q.len, 4.2, 0.4, 'span'); assertEquals(q.kind, 'bridge'); }
  // with no gap layer allowed, the wall one layer further down holds nothing
  near(measure(parseGcode(read()).layers, { gapLayers: 0 }).longest, 9.4, 0.4, 'span, wall out of reach');
});

Deno.test('slicecheck: a bridge of known span, with and without a wall across it', () => {
  near(measure(stack(legs, [deck(2)])).longest, 19.4, 0.5, 'bare');
  const walled = measure(stack([...legs, [10, 0, 10, 4, 'fin']], legs, [deck(2)]));
  near(walled.longest, 9.2, 0.5, 'halved');
  assertEquals(walled.over[5], { n: 2, mm: walled.over[5].mm, bridge: 2, loop: 0, cantilever: 0, air: 0, straight: 2 });
});

Deno.test('slicecheck: a wall along the bridge lines holds only the lines near it', () => {
  const r = measure(stack([...legs, [0, 0, 20, 0, 'fin']], [deck(0), deck(0.45), deck(1), deck(2)]));
  // y 0 and 0.45 are within the reach of the wall; 1 and 2 cross nothing for 19 mm
  assertEquals(r.over[10].n, 2);
});

Deno.test('slicecheck: a cantilever is anchored at one end, a line from nowhere at none', () => {
  const r = measure(stack([[0, 0, 0, 4]], [[0, 2, 12, 2], [30, 2, 40, 2]]));
  assertEquals(r.runs.map((q) => q.kind), ['cantilever', 'air']);
  near(r.runs[0].len, 11.6, 0.4, 'reach');
  assertEquals(r.longestLoose, r.longest);
});

Deno.test('slicecheck: out over a ledge and back is a loop, not a bridge', () => {
  const r = measure(stack([[0, 0, 0, 4]], [[0, 0, 15, 0, 'part', 1], [15, 0, 15, 4, 'part', 1], [15, 4, 0, 4, 'part', 1]]));
  assertEquals(r.runs.map((q) => q.kind), ['loop']);
});

Deno.test('slicecheck: a 45 degree stair is held, a near-flat one is not', () => {
  const wall = (step) => stack(...[0, 1, 2, 3, 4].map((k) => [[k * step, 0, k * step, 10]]));
  assertEquals(measure(wall(0.2)).unheldMm, 0);
  near(measure(wall(0.45)).unheldMm, 40, 1e-6, 'four layers over air');
});

Deno.test('slicecheck: the first layer is on the plate; a line under a support gap is not held by PART', () => {
  assertEquals(measure(stack([deck(0)])).unheldMm, 0);
  // part under part with an empty layer between: that is air, not a support gap
  near(measure(stack([deck(0)], [], [deck(0)])).longest, 20, 1e-6, 'gap in the part');
});

Deno.test('slicecheck: inside the union of two overlapping boxes, at a height', () => {
  const box = (x0, x1) => {
    const v = (i) => [i & 1 ? x1 : x0, i & 2 ? 2 : 0, i & 4 ? 3 : 0];
    return [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
      .flatMap(([a, b, c, d]) => [v(a), v(b), v(c), v(a), v(c), v(d)]);
  };
  const inside = insideAt([...box(0, 2), ...box(1, 3)], 1.5);
  assert(inside(0.5, 1) && inside(1.5, 1) && inside(2.5, 1), 'the union');
  assert(!inside(3.5, 1) && !inside(1.5, 2.5) && !insideAt(box(0, 2), 4)(1, 1), 'outside it');
});

Deno.test('slicecheck: a zigzag over air adds up as a run, its straight span does not', () => {
  const path = [[0, 0, 0, 4], [0, 2, 15, 2], [15, 2, 15, 2.4], [15, 2.4, 0, 2.4]].map((l) => [...l, 'part', 1]);
  const r = measure(stack([[0, 0, 0, 4]], path.slice(1)));
  assert(r.longest > 29, `run ${r.longest}`);
  near(r.longestStraight, 14.6, 0.5, 'span');
});

Deno.test('slicecheck: a wall beside a held wall may hang out by one line, infill may not', () => {
  const two = (feat) => {
    const layers = stack([[0, 0, 20, 0]], [[0, 0, 20, 0], [0, 0.45, 20, 0.45], [0, 0.9, 20, 0.9]]);
    for (const s of layers[1].segs) s.feat = feat;
    return measure(layers).unheldMm;
  };
  near(two('Overhang wall'), 20, 0.5, 'the second line out still counts');
  near(two('Bridge'), 40, 0.5, 'bridge lines beside a held line');
});

Deno.test('slicecheck: the second layer is held by the plate, the third is not', () => {
  const at = (z) => measure([{ z: 0.2, h: 0.2, segs: stack(legs)[0].segs },
    { z, h: 0.2, segs: stack([deck(30)])[0].segs }]).unheldMm;
  assertEquals(at(0.4), 0);
  near(at(0.6), 20, 1e-6, 'two empty layers over the bed');
});
