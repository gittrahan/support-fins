// prototype/slicecheck: what it calls printed-over-air, on G-code with known answers.
// No slicer is run; the fixture is hand-written in OrcaSlicer's shapes.
import { assert } from './_util.js';
import { insideAt, measure, parseGcode, roleOf } from '../prototype/slicecheck/measure.js';
import { model, pose, splitByFins } from '../prototype/slicecheck/prep.js';
import { SEPARATE_CENTRE, writeThreeMF } from '../web/threemf.js';
import { unzip } from '../web/zip.js';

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

Deno.test('slicecheck: every Support feature is support and Brim is nobody, whatever object carries it', () => {
  for (const feat of ['Support', 'Support interface', 'Support transition']) assertEquals(roleOf({ obj: 'part', feat }), 1, feat);
  for (const feat of ['Brim', 'Skirt', 'Custom']) assertEquals(roleOf({ obj: 'part', feat }), -1, feat);
  assertEquals([roleOf({ obj: 'part', feat: 'Bridge' }), roleOf({ obj: 'part supports', feat: 'Outer wall' })], [0, 1]);
  const layers = stack([[0, 0, 0, 4]], [[30, 0, 50, 0]]);
  for (const feat of ['Brim', 'Support']) {
    layers[1].segs[0].feat = feat;
    assertEquals(measure(layers).partMm, 4, `${feat} is not measured as part`);
  }
});

Deno.test('slicecheck: the fixture carries the start/stop lines OrcaSlicer writes around each object', () => {
  const text = read();
  assert(text.includes('; start printing object, unique label id: 12') && text.includes('; stop printing object, unique label id: 8'), 'fixture');
  assertEquals([...new Set(parseGcode(text).layers.flatMap((l) => l.segs.map((s) => s.obj)))], ['part', 'part supports']);
});

/** One bare line of `len` mm, `away` mm beside a fin line one empty layer down. */
const beside = (away, len = 40) => stack([[0, 0, len, 0, 'fin']], [], [[0, away, len, away]]);

Deno.test('slicecheck: the reach is a boundary', () => {
  assertEquals(measure(beside(0.49)).unheldMm, 0);
  near(measure(beside(0.51)).unheldMm, 40, 1e-6, 'just past the reach');
});

Deno.test('slicecheck: a line beside a fin is long but no bad gap; a line far from everything is', () => {
  for (const reach of [0.4, 0.6, 1.0]) assertEquals(measure(beside(0.95), { supportReach: reach }).badCount, 0, `reach ${reach}`);
  const r = measure(beside(3));
  assertEquals([r.badCount, r.gaps[0].width], [1, 3]);
  near(r.badLongest, 40, 1e-6, 'gap');
  near(r.farMm, 40, 1e-6, 'far');
});

Deno.test('slicecheck: lines crossing walls 9 mm apart are no bad gap, lines along them are', () => {
  const walls = [[0, 0, 0, 40, 'fin'], [9, 0, 9, 40, 'fin'], [18, 0, 18, 40, 'fin']];
  assertEquals(measure(stack(walls, [], [[0, 20, 18, 20]])).badCount, 0);
  const along = measure(stack(walls, [], [[4.5, 0, 4.5, 40]]));
  near(along.badLongest, 40, 1e-6, 'parallel');
});

Deno.test('slicecheck: a shallow perimeter a gap infill width out from a held line is bonded', () => {
  const layers = stack([[0, 0, 98, 0]], [[0, 0, 98, 0], [0, 0.467, 98, 0.467]]);
  layers[1].segs[0].feat = 'Gap infill';
  layers[1].segs[1].feat = 'Outer wall';
  assertEquals(measure(layers).unheldMm, 0);
});

