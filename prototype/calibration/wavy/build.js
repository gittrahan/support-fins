/**
 * Wavy coupon: does a waved fin stand tall better than a flat or a ribbed one?
 *
 * Six free-standing 120 mm plate walls, 60 mm long, 0.6 mm thick (Auto's traced fin),
 * thin side facing a bed slinger's Y. Two of each, in opposite order, so where a wall
 * stands on the plate can't pass for the kind it is; six also keep the layer time near
 * the wobble coupon's. Back to front: FLAT, RIBS, WAVY, WAVY, RIBS, FLAT. The left end
 * carries the kind on the plate: 1 bar FLAT, 2 bars RIBS, 3 bars WAVY.
 *
 * Every wall is the engine's: `sweep`, then `braceWall` (the tall rule, BRACE.tallRise)
 * or `waveWall` (prop/wave.js). No tines: nothing stands above them to grip.
 *
 *   deno run -A prototype/calibration/wavy/build.js     # -> out/wavy-coupon.3mf + .stl
 */
import { assertClosed } from '../coupon.js';
const WEB = new URL('../../../web/', import.meta.url).pathname;
const { PROP } = await import(`${WEB}prop.js`);
const { TRACED } = await import(`${WEB}fins/traced.js`);
const { sweep } = await import(`${WEB}prop/sweep.js`);
const { braceWall } = await import(`${WEB}prop/brace.js`);
const { waveWall } = await import(`${WEB}prop/wave.js`);
const { boxExtrude } = await import(`${WEB}solids.js`);
const { writeThreeMF } = await import(`${WEB}threemf.js`);
const { writeBinarySTL } = await import(`${WEB}stl.js`);

const H = 120, L = 60, PITCH = 32;
PROP.th *= TRACED.thFrac;               // as traced.js builds its fins
PROP.tip = Math.min(PROP.tip, PROP.th);

const KINDS = ['flat', 'ribs', 'wavy', 'wavy', 'ribs', 'flat'], BARS = { flat: 1, ribs: 2, wavy: 3 };
const sup = [], marks = [];
KINDS.forEach((kind, k) => {
  const y = (2.5 - k) * PITCH;
  const line = Array.from({ length: L + 1 }, (_, i) => [i - L / 2, y, H + PROP.gap]);
  let out = [];
  if (!sweep(line, 0, out)) throw new Error('wall did not sweep');
  if (kind === 'wavy') {
    const w = waveWall(out, line, line.map(() => 0));
    if (w?.amp !== 1.5) throw new Error('wall did not wave');
    out = w.tris;
  }
  if (kind === 'ribs') {
    const n = braceWall(line, () => 0, new Float64Array(0), 0, out, () => true, { tall: true });
    if (n !== 4) throw new Error(`ribs: ${n} built, wanted 4`);
  }
  for (const p of out) sup.push(p);
  for (let b = 0; b < BARS[kind]; b++) {
    const x = -L / 2 - 8 - b * 3;
    boxExtrude([[x, y - 5], [x + 1.5, y - 5], [x + 1.5, y + 5], [x, y + 5]], 0, 0.8, (a, c, z) => [a, c, z], marks);
  }
});
assertClosed(sup, 'walls');
assertClosed(marks, 'marks');
const out = new URL('./out/', import.meta.url).pathname;
Deno.mkdirSync(out, { recursive: true });
const bytes = async (b) => new Uint8Array(await b.arrayBuffer());
Deno.writeFileSync(`${out}wavy-coupon.3mf`, await bytes(await writeThreeMF(marks, sup, 'Wavy coupon', { separate: true })));
Deno.writeFileSync(`${out}wavy-coupon.stl`, await bytes(writeBinarySTL([...marks, ...sup], 'Wavy coupon')));
console.log(`wrote ${out}wavy-coupon.3mf`);
