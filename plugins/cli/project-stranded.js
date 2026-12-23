// Project mode's half of write.js strandedFrom (#476): which of an object's fins
// can stand as their own "<name> supports" object, and which have to become a
// part of the model. The rule and the split are the site's; this only puts the
// engine's triangles in print space first.
import { strandedFrom, splitAt, negativesReach } from '../../web/threemf.js';

/** One role of `extras` from readThreeMFParts, as negativesReach reads it. */
const soup = (flat) => Array.from({ length: flat.length / 3 }, (_, i) => [flat[3 * i], flat[3 * i + 1], flat[3 * i + 2]]);

/**
 * @param triangles  the engine's flat triangles; `offset` takes them to print space
 * @param negatives  async () => the object's negative parts, as flat print-space positions.
 *                   Only asked for when something is stranded.
 * @returns {{ own, onPart, refused }} flat print-space triangles (offset already applied):
 *   `own` for the supports object, `onPart` for a part of the model. `refused`: walls are
 *   stranded but a negative part reaches them, so all stay in `own` (in the model they
 *   would be cut away) and a slicer may refuse that object.
 */
export async function strandProject(triangles, offset, negatives) {
  const points = [];
  for (let i = 0; i < triangles.length; i += 3) {
    points.push([triangles[i] - offset.x, triangles[i + 1] - offset.y, triangles[i + 2] - offset.z]);
  }
  const [own, onPart] = splitAt(points, strandedFrom(points));
  const refused = onPart.length > 0
    && negativesReach((await negatives()).map((p) => ({ kind: 'negative', tris: soup(p) })), onPart);
  return refused ? { own: points.flat(), onPart: [], refused } : { own: own.flat(), onPart: onPart.flat(), refused };
}
