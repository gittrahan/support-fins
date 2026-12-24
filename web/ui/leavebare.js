/**
 * Leave bare (local issue 084, GitHub #531): click an overhang to say it prints fine
 * unsupported. Auto and Full then place nothing under it and lay their other walls
 * as if it weren't there, where Remove fins (ui/remove.js) drops a fin after the build
 * and leaves a hole. Click it again to support it after all.
 *
 * A mark is the clicked point on the part, in the part's own frame (the topology's,
 * like a drawn wall's ends): fins/leavebare.js finds the overhang it sits on in each
 * pose, so a mark holds through a turn and a counterbore re-cut. The marked faces
 * paint in their own shade, the Overhangs line counts them, and the readout says what
 * was left bare -- the user's choice, kept apart from what no wall could reach.
 *
 * The marks travel with the part as the removed fins do: undo (ui/history.js), a
 * model parked on a plate (its snapshot), a saved session (ui/session.js).
 */
import * as THREE from 'three';
import { el } from './dom.js';
import { t } from './i18n.js';
import { renderer, camera, raycaster, pointer, clip } from './scene.js';
import { keptHit } from './section.js';
import { setGizmo, layActive, cancelLay } from './pose.js';
import { part, topology, lastResult, paintOverhangs } from './part.js';
import { finsVisible, autoLike, drawAugment, setDrawAugment, syncAugmentUI } from './settings.js';
import { clearPreview, syncDrawControls } from './walls.js';
import { histPush } from './history.js';
import { setMove } from './move.js';
import { bareMask, overhangPatches } from '../fins/leavebare.js';

export let bareMarks = [];       // [[x, y, z]], points on the part in its own frame
export let bareMode = false;     // armed: hover lights an overhang, click marks or unmarks it
let refresh = () => {};          // rebuild the fins (ui/finbuild.js refreshFins, set by app.js)
export function setBareRefresh(fn) { refresh = fn; }

export const bareActive = () => finsVisible && autoLike() && bareMode && !!part;

// The overhang patches of one analysis, for hover and click: found once per pose,
// not per pointer move.
let patchesFor = null, patches = null;
function patchesOf(res) {
  if (patchesFor !== res || patches?.length !== topology.nFaces) {
    patches = overhangPatches(topology, res.over);
    patchesFor = res;
  }
  return patches;
}

/** The faces the marks leave bare in `res` (the page's analysis), or null. */
export function pageBareMask(res = lastResult) {
  if (!bareMarks.length || !res || !topology) return null;
  return bareMask(topology, res, bareMarks, patchesOf(res));
}

/** The build request's marks (finOpts): none, rather than an empty list. */
export const bareOpt = (marks = bareMarks) => (marks?.length ? marks.map((p) => [...p]) : undefined);

// The hovered overhang, drawn over the part in the marked shade (or the plain
// red, over a marked one: a click would give it back its support). Drawn over the
// fins too: they stand right under the overhang and would hide it, and only an
// overhang the pointer sees first on the part lights up.
const hoverMat = new THREE.MeshBasicMaterial({
  color: 0x8f86c9, transparent: true, opacity: 0.6, side: THREE.DoubleSide,
  depthTest: false, clippingPlanes: clip,
});
let hoverMesh = null, hoverRoot = -1;

export function clearBareHover() { clearHover(); }
function clearHover() {
  if (hoverMesh) { hoverMesh.removeFromParent(); hoverMesh.geometry.dispose(); hoverMesh = null; }
  hoverRoot = -1;
}

/** The overhang face under the pointer: { face, point (part frame) }, or null. */
function pickOverhang(ev) {
  if (!part || !topology || !lastResult) return null;
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = keptHit(raycaster.intersectObject(part, false));
  if (!hit || hit.faceIndex == null || !lastResult.over[hit.faceIndex]) return null;
  // The mark is pulled into its face: a hit on an edge it shares with a face that
  // isn't overhang would otherwise find that face nearest, and mark nothing.
  const p = part.worldToLocal(hit.point.clone()), P = topology.pos, o = hit.faceIndex * 9;
  const c = [0, 1, 2].map((k) => (P[o + k] + P[o + 3 + k] + P[o + 6 + k]) / 3);
  return { face: hit.faceIndex, point: [p.x, p.y, p.z].map((v, k) => 0.3 * v + 0.7 * c[k]) };
}

