// Project mode's half of write.js strandedFrom (#476): which of an object's fins
// can stand as their own "<name> supports" object, and which have to become a
// part of the model. The rule and the split are the site's; this only puts the
// engine's triangles in print space first.
import { strandedFrom, splitMaterialAt, negativesReach, PLATE_Z } from '../../web/threemf.js';

/** One role of `extras` from readThreeMFParts, as negativesReach reads it. */
const soup = (flat) => Array.from({ length: flat.length / 3 }, (_, i) => [flat[3 * i], flat[3 * i + 1], flat[3 * i + 2]]);

/** The model the fins were built against (-offset.z is its lowest point) starts above
 *  the bed: a part under it wasn't analysed, or the object floats. */
export const startsAboveBed = (offset) => -offset.z > PLATE_Z;

// Keep the same point representation as the site writer. In particular, do
// not round the partition coordinates back to the engine's float32 soup.
export function printSpaceParts({ triangles, materialParts, offset }, filament) {
  return (materialParts ?? [{ triangles, filament }]).map((part) => {
    const points = [];
    for (let i = 0; i < part.triangles.length; i += 3) {
      points.push([part.triangles[i] - offset.x, part.triangles[i + 1] - offset.y, part.triangles[i + 2] - offset.z]);
    }
    return { ...part, triangles: points };
  });
}

/** Split print-space parts between a separate supports object and the model.
 *  If the model floats or a cutter could cut the moved fins, keep all parts
 *  separate and report why. Load cutters only when a move is needed. */
export async function strandProject(parts, offset, negatives) {
  const keep = (refused) => ({ own: parts, onPart: [], refused });
  if (startsAboveBed(offset)) return keep('floating');
  // One height sweep across all roles: a tine can start well above the
  // bed while its body keeps the supports object printable up to it.
  const cut = strandedFrom(...parts.map((part) => part.triangles));
  if (cut === Infinity) return keep(null);
  const split = parts.map((part) => splitMaterialAt(part, cut));
  let own = split.map(([part]) => part).filter((p) => p.triangles.length);
  let onPart = split.map(([, part]) => part).filter((p) => p.triangles.length);
  // As in the site writer, never leave only the crest in its own object.
  if (!own.some((p) => !p.role || p.role === 'body')) {
    own = [];
    onPart = parts;
  }
  const cutters = (await negatives()).map((p) => ({ kind: 'negative', tris: soup(p) }));
  if (cutters.length && negativesReach(cutters, onPart.flatMap((p) => p.triangles))) return keep('negative');
  return { own, onPart, refused: null };
}
