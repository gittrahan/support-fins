/**
 * BRACES -- buttresses for a short wall that stands tall on the plate (local issue 036).
 *
 * The fill pass serves a figure's hands, hems and elbows with walls 3 mm long and
 * 25-50 mm tall: up to 17x as tall as they are long. Along the line nothing reaches
 * past the wall's own 3 mm, and a part-attached wall that runs down to the plate has
 * no flange at all (Isaac's hands: 33 mm on a 0.4 x 1 mm footprint). PR #200 capped
 * the ratio -- lengthening or refusing the wall -- and left the hands bare; Matthew
 * 2026-10-07: keep the wall where the red is and make it stand.
 *
 * So a wall over BRACE.aspect x its length gets up to four ribs at the plate: one off
 * each end along its line, one off each face at its middle. A rib is a triangle in its
 * own vertical plane, the wall's thickness, rising BRACE.rise of the wall's height at
 * the stem and running out to the plate `PROP.footRatio x height` away -- the same
 * rule the foot already follows across a plate wall. Under it a flange strip, the
 * foot's height and footMin either side, grips the plate. Ribs stop 1 mm under the tip
 * taper, so the contact, the gap and the tines are untouched. New print numbers: rise
 * and minReach (docs/FIN-SPEC.md, Braces).
 *
 * A rib is built only from a station whose floor is the plate, only where the part
 * stays sideClear off it, and only if `clear(tris)` (the caller's check against
 * supports already built) passes. With `kinds.onPart` a station standing on the part
 * may take one too (GitHub #530: 92 mm walls on a tube's inner lip swayed off it on an
 * A1): the rib stands footGap over the part, as its wall does, with no plate flange
 * (nothing to grip, and a narrower mark), and only where the part's surface runs flat
 * under its whole footprint -- a rib never steps off a ledge into the air.
 * Each rib is judged alone: a wall tucked against a thigh still gets its open sides.
 *
 * A wall taller than BRACE.tallH (local issue 046: "fins taller than 10 cm wobble") gets
 * face ribs whatever its length when the caller asks for them (`kinds.tall`, the Brace
 * tall walls box): a pair, one off each face, every BRACE.faceStep along it. A long
 * wall is stiff along its line; across it, it is a 1 mm sheet. tallH is the reporter's
 * 10 cm. Those face pairs rise BRACE.tallRise, not rise: on the wobble coupon (A1,
 * fast) a 120 mm wall ribbed to half its height went bad near the top, above the rib.
 * A wall need not be that tall to sway if it is short as well: one over BRACE.slimH and
 * over BRACE.aspect x its length takes the same face pair (#530's were 92 mm on 9-13).
 */
import { boxExtrude } from '../solids.js';
import { PROP } from './config.js';
import { surfaceZsAt } from './surface.js';

export const BRACE = {
  aspect: PROP.maxShortAspect, // braced when height > this x length (Auto's own short-wall limit)
  rise: 0.5,                   // rib height at the stem, as a share of the wall's height there
  onPlate: 0.5,                // mm: a station whose floor is this close to the bed stands on the plate
  minReach: 1.5,               // mm: a rib shorter than this is not tried (blocked ribs retry at half reach)
  step: 0.25,                  // mm: part clearance sampled this finely under a rib
  tallH: 100,                  // mm: a wall taller than this gets face ribs at any length (kinds.tall; tall/ coupon)
  tallRise: 0.85,              // the tall rule's face ribs rise this share instead (wobble coupon: 0.5 left the top half bare)
  faceStep: 30,                // mm: one pair of face ribs per this much wall length
  slimH: 50,                   // mm: kinds.tall also braces a wall over this AND over aspect x its length (#530)
  seatTol: 0.05,               // mm: a rib on the part needs its surface this level under it (kinds.onPart)
};

/** Does the part's surface run level at `floor` (within seatTol) under the whole box
 *  u0..u1 x -w..w (rib frame, as ribHitsPart), with nothing between it and `zBase`?
 *  A rib standing on the part must not hang over a step or a hole. */
function seatedOnPart(tris, o, d, u0, u1, w, floor, zBase) {
  const nu = Math.ceil((u1 - u0) / BRACE.step), nv = Math.ceil(2 * w / BRACE.step);
  for (let i = 0; i <= nu; i++) {
    const u = u0 + (u1 - u0) * i / nu;
    for (let k = 0; k <= nv; k++) {
      const v = -w + 2 * w * k / nv;
      const x = o[0] + d[0] * u + d[1] * v, y = o[1] + d[1] * u - d[0] * v;
      let top = -Infinity;
      for (const z of surfaceZsAt(tris, x, y)) if (z < zBase && z > top) top = z;
      if (Math.abs(top - floor) > BRACE.seatTol) return false;
    }
  }
  return true;
}

