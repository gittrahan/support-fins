/**
 * What the panel says about a pose with nothing red on it. No overhang doesn't always
 * mean nothing to add: a part up on an edge or a point still needs holding, so the engine
 * gives it a bed pad (fins/seating.js) and often fins, and "No supports needed" above
 * them reads as a contradiction.
 *
 * Returns the sentences to show, in order, as i18n keys, and whether it is the green
 * all-clear.
 * @param pose.bedArea  mm^2 of the part flat on the plate (analyze's)
 * @param pose.dropped  overhangs too small to be counted as regions
 * @param pose.fins     fins on screen for this pose (0 until a build lands)
 */
import { FIN } from './fins/config.js';

export function clearNote({ bedArea, dropped = 0, fins = 0 }) {
  // the bed pad's own rule (fins.js), so the note and the pad can't disagree
  if (bedArea < FIN.padMinArea) {
    return { good: false, keys: [dropped ? 'Only small overhangs this way up.' : 'No overhangs this way up.',
      'It has little to stand on, though, so it needs a bed pad or fins to hold it.'] };
  }
  if (dropped) return { good: true, keys: ['Only small overhangs this way up.'] };
  // a part flat on the plate can still get fins against a leaning side
  if (fins) return { good: false, keys: ['No overhangs this way up.', 'The fins here just steady the part.'] };
  return { good: true, keys: ['No supports needed this way up.'] };
}

/** Did a build that placed no fins have nothing to place them for? The panel's Fins row
 *  then says "none needed", not the "none possible" of a placement that failed. Only for a
 *  part that sits flat: one on an edge wants fins, and has none because it is too narrow
 *  for them, or a Keep out area or Plate only is in the way. */
export function noFinsNeeded(result, built) {
  return !!result && !built.fins.length && result.rawRegionCount === 0
    && result.bedArea >= FIN.padMinArea && !built.keepOut && !built.skipped?.onPart
    && !built.unserved && !built.floating?.length && !built.sway?.reason;
}

/** A part that sits flat with no region to fin, so no fin was refused: there may be slivers,
 *  a start in midair, or a Keep out area that costs nothing, but nothing went wrong.
 *  Wider than noFinsNeeded: this keeps the verdict (verdict.js) from turning red. */
export function nothingRefused(result, built) {
  return !!result && !built.fins.length && !result.regions.length
    && result.bedArea >= FIN.padMinArea && !built.unserved && !built.floating?.length
    && !built.skipped?.onPart && !(built.keepOut?.bare >= 1);
}

/** Nothing red and no fin, but the part is up on an edge or a point: what it lacks is a
 *  hold on the plate, not a fin that failed. On a point with no pad there is a stronger
 *  message (ui/readout.js), so that one is left to it. */
export function littleToStandOn(result, built) {
  return !!result && !built.fins.length && !result.regions.length && result.bedArea < FIN.padMinArea
    && !built.unserved && !built.floating?.length && (built.seating?.kind !== 'point' || !!built.pad);
}
