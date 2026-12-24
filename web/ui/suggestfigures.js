/**
 * What the figures on the Suggest rows depend on (web/measurepose.js): the build a
 * click on a row would run. The rows show a figure only while this is unchanged.
 */
import { el } from './dom.js';
import { threshold } from './part.js';
import { finOpts } from './finbuild.js';
import { finsVisible } from './settings.js';
import { drawnWalls } from './walls.js';
import { removedSigs } from './remove.js';

/**
 * The request for measurePose, or null when a click's supports can't be measured
 * off the page: with fins off it builds none, and hand-placed supports are
 * re-stood by the page itself (walls.js sweepDrawn).
 */
export function figureRequest() {
  if (!finsVisible || drawnWalls.length) return null;
  // the island starts belong to the pose on screen: each pose finds its own
  const { islands, ...opts } = finOpts();
  return { opts, removed: [...removedSigs], stepBores: el('step-bores').checked };
}

/** Equal while figures measured under it still hold. */
export const figureKey = () => JSON.stringify([figureRequest(), threshold]);
