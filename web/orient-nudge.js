/**
 * Is another way up worth telling someone about, unasked (ui/orientnudge.js)? Pure.
 *
 * Both weights are of supports actually built: the ones on screen, and the ones a turn
 * to `best` would add (measurepose.js). No measured weight, no tip.
 */
export const NUDGE = {
  maxFaces: 100_000,   // a load bigger than this isn't ranked in the background
  minOver: 40,         // mm² of overhang as it stands: under this there is little to win
  minFree: 0.2,        // g now, for a pose with no supports at all
  minSaved: 0.5,       // g saved, else
  maxKept: 0.65,       // and this share of the weight now, at most
  moreBare: 15,        // mm² more overhang left unheld than now: past this it isn't a better print
};

/**
 * @param overArea   overhang as the part stands, mm²
 * @param grams      its supports now
 * @param best       the top ranked pose (orient.js)
 * @param bestGrams  what turning to it would add
 * @param bestWalls  the walls in that
 * @param bare       overhang left unheld now, mm²; bestBare: after the turn
 * @returns { kind: 'free' | 'less', grams, bestGrams, pct } or null
 */
export function orientNudge({ overArea, grams, best, bestGrams, bestWalls, bare, bestBare }) {
  if (!best || best.seating === 'point' || !(overArea >= NUDGE.minOver)
      || !(grams > 0) || !Number.isFinite(bestGrams)) return null;
  // lighter supports that leave more overhang bare are not a better print
  if (!(best.overArea <= overArea)) return null;
  // overhang the build puts no wall under is left bare, not saved
  if (best.regions > 0 && !(bestWalls > 0 && Number.isFinite(bestBare) && bestBare <= bare + NUDGE.moreBare)) return null;
  if (best.regions === 0 && bestGrams === 0) {
    return grams >= NUDGE.minFree ? { kind: 'free', grams, bestGrams, pct: 100 } : null;
  }
  if (grams - bestGrams < NUDGE.minSaved || bestGrams > grams * NUDGE.maxKept) return null;
  return { kind: 'less', grams, bestGrams, pct: Math.round(100 * (grams - bestGrams) / grams) };
}
