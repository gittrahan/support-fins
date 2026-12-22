// Full coverage on traced fins (the default): Auto's traced layout, then the whole
// fill pass (fins/fill.js). The region-by-region Full (`traced: false`) is tests/fill.test.js.

import { loadModel, analyze, fins, rotX, assert } from './_util.js';

const OPTS = { bedPad: true, tines: true, tineDensity: 0, layerHeight: 0.2 };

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

Deno.test('full traced: tines off, Separate walls and Sway each still build', () => {
  const t = loadModel('hexprism'), r = rotX(30), res = analyze(t, 45, r);
  const plain = fins.buildFins(t, res, r, { ...OPTS, mode: 'full', tines: false });
  const wedges = plain.fins.filter((f) => f.kind === 'wedge').length;
  assert(plain.tines === 0 && plain.braceCount === wedges && plain.propCount > 0, `tines off: ${plain.tines}`);
  const apart = fins.buildFins(t, res, r, { ...OPTS, mode: 'full', separateWalls: true });
  assert(apart.traced.cross === 0, `Separate walls: ${apart.traced.cross} cross fins`);
  const swayed = fins.buildFins(t, res, r, { ...OPTS, mode: 'full', sway: { on: true } });
  assert(swayed.sway && swayed.fins.length > 0, 'sway');
});

Deno.test('full traced: deterministic -- the same build twice', () => {
  const t = loadModel('hexprism'), r = rotX(30), res = analyze(t, 45, r), o = { ...OPTS, mode: 'full' };
  const a = fins.buildFins(t, res, r, o), b = fins.buildFins(t, res, r, o);
  assert(a.triangles.length === b.triangles.length && a.triangles.every((v, i) => v.every((x, k) => x === b.triangles[i][k])), 'differs');
});