/** Does part surface come within sideClear of the box u0..u1 x -w..w x z0..z1(u)
 *  (rib frame: u out from the stem, v across it)? */
function ribHitsPart(tris, o, d, u0, u1, w, z0, z1) {
  const nu = Math.ceil((u1 - u0) / BRACE.step), nv = Math.ceil(2 * w / BRACE.step);
  for (let i = 0; i <= nu; i++) {
    const u = u0 + (u1 - u0) * i / nu;
    for (let k = 0; k <= nv; k++) {
      const v = -w + 2 * w * k / nv;
      const x = o[0] + d[0] * u + d[1] * v, y = o[1] + d[1] * u - d[0] * v;
      for (const z of surfaceZsAt(tris, x, y)) if (z >= z0 - 0.01 && z <= z1(u) + PROP.sideClear) return true;
    }
  }
  return false;
}

/** One rib from station point `o` (on the plate, at the stem's centre) in unit plan
 *  direction `d`: `stem` is the rib's height there, `reach` how far out it lands.
 *  Its triangles, or null when the part is in the way. */
function rib(tris, o, d, zBed, stem, reach, th = PROP.th, floor = null) {
  const u0 = -th / 2;                               // starts inside the stem: overlapping solids
  const fw = PROP.footMin + (th - PROP.th) / 2;      // keep the flange's margin past the body
  const z1 = (u) => zBed + stem * Math.max(0, 1 - Math.max(0, u) / reach);
  // out to sideClear past the tip: a part resting on the plate just beyond where a rib
  // lands would otherwise meet its flange end-on (review: 0.05 mm). From the stem's
  // centre, not behind it: u < 0 is inside the wall's own body, and part beside that is
  // the wall's clearance, not the rib's -- checking it refused every rib on Isaac's
  // right-hand wall (it stands 0.6 mm off the boot at the plate)
  const lo = 0, hi = reach + PROP.sideClear;
  if (ribHitsPart(tris, o, d, lo, hi, th / 2 + PROP.sideClear, zBed, z1)) return null;
  if (floor !== null) {
    // on the part: seated level under the rib itself, and no flange
    if (!seatedOnPart(tris, o, d, lo, reach, th / 2, floor, zBed)) return null;
  } else if (ribHitsPart(tris, o, d, lo, hi, fw + PROP.sideClear, zBed, () => zBed + PROP.baseH)) return null;
  const out = [];
  // the rib: (u, z) triangle, extruded across. Frame (u, z, v) right-handed: v = u x z.
  boxExtrude([[u0, zBed], [reach, zBed], [u0, zBed + stem]], -th / 2, th / 2,
    (a, b, c) => [o[0] + d[0] * a + d[1] * c, o[1] + d[1] * a - d[0] * c, b], out);
  // its flange: (u, v') rectangle, extruded up. Frame (u, v', z): v' = z x u.
  if (floor === null) boxExtrude([[u0, -fw], [reach, -fw], [reach, fw], [u0, fw]], zBed, zBed + PROP.baseH,
    (a, b, c) => [o[0] + d[0] * a - d[1] * b, o[1] + d[1] * a + d[0] * b, c], out);
  return out;
}

// The part sheared into a brace's lean, kept for the next call with the same lean:
// both arms of a brace, and its nudged retries, share it (a copy of a big part each
// time was most of the cost).
let shear = null;
function sheared(tris, zBed, lean) {
  if (shear && shear.tris === tris && shear.zBed === zBed && shear.lx === lean[0] && shear.ly === lean[1]) return shear.local;
  const local = Float64Array.from(tris);
  for (let i = 0; i < local.length; i += 3) {
    const z = local[i + 2] - zBed;
    local[i] -= lean[0] * z;
    local[i + 1] -= lean[1] * z;
  }
  shear = { tris, zBed, lx: lean[0], ly: lean[1], local };
  return local;
}

/**
 * One CROSS rib for a sway brace (web/sway.js): the same rib, stood across the
 * brace's outer edge in unit plan direction `d`, so the thin plate -- deep toward
 * the face, barely a bead across it -- is widened on the plate in the one
 * direction it is weak. Two of them, one each way along the side, make the
 * cross-braced foot the "Brace tall walls" box asks for.
 *
 * `o` is the base point on the brace's outer edge, `height` the brace's own
 * height: the rib rises `rise` of it at the stem and lands footRatio x it out
 * (never shorter than BRACE.minReach), stopping short of the brace's top. Only
 * the horizontal reach is capped at the brace's base depth (`maxReach`). `lean`
 * is the outer edge's XY shift per mm of height; part checks run in the
 * inverse-sheared frame.
 * `th` is this brace's actual body gauge; ordinary wall ribs keep PROP.th.
 * Returns { reach, th } for the rib it built, or null when nothing fitted.
 */
