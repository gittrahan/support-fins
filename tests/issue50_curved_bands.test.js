// #50: curved, branching, and obstructed curved undersides in Auto (traced) mode.
import { buildTopology, analyze, fins, block, assert, isClosed, isOriented } from './_util.js';
import { solidClearance, insidePart } from '../web/inside.js';
import { welds } from '../web/prop/clearance.js';
import { PROP } from '../web/prop/config.js';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const topoOf = (pos) => buildTopology({ getAttribute: () => ({ array: pos }) });
const autoOpts = (extra = {}) => ({
  mode: 'auto', bedPad: true, tines: false, coverage: 0.5, layerHeight: 0.2, ...extra,
});

function addTube(raw, pts, r = 2.0, sides = 24) {
  const rings = pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const tl = Math.hypot(dx, dy, dz);
    const tx = dx / tl, ty = dy / tl, tz = dz / tl;
    const ref = Math.abs(tz) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    let nx = ty * ref[2] - tz * ref[1], ny = tz * ref[0] - tx * ref[2], nz = tx * ref[1] - ty * ref[0];
    const nl = Math.hypot(nx, ny, nz);
    nx /= nl; ny /= nl; nz /= nl;
    const bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
    return Array.from({ length: sides }, (_, k) => {
      const ang = (2 * Math.PI * k) / sides, ca = Math.cos(ang), sa = Math.sin(ang);
      return [p[0] + r * (ca * nx + sa * bx), p[1] + r * (ca * ny + sa * by), p[2] + r * (ca * nz + sa * bz)];
    });
  });
  for (let i = 1; i < rings.length; i++) {
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      const a = rings[i - 1][k], b = rings[i][k], c = rings[i][k1], d = rings[i - 1][k1];
      raw.push(...a, ...c, ...b, ...a, ...d, ...c);
    }
  }
  for (let k = 0; k < sides; k++) {
    const k1 = (k + 1) % sides;
    raw.push(...pts[0], ...rings[0][k1], ...rings[0][k], ...pts.at(-1), ...rings.at(-1)[k], ...rings.at(-1)[k1]);
  }
}

function transform(raw, angle, mirror) {
  const ca = Math.cos((angle * Math.PI) / 180), sa = Math.sin((angle * Math.PI) / 180);
  for (let i = 0; i < raw.length; i += 3) {
    const x = raw[i] * (mirror ? -1 : 1), y = raw[i + 1];
    raw[i] = ca * x - sa * y;
    raw[i + 1] = sa * x + ca * y;
  }
  if (mirror) {
    for (let i = 0; i < raw.length; i += 9) {
      for (let k = 0; k < 3; k++) [raw[i + 3 + k], raw[i + 6 + k]] = [raw[i + 6 + k], raw[i + 3 + k]];
    }
  }
  return Float32Array.from(raw);
}

// 3-way branching curved tube network forming one connected band sheet (halfWidth <= 5).
function branchingCurvedTubeModel(angle = 0, mirror = false) {
  const segs = 28;
  const raw = [...block(-22, -16, -2.5, 2.5, 0, 22)];
  const stem = [];
  for (let i = 0; i <= 12; i++) stem.push([-18 + 16 * (i / 12), 0, 21 + 2 * (i / 12)]);
  addTube(raw, stem);
  for (const sign of [1, -1]) {
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      pts.push([-2 + 26 * t, sign * 18 * t * t, 23 - 2 * t + 2 * Math.sin(Math.PI * t)]);
    }
    addTube(raw, pts);
  }
  const mid = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    mid.push([-2 + 26 * t, 0, 23 - 2 * t + 2 * Math.sin(Math.PI * t)]);
  }
  addTube(raw, mid);
  return transform(raw, angle, mirror);
}

// Elevated curved arc passing beside a narrow pillar at its midpoint (triggers clearBetween
// at one interior station, so piece() must split around it instead of dropping the arc).
function obstructedArcModel() {
  const segs = 24;
  const raw = [
    ...block(-26, 26, -12, 12, 0, 6),
    ...block(-2, 2, 8.2, 14, 6, 27.0),
  ];
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = -0.6 + (1.2 * i) / segs;
    pts.push([22 * t, 8 * (1 - t * t), 26 + 4 * (1 - t * t)]);
  }
  addTube(raw, pts, 2.5, 20);
  return Float32Array.from(raw);
}

