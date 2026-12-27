/**
 * Room for sway braces among the traced fins (Sway on). The braces are built last, but
 * their feet are found first and the fins stop short of them, or there would be no room
 * left for a brace on most parts. Holding the overhang comes first, though: a foot that
 * leaves red bare which a fin there would hold gives its place up, and that brace then
 * stands where it still fits once the fins are in, or is skipped and counted.
 */
import { SWAY } from '../sway.js';
import { PROP } from '../prop/config.js';
import { bareArea, fillReach, nearKeepOut } from './fill.js';

const COST = 5;   // mm2 of red a foot must leave bare to lose its place: below that a brace is worth more

/** The feet of `ribs` (buildSwayBraces) as fill.js's keep-out: [{ foot, need }]. */
const feetOf = (ribs) => ribs.map((r) => ({ foot: r.foot, need: r.halfW + SWAY.wallHalf + SWAY.clearance + PROP.th + 1 }));

/**
 * `build(swayKeepOut)` builds the pose with the fins off those feet; returns the build to
 * use. Two more builds at most, and none when no foot has bare red beside it.
 */
export function withSwayRoom(topo, result, rot, opts, ribs, build) {
  const feet = feetOf(ribs), first = build(feet);
  if (!feet.length) return first;
  const reach = fillReach(Math.max(0, Math.min(1, opts.coverage ?? 0.5)));
  // the bare red a fin kept off each foot would have reached, mm2 per foot, and in all
  const bareOf = (built) => {
    const { points, area } = bareArea(topo, result, rot, opts, built, true);
    return { area, beside: feet.map((k) => points.reduce((n, p) => n + (nearKeepOut(p, [{ foot: k.foot, need: k.need + reach }]) ? p[3] : 0), 0)) };
  };
  const before = bareOf(first).beside, suspect = before.map((a) => a >= COST);
  if (!suspect.includes(true)) return first;
  const free = build(feet.filter((_, i) => !suspect[i])), after = bareOf(free);
  // red bare for another reason (too shallow, no way down) stays bare without the foot:
  // that brace gets its place back, if the pose holds as much with it
  const costs = feet.map((_, i) => suspect[i] && before[i] - after.beside[i] >= COST);
  if (!costs.includes(true)) return first;
  if (costs.every((c, i) => c === suspect[i])) return free;
  const back = build(feet.filter((_, i) => !costs[i]));
  return bareOf(back).area < after.area + COST ? back : free;
}
