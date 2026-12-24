/**
 * NUDGE -- a hand-placed wall whose foot would cut into the part slides out to where it fits.
 *
 * On a narrow ledge (GitHub #526) the foot is most of the ledge's depth, so nearly every
 * line drawn along it was refused as too close to the part, though a wall fits a
 * millimetre further out. The line moves square to itself, the smallest step that builds,
 * and only while all of it is still under the same overhang: never to hold something
 * else, never out into open air. Nor onto a support already standing (`clear`): the tool
 * moved it, so the tool looks. Curves and lines refused for any other reason stay refused.
 */
import { surfaceHitsAt } from './prop.js';
export const NUDGE = {
  step: 0.25,     // mm between tries
  max: 2,         // mm a line may move: past this it isn't the wall that was drawn
  sample: 1,      // mm between the points checked for the overhang above
  sameZ: 0.75,    // mm the overhang may rise or fall across one step: a jump is another surface
};
const down = (tris, x, y, z) => {
  let best = null;
  for (const [h, nz] of surfaceHitsAt(tris, x, y)) {
    if (nz < 0 && Math.abs(h - z) <= NUDGE.sameZ && (best === null || Math.abs(h - z) < Math.abs(best - z))) best = h;
  }
  return best;
};
/**
 * `build(a, b)` is the caller's drawnWall; `clear(tris)`: is a slid wall off every other
 * support? Returns `{ r, a, b, moved }`: its result, the
 * line it was built on ([x, y, z] ends) and how far that is from the drawn one (mm). When
 * nothing nearby fits, the first refusal comes back with the line as drawn.
 */
export function nudgedWall(a, b, tris, build, clear = () => true) {
  const first = build(a, b);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (first.ok || !first.footCuts || !(len > 0)) return { r: first, a, b, moved: 0 };
  const px = -(b[1] - a[1]) / len, py = (b[0] - a[0]) / len;
  const n = Math.max(1, Math.ceil(len / NUDGE.sample));
  // each side's own heights, followed step by step so a sloped overhang is followed too
  const sides = [1, -1].map((s) => ({ s, z: Array.from({ length: n + 1 }, (_, i) => a[2] + (b[2] - a[2]) * i / n) }));
  for (let d = NUDGE.step; d <= NUDGE.max + 1e-9 && sides.length; d += NUDGE.step) {
    for (const side of [...sides]) {
      const at = (i) => [a[0] + (b[0] - a[0]) * i / n + px * d * side.s, a[1] + (b[1] - a[1]) * i / n + py * d * side.s];
      const z = side.z.map((h, i) => down(tris, ...at(i), h));
      if (z.includes(null)) { sides.splice(sides.indexOf(side), 1); continue; }
      side.z = z;
      const p = [...at(0), z[0]], q = [...at(n), z[n]], r = build(p, q);
      if (r.ok && clear(r.tris)) return { r, a: p, b: q, moved: d };
    }
  }
  return { r: first, a, b, moved: 0 };
}