/** Pointer move while armed: light the overhang a click would mark. */
export function hoverBare(ev) {
  const hit = pickOverhang(ev);
  renderer.domElement.style.cursor = hit ? 'pointer' : '';
  if (!hit) { clearHover(); return; }
  const root = patchesOf(lastResult)[hit.face];
  if (root === hoverRoot) return;
  clearHover();
  const marked = pageBareMask()?.[hit.face];
  const src = part.geometry.getAttribute('position').array, P = patches, out = [];
  for (let f = 0; f < topology.nFaces; f++) if (P[f] === root) for (let k = 0; k < 9; k++) out.push(src[f * 9 + k]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  hoverMat.color.setHex(marked ? 0xff5a4d : 0x8f86c9);
  hoverMesh = new THREE.Mesh(g, hoverMat);
  hoverMesh.renderOrder = 10;
  part.add(hoverMesh);          // the part's own frame: it turns and moves with it
  hoverRoot = root;
}

/** A click while armed: mark the overhang under the pointer, or unmark it. */
export function clickBare(ev) {
  const hit = pickOverhang(ev);
  if (!hit) return;
  histPush();
  const mask = pageBareMask();
  if (mask?.[hit.face]) {
    // every mark that names this overhang goes (two clicks on it made two)
    const P = patchesOf(lastResult), root = P[hit.face];
    bareMarks = bareMarks.filter((m) => !bareMask(topology, lastResult, [m], P)?.[root]);
  } else {
    bareMarks = [...bareMarks, hit.point];
  }
  clearHover();
  paintOverhangs();
  refresh();
  syncBareUI();
}

/** Show the button with Remove fins (Auto and Full, fins on), lit while armed. */
export function syncBareUI() {
  const b = el('leave-bare-toggle');
  if (!b) return;
  const show = finsVisible && autoLike();
  b.hidden = !show;
  b.classList.toggle('primary', bareMode);
  b.textContent = t(bareMode ? 'Click an overhang — Esc done' : 'Leave bare');
  if (!show && bareMode) cancelBare();
}

/** Arm it. The pointer modes are exclusive: Add a fin, Move and Remove fins go. */
function beginBare() {
  if (!part) return;
  if (drawAugment) { setDrawAugment(false); syncAugmentUI(); syncDrawControls(); }
  setMove(false);
  if (layActive()) cancelLay();
  cancelOthers();
  bareMode = true;
  clearPreview();
  setGizmo();
  syncBareUI();
}
let cancelOthers = () => {};     // ui/remove.js's cancelRemove, set by app.js (no import cycle)
export function setBareExclusive(fn) { cancelOthers = fn; }

/** Disarm (Esc / right-click / re-toggle / mode switch / a new part). */
export function cancelBare() {
  if (!bareMode) return;
  bareMode = false;
  clearHover();
  renderer.domElement.style.cursor = '';
  setGizmo();
  syncBareUI();
}

/** A new part: marks on another model's faces mean nothing here. */
export function resetBare() {
  bareMarks = [];
  cancelBare();
}

/** Undo/redo, a parked model made live, a saved session: put back its marks, disarmed. */
export function restoreBare(marks) {
  bareMarks = (marks ?? []).map((p) => [...p]);
  if (bareMode) cancelBare();
}

const MAX_SEED_MARKS = 64;

/**
 * Seed Leave bare marks from imported 3MF painted support blocker face indices
 * on `topology` (after setPart). Picks one representative face centroid per
 * connected overhang patch when lastResult is available, or per connected face
 * cluster otherwise, capped to keep bareMarks compact. Does not push undo history.
 */
export function seedBareFromFaces(faceIndices) {
  if (!topology || !faceIndices?.length) return 0;
  const n = topology.nFaces;
  const valid = [];
  const seen = new Set();
  for (const raw of faceIndices) {
    const f = Math.trunc(raw);
    if (f >= 0 && f < n && !seen.has(f)) { seen.add(f); valid.push(f); }
  }
  if (!valid.length) return 0;

  const pickByRoots = (roots, faces) => {
    const groups = new Map();
    for (const f of faces) {
      const r = roots[f];
      if (r < 0) continue;
      const area = topology.area?.[f] ?? 1;
      const g = groups.get(r);
      if (!g) groups.set(r, { face: f, bestArea: area, totalArea: area });
      else {
        g.totalArea += area;
        if (area > g.bestArea) { g.face = f; g.bestArea = area; }
      }
    }
    return [...groups.values()]
      .sort((a, b) => b.totalArea - a.totalArea)
      .slice(0, MAX_SEED_MARKS)
      .map((g) => g.face);
  };

  let reps = lastResult ? pickByRoots(patchesOf(lastResult), valid) : [];
  if (!reps.length) {
    const mask = new Uint8Array(n);
    for (const f of valid) mask[f] = 1;
    reps = pickByRoots(overhangPatches(topology, mask), valid);
  }
  if (!reps.length) return 0;

  const P = topology.pos;
  bareMarks = reps.map((f) => {
    const o = f * 9;
    return [
      (P[o] + P[o + 3] + P[o + 6]) / 3,
      (P[o + 1] + P[o + 4] + P[o + 7]) / 3,
      (P[o + 2] + P[o + 5] + P[o + 8]) / 3,
    ];
  });
  paintOverhangs();
  if (finsVisible) refresh();
  return bareMarks.length;
}

// A live Full build (ui/lock.js) leaves it armed, unlike Remove fins (whose fins
// are being replaced): each mark starts one, and the overhangs don't change, so
// marking several needs no re-arm. app.js drops clicks while the page is locked.

el('leave-bare-toggle').addEventListener('click', () => {
  if (bareMode) cancelBare();
  else beginBare();
});
window.addEventListener('languagechange', () => syncBareUI());
