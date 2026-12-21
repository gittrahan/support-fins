/**
 * Joints for parts cut into pieces -- the entry point. Nothing on the site calls it
 * yet: the page comes after its mockup is approved.
 *
 * LAYOUT. The pieces live in web/joints/, each importing only the ones above it and
 * none of the fin code (cut.js, the Manifold loader, is the one shared file):
 *
 *   clip.js     the locking clip and its slot: chosen numbers, derived ones, flat
 *               outlines. Plain arithmetic
 *   solids.js   outlines -> solids, in the joint frame. The only file that touches
 *               Manifold
 *
 * No file here knows about a page, a worker or a file format, so the site, a worker,
 * the command line and the tests all run the same code.
 */
export { CLIP, clipEstimates, clipOutline, clipSpec, insetOutline, slotOutline, slotRoom } from './joints/clip.js';
export { chamferedPrism, clipBody, clipForPrint, clipSolid, slotSolid, trianglesOf, withSolids } from './joints/solids.js';
