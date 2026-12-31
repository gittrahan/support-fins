// #526: the Side clearance is a minimum at a plate fin's foot too. A fin Draw's builder
// passed could stand 0.03 mm off a wall beside it, a gap a slicer closes, so it fused there.
import { analyze, assert, buildTopology, MODELS, readSTL, rotX, WEB } from './_util.js';

const { buildFins } = await import(`${WEB}fins.js`);
const { clearedFoot, footLine, footMoves, footTooClose } = await import(`${WEB}fins/footclear.js`);
const { seatedPartTris } = await import(`${WEB}fins/seating.js`);
const { PROP } = await import(`${WEB}prop.js`);
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** A plate 81 x 43 x 6.9 with two 11.5 mm ledges along its front, 2.2 deep, 5.5 up: the
 *  reporter's part in outline. One closed skin, `s` times that size. */
function ledges(s) {
  const p = [], xs = [0, 29, 40.5, 41.5, 53, 81], ys = [-2.2, 0, 40.7], zs = [0, 5.5, 6.9];
  const solid = (i, j, k) => i >= 0 && i < 5 && j >= 0 && j < 2 && k >= 0 && k < 2 && (j === 1 || (i % 2 === 1 && k === 1));
  const quad = (a, b, c, d) => { for (const v of [a, b, c, a, c, d]) p.push(...v.map((x) => x * s)); };
  for (let i = 0; i < 5; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) {
    if (!solid(i, j, k)) continue;
    const [x0, x1, y0, y1, z0, z1] = [xs[i], xs[i + 1], ys[j], ys[j + 1], zs[k], zs[k + 1]];
    if (!solid(i - 1, j, k)) quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    if (!solid(i + 1, j, k)) quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]);
    if (!solid(i, j - 1, k)) quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    if (!solid(i, j + 1, k)) quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]);
    if (!solid(i, j, k - 1)) quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]);
    if (!solid(i, j, k + 1)) quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
  }
  return new Float32Array(p);
}

/** Outline of a triangle soup ([x, y, z] points) at height z, as plan segments. */
function outline(points, z) {
  const out = [];
  for (let i = 0; i < points.length; i += 3) {
    const cut = [];
    for (let a = 0; a < 3; a++) {
      const u = points[i + a], v = points[i + (a + 1) % 3];
      if ((u[2] - z) * (v[2] - z) < 0) { const t = (z - u[2]) / (v[2] - u[2]); cut.push([u[0] + t * (v[0] - u[0]), u[1] + t * (v[1] - u[1])]); }
    }
    if (cut.length === 2) out.push(cut);
  }
  return out;
}
const toSegment = (p, [a, b]) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
/** Nearest the fins come to the part on the first layer, measured on the two outlines. */
function firstLayerGap(points, sideClearance, mode, rot = I) {
  const topo = buildTopology({ getAttribute: () => ({ array: points, count: points.length / 3 }) });
  const res = analyze(topo, 45, rot);
  const built = buildFins(topo, res, rot, { mode, bedPad: true, tines: true, layerHeight: 0.2, tunables: { sideClearance } });
  const seated = seatedPartTris(topo, rot, res.offset), part = [];
  for (let i = 0; i < seated.length; i += 3) part.push([seated[i], seated[i + 1], seated[i + 2]]);
  const A = outline(built.triangles, 0.1), B = outline(part, 0.1);
  let gap = Infinity;
  for (const s of A) for (const t of B) gap = Math.min(gap, toSegment(s[0], t), toSegment(s[1], t), toSegment(t[0], s), toSegment(t[1], s));
  return { gap, fins: built.props.length };
}

// (0.8, 1.2: fins of the fill pass; 1.5: traced ones, 0.03 mm off before; true size: clear before)
for (const mode of ['auto', 'full']) {
  Deno.test(`Side clearance holds at the foot of every plate fin: ${mode}`, () => {
    let fins = 0;
    for (const size of [0.8, 1, 1.2, 1.5, 1.7]) for (const clearance of [0.35, 0.8]) {
      const r = firstLayerGap(ledges(size), clearance, mode);
      fins += r.fins;
      assert(r.gap >= clearance - 0.005, `${mode}, size ${size}: a foot ${r.gap.toFixed(3)} mm from the part, Side clearance ${clearance}`);
    }
    assert(fins >= 10, `only ${fins} fins to measure`);
  });
}

Deno.test('a foot too close is moved, not lost: 1.5x keeps both its fins', () => {
  for (const clearance of [0.35, 0.8]) assert(firstLayerGap(ledges(1.5), clearance, 'auto').fins === 2, `clearance ${clearance}`);
});

