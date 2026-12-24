/**
 * Proactive background auto-orientation nudge ("2-Click Best Print").
 *
 * Pure decision logic with zero DOM dependencies: given the current pose's
 * overhangs / support grams and the top-ranked candidate pose from
 * suggestOrientations(), decide whether the improvement is large enough to
 * surface a one-click rotation banner. The user still rotates — this only
 * recommends when the win is unambiguous (support-free, or a major reduction).
 */

export const ORIENT_NUDGE_MAX_FACES = 200_000;
export const ORIENT_NUDGE_MIN_OVER = 40;   // mm²

/**
 * Decide whether to show an orientation nudge for `best`.
 * Returns null when the current pose already needs little/no support, when
 * `best` balances on a point, or when the improvement isn't large enough to
 * justify a banner.
 */
export function pickOrientNudge({
  currentOverArea,
  currentRegions,
  currentGrams,
  best,
  bestGrams,
} = {}) {
  if (!best || best.seating === 'point' || !currentRegions || !(currentOverArea >= ORIENT_NUDGE_MIN_OVER)) {
    return null;
  }

  // Support-free win: the best pose needs no supports at all.
  if (best.regions === 0) {
    return {
      kind: 'free',
      savedPct: 100,
      currentGrams: currentGrams ?? null,
      bestGrams: 0,
    };
  }

  // Major reduction: overhang area drops by > 45%.
  if (best.overArea < currentOverArea * 0.55) {
    if (
      Number.isFinite(currentGrams) && currentGrams > 0
      && Number.isFinite(bestGrams) && bestGrams >= 0
    ) {
      if (bestGrams < currentGrams * 0.65 && (currentGrams - bestGrams) >= 0.5) {
        const savedPct = Math.round(100 * (currentGrams - bestGrams) / currentGrams);
        return { kind: 'less', savedPct, currentGrams, bestGrams };
      }
      return null;
    }
    const savedPct = Math.round(100 * (currentOverArea - best.overArea) / currentOverArea);
    return { kind: 'less', savedPct, currentGrams: null, bestGrams: null };
  }

  return null;
}
