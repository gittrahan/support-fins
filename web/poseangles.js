/**
 * The part's pose as three angles in degrees, and back. Pure: no DOM, no three.js.
 *
 * The convention is the slicers' (Orca, Bambu Studio, PrusaSlicer): turn about the
 * plate's X, then its Y, then its Z. Z comes last, so changing Z always spins the
 * part flat on the plate, whatever X and Y are. Quaternions are [x, y, z, w].
 */
const RAD = Math.PI / 180;

/** Into (-180, 180]; half a turn reads better as +180. */
export function wrap180(deg) {
  const v = ((deg + 180) % 360 + 360) % 360 - 180;
  if (Object.is(v, -0)) return 0;
  return v === -180 ? 180 : v;
}

/** To the hundredth of a degree the page shows, wrapped. */
export function tidyAngle(deg) {
  const v = Math.round(wrap180(deg) * 100) / 100;    // rounded last: wrapping adds noise
  return v === -180 ? 180 : v || 0;                  // (|| 0: no -0)
}

export function quatFromAngles([x, y, z]) {
  const [a, b, c] = [x, y, z].map((d) => d * RAD / 2);
  const cx = Math.cos(a), sx = Math.sin(a), cy = Math.cos(b), sy = Math.sin(b), cz = Math.cos(c), sz = Math.sin(c);
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ];
}

/** Whether two poses are the same, to about 0.002 degrees (q and -q are one pose). */
export const samePose = (p, q) =>
  1 - Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3]) < 1e-10;

/**
 * The angles of a pose, to the hundredth. Every pose has two triples, and the plain
 * one is often the ugly one: 180 about Y comes out as "X 180, Y 0, Z 180". The one
 * that turns less in total is given. With Y at +-90, X and Z turn the part the same
 * way, so all of it is given as Z.
 */
export function anglesFromQuat([x, y, z, w]) {
  const r00 = 1 - 2 * (y * y + z * z), r10 = 2 * (x * y + w * z), r20 = 2 * (x * z - w * y);
  const r21 = 2 * (y * z + w * x), r22 = 1 - 2 * (x * x + y * y);
  const flat = Math.hypot(r21, r22);
  const Y = Math.atan2(-r20, flat) / RAD;
  if (flat < 1e-6) {
    const r01 = 2 * (x * y - w * z), r11 = 1 - 2 * (x * x + z * z);
    return [0, Y, Math.atan2(-r01, r11) / RAD].map(tidyAngle);
  }
  const a = [Math.atan2(r21, r22) / RAD, Y, Math.atan2(r10, r00) / RAD].map(tidyAngle);
  const b = [a[0] + 180, 180 - a[1], a[2] + 180].map(tidyAngle);
  const cost = (v) => Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]);
  return cost(b) < cost(a) ? b : a;
}
