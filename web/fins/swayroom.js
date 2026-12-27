/**
 * Room for sway braces among the traced fins (Sway on). The braces are built last, but
 * their feet are found first and the fins stop short of them, or there would be no room
 * left for a brace on many parts. Holding the overhang comes first, though: a foot that
 * leaves red bare which a fin there would hold gives its place up, and that brace then
 * stands where it still fits once the fins are in, or is skipped and counted.
 *
 * Sway is the user's own ask (as PROP.edgeFlatDegSway has it), so it isn't left with no
 * brace at all over a little red: if none would stand, the feet keep their places, as
 * long as they cost no overhang more than SHARE of itself.
 */
import { SWAY } from '../sway.js';
import { PROP } from '../prop/config.js';
import { apartFrom } from './apart.js';
import { bareArea, bareByRegion, fillReach, nearKeepOut } from './fill.js';

const SHARE = 0.1;   // of one overhang's red that a pose's only braces may leave bare
const COST = 5;      // mm2: less than this is no loss, whatever its share

/** The feet of `ribs` (buildSwayBraces) as fill.js's keep-out: [{ foot, need }]. */
const feetOf = (ribs) => ribs.map((r) => ({ foot: r.foot, need: r.halfW + SWAY.wallHalf + SWAY.clearance + PROP.th + 1 }));

/** What a brace built after `built`'s fins keeps clear of (buildSwayBraces `avoid`): the
 *  solids themselves, and their centre lines for its cross ribs. */
export const amongFins = (built) => ({
  walls: (built.fins ?? []).map((f) => f.line).filter((l) => Array.isArray(l) && l.length),
  clear: apartFrom(built.triangles, SWAY.clearance),
});

/**
 * `build(swayKeepOut)` builds the pose with the fins off those feet, `standing(built)`
 * says how many braces would stand among its fins; returns the build to use. Three more
 * builds at most, and none when no foot has bare red beside it and a brace stands.
 */
export function withSwayRoom(topo, result, rot, opts, ribs, build, standing) {
  const feet = feetOf(ribs), first = build(feet);
  // (a stopped live build lands as the walls shown, which were the first build's)
  if (!feet.length || opts.fillStopAt !== undefined) return first;
  const room = roomFor(topo, result, rot, opts, feet, first, build, standing);
  // no brace stands after all: nothing to have kept a fin off for
  return standing(room) ? room : build([]);
}

function roomFor(topo, result, rot, opts, feet, first, build, standing) {
  const reach = fillReach(Math.max(0, Math.min(1, opts.coverage ?? 0.5)));
  const regionOf = new Map(result.regions.flatMap((g, ri) => g.faces.map((f) => [f, ri])));
  // per foot, the bare red a fin kept off it would have reached: overhang -> mm2
  const besideOf = (built) => {
    const { points, sourceFaces } = bareArea(topo, result, rot, opts, built, true);
    const by = feet.map(() => new Map());
    points.forEach((p, i) => {
      const ri = sourceFaces[i].map((f) => regionOf.get(f)).find((r) => r !== undefined);
      if (ri === undefined) return;
      feet.forEach((k, j) => {
        if (nearKeepOut(p, [{ foot: k.foot, need: k.need + reach }])) by[j].set(ri, (by[j].get(ri) ?? 0) + p[3]);
      });
    });
    return by;
  };
  const before = besideOf(first), suspect = before.map((by) => [...by.values()].some((a) => a >= COST));
  if (!suspect.includes(true)) return first;
  const free = build(feet.filter((_, i) => !suspect[i])), after = besideOf(free);
  const best = bareByRegion(topo, result, rot, opts, free);
  // the overhangs a build leaves more of bare than the one without those feet does (red
  // bare for another reason -- too shallow, no way down -- is bare in both)
  const lost = (built, share) => bareByRegion(topo, result, rot, opts, built).flatMap((r, ri) => {
    const loss = r.bare - best[ri].bare;
    return loss >= COST && loss > share * r.total ? [ri] : [];
  });
  const spoilt = lost(first, 0);
  if (!spoilt.length) return first;
  const gives = feet.map((_, i) => suspect[i]
    && spoilt.some((ri) => (before[i].get(ri) ?? 0) - (after[i].get(ri) ?? 0) >= COST));
  let held = free;
  if (!gives.every((g, i) => g === suspect[i])) {
    const some = build(feet.filter((_, i) => !gives[i]));
    if (!lost(some, 0).length) held = some;
  }
  return !standing(held) && !lost(first, SHARE).length ? first : held;
}
