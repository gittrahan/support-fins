/**
 * Bridge counterbores (#504, web/counterbore.js) on the page: the live part's
 * downward counterbores get the stepped bridging trick cut in before its fins are
 * built, so the fins, the readout and the export are all for the part that prints.
 *
 * Which faces are a ceiling depends on the pose, and the steps on the layer grid,
 * so the cut is made for one pose and one set of layer fields (its `key`) and put
 * back as modelled when either changes: a turn shows the part as modelled, and its
 * release (the next build) cuts it again. The cut lives on the part's mesh
 * (userData.step: the key, the part as modelled, the cutters), so it travels with a
 * model parked on a plate and comes back with it.
 *
 * "Bridge counterbores" (Settings, ticked by default) shows only when the part, as
 * posed, has one; unticked, the part is built and exported as modelled.
 */
import * as THREE from 'three';
import { findCounterbores } from '../counterbore.js';
import { stepCounterbores } from '../counterbore-cut.js';
import { analyze } from '../overhangs.js';
import { el } from './dom.js';
import { t, tn } from './i18n.js';

/** The layer grid the steps snap to: the page's Layer height and First layer. */
let gridOf = () => ({ levels: null, layerHeight: 0.2 });
export function setStepGrid(fn) { gridOf = fn; }

const ticked = () => el('step-bores').checked;
/** What a cut is for: the pose (rounded, so a float wobble isn't a new pose), the
 *  layer fields and the box. */
export const stepKey = (rot) => JSON.stringify([Array.from(rot, (v) => Math.round(v * 1e6)), gridOf(), ticked()]);

function setGeometry(mesh, positions, colors) {
  const g = mesh.geometry;
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(positions.length), 3));
  g.userData.colors = colors ?? undefined;
  if (colors == null) delete g.userData.colors;
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
}

/** Put a stepped mesh back as modelled: its topology as modelled, or null when it
 *  was not stepped. */
export function unstep(mesh) {
  const s = mesh?.userData.step;
  if (!s) return null;
  setGeometry(mesh, s.uncut.positions, s.uncut.colors);
  delete mesh.userData.step;
  return s.uncut.topology;
}

/** The part's positions as modelled (Scale scales those, never the cut). */
export const modelledPositions = (mesh) => mesh.userData.step?.uncut.positions ?? mesh.geometry.getAttribute('position').array;
export const modelledColors = (mesh) => (mesh.userData.step ? mesh.userData.step.uncut.colors : mesh.geometry.userData.colors);

/** The cutters, in the part's centred frame: a 3MF that keeps a slicer's negative
 *  parts (#104) writes the part uncut, so the steps go with it as one more. */
export const stepCutters = (mesh) => mesh?.userData.step?.cutters ?? [];

// the last look at the live part: how many it has as posed (shown or not), for the
// box and the readout, and a pose known to need no cut (a settings change doesn't
// look again)
let found = 0;
let none = null;          // { topology, key, found }
let job = 0;
let cutting = 0;          // the live part's cut in flight (its build waits on it)
let inflight = null;      // { key, topology } it is for
/** Is the live part being cut? An export waits as for a build (finbuild.js buildPending). */
export const stepping = () => cutting > 0;

/** The box and the readout line, for the live part. */
export function syncStepUI(mesh) {
  const step = mesh?.userData.step, n = step?.count ?? found;
  el('step-bores-fld').hidden = !n;
  el('s-bores-dt').hidden = el('s-bores').hidden = !n;
  el('s-bores').textContent = !n ? '' : step
    ? tn('{n} bridged in steps', '{n} bridged in steps', n) : tn('{n} as modelled', '{n} as modelled', n);
  el('s-bores').title = n ? t('Downward counterbores: the first layer over each ceiling is a slot across the recess and the next a rectangle round the hole, so they print as bridges, flat, with nothing to clean up.') : '';
}

/**
 * Make `mesh` (with `topology`, posed `rot`) cut right for this pose and these
 * settings: put back as modelled when its cut is for another, cut when the box is
 * ticked and it has a counterbore. Returns its topology now (the same one when
 * nothing changed) and how many it has as posed; `stale()` true after the cut means
 * a newer request owns the mesh, and it is left as it was.
 */
export async function stepMesh(mesh, topology, rot, threshold, stale = () => false) {
  const key = stepKey(rot), s = mesh.userData.step;
  if (s && s.key === key) return { topology, found: s.count };
  if (s) topology = unstep(mesh);
  const grid = gridOf();
  const result = analyze(topology, threshold, rot);
  const bores = findCounterbores(topology, result, rot, grid);
  if (!bores.length || !ticked()) return { topology, found: bores.length };
  const colors = mesh.geometry.userData.colors;
  let r = null;
  try { r = await stepCounterbores({ positions: topology.pos, colors }, topology, result, rot, { threshold, ...grid }); }
  catch (err) { console.warn('counterbore steps failed; building as modelled', err); }
  if (!r || stale() || mesh.userData.step) return { topology, found: r ? bores.length : 0, failed: !r };
  mesh.userData.step = { key, count: r.bores.length, cutters: r.cutters, uncut: { positions: topology.pos, colors, topology } };
  setGeometry(mesh, r.positions, r.colors);
  return { topology: r.topology, found: r.bores.length };
}

/**
 * Before the live part's fins are built: is its cut right for this pose and these
 * settings? True when the build has to wait -- the part was put back as modelled or
 * is being cut, and `reshade` re-analyses it (and so asks again) once it is -- false
 * to build now.
 * @param live { mesh, topology, result (its analysis as posed), rot, threshold, setTopology, reshade, waiting }
 */
export function stepGate({ mesh, topology, result, rot, threshold, setTopology, reshade, waiting }) {
  const key = stepKey(rot), s = mesh.userData.step;
  if (s && s.key === key) { syncStepUI(mesh); return false; }
  if (s) { setTopology(unstep(mesh)); reshade(); return true; }
  // the same cut already on its way (a slider dragged meanwhile): wait for it
  if (cutting && inflight?.key === key && inflight.topology === topology) { waiting(); return true; }
  if (none && none.topology === topology && none.key === key) { found = none.found; syncStepUI(mesh); return false; }
  const grid = gridOf();
  found = findCounterbores(topology, result, rot, grid).length;
  if (!found || !ticked()) { none = { topology, key, found }; syncStepUI(mesh); return false; }
  const id = ++job;
  inflight = { key, topology };
  waiting();
  cutting++;
  stepMesh(mesh, topology, rot, threshold, () => id !== job).finally(() => cutting--).then((r) => {
    if (id !== job) return;
    inflight = null;
    if (r.failed || !mesh.userData.step) { none = { topology, key, found: 0 }; found = 0; }
    else setTopology(r.topology);
    syncStepUI(mesh);
    reshade();
  });
  return true;
}

/** A new part, or none: forget the last look. */
export function forgetSteps() { found = 0; none = null; inflight = null; job++; syncStepUI(null); }
