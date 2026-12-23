// Full coverage on traced fins (the default): Auto's traced layout, a rim fin along
// each free edge it leaves hanging (fins/rimfins.js), then the whole fill pass
// (fins/fill.js). The region-by-region Full (`traced: false`) is tests/fill.test.js.

import { loadModel, analyze, fins, rotX, rotY, assert, block, buildTopology } from './_util.js';
import { PROP } from '../web/prop.js';

const { judge } = await import('../prototype/examples/judge.js');

const OPTS = { bedPad: true, tines: true, tineDensity: 0, layerHeight: 0.2 };
const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const topoOf = (pos) => buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });

// A block held over another by a post at its back: a level ledge 8 mm deep, a narrow
// strip that gets arcs along its middle, with three free edges.
const ledge = topoOf(new Float32Array([...block(-30, 30, -10, 0, 0, 24), ...block(-30, 30, -0.5, 8, 20, 24)]));

Deno.test('full traced: a free edge beside the one arc of a narrow ledge gets a rim fin of its own', () => {
  const res = analyze(ledge, 45, ID);
  const auto = fins.buildFins(ledge, res, ID, { ...OPTS, mode: 'auto' });
  const before = judge(ledge, res, ID, auto);
  const full = fins.buildFins(ledge, res, ID, { ...OPTS, mode: 'full' });
  const after = judge(ledge, res, ID, full);
  assert(before.cant > 50, `precondition: Auto leaves the edge hanging (${before.cant.toFixed(0)} mm2)`);
  assert(after.cant < 0.1 * before.cant, `cantilever ${before.cant.toFixed(0)} -> ${after.cant.toFixed(0)} mm2`);
  const rims = full.props.filter((q) => q.traced === 'rim');
  assert(rims.length >= 1 && rims.every((q) => q.span >= 10), `rim fins ${rims.map((q) => q.span.toFixed(0))}`);
  assert(auto.props.every((q) => q.traced !== 'rim'), 'Auto lays no rim');
});

Deno.test('full traced: the Rim walls\' switches turn the rim fins off', () => {
  const res = analyze(ledge, 45, ID);
  for (const off of [{ rimWalls: false }, { raster: false }]) {
    const b = fins.buildFins(ledge, res, ID, { ...OPTS, mode: 'full', ...off });
    assert(b.traced && !b.props.some((q) => q.traced === 'rim'), JSON.stringify(off));
  }
});

Deno.test('full traced: the mode, the fill stats and the unserved count are Full\'s', () => {
  const t = loadModel('hexprism'), r = rotX(30), res = analyze(t, 45, r);
  const full = fins.buildFins(t, res, r, { ...OPTS, mode: 'full' });
  assert(full.mode === 'full' && full.traced && full.traced.fillWalls === 0, 'traced, with no fallback fill of its own');
  assert(full.fill && full.fill.walls === full.fins.filter((f) => f.fill).length, 'one fill, counted once');
  assert(Math.abs(full.bare.area - full.fill.unservedArea) < 1e-6, 'the readout says the fill\'s leftover');
  const auto = fins.buildFins(t, res, r, { ...OPTS, mode: 'auto' });
  assert(auto.mode === 'auto' && auto.fill === undefined, 'Auto runs no fill pass of Full\'s');
  assert(full.bare.area <= auto.bare.area + 1e-6 && full.unserved <= auto.unserved, 'Full holds at least what Auto does');
});

Deno.test('full traced: `traced: false` and ticked Curved walls build the region-by-region Full', () => {
  const t = loadModel('hexprism'), r = rotX(30), res = analyze(t, 45, r);
  for (const extra of [{ traced: false }, { curvedWalls: true }]) {
    const b = fins.buildFins(t, res, r, { ...OPTS, mode: 'full', ...extra });
    assert(b.mode === 'full' && !b.traced && b.fill, JSON.stringify(extra));
  }
  // and Curved walls judges its curves against that same Full, not against the traced one
  const curved = fins.buildFins(t, res, r, { ...OPTS, mode: 'full', curvedWalls: true });
  const old = fins.buildFins(t, res, r, { ...OPTS, mode: 'full', curvedWalls: true, traced: false });
  assert(curved.triangles.length === old.triangles.length
    && curved.triangles.every((v, i) => v.every((x, k) => x === old.triangles[i][k])), 'ticked Curved walls differs from the old Full');
});

Deno.test('full traced: a part seated on a point with the pad off gets no walls', () => {
  const t = loadModel('cube'), a = Math.SQRT1_2, c = Math.cos(0.6155), s = Math.sin(0.6155);
  // Rz-less corner stand: 45 deg about X, then 35.26 deg about Y
  const rx = [1, 0, 0, 0, a, a, 0, -a, a], ry = [c, 0, -s, 0, 1, 0, s, 0, c];
  const rot = [0, 1, 2].flatMap((col) => [0, 1, 2].map((row) => [0, 1, 2].reduce((v, k) => v + ry[k * 3 + row] * rx[col * 3 + k], 0)));
  const res = analyze(t, 45, rot);
  const b = fins.buildFins(t, res, rot, { ...OPTS, mode: 'full', bedPad: false });
  assert(b.seating.kind === 'point', `precondition: seated on a ${b.seating.kind}`);
  assert(b.mode === 'full' && b.triangles.length === 0 && b.fill === undefined, `${b.triangles.length} vertices built`);
});

