// Paint beside a wall that stands (web/standing.js, GitHub #526): a wall holds a spot only
// under its own overhang, so two ledges whose corners nearly touch each get one.
import { assert, block, buildTopology, analyze } from './_util.js';
const { drawnWall } = await import('../web/draw.js');
const { nudgedWall } = await import('../web/nudge.js');
const { paintedLines, holdable, PAINT } = await import('../web/paintwalls.js');
const { sameLedge, standingWalls, wallsClear } = await import('../web/standing.js');
const { PROP } = await import('../web/prop.js');
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], U = 4.5;
/** Solid blocks as a part in print space, and Paint on it as ui/walls.js commitPaint runs it. */
function partOf(...blocks) {
  const array = Float32Array.from(blocks.flatMap((b) => [...block(...b)]));
  const topo = buildTopology({ getAttribute: () => ({ array }) });
  const { offset } = analyze(topo, 45, I), o = [offset.x, offset.y, offset.z];
  const tris = Float64Array.from(topo.pos, (v, i) => v + o[i % 3]);
  const wall = (a, b) => drawnWall(a, b, tris, 0, { topo, rot: I, offset, under: true });
  const faces = Array.from({ length: tris.length / 9 }, (_, f) => f).filter((f) => holdable(tris, f));
  const paint = (dabs, stood = []) => {
    const walls = stood.map((l) => wall(l.a, l.b)), standing = standingWalls(walls.map((w) => w.top), tris);
    const clear = (t) => walls.every((w) => wallsClear(t, w.tris, PROP.sideClear));
    const fits = (r, a, b) => r.ok && !(standing?.beside(a, b) && !clear(r.tris));
    return paintedLines(tris, faces, topo, (a, b) => fits(wall(a, b), a, b), {
      dabs, radius: 1, occupied: standing?.held, sameLedge: (p, q) => sameLedge(tris, p, q),
      clear: (l, m) => wallsClear(wall(l.a, l.b).tris, wall(m.a, m.b).tris, PROP.sideClear),
      slide: (a, b) => { const w = nudgedWall(a, b, tris, wall, clear); return fits(w.r, w.a, w.b) ? w : null; },
    });
  };
  return { tris, wall, paint, at: (x, y, z = U) => [x + o[0], y + o[1], z + o[2]] };
}
/** A 7 mm tall bar with two 11 mm ledges off its y = 0 side, `gap` apart. */
const ledges = (gap, d = 2.5) => partOf([0, 22 + gap, 0, 10, 0, 7], [0, 11, -d, 0, U, 7], [11 + gap, 22 + gap, -d, 0, U, 7]);
Deno.test('standing: the corners of two ledges that nearly touch each take a wall', () => {
  for (const gap of [0.6, 1, 1.75, 2.5]) for (const d of [2.5, 3.5]) {
    const g = ledges(gap, d), left = g.at(10.5, -1.2), right = g.at(11.5 + gap, -1.2);
    const first = g.paint([left]).lines;
    assert(first.length === 1, `gap ${gap}: no first wall`);
    const { lines } = g.paint([right], first);
    assert(lines.length === 1, `gap ${gap}, ${d} deep: ${lines.length} walls at the second corner`);
    assert(wallsClear(g.wall(first[0].a, first[0].b).tris, g.wall(lines[0].a, lines[0].b).tris, PROP.sideClear), `gap ${gap}: they touch`);
    // one stroke across both does the same
    const both = g.paint([left, right]).lines.map((l) => g.wall(l.a, l.b).tris);
    assert(both.length === 2 && wallsClear(...both, PROP.sideClear), `gap ${gap}, ${d} deep: one stroke gave ${both.length}`);
  }
});
Deno.test('standing: every dab of the smallest brush places a wall, with or without one standing', () => {
  // the dab is 2 mm long, just the shortest wall: rounding dropped some once a wall stood
  const g = partOf([0, 60, 0, 10, 0, 7], [0, 60, -4, 0, U, 7]), first = g.paint([g.at(57, -1.9)]).lines;
  for (let x = 3; x < 50; x += 1.37) for (const y of [-1.13, -1.9, -2.41]) {
    for (const stood of [[], first]) assert(g.paint([g.at(x, y)], stood).lines.length === 1, `x ${x}, y ${y}, ${stood.length} standing`);
  }
});
Deno.test('standing: painting beside a wall under the same ledge still adds nothing', () => {
  const g = ledges(1.75), first = g.paint([g.at(5, -1.2)]).lines;
  assert(first.length === 1);
  for (const x of [4, 5, 6]) {
    const r = g.paint([g.at(x, -1.2)], first);
    assert(r.lines.length === 0 && r.covered > 0, `x ${x}: ${r.lines.length} walls`);
  }
});
Deno.test('standing: a wall under a curved overhang holds it, though the stretch between its ends is off it', () => {
  // an arched underside, z = 8 + rise sin(pi x / 40), 6 mm wide, in 40 strips
  for (const rise of [1, 3, 5]) {
    const L = 40, z = (x) => 8 + rise * Math.sin((Math.PI * x) / L), tris = [];
    for (let x = 0; x < L; x++) {
      const [a, b, c, d] = [[x, 0, z(x)], [x, 6, z(x)], [x + 1, 6, z(x + 1)], [x + 1, 0, z(x + 1)]];
      tris.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
    const T = Float64Array.from(tris), top = Array.from({ length: L + 1 }, (_, x) => [x, 3, z(x) - 0.2]);
    const standing = standingWalls([top], T);
    for (let x = 1; x < L; x++) assert(standing.held(x, 3, 8), `rise ${rise}: x ${x} reads as another ledge`);
    assert(standing.beside([0.5, 3, 8], [L - 0.5, 3, 8]), `rise ${rise}: not beside it`);
  }
});
Deno.test('standing: closer than PAINT.clearance, walls under two facing ledges never touch', () => {
  // two bars, a 3 mm ledge off each into the slot between, their edges 0.5 mm apart: the
  // walls build alone, and side by side their feet would meet
  const g = partOf([0, 20, 0, 10, 0, 7], [0, 20, -3, 0, U, 7], [0, 20, -16.5, -6.5, 0, 7], [0, 20, -6.5, -3.5, U, 7]);
  const first = g.paint([g.at(10, -1.8)]).lines;
  assert(first.length === 1, 'no first wall');
  for (const y of [-3.9, -4.3, -4.7]) {
    const alone = g.paint([g.at(10, y)]).lines, beside = g.paint([g.at(10, y)], first).lines;
    assert(alone.length === 1 && Math.abs(alone[0].a[1] - first[0].a[1]) < PAINT.clearance, `${y}: not the case this tests`);
    assert(!wallsClear(g.wall(first[0].a, first[0].b).tris, g.wall(alone[0].a, alone[0].b).tris, PROP.sideClear), `${y}: they would clear`);
    assert(beside.length === 0, `${y}: a wall that touches the first`);
  }
});
Deno.test('standing: one ledge is followed up a slope, not across a gap or a step', () => {
  const quad = (x0, x1, z0, z1) => [[x0, 0, z0], [x0, 10, z0], [x1, 10, z1], [x0, 0, z0], [x1, 10, z1], [x1, 0, z1]].flat();
  const at = (x, z) => [x, 5, z];
  assert(sameLedge(Float64Array.from(quad(0, 10, 5, 45)), at(1, 9), at(4, 21)), 'a steep slope is one overhang');
  const gap = Float64Array.from([...quad(0, 5, 5, 5), ...quad(5.5, 10, 5, 5)]);
  assert(sameLedge(gap, at(1, 5), at(4, 5)) && !sameLedge(gap, at(4, 5), at(6, 5)), 'across a gap');
  const step = Float64Array.from([...quad(0, 5, 5, 5), ...quad(5, 10, 7, 7)]);
  assert(!sameLedge(step, at(4, 5), at(6, 7)), 'across a step');
  const stacked = Float64Array.from([...quad(0, 10, 5, 5), ...quad(0, 10, 8, 8)]);
  assert(!sameLedge(stacked, at(4, 5), at(6, 7.8)), 'to the ledge above');
});