// High-Z short part-attached overhang (z=85 over floor z=75, 4x5 mm) so actual height
// is 10 mm (<= maxShortAspect * 4 = 24), whereas bed height would be 85 mm (> 24).
function highShortPartOverhang() {
  return Float32Array.from([
    ...block(-12, 12, -12, 12, 0, 75),
    ...block(-12, -4, -12, 12, 75, 92),
    ...block(-4, 0, -2.5, 2.5, 85, 92),
  ]);
}

// Narrow elevated overhang over open plate (3.5 x 3.5 mm at z=60 -> aspect > maxShortAspect)
// must still be refused as a toothpick instead of standing a tall skinny wall from the bed.
function tallNarrowPlateOverhang() {
  return Float32Array.from([
    ...block(-14, -4, -8, 8, 0, 68),
    ...block(-4, -0.5, -1.75, 1.75, 60, 68),
  ]);
}

Deno.test('#50: branching curved tube band decomposes into clean arc walls across rotations and mirroring', () => {
  for (const angle of [0, 37, 90]) for (const mirror of [false, true]) {
    const pos = branchingCurvedTubeModel(angle, mirror);
    const source = Array.from({ length: pos.length / 3 }, (_, i) => Array.from(pos.slice(3 * i, 3 * i + 3)));
    assert(isClosed(source) && isOriented(source), 'branching tube fixture invalid');
    const topo = topoOf(pos), res = analyze(topo, 45, I);
    const built = fins.buildFins(topo, res, I, autoOpts());
    assert(built.fins.length >= 2, `expected >=2 decomposed arc walls, got ${built.fins.length}`);
    assert(built.unserved === 0, `branching tube left ${built.unserved} unserved at angle=${angle} mirror=${mirror}`);
    assert(built.bare.area < 0.4 * built.bare.total, `bare area too high: ${built.bare.area}/${built.bare.total}`);
    assert(isClosed(built.triangles) && isOriented(built.triangles), 'invalid support mesh');
    const hit = solidClearance(topo, I, res.offset, built.triangles, 0.25);
    assert(!hit || !welds(hit), `clearance weld failure: ${JSON.stringify(hit)}`);
  }
});

Deno.test('#50: arc blocked at an interior station splits around the obstruction', () => {
  const pos = obstructedArcModel();
  const topo = topoOf(pos), res = analyze(topo, 45, I);
  const built = fins.buildFins(topo, res, I, autoOpts({ traced: true }));
  assert(built.fins.length >= 2, `expected split walls around bar, got ${built.fins.length}`);
  assert(isClosed(built.triangles) && isOriented(built.triangles), 'invalid support mesh');
  for (const f of built.fins) {
    for (const p of f.line ?? []) {
      assert(!insidePart(topo, I, res.offset, p[0], p[1], p[2] - 1), 'support midline inside part');
    }
  }
});

Deno.test('#50: high-Z short part-attached overhang uses part height, not bed Z, for toothpick check', () => {
  const pos = highShortPartOverhang();
  const topo = topoOf(pos), res = analyze(topo, 45, I);
  const built = fins.buildFins(topo, res, I, autoOpts({ traced: true }));
  assert(built.fins.length >= 1, `expected part-attached wall, got ${built.fins.length}`);
  assert(built.props.some((q) => q.partAttached), 'expected part-attached support');
  assert(isClosed(built.triangles) && isOriented(built.triangles), 'invalid support mesh');
  const minZ = Math.min(...built.triangles.map((p) => p[2]));
  assert(minZ >= 75 + PROP.footGap - 1e-3, `wall dipped below footGap: ${minZ}`);
  for (const p of built.triangles) {
    assert(!insidePart(topo, I, res.offset, p[0], p[1], p[2]), 'support vertex inside part');
  }
});

Deno.test('#50: tall narrow plate-standing toothpick is still refused in Auto traced fill', () => {
  const pos = tallNarrowPlateOverhang();
  const topo = topoOf(pos), res = analyze(topo, 45, I);
  const built = fins.buildFins(topo, res, I, autoOpts({ traced: true }));
  assert(built.fins.length === 0 && built.unserved === 1, `expected toothpick refusal, got fins=${built.fins.length} unserved=${built.unserved}`);
});
