// Downward counterbores, bridged in steps (GitHub #504, web/counterbore.js). Fixtures:
// tests/fixtures/gen_counterbore.py. The trick was printed first (calibration coupon
// prototype/calibration/counterbore/, column S: "flat as can be").
import { fileURLToPath } from 'node:url';
import { assert, assertClose, isClosed, readSTL, rotX } from './_util.js';
import { analyze, buildTopology, IDENTITY3 } from '../web/overhangs.js';
import { buildFins } from '../web/fins.js';
import { convex, findCounterbores, prismSoup, stepPieces } from '../web/counterbore.js';
import { cutters, stepCounterbores } from '../web/counterbore-cut.js';
import { manifold } from '../web/cut.js';

const fixture = (name) => readSTL(Deno.readFileSync(fileURLToPath(new URL(`./fixtures/${name}.stl`, import.meta.url))));
const topoOf = (pos) => buildTopology({ getAttribute: () => ({ array: pos }) });
const rotZ = (d) => { const c = Math.cos(d * Math.PI / 180), s = Math.sin(d * Math.PI / 180); return [c, s, 0, -s, c, 0, 0, 0, 1]; };

function found(name, rot = IDENTITY3, opts = { layerHeight: 0.2 }) {
  const topo = topoOf(fixture(name));
  return findCounterbores(topo, analyze(topo, 45, rot), rot, opts);
}

// is (x, y, z) inside the solid? A ray straight up, counting the triangles it passes
// through (nudged off the axes so it misses edges)
function solidAt(pos, x, y, z) {
  x += 1.234e-4; y += 2.345e-4;
  let n = 0;
  for (let t = 0; t < pos.length; t += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = pos.subarray(t, t + 9);
    const d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(d) < 1e-12) continue;
    const u = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / d;
    const v = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / d;
    const w = 1 - u - v;
    if (u < 0 || v < 0 || w < 0) continue;
    if (u * az + v * bz + w * cz > z) n++;
  }
  return n % 2 === 1;
}

Deno.test('counterbore: the downward ring is found, with its two stepped layers', () => {
  const [c, more] = found('counterbore_down');
  assert(c && !more, 'one counterbore');
  assertClose(c.z, 5, 1e-3, 'ceiling');
  assertClose(c.t1, 5.2, 1e-6, 'slot layer top');
  assertClose(c.t2, 5.4, 1e-6, 'rectangle layer top');
  assertClose(c.inner.n1 - c.inner.n0, 5.5, 0.01, 'slot as wide as the hole');
  assert(Math.abs(c.dir[0]) === 1, 'a round recess: the slot runs along x');
});

Deno.test('counterbore: the steps follow the print\'s own layers (a 0.3 mm first layer)', () => {
  const levels = [0, 0.3];
  while (levels.at(-1) < 20) levels.push(+(levels.at(-1) + 0.2).toFixed(6));
  const [c] = found('counterbore_down', IDENTITY3, { levels });
  // boundaries ... 4.9, 5.1, 5.3, 5.5: [4.9, 5.1] is sliced at 5.0, on the ceiling
  assertClose(c.t1, 5.3, 1e-6, 'slot to the top of the first layer sliced above the ceiling');
  assertClose(c.t2, 5.5, 1e-6, 'rectangle one layer more');
});

Deno.test('counterbore: past the end of the layer list the top height repeats, the same way every time', () => {
  // a list that stops at 2.1 (0.3 first layer, 0.2 after): 4.9, 5.1 extrapolated, so the
  // ceiling (5.0) sits on a layer's middle -- it snaps as the full list does
  const levels = [0, 0.3];
  while (levels.at(-1) < 2) levels.push(+(levels.at(-1) + 0.2).toFixed(6));
  const [c] = found('counterbore_down', IDENTITY3, { levels });
  assertClose(c.t1, 5.3, 1e-6, 'slot layer top, extrapolated');
  assertClose(c.t2, 5.5, 1e-6, 'rectangle layer top, extrapolated');
});

