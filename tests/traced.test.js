// Traced fins (web/fins/traced.js), Auto's layout: long parallel fins downhill across
// each surface, radial spokes under a dome, arcs (never a closed loop) along a ring,
// and straight cross fins in place of face ribs. `traced: false` builds the
// region-by-region walls before it.
import { fileURLToPath } from 'node:url';
import { analyze, assert, block, buildTopology, fins, holedPlateTopo, prop, readSTL, rotY, tiltedBlockTopo } from './_util.js';
import { TRACED } from '../web/fins/traced.js';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const fixture = (name) => {
  const pos = readSTL(Deno.readFileSync(`${FIXTURES}${name}.stl`));
  return buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
};
const build = (topo, extra = {}) =>
  fins.buildFins(topo, analyze(topo, 45, IDENTITY), IDENTITY, { mode: 'auto', bedPad: true, tines: true, ...extra });
const traced = (b, kind) => b.fins.filter((f) => f.traced === kind);
const plan = (line) => [line.at(-1)[0] - line[0][0], line.at(-1)[1] - line[0][1]];
const lenOf = (line) => { let s = 0; for (let i = 1; i < line.length; i++) s += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]); return s; };
// a 40 mm block tilted 30 deg about X: its underside falls along y
const cube = () => tiltedBlockTopo(-20, 20, -20, 20, -20, 20, 30);

Deno.test('traced: a tilted block gets parallel fins running downhill, and the wall width is put back', () => {
  const th = prop.PROP.th;
  const b = build(cube(), { traced: true });
  const fs = traced(b, 'fin');
  assert(fs.length >= 3, `${fs.length} downhill fins`);
  for (const f of fs) {
    const [dx, dy] = plan(f.line);
    const off = Math.atan2(Math.abs(dx), Math.abs(dy)) * 180 / Math.PI;
    assert(off < 5, `a fin runs ${off.toFixed(1)} deg off downhill (y)`);
  }
  assert(prop.PROP.th === th, `the wall width came back ${prop.PROP.th}, was ${th}`);
  assert(b.bare.area < 0.05 * b.bare.total, `bare ${b.bare.area.toFixed(0)} of ${b.bare.total.toFixed(0)} mm2`);
});

Deno.test('traced: the Coverage slider sets the spacing -- sparse lays fewer fins than dense', () => {
  const n = (coverage) => traced(build(cube(), { traced: true, coverage }), 'fin').length;
  const [s, m, d] = [n(0), n(0.5), n(1)];
  assert(s <= m && m < d, `fins at coverage 0 / 0.5 / 1: ${s} / ${m} / ${d}`);
});

Deno.test('traced: a dome ceiling gets radial spokes, none a stub', () => {
  const b = build(fixture('dome_ceiling'), { traced: true });
  const sp = traced(b, 'spoke');
  assert(sp.length >= 4, `${sp.length} spokes`);
  for (const f of sp) assert(lenOf(f.line) >= TRACED.minSpoke - 1, `a ${lenOf(f.line).toFixed(1)} mm spoke`);
});

Deno.test('traced: a ring gets arcs, never a closed loop', () => {
  const b = build(fixture('slot_d30_t1.6'), { traced: true });
  const arcs = traced(b, 'arc');
  assert(arcs.length >= 1, 'no arc under the slot');
  // all the arcs together leave a gap: their ends don't meet all the way round
  const ends = arcs.flatMap((f) => [f.line[0], f.line.at(-1)]);
  const open = ends.some((p, i) => ends.every((q, j) => i === j || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1.5));
  assert(open, 'the arcs close into a loop');
});

Deno.test('traced: tall fins are tied by cross fins and get no face ribs', () => {
  const tallH = prop.BRACE.tallH;
  try {
    // ribs from 10 mm: the tilted block's fins (to ~20 mm) count as tall
    const b = build(cube(), { traced: true, tunables: { tallRibsHeight: 10 } });
    assert(traced(b, 'cross').length >= 1, 'no cross fin');
    assert((b.tallRibs ?? 0) === 0, `${b.tallRibs} face ribs on traced fins`);
  } finally { fins.applyTunables({ tallRibsHeight: tallH }); }
});

Deno.test('traced: Brace tall walls unticked lays plain fins -- no cross fins', () => {
  const tallH = prop.BRACE.tallH;
  try {
    const b = build(cube(), { tunables: { tallRibsHeight: 10 }, tallRibs: false });
    assert(traced(b, 'cross').length === 0, `${traced(b, 'cross').length} cross fins with the box unticked`);
    assert(traced(b, 'fin').length >= 3, 'the fins went too');
  } finally { fins.applyTunables({ tallRibsHeight: tallH }); }
});

Deno.test('traced: Auto lays traced fins by default; traced: false builds the region-by-region walls', () => {
  const a = build(cube()), b = build(cube(), { traced: false });
  assert(a.fins.some((f) => f.traced), 'Auto laid no traced fin');
  assert(!b.fins.some((f) => f.traced), 'a traced fin with traced: false');
});

Deno.test('traced: a short wall stays stocky -- a 6 mm strut 80 mm up gets no toothpick', () => {
  const strut = (z) => {
    const parts = [block(-4, 4, -4, 4, 0, z + 4), block(4, 10, -2, 2, z, z + 3)];
    const pos = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
    for (const p of parts) { pos.set(p, o); o += p.length; }
    return buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
  };
  const b = build(strut(80));
  assert(!b.props.some((p) => p.line.some((q) => q[0] > 4.5)), 'a toothpick under the strut');
});

Deno.test('traced: a bore\'s ceiling gets one wall down its axis, on the bore floor, flagged inBore', () => {
  const topo = holedPlateTopo(20, 20, 30, 5, 5), rot = rotY(90);
  const b = fins.buildFins(topo, analyze(topo, 45, rot), rot, { mode: 'auto', bedPad: true });
  const inBore = b.props.filter((q) => q.inBore);
  assert(inBore.length === 1 && inBore[0].partAttached, `${inBore.length} bore walls`);
  const [p, q] = [inBore[0].line[0], inBore[0].line.at(-1)];
  assert(Math.abs(q[0] - p[0]) > 3 * Math.abs(q[1] - p[1]), 'the bore wall runs across the bore');
});