const cube = (x0, x1, y0, y1, z0, z1) => {
  const v = (i) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  return [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
    .flatMap(([a, b, c, d]) => [v(a), v(b), v(c), v(a), v(c), v(d)]);
};

Deno.test('slicecheck: a perimeter through a fin inside the part object is cut there, not reclassed whole', () => {
  const seg = { x0: 100, y0: 51, x1: 140, y1: 51, w: 0.42, feat: 'Outer wall', obj: 'part', path: 1, e: 4 };
  const [layer] = splitByFins([{ z: 1, h: 0.2, segs: [seg] }], cube(18, 22, 0, 2, 0, 5), [100, 50]);
  assertEquals(layer.segs.map((s) => [s.x0, s.x1, roleOf(s)]), [[100, 118, 0], [118, 122, 1], [122, 140, 0]]);
  assertEquals(new Set(layer.segs.map((s) => s.path)).size, 3);
  near(layer.segs.reduce((m, s) => m + s.e, 0), 4, 1e-9, 'filament is shared out');
  // the layer's plastic is below its z: the fin is looked for at mid height (0.9)
  const top = (z1) => splitByFins([{ z: 1, h: 0.2, segs: [seg] }], cube(18, 22, 0, 2, 0, z1), [100, 50])[0].segs.length;
  assertEquals([top(0.95), top(0.85)], [3, 1]);
});

Deno.test('slicecheck: the pose is probe.js\'s', () => {
  const at = (name) => [...pose([1, 2, 3], name)].map((v) => +v.toFixed(6) + 0);
  assertEquals([at('up'), at('X90'), at('Y90')], [[1, 2, 3], [1, -3, 2], [3, 2, -1]]);
  throwsWith(() => pose([0, 0, 0], 'Z10'), 'pose');
});

Deno.test('slicecheck: model() says where the part landed on the plate, in all three forms', async () => {
  const web = { writeThreeMF, unzip, SEPARATE_CENTRE };
  const part = cube(-10, 10, -5, 5, 0, 3), fins = cube(12, 13, -5, 5, 0, 3);
  for (const [name, f, locked] of [['two objects', fins, false], ['no supports', [], false], ['one object', fins, true]]) {
    const m = await model(part, f, web, locked);
    // the first mesh is the part: its vertices plus the build item's move
    const xs = [...m.xml.split('</mesh>')[0].matchAll(/<vertex x="([^"]+)" y="([^"]+)"/g)];
    const t = m.xml.match(/<item [^>]*transform="([^"]+)"/)?.[1].split(' ').map(Number) ?? [];
    const lo = [0, 1].map((k) => Math.min(...xs.map((v) => +v[k + 1])) + (t[9 + k] ?? 0));
    near(lo[0], -10 + m.shift[0], 1e-6, `${name} x`);
    near(lo[1], -5 + m.shift[1], 1e-6, `${name} y`);
    assert(lo[0] > 0 && lo[1] > 0, `${name}: on the plate`);
  }
});

Deno.test('slicecheck: a gap is one straight stretch: a turn ends it', () => {
  const bend = [[0, 0, 11, 0], [11, 0, 11, 11]].map((l) => [...l, 'part', 1]);
  const r = measure(stack([[40, 0, 40, 4]], bend));
  assertEquals(r.badCount, 0);
  near(r.farMm, 22, 1e-6, 'all of it is far');
});

Deno.test('slicecheck: the gap width excuses a line beside a fin, not one beside the part below', () => {
  assertEquals(measure(beside(0.95)).farMm, 0);
  near(measure(beside(1.05)).badLongest, 40, 1e-6, 'just past the gap width');
  // a bare slope stepping 0.9 mm a layer: every line is near the last, none rests on it
  const slope = measure(stack(...[0, 1, 2, 3].map((k) => [[0, k * 0.9, 100, k * 0.9]])));
  near(slope.farMm, 300, 1e-6, 'slope far');
  assertEquals([slope.badCount, slope.voidMm], [3, 0]);
});

Deno.test('slicecheck: a bad gap starts at 12 mm, and a proper 12 mm pitch is clean', () => {
  assertEquals(measure(beside(3, 11.5)).badCount, 0);
  assertEquals(measure(beside(3, 12.5)).badCount, 1);
  const walls = [0, 12, 24].map((x) => [x, 0, x, 40, 'fin']);
  const crossing = measure(stack(walls, [], [[0, 20, 24, 20]]));
  assertEquals([crossing.badCount, crossing.voidMm], [0, 0]);
});

Deno.test('slicecheck: the void reach is a boundary, and counts either support layer and the part', () => {
  assertEquals(measure(beside(5.9)).voidMm, 0);
  near(measure(beside(6.1)).voidMm, 40, 1e-6, 'past the reach');
  assertEquals(measure(stack([[0, 0, 40, 0, 'fin']], [[0, 3, 40, 3]])).voidMm, 0);
  assertEquals(measure(stack([[0, 0, 40, 0]], [[0, 5.9, 40, 5.9]])).voidMm, 0);
  near(measure(stack([[0, 0, 40, 0]], [], [[0, 3, 40, 3]])).voidMm, 40, 1e-6, 'part two layers down is no help');
});

/** A layer in mid-air: the only thing below is far off to one side. */
const midair = (lines) => measure(stack([[-100, -100, -100, -90]], lines));

Deno.test('slicecheck: rings, zigzags and short pieces in mid-air are void whatever their shape', () => {
  const rings = [], zigzag = [];
  for (let R = 1; R <= 40; R += 0.42) {
    const n = Math.ceil(2 * Math.PI * R);
    const at = (i) => [R * Math.cos(i / n * 2 * Math.PI), R * Math.sin(i / n * 2 * Math.PI)];
    for (let i = 0; i < n; i++) rings.push([...at(i), ...at(i + 1), 'part', Math.round(R * 100)]);
  }
  for (let i = 0; i < 20; i++) zigzag.push([i * 10, (i % 2) * 3, (i + 1) * 10, ((i + 1) % 2) * 3, 'part', 1]);
  const short = Array.from({ length: 100 }, (_, i) => [i % 5 * 20, i, i % 5 * 20 + 11, i]);
  for (const [name, lines] of [['rings', rings], ['shallow zigzag', zigzag], ['short lines', short]]) {
    const r = midair(lines);
    assertEquals(r.badCount, 0, `${name}: no straight gap`);
    near(r.voidMm, r.partMm - 10, 1e-6, name);   // all but the 10 mm leg
  }
});