Deno.test('counterbore: turned on the plate it is still found; tilted or upside down it is not', () => {
  assert(found('counterbore_down', rotZ(30)).length === 1, 'turned 30 deg about z');
  assert(found('counterbore_down', rotX(30)).length === 0, 'tilted: the ring is no longer level');
  assert(found('counterbore_down', rotX(180)).length === 0, 'upside down: the recess opens upward');
});

Deno.test('counterbore: lookalikes are left as modelled', () => {
  assert(found('counterbore_shelf').length === 0, 'a holed shelf: its outer edge goes up');
  assert(found('counterbore_blind').length === 0, 'a blind recess: no hole above');
  assert(found('counterbore_lip').length === 0, 'a 0.3 mm lip: under the minimum ring');
});

Deno.test('counterbore: the cut part prints the trick, stays closed, and needs no fins', async () => {
  const pos = fixture('counterbore_down');
  const topo = topoOf(pos), result = analyze(topo, 45, IDENTITY3);
  // as modelled the ring needs support: the region-by-region walls leave it bare (Auto's
  // traced fins stand in the recess and hold it -- the cut below makes them unneeded)
  const auto = buildFins(topo, result, IDENTITY3, { mode: 'auto', bedPad: true, traced: false });
  assert(auto.unserved >= 1, `as modelled the ring is bare (unserved ${auto.unserved})`);

  const s = await stepCounterbores({ positions: pos }, topo, result, IDENTITY3, { threshold: 45, layerHeight: 0.2 });
  assert(s, 'stepped');
  assert(isClosed(s.positions), 'the cut part is a closed solid');
  // seat unchanged: the cut is inside the part
  assert(JSON.stringify(s.result.offset) === JSON.stringify(result.offset), 'same seat');
  const open = (x, y, z) => !solidAt(s.positions, x, y, z);
  // layer 1 (5.0-5.2): a slot as wide as the hole across the recess, along x
  assert(open(0, 0, 5.1) && open(5, 0, 5.1) && open(-5, 0, 5.1) && open(0, 2.6, 5.1), 'slot open to the recess wall');
  assert(!open(0, 4, 5.1) && !open(0, -4, 5.1), 'beside the slot the ring is solid: the bridges');
  // layer 2 (5.2-5.4): the rectangle round the hole, its corners open
  assert(open(2.6, 2.6, 5.3), 'rectangle corner open in layer 2');
  assert(!open(4, 0, 5.3), 'past the rectangle, layer 2 is solid: the cross bridges');
  // layer 3: the round hole as modelled; and as modelled, the ring was solid
  assert(!open(2.6, 2.6, 5.5) && open(0, 0, 5.5), 'layer 3: the round hole');
  assert(solidAt(pos, 5, 0, 5.1) && solidAt(pos, 2.6, 2.6, 5.3), 'the uncut part was solid there');

  assert(s.result.regions.length === 0, `no overhang left (${s.result.regions.map((r) => r.area.toFixed(1))})`);
  for (const mode of ['auto', 'full']) {
    const b = buildFins(s.topology, s.result, IDENTITY3, { mode, bedPad: true });
    assert(b.fins.length === 0 && !b.unserved, `${mode}: ${b.fins.length} fins, unserved ${b.unserved}`);
  }
});

Deno.test('counterbore: a lookalike is not cut', async () => {
  const pos = fixture('counterbore_blind');
  const topo = topoOf(pos);
  assert(await stepCounterbores({ positions: pos }, topo, analyze(topo, 45, IDENTITY3), IDENTITY3, { threshold: 45 }) === null,
    'nothing to step');
});

