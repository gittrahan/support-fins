// #121: branching lattice bands in Auto (traced) mode and toothpick-budget preservation.
import { buildTopology, analyze, fins, block, assert, isClosed, isOriented } from './_util.js';
import { solidClearance } from '../web/inside.js';
import { welds } from '../web/prop/clearance.js';
import { FILL } from '../web/fins/fill.js';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const topoOf = (pos) => buildTopology({ getAttribute: () => ({ array: pos }) });
const autoOpts = (extra = {}) => ({
  mode: 'auto', bedPad: true, tines: false, coverage: 0.5, layerHeight: 0.2, ...extra,
});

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

// Elevated lattice frame (3 parallel narrow struts joined by 3 cross-rungs at z=20..24)
// on a centered pedestal, forming a single connected branching band sheet (width <= 3 mm).
function latticeNetModel(angle = 0, mirror = false) {
  const raw = [
    ...block(-22, -18, -2, 2, 0, 20),
    ...block(-22, -18, -16, 16, 20, 24),
    ...block(-18, 22, -16, -13, 20, 24),
    ...block(-18, 22, -1.5, 1.5, 20, 24),
    ...block(-18, 22, 13, 16, 20, 24),
    ...block(-2, 1, -13, -1.5, 20, 24),
    ...block(-2, 1, 1.5, 13, 20, 24),
    ...block(18, 21, -13, -1.5, 20, 24),
    ...block(18, 21, 1.5, 13, 20, 24),
  ];
  return transform(raw, angle, mirror);
}

// Two-tier part: 15 tall narrow (3.5 x 3.5 mm) plate-standing overhangs at z=95 that would
// burn FILL.maxTries as toothpicks, plus a lower buildable overhang (12 x 6 mm at z=20).
function twoTierToothpickStarveModel() {
  const raw = [
    ...block(-60, 60, -20, -10, 0, 102),
  ];
  for (let i = 0; i < 15; i++) {
    const x0 = -56 + i * 8;
    raw.push(...block(x0, x0 + 3.5, -10, -6.5, 95, 102));
  }
  // Lower buildable overhang separated cleanly on the +Y side of a lower block
  raw.push(...block(-12, 12, 10, 18, 0, 26));
  raw.push(...block(-6, 6, 4, 10, 20, 26));
  return Float32Array.from(raw);
}

Deno.test('#121: branching lattice band decomposes into clear walls across rotations and mirroring', () => {
  for (const angle of [0, 37, 90]) for (const mirror of [false, true]) {
    const pos = latticeNetModel(angle, mirror);
    const topo = topoOf(pos), res = analyze(topo, 45, I);
    const built = fins.buildFins(topo, res, I, autoOpts());
    assert(built.fins.length >= 3, `expected >=3 strut walls, got ${built.fins.length}`);
    assert(built.unserved === 0, `lattice left ${built.unserved} unserved at angle=${angle} mirror=${mirror}`);
    assert(built.bare.area < 0.35 * built.bare.total, `bare area too high: ${built.bare.area}/${built.bare.total}`);
    assert(isClosed(built.triangles) && isOriented(built.triangles), 'invalid support mesh');
    const hit = solidClearance(topo, I, res.offset, built.triangles, 0.25);
    assert(!hit || !welds(hit), `clearance weld failure: ${JSON.stringify(hit)}`);
  }
});

Deno.test('#121: tall narrow toothpick overhangs do not exhaust fill budget or starve lower overhangs', () => {
  const pos = twoTierToothpickStarveModel();
  const topo = topoOf(pos), res = analyze(topo, 45, I);
  const built = fins.buildFins(topo, res, I, autoOpts());
  // Lower overhang (y in 4..10, z=20) must be served despite 15 tall narrow upper overhangs
  const hasLowerWall = built.fins.some((f) => (f.line ?? []).some((p) => p[1] > 0 && p[2] < 25));
  assert(hasLowerWall, 'lower overhang was starved by upper toothpick candidates');
  assert(isClosed(built.triangles) && isOriented(built.triangles), 'invalid support mesh');
});

Deno.test('#121: fragmented small overhangs retain a local fill-search budget', () => {
  // Several low ledges: the broad full-height search cannot reach them, but
  // the local pass can build squat walls. A small budget exposes starvation.
  const raw = [...block(-40, 40, -10, 10, 0, 12)];
  for (let i = 0; i < 8; i++) raw.push(...block(-36 + i * 10, -32 + i * 10, 9.99, 13, 1.5, 6));
  const topo = topoOf(Float32Array.from(raw));
  const res = analyze(topo, 45, I);
  const previous = FILL.maxChecks;
  try {
    FILL.maxChecks = 30;
    const built = fins.buildFins(topo, res, I, autoOpts({ mode: 'full', longWalls: false }));
    assert(built.fill.walls > 0, 'broad search spent the entire budget before any local wall could build');
    assert(built.fill.checks <= FILL.maxChecks, 'local retries exceeded the check budget');
    assert(built.fill.capped && built.bare.area > 0, 'remaining overhangs must be reported');
    assert(isClosed(built.triangles) && isOriented(built.triangles), 'invalid support mesh');
    const hit = solidClearance(topo, I, res.offset, built.triangles, 0.25);
    assert(!hit || !welds(hit), `clearance weld failure: ${JSON.stringify(hit)}`);
  } finally { FILL.maxChecks = previous; }
});
