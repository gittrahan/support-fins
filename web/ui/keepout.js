/**
 * Keep out (local issue 084, GitHub #531): drag a rectangle on the plate and Auto and
 * Full stand no support in it, at any height; a click on one takes it away. The
 * overhang above it is still wanted, so walls beside it hold what they can reach, where
 * Leave bare (ui/leavebare.js) gives an overhang up.
 *
 * An area is four corners and the up direction in the part's own frame
 * (fins/keepout.js), so it turns with the part about Z. It is an area of the PLATE:
 * once the part is tilted it means nothing, so it goes, with a line in the readout, and
 * Undo brings both back. A ring drag only hides it until the release.
 *
 * The areas travel with the part as Leave bare's marks do: undo (ui/history.js), a model
 * parked on a plate, a saved session (ui/session.js).
 */
import * as THREE from 'three';
import { el } from './dom.js';
import { t } from './i18n.js';
import { renderer, camera, controls, scene, raycaster, pointer, viewport, requestRender } from './scene.js';
import { planeBusy } from './section.js';
import { setGizmo, layActive, cancelLay } from './pose.js';
import { part, rotM3 } from './part.js';
import { finsVisible, autoLike, drawAugment, setDrawAugment, syncAugmentUI } from './settings.js';
import { clearPreview, syncDrawControls } from './walls.js';
import { histPush } from './history.js';
import { setMove } from './move.js';
import { cancelBare } from './leavebare.js';
import { uiLocked } from './lock.js';
import { areaLevel, nearArea } from '../fins/keepout.js';

const MIN_SIDE = 2;      // mm: a smaller rectangle is a click or a slip
const SNAP = 0.5;        // mm: the corners land on halves
const COLOR = 0xe08a2e;

export let keepAreas = [];       // [{ corners: [[x, y, z] x 4], up: [x, y, z] }], the part's frame
export let keepMode = false;     // armed: a drag draws an area, a click on one removes it
export let keepCleared = 0;      // areas the last tilt took, for the readout
let clearedAt = '';              // ...and the pose it left, which says it until the next turn
let refresh = () => {}, cancelOthers = () => {};     // set by app.js (no import cycle)
export function setKeepHooks(rebuild, exclusive) { refresh = rebuild; cancelOthers = exclusive; }

export const keepActive = () => finsVisible && autoLike() && keepMode && !!part;

const copy = (areas) => (areas ?? []).map((a) => ({ corners: a.corners.map((c) => [...c]), up: [...a.up] }));
/** The areas as a snapshot keeps them (history.js). */
export const copyAreas = () => copy(keepAreas);
/** The build request's areas (finOpts): none, rather than an empty list. */
export const keepOpt = (areas = keepAreas) => (areas?.length ? copy(areas) : undefined);

// ---- on the plate ----------------------------------------------------------

// The footprints lie on the bed in world space, not under the part: a mesh on the part
// would be cut, picked and exported with it. The fill hides behind the part as the bed
// does; the outline shows through it, or an area under a wide part couldn't be seen.
const group = new THREE.Group();
scene.add(group);
const fill = new THREE.MeshBasicMaterial({ color: COLOR, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false });
const line = new THREE.LineBasicMaterial({ color: COLOR, transparent: true, opacity: 0.95, depthTest: false });

function footprint(corners) {
  const at = (i) => [corners[i][0], corners[i][1], 0.15];
  const f = new THREE.BufferGeometry(), l = new THREE.BufferGeometry();
  f.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap(at), 3));
  l.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 3].flatMap(at), 3));
  const loop = new THREE.LineLoop(l, line);
  loop.renderOrder = 9;
  group.add(new THREE.Mesh(f, fill), loop);
}

/** An area's corners on the plate as the part sits now. */
function onPlate(area) {
  part.updateMatrixWorld();
  return area.corners.map((c) => { const p = part.localToWorld(new THREE.Vector3(...c)); return [p.x, p.y]; });
}

/** Draw the areas where they lie now (and the one being drawn). */
function show() {
  for (const m of group.children) m.geometry.dispose();
  group.clear();
  if (part && finsVisible && autoLike()) {
    for (const a of keepAreas) if (areaLevel(a, rotM3.elements)) footprint(onPlate(a));
    if (drag?.to) footprint(rect(drag.from, drag.to));
  }
  requestRender();
}

/** The part was turned or reseated (part.js shade): the areas follow it, and once it is
 *  `settled` (no ring drag) in a tilted pose they go. */
export function poseKeepOut(settled) {
  if (settled) {
    const n = keepAreas.length;
    keepAreas = keepAreas.filter((a) => areaLevel(a, rotM3.elements));
    const pose = part?.quaternion.toArray().join() ?? '';
    if (keepAreas.length < n) { keepCleared = n - keepAreas.length; clearedAt = pose; }
    else if (pose !== clearedAt) keepCleared = 0;
  }
  show();
}

// ---- drawing ----------------------------------------------------------------

const bed = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), hit = new THREE.Vector3();
const snap = (v) => Math.round(v / SNAP) * SNAP;
const rect = (a, b) => [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];

