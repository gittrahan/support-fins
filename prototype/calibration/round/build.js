/**
 * Round coupon, step 2. The site's own Auto build at the PLA defaults, run twice:
 * Traced fins on (Auto today, set T) and off (Auto before #512). Each hole keeps
 * the support pieces whose centre is inside it:
 *   T (both rows)  from the Traced-on build
 *   S, row D       from the Traced-off build (straight walls)
 *   S, row B       one wall along the bore's axis from Draw's own drawnWall (what a
 *                  hand-drawn wall on the site runs), the build the bore coupon
 *                  proved; at 10 and 20 mm it is what Traced off builds, at 30 mm
 *                  Traced off runs walls across the bore instead
 *   0              nothing
 * Prints what each hole got, so a hole the engine skipped shows up here.
 *
 *   deno run -A prototype/calibration/round/build.js     # -> out/round-coupon.3mf + .stl
 */
import { loadCoupon, finsWith, supportOf, writeCoupon, keep, SITE } from '../coupon.js';
const WEB = new URL('../../../web/', import.meta.url).pathname;
const { drawnWall } = await import(`${WEB}draw.js`);

const c = loadCoupon(import.meta.url);
const builds = { T: finsWith(c), S: finsWith(c, { traced: false }) };   // S: Traced off
const sup = { T: supportOf(builds.T), S: supportOf(builds.S) };

// every piece of both builds must land in some hole: one outside them all (a bed pad,
// a stray wall after an engine change) would be dropped from the coupon without a word
for (const k of ['T', 'S']) {
  const inAny = c.rungs.reduce((n, r) => n + keep(c, sup[k], r.box).length, 0);
  if (inAny !== sup[k].length) throw new Error(`${k}: ${(sup[k].length - inAny) / 3} triangles fall outside every hole`);
}

const tris = new Float64Array(c.part.length * 3);
c.part.forEach((v, i) => tris.set(v, i * 3));
const drawOpts = { tines: SITE.tines, tineDensity: SITE.tineDensity, layerHeight: SITE.layerHeight,
                   topo: c.topo, rot: c.rot, offset: c.off };
// along the axis, mouth to mouth (gen.py's y0..y1), drawn at the crown: the line settles onto it
function alongWall(r) {
  const at = (y) => [r.xc + c.off.x, y + c.off.y, r.crown + c.off.z];
  const w = drawnWall(at(r.y0), at(r.y1), tris, 0, drawOpts);
  if (!w.ok) throw new Error(`bore ${r.id} (${r.diameter} mm): ${w.reason}`);
  return w.tris;
}

const out = [];
console.log('hole  row  set  diameter  support pieces (triangles)');
for (const r of c.rungs) {
  const kept = r.set === '0' ? [] : r.row === 'B' && r.set === 'S' ? alongWall(r) : keep(c, sup[r.set], r.box);
  out.push(...kept);
  console.log(`${String(r.id).padEnd(5)} ${r.row}    ${r.set}    ${String(r.diameter).padEnd(8)}  ${kept.length / 3}`);
}
console.log(`unserved overhangs, whole block: Traced on ${builds.T.unserved}, off ${builds.S.unserved}`);
await writeCoupon(c, 'round', 'Round coupon', out);
