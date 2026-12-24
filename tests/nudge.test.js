// A hand-placed wall on a narrow ledge (GitHub #526, web/nudge.js): the foot is most of the
// ledge's depth, so a line drawn near the wall is slid out to where it fits, never off the
// overhang; and the smallest brush's one dab lays the shortest wall.
import { assert, assertClose, buildTopology, analyze, isClosed, isOriented } from './_util.js';
const { drawnWall } = await import('../web/draw.js');
const { NUDGE, nudgedWall } = await import('../web/nudge.js');
const { paintedLines, holdable, PAINT } = await import('../web/paintwalls.js');
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], L = 10, U = 4.5;
/** A 7 mm tall bar with a ledge `d` deep off its y = 0 side, underside U up at the wall and
 *  `rise` higher at its outer edge, in print space. */
function ledge(d, rise = 0) {
  const pos = [], tri = (...p) => pos.push(...p.flat());
  const prof = [[0, 0], [10, 0], [10, 7], [-d, 7], [-d, U + rise], [0, U]];
  prof.forEach(([y0, z0], i) => {
    const [y1, z1] = prof[(i + 1) % 6];
    tri([0, y0, z0], [0, y1, z1], [L, y1, z1]);
    tri([0, y0, z0], [L, y1, z1], [L, y0, z0]);
  });
  for (const [x, flip] of [[0, true], [L, false]]) {
    for (const t of [[0, 1, 5], [1, 2, 5], [5, 2, 3], [5, 3, 4]]) {
      const p = t.map((k) => [x, ...prof[k]]);
      flip ? tri(p[0], p[2], p[1]) : tri(...p);
    }
  }
  const pts = Array.from({ length: pos.length / 3 }, (_, i) => pos.slice(3 * i, 3 * i + 3));
  assert(isClosed(pts) && isOriented(pts), 'the test part is not a solid');
  const array = Float32Array.from(pos), topo = buildTopology({ getAttribute: () => ({ array }) });
  const { offset } = analyze(topo, 45, I), o = [offset.x, offset.y, offset.z];
  const tris = Float64Array.from(pos, (v, i) => v + o[i % 3]);
  const build = (a, b) => drawnWall(a, b, tris, 0, { topo, rot: I, offset, tines: true });
  return { tris, topo, build, at: (x, out, z = U) => [x + o[0], -out + o[1], z + o[2]], out: (p) => o[1] - p[1] };
}
Deno.test('nudge: a line too near the wall slides out and stays under the ledge', () => {
  for (const d of [2, 2.5, 3, 4]) {
    const g = ledge(d), a = g.at(0.3, 0.4), b = g.at(9.7, 0.4);
    assert(!g.build(a, b).ok && g.build(a, b).footCuts, `${d} mm: refused as drawn`);
    const w = nudgedWall(a, b, g.tris, g.build);
    assert(w.r.ok && w.moved > 0 && w.moved <= NUDGE.max, `${d} mm ledge: ${w.r.reason}`);
    for (const p of [w.a, w.b]) assert(g.out(p) > 0.4 && g.out(p) < d, `${d} mm: ends ${g.out(p)} out`);
    assert(isClosed(w.r.tris), 'closed');
    if (w.moved > NUDGE.step) {
      const back = (p) => [p[0], p[1] + NUDGE.step, p[2]];
      assert(!g.build(back(w.a), back(w.b)).ok, 'a smaller move would have done');
    }
  }
});
Deno.test('nudge: a line that builds is left exactly where it was drawn', () => {
  const g = ledge(4), a = g.at(0.3, 2.8), b = g.at(9.7, 2.8), w = nudgedWall(a, b, g.tris, g.build);
  assert(w.r.ok && w.moved === 0 && w.a === a && w.b === b, 'moved');
});
Deno.test('nudge: a ledge no wall fits under stays refused, with its reason', () => {
  const g = ledge(1.2), a = g.at(0.3, 0.4), b = g.at(9.7, 0.4), w = nudgedWall(a, b, g.tris, g.build);
  assert(!w.r.ok && w.moved === 0 && w.r.footCuts, 'built off the ledge');
});
Deno.test('nudge: other refusals are not retried', () => {
  let n = 0;
  const w = nudgedWall([0, 0, 5], [1, 0, 5], new Float64Array(0), () => { n++; return { ok: false, reason: 'wall too short' }; });
  assert(!w.r.ok && n === 1, `${n} tries`);
});
Deno.test('nudge: it follows a sloped underside', () => {
  const g = ledge(3, 0.8), w = nudgedWall(g.at(0.3, 0.4, U + 0.1), g.at(9.7, 0.4, U + 0.1), g.tris, g.build);
  assert(w.r.ok && w.moved > 0, w.r.reason);
  assertClose(w.a[2] - g.at(0, 0)[2], g.out(w.a) * 0.8 / 3, 0.01, 'the end is on the underside');
});
const paint = (g, dabs, radius) => {
  const faces = Array.from({ length: g.tris.length / 9 }, (_, f) => f).filter((f) => holdable(g.tris, f));
  return paintedLines(g.tris, faces, g.topo, (a, b) => g.build(a, b).ok, { dabs, radius,
    slide: (a, b) => { const w = nudgedWall(a, b, g.tris, g.build); return w.r.ok ? w : null; } });
};
Deno.test('paint: one dab of the smallest brush at a corner lays a short wall that reaches it', () => {
  const g = ledge(2.5);
  for (const x of [0.5, 9.5]) for (const out of [0.6, 1.2, 2]) {
    const { lines } = paint(g, [g.at(x, out)], 1);
    assert(lines.length === 1, `x ${x}, ${out} out: ${lines.length} walls`);
    const xs = [lines[0].a[0], lines[0].b[0]].map((v) => v - g.at(0, 0)[0]).sort((p, q) => p - q);
    assertClose(xs[1] - xs[0], PAINT.minLen, 0.1, 'length');
    assert(x < 5 ? xs[0] < 0.05 : xs[1] > L - 0.05, `stops short of the corner: ${xs}`);
  }
});
Deno.test('nudge: it never slides onto a support that stands there', () => {
  const g = ledge(3), a = g.at(0.3, 0.4), b = g.at(9.7, 0.4), seen = [];
  const w = nudgedWall(a, b, g.tris, g.build, (tris) => { seen.push(tris); return false; });
  assert(!w.r.ok && w.moved === 0 && seen.length > 0, 'built on it');
});
const plate = Float64Array.from([[0, 0], [0, 20], [40, 20], [0, 0], [40, 20], [40, 0]].flatMap(([x, y]) => [x, y, 8]));
const joined = { adjA: Int32Array.of(0), adjB: Int32Array.of(1) };
const row = (y) => Array.from({ length: 19 }, (_, i) => [2 + 2 * i, y, 8]);
const up2 = (a, b) => ({ a: [a[0], a[1] + 2, 8], b: [b[0], b[1] + 2, 8] });
Deno.test('paint: a slid wall never lands on one of the stroke or on a standing wall', () => {
  const dabs = [...row(5), ...row(9.5)], inPlace = (a) => a[1] > 7;
  const { lines } = paintedLines(plate, [0, 1], joined, inPlace, { dabs, radius: 2, slide: up2 });
  assert(lines.length === 1 && lines[0].a[1] > 9, `kept ${JSON.stringify(lines)}`);
  const taken = paintedLines(plate, [0, 1], joined, () => false, { dabs: row(5), radius: 2, slide: up2, occupied: (x, y) => y > 6.5 });
  assert(taken.lines.length === 0 && taken.refused > 0, 'slid onto a standing wall');
});
Deno.test('paint: halves of one stretch may slide side by side, whatever their ends leave between', () => {
  const past = (a, b) => Math.max(a[0], b[0]) < 19 || Math.min(a[0], b[0]) > 20.4;   // something stands at x 19..20.4
  const { lines } = paintedLines(plate, [0, 1], joined, () => false, { dabs: row(5), radius: 2, slide: (a, b) => (past(a, b) ? up2(a, b) : null) });
  assert(lines.length >= 2 && lines.some((l) => l.a[0] < 1) && lines.some((l) => l.b[0] > 39), `kept ${lines.length}`);
});
Deno.test('paint: a stretch that builds in place, whole or halved, never slides', () => {
  const past = (a, b) => Math.max(a[0], b[0]) < 25 || Math.min(a[0], b[0]) > 30;
  const plain = paintedLines(plate, [0, 1], joined, past, { dabs: row(5), radius: 2 });
  const slid = paintedLines(plate, [0, 1], joined, past, { dabs: row(5), radius: 2, slide: up2 });
  assert(plain.lines.length >= 2 && JSON.stringify(slid) === JSON.stringify(plain), 'the stroke changed');
});
Deno.test('paint: a widened dab gives way to a longer stretch beside it', () => {
  // a dab whose rim just catches the row at the strip's end, then a stroke from 2.8 on
  const dabs = [[0.3, 5.95, 8], ...Array.from({ length: 26 }, (_, i) => [2.8 + i / 2, 5, 8])];
  const plain = paintedLines(plate, [0, 1], joined, () => true, { dabs: dabs.slice(1), radius: 1 });
  const { lines } = paintedLines(plate, [0, 1], joined, () => true, { dabs, radius: 1 });
  assert(plain.lines.length === 1 && lines.some((l) => JSON.stringify(l) === JSON.stringify(plain.lines[0])), `long wall lost: ${JSON.stringify(lines)}`);
  for (const l of lines) for (const m of lines) assert(l === m || l.a[0] > m.b[0] || m.a[0] > l.b[0], 'two walls overlap');
});