Deno.test('full traced: tines off and Sway each still build', () => {
  const t = loadModel('hexprism'), r = rotX(30), res = analyze(t, 45, r);
  const plain = fins.buildFins(t, res, r, { ...OPTS, mode: 'full', tines: false });
  const wedges = plain.fins.filter((f) => f.kind === 'wedge').length;
  assert(plain.tines === 0 && plain.braceCount === wedges && plain.propCount > 0, `tines off: ${plain.tines}`);
  const swayed = fins.buildFins(t, res, r, { ...OPTS, mode: 'full', sway: { on: true } });
  assert(swayed.sway && swayed.fins.length > 0, 'sway');
});

Deno.test('full traced: Separate walls keeps the region-by-region Full, whose walls never cross', () => {
  // (the traced layout crosses its arcs, fingers and rims: resin cures those into one block)
  for (const [name, t, r] of [['hexprism', loadModel('hexprism'), rotX(30)], ['staircase', loadModel('staircase'), rotX(30)], ['ledge', ledge, ID]]) {
    const res = analyze(t, 45, r), o = { ...OPTS, mode: 'full', separateWalls: true };
    const apart = fins.buildFins(t, res, r, o), old = fins.buildFins(t, res, r, { ...o, traced: false });
    assert(!apart.traced && apart.fins.length > 0, `${name}: built on traced fins`);
    assert(JSON.stringify(apart.triangles) === JSON.stringify(old.triangles), `${name}: not the region-by-region build`);
    assert(fins.buildFins(t, res, r, { ...o, separateWalls: false }).traced, `${name}: precondition, traced without it`);
  }
});

Deno.test('full traced: a wall that ribs itself is ribbed once', () => {
  // a 130 mm post holding a ledge: its arcs and rim rib themselves as they're built,
  // and tall.js must not rib them a second time in the same place
  const tall = (depth) => topoOf(new Float32Array([...block(-30, 30, -10, 0, 0, 134), ...block(-30, 30, -0.5, depth, 130, 134)]));
  try {
    for (const tineDir of ['horizontal', 'vertical']) {
      PROP.tineDir = tineDir;
      for (const depth of [7, 30]) {
        const t = tall(depth), b = fins.buildFins(t, analyze(t, 45, ID), ID, { ...OPTS, mode: 'full' }), seen = new Set();
        const what = `${tineDir}, ${depth} mm ledge`;
        for (let i = 0; i < b.triangles.length; i += 3) seen.add([0, 1, 2].map((j) => b.triangles[i + j].map((v) => v.toFixed(3)).join()).sort().join('|'));
        assert(seen.size === b.triangles.length / 3, `${what}: ${b.triangles.length / 3 - seen.size} triangles built twice`);
        const own = b.fins.filter((f) => ['arc', 'spoke', 'finger', 'rim'].includes(f.traced));
        assert(own.every((f) => f.braces && !f.ribs), `${what}: a wall that ribs itself was ribbed again`);
        assert(depth === 30 || own.length, `${what}: precondition, arcs or a rim`);
      }
    }
  } finally {
    PROP.tineDir = 'horizontal';
  }
});

Deno.test('full traced: deterministic -- the same build twice', () => {
  const res = analyze(ledge, 45, ID), o = { ...OPTS, mode: 'full' };
  const a = fins.buildFins(ledge, res, ID, o), b = fins.buildFins(ledge, res, ID, o);
  assert(a.triangles.length === b.triangles.length && a.triangles.every((v, i) => v.every((x, k) => x === b.triangles[i][k])), 'differs');
});

Deno.test('full traced: a fin on a steep face runs down to the floor, leaving no strip along the plate', () => {
  for (const [name, rot] of [['plate', rotY(35)], ['ramp', rotX(60)]]) {
    const t = loadModel(name), b = fins.buildFins(t, analyze(t, 45, rot), rot, { ...OPTS, mode: 'full' });
    assert(b.bare.area < 1, `${name}: ${b.bare.area.toFixed(0)} mm2 bare`);
  }
});

Deno.test('full traced: a slope\'s sharp side edge past the last fin gets a rim fin', () => {
  const t = loadModel('ushape'), r = rotX(30), res = analyze(t, 45, r);
  const b = fins.buildFins(t, res, r, { ...OPTS, mode: 'full' });
  assert(b.props.some((q) => q.traced === 'rim'), 'no rim fin');
  assert(judge(t, res, r, b).cant < 20, `${judge(t, res, r, b).cant.toFixed(0)} mm2 cantilevered`);
});
