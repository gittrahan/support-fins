/**
 * Which parts are not to be offered another way up (ui/orientnudge.js). Imports nothing,
 * so Scale and a reopened session can say so without joining that module's import loop.
 */
export const settled = new WeakSet();      // ranked already, or posed by choice
export const told = new WeakSet();         // had the tip

/** The part's pose is somebody's choice (a session reopened). */
export const poseChosen = (part) => { settled.add(part); };

/** `was` came back as another mesh, `now` (Scale): a tip it has had isn't given twice. */
export function samePart(was, now) {
  if (told.has(was)) { told.add(now); settled.add(now); }
}