// (its low walls' wide brims ran into the part)
Deno.test('a squat wall\'s brim keeps the clearance too: a pyramid leant back 30 degrees', () => {
  const r = firstLayerGap(readSTL(Deno.readFileSync(`${MODELS}pyramid.stl`)), 0.35, 'full', rotX(30));
  assert(r.fins >= 14 && r.gap >= 0.345, `${r.fins} fins, nearest ${r.gap.toFixed(3)} mm`);
});

Deno.test('footMoves: away from what is beside the fin, off the end that is near, both at a corner', () => {
  const p0 = [0, 0], p1 = [20, 0], short = 0.3;
  const at = (x, y, shifted) => JSON.stringify(footMoves({ x, y, short }, [p0, p1], shifted));
  assert(at(10, 1.6) === JSON.stringify([{ foot: -0.3 }, { side: [0, -0.3] }]), `left: ${at(10, 1.6)}`);
  assert(at(10, -1.6) === JSON.stringify([{ foot: 0.3 }, { side: [0, 0.3] }]), `right: ${at(10, -1.6)}`);
  assert(at(10, 1.6, -0.8) === JSON.stringify([{ side: [0, -0.3] }]), 'a foot shifted out from under its wall');
  assert(JSON.stringify(footMoves({ x: 20, y: 0, short }, [p0, p1])) === JSON.stringify([{ trim1: 0.3 }]), 'end');
  const corner = footMoves({ x: 0, y: 1.6, short }, [p0, p1]);
  assert(corner.length === 3 && corner[0].foot === -0.3 && corner[1].side[1] === -0.3 && corner[2].trim0 === 0.3, JSON.stringify(corner));
});

Deno.test('footMoves: on an arc, away from what is beside the curve there, not beside its chord', () => {
  // a half circle of radius 10 bulging to +y; the part 1.6 inside the curve at its top
  const arc = Array.from({ length: 41 }, (_, i) => [-10 * Math.cos(i * Math.PI / 40), 10 * Math.sin(i * Math.PI / 40)]);
  const [foot, side] = footMoves({ x: 0, y: 8.4, short: 0.3 }, arc);
  assert(foot.foot === 0.3 && side.side[1] > 0.29 && Math.abs(side.side[0]) < 0.03, JSON.stringify([foot, side]));
});

// (what a sway brace's foot is kept clear of: the fin's foot, not the wall over it)
Deno.test('footLine: where a shifted foot stands, on the side footMoves sent it', () => {
  const top = [[0, 0, 5], [10, 0, 5], [20, 0, 5]];
  assert(footLine({ top }) === top, 'an unshifted foot is under its wall');
  assert(footLine({ top, footShift: 0.9 }).every((p, i) => p[0] === top[i][0] && Math.abs(p[1] - 0.9) < 1e-9), JSON.stringify(footLine({ top, footShift: 0.9 })));
});

Deno.test('clearedFoot: a slot too narrow for the foot is refused, saying why; a clear foot is left as built', () => {
  // two walls either side of a fin along x, the foot 1.6 either side of its line
  const slot = (half) => {
    const p = [];
    for (const s of [-1, 1]) for (const v of [[-20, 0], [20, 0], [20, 10], [-20, 0], [20, 10], [-20, 10]]) p.push(v[0], s * half, v[1]);
    return buildTopology({ getAttribute: () => ({ array: new Float32Array(p), count: p.length / 3 }) });
  };
  const build = (a, b, shift = 0) => {
    const tris = [], lo = shift - 1.6, hi = shift + 1.6;
    for (const z of [0, PROP.baseH]) for (const v of [[a[0], a[1] + lo], [b[0], b[1] + lo], [b[0], b[1] + hi], [a[0], a[1] + lo], [b[0], b[1] + hi], [a[0], a[1] + hi]]) tris.push([...v, z]);
    return { ok: true, tris, top: [a, b] };
  };
  const zero = { x: 0, y: 0, z: 0 }, a = [-5, 0, 5], b = [5, 0, 5];
  const at = (half, y = 0) => {
    const p = [a[0], y, a[2]], q = [b[0], y, b[2]], r = build(p, q), topo = slot(half);
    return { r, topo, c: clearedFoot((m) => build(...[p, q].map((v) => [v[0] + m.side[0], v[1] + m.side[1], v[2]]), m.foot), r, topo, I, zero) };
  };
  const wide = at(3);
  assert(wide.c.r === wide.r && wide.c.tries === 0, 'a clear foot was built again');
  const off = at(3, 1.3);
  assert(footTooClose(off.r, off.topo, I, zero) && off.c.r.ok && !footTooClose(off.c.r, off.topo, I, zero), 'not moved clear');
  const tight = at(1.7);
  assert(!tight.c.r.ok && /too close/.test(tight.c.r.reason), 'a foot too wide for the slot was kept');
  // (a grid of posts asks this of every line: 24x the time when it went to and fro)
  assert(tight.c.tries <= 8, `${tight.c.tries} builds spent on a slot nothing fits`);
});