function bedAt(e) {
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  return raycaster.ray.intersectPlane(bed, hit) ? [hit.x, hit.y] : null;
}
/** The newest area under the pointer, or -1. */
function areaAt(e) {
  const p = bedAt(e);
  if (!p) return -1;
  return keepAreas.findLastIndex((a) => {
    const c = onPlate(a);
    const s = c.reduce((n, q, i) => n + q[0] * c[(i + 1) % 4][1] - c[(i + 1) % 4][0] * q[1], 0);
    return nearArea(p[0], p[1], [s < 0 ? c.reverse() : c]);
  });
}

let drew = false;        // the release in hand drew an area: not also a click on it
let drag = null;         // { from, to, id }: the rectangle being drawn, on the plate

// Before the orbit controls see the press (capture, on an ancestor), as Move's is: with
// Keep out armed the left button draws; the other buttons and the wheel still navigate.
viewport.addEventListener('pointerdown', (e) => {
  drew = false;
  if (!keepActive() || uiLocked() || e.target !== renderer.domElement) return;
  if (drag) { endDrag(false); return; }        // a second finger: a pinch, not a rectangle
  if (e.button !== 0 || e.ctrlKey || planeBusy()) return;
  const from = bedAt(e);
  if (!from) return;
  drag = { from: from.map(snap), to: null, id: e.pointerId };
  controls.enabled = false;
  renderer.domElement.setPointerCapture(e.pointerId);
}, true);

/** Pointer move while armed: stretch the rectangle, or point at the one a click removes. */
export function hoverKeep(e) {
  if (!drag) { renderer.domElement.style.cursor = areaAt(e) >= 0 ? 'pointer' : 'crosshair'; return; }
  const to = e.pointerId === drag.id && bedAt(e);
  if (!to) return;
  drag.to = to.map(snap);
  el('keep-out-toggle').textContent = `${Math.abs(drag.to[0] - drag.from[0])} × ${Math.abs(drag.to[1] - drag.from[1])} mm`;
  show();
}

function endDrag(keep) {
  if (!drag) return;
  const { from, to } = drag;
  drag = null;
  controls.enabled = true;
  if (keep && to && part && Math.abs(to[0] - from[0]) >= MIN_SIDE && Math.abs(to[1] - from[1]) >= MIN_SIDE) {
    histPush();
    part.updateMatrixWorld();
    const up = new THREE.Vector3(0, 0, 1).applyQuaternion(part.quaternion.clone().invert());
    keepAreas = [...keepAreas, { corners: rect(from, to).map(([x, y]) => part.worldToLocal(new THREE.Vector3(x, y, 0)).toArray()), up: up.toArray() }];
    keepCleared = 0;
    drew = true;
    refresh();
  }
  show();
  syncKeepUI();
}
renderer.domElement.addEventListener('pointerup', (e) => { if (e.pointerId === drag?.id) endDrag(true); });
renderer.domElement.addEventListener('pointercancel', (e) => { if (e.pointerId === drag?.id) endDrag(false); });

/** A click while armed: take away the area under the pointer. */
export function clickKeep(e) {
  if (drew) return;
  const i = areaAt(e);
  if (i < 0) return;
  histPush();
  keepAreas = keepAreas.filter((_, k) => k !== i);
  keepCleared = 0;
  show();
  refresh();
}

// ---- the button -------------------------------------------------------------

/** Show the button with Remove fins (Auto and Full, fins on), lit while armed. */
export function syncKeepUI() {
  const b = el('keep-out-toggle');
  if (!b) return;
  const on = finsVisible && autoLike();
  b.hidden = !on;
  b.classList.toggle('primary', keepMode);
  b.textContent = t(keepMode ? 'Drag a box — Esc done' : 'Keep out');
  if (!on && keepMode) cancelKeep();
  show();                        // Draw, or fins off: the areas don't apply, so they don't show
}

/** Arm it. The pointer modes are exclusive. */
function beginKeep() {
  if (!part) return;
  if (drawAugment) { setDrawAugment(false); syncAugmentUI(); syncDrawControls(); }
  setMove(false);
  if (layActive()) cancelLay();
  cancelOthers();
  cancelBare();
  keepMode = true;
  clearPreview();
  setGizmo();
  syncKeepUI();
}

/** Disarm (Esc / right-click / re-toggle / another mode / a new part). */
export function cancelKeep() {
  if (!keepMode) return;
  keepMode = false;
  endDrag(false);
  renderer.domElement.style.cursor = '';
  setGizmo();
  syncKeepUI();
}

/** A new part: another model's areas mean nothing here. */
export function resetKeep() {
  keepAreas = [];
  keepCleared = 0;
  cancelKeep();
  show();
}

/** Undo/redo, a parked model made live, a saved session: put back its areas, disarmed. */
export function restoreKeep(areas) {
  keepAreas = copy(areas);
  if (keepMode) cancelKeep();
}

el('keep-out-toggle').addEventListener('click', () => {
  if (keepMode) cancelKeep();
  else beginKeep();
});
window.addEventListener('languagechange', () => syncKeepUI());
