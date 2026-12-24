/** What a click on a support may select (ui/remove.js, ui/walls.js). Pure. */

/** A support's ray hit, or null when the part's is nearer: it is hidden from the user. */
export const inFront = (hit, onPart) => (hit && !(onPart && onPart.distance < hit.distance) ? hit : null);

const drops = new Map();

/** One selection at a time. Each kind registers how to drop its own, and gets back the
 *  call to make before selecting, which drops every other kind's. */
export function selectionKind(kind, drop) {
  drops.set(kind, drop);
  return () => { for (const [k, f] of drops) if (k !== kind) f(); };
}
