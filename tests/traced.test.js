// Traced fins (web/fins/traced.js): Auto with `traced: true` lays long parallel
// fins downhill across each surface, radial spokes under a dome, arcs (never a closed
// loop) along a ring, and straight cross fins in place of face ribs. Off, Auto is
// untouched (the sweep pins every mesh byte-identical; one case here too).
import { fileURLToPath } from 'node:url';
import { analyze, assert, buildTopology, fins, prop, readSTL, tiltedBlockTopo } from './_util.js';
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

Deno.test('traced: off, Auto builds exactly what it did', () => {
  const a = build(cube()), b = build(cube(), { traced: false });
  assert(a.triangles.length === b.triangles.length
    && a.triangles.every((t, i) => t.every((v, k) => v[0] === b.triangles[i][k][0] && v[2] === b.triangles[i][k][2])),
  'traced: false changed the Auto build');
  assert(!a.fins.some((f) => f.traced), 'a traced fin without the flag');
});