// the signed volume of a closed triangle soup
function volume(pos) {
  let v = 0;
  for (let t = 0; t < pos.length; t += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = pos.subarray(t, t + 9);
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
}

Deno.test('counterbore: the plain step shapes (the plugins\') are the site\'s Manifold cutters', async () => {
  const pos = fixture('counterbore_down');
  const topo = topoOf(pos);
  for (const rot of [IDENTITY3, rotZ(30)]) {
    const res = analyze(topo, 45, rot);
    const [b] = findCounterbores(topo, res, rot, { layerHeight: 0.2 });
    const pieces = stepPieces(b);
    assert(pieces?.length === 2, 'slot and rectangle');
    const [slot, box] = pieces.map(prismSoup);
    assert(isClosed(slot) && isClosed(box), 'each a closed solid');
    assert(volume(slot) > 0 && volume(box) > 0, 'facing out');
    const area = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length]; a += x0 * y1 - x1 * y0; } return a / 2; };
    // the site's tool is their union: the rectangle overlaps the slot by its first 0.02 mm
    const union = volume(slot) + volume(box) - area(pieces[1].outline) * (b.t1 - pieces[1].z0);
    const [tool] = cutters(await manifold(), [b], rot, res.offset);
    assertClose(Math.abs(volume(tool.positions)), union, 1e-3, `same volume as the Manifold cutter (${rot === IDENTITY3 ? 'upright' : 'turned'})`);
  }
});

Deno.test('counterbore: the plain shapes are for a convex recess only, and clip cleanly', () => {
  const b = (outer) => ({ z: 5, t1: 5.2, t2: 5.4, dir: [1, 0], outer, inner: { d0: -1, d1: 1, n0: -1, n1: 1 } });
  // an L-shaped recess: not convex, so no plain shapes (the plugins leave it as modelled)
  assert(stepPieces(b([[-5, -5], [5, -5], [5, 0], [0, 0], [0, 5], [-5, 5]])) === null, 'L recess');
  // a big tessellated circle in float32, far from the origin: still convex
  const big = Array.from({ length: 360 }, (_, i) => [Math.fround(100 + 40 * Math.cos(i * Math.PI / 180)), Math.fround(80 + 40 * Math.sin(i * Math.PI / 180))]);
  assert(convex(big), 'a 360-gon of radius 40 at (100, 80), float32');
  // a recess corner exactly on the slot's edge: each point once
  const [slot] = stepPieces(b([[-3, -1], [3, -1], [3, 3], [-3, 3]]));
  const keys = slot.outline.map(([x, y]) => `${x.toFixed(9)},${y.toFixed(9)}`);
  assert(new Set(keys).size === keys.length, `no repeated point: ${keys}`);
  assert(isClosed(prismSoup(slot)), 'still a closed solid');
});

Deno.test('counterbore: the finding and the shapes bundle without the boolean library', () => {
  const src = Deno.readTextFileSync(new URL('../web/counterbore.js', import.meta.url));
  assert(!/from '\.\/cut\.js'|manifold/i.test(src.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')), 'counterbore.js imports no Manifold (the plugins bundle it)');
});

Deno.test('counterbore: a ceiling on a layer\'s middle, as each slicer prints it', () => {
  // the 0.3 mm first layer puts the 5.0 ceiling on the middle of 4.9-5.1: PrusaSlicer
  // leaves that layer empty (the default), CuraEngine prints it
  const levels = [0, 0.3];
  while (levels.at(-1) < 20) levels.push(+(levels.at(-1) + 0.2).toFixed(6));
  for (const [mode, t1, t2] of [['empty', 5.3, 5.5], ['solid', 5.1, 5.3]]) {
    const [c] = found('counterbore_down', IDENTITY3, { levels, ceilingOnMiddle: mode });
    assertClose(c.t1, t1, 1e-6, `${mode}: slot layer top`);
    assertClose(c.t2, t2, 1e-6, `${mode}: rectangle layer top`);
    // a uniform 0.4 mm grid puts 5.0 on the middle of 4.8-5.2 too
    const [u] = found('counterbore_down', IDENTITY3, { layerHeight: 0.4, ceilingOnMiddle: mode });
    assertClose(u.t1, mode === 'solid' ? 5.2 : 5.6, 1e-6, `${mode}: uniform 0.4 grid`);
    assertClose(u.t2, mode === 'solid' ? 5.6 : 6.0, 1e-6, `${mode}: uniform 0.4 grid, rectangle`);
  }
  // off the middle both agree
  const [a] = found('counterbore_down', IDENTITY3, { layerHeight: 0.2, ceilingOnMiddle: 'solid' });
  assertClose(a.t1, 5.2, 1e-6, 'ceiling on a boundary: the same either way');
});