export function braceCrossRib(out, tris, o, d, zBed, height, maxReach, lean, clear = () => true, rise = BRACE.rise, th = PROP.th) {
  const ratio = Number.isFinite(rise) ? Math.max(0.1, Math.min(0.9, rise)) : BRACE.rise;
  const stem = Math.min(ratio * height, height - 1);
  if (stem < PROP.baseH + 1) return null;
  const reach0 = Math.max(BRACE.minReach, Math.min(PROP.footRatio * height, maxReach));
  const local = sheared(tris, zBed, lean);
  for (let reach = reach0; reach >= BRACE.minReach; reach /= 2) {
    const r = rib(local, o, d, zBed, stem, reach, th);
    if (!r) continue;
    const world = r.map((v) => {
      const z = v[2] - zBed;
      return [v[0] + lean[0] * z, v[1] + lean[1] * z, v[2]];
    });
    if (clear(world)) { out.push(...world); return { reach, th }; }
  }
  return null;
}

/**
 * Brace the wall whose contact line is `top` (stations [x, y, z], z the part above)
 * and whose bottom at station i is `floorZ(i)`. Appends the ribs' triangles to `out`
 * and returns how many were built (0 when the wall is stocky enough or nothing fits).
 * `kinds`: which rules may fire -- `slim` (over BRACE.aspect x its length: ends and a
 * face pair), `tall` (over BRACE.tallH, or over BRACE.slimH and aspect x its length:
 * face pairs along it) and `onPart` (stations standing on the part take ribs too).
 * `kinds.shift`: per station, how far a wavy wall's body stands off its line (prop/wave.js).
 */
export function braceWall(top, floorZ, tris, zBed, out, clear = () => true, kinds = { slim: true }) {
  const n = top.length;
  if (n < 2) return 0;
  const a = top[0], b = top[n - 1];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 1e-6) return 0;
  let height = 0;
  for (let i = 0; i < n; i++) height = Math.max(height, top[i][2] - PROP.gap - floorZ(i));
  const slim = !!kinds.slim && height > BRACE.aspect * len;
  const tall = !!kinds.tall && (height > BRACE.tallH || (height > BRACE.slimH && height > BRACE.aspect * len));
  if (!slim && !tall) return 0;
  const dx = (b[0] - a[0]) / len, dy = (b[1] - a[1]) / len;
  const reach0 = tall ? Math.max(BRACE.minReach, PROP.footRatio * height) : PROP.footRatio * height;
  // ends only for a slim wall; face pairs at the middle of each faceStep share of a
  // tall one (one pair, at the middle station, otherwise). A tall wall's face pairs
  // rise tallRise; a slim wall's ribs keep rise.
  const ribs = slim ? [[0, [-dx, -dy], BRACE.rise], [n - 1, [dx, dy], BRACE.rise]] : [];
  const pairs = tall ? Math.max(1, Math.round(len / BRACE.faceStep)) : 1;
  const faceRise = tall ? BRACE.tallRise : BRACE.rise;
  for (let j = 0; j < pairs; j++) {
    const i = Math.round((n - 1) * (j + 0.5) / pairs);
    ribs.push([i, [dy, -dx], faceRise], [i, [-dy, dx], faceRise]);
  }
  let built = 0;
  for (const [i, d, rise] of ribs) {
    const fz = floorZ(i), onPart = fz > zBed + BRACE.onPlate;
    if (onPart && !kinds.onPart) continue;
    // on the part the rib stands footGap over it, as its wall's bottom does (sweep.js)
    const base = onPart ? fz + PROP.footGap : zBed;
    // under the tip taper: the contact and its breakaway stay exactly as they were
    const stem = Math.min(rise * (top[i][2] - PROP.gap - base), top[i][2] - PROP.gap - PROP.tipH - 1 - base);
    if (stem < PROP.baseH + 1) continue;
    for (let reach = reach0; reach >= BRACE.minReach; reach /= 2) {
      const [ox, oy] = kinds.shift?.[i] ?? [0, 0];
      const r = rib(tris, [top[i][0] + ox, top[i][1] + oy], d, base, stem, reach, PROP.th, onPart ? fz : null);
      if (r && clear(r)) { out.push(...r); built++; break; }
    }
  }
  return built;
}
