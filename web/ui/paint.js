/**
 * Draw's Paint shape: a brush you drag over the part, as in Orca / Bambu Studio's
 * support paint. The faces under the brush that a wall could hold (down-facing, off the
 * plate) light up as you go; on release walls are laid under them (walls.js
 * commitPaint -> paintwalls.js), stopping short of anything in the way, and the paint
 * goes. The walls are ordinary drawn walls, so Undo, Remove selected and Clear all
 * treat them like any other. A right-drag erases instead (red), as in Orca: the stretch
 * of any hand-drawn wall the brush crossed goes. A press off the part is not ours: it orbits.
 */
import * as THREE from 'three';
import { renderer, viewport, scene, controls, requestRender } from './scene.js';
import { el } from './dom.js';
import { pickFace, layActive } from './pose.js';
import { uiLocked } from './lock.js';
import { moveActive } from './move.js';
import { removeActive } from './remove.js';
import { planeBusy } from './section.js';
import { part, topology, rotM3, lastResult } from './part.js';
import { drawActive, drawShapeNow, commitPaint, eraseWalls } from './walls.js';
import { holdable } from '../paintwalls.js';
const SIZE_KEY = 'support_fins_paint_size';
const size = el('paint-size');
try {
  const v = Number(localStorage.getItem(SIZE_KEY));
  if (v >= Number(size.min) && v <= Number(size.max)) size.value = String(v);
} catch { /* storage off */ }
size.addEventListener('input', () => {
  try { localStorage.setItem(SIZE_KEY, size.value); } catch { /* storage off */ }
});
const paintOn = () => drawActive() && drawShapeNow() === 'paint' && !!part && !!topology && !!lastResult
  && !layActive() && !removeActive() && !moveActive();
// ---- the faces under the brush --------------------------------------------------
let nbr = null;   // { for: topology, start, list }: each face's neighbours across an edge
function neighbours() {
  if (nbr?.for === topology) return nbr;
  const n = topology.nFaces, start = new Int32Array(n + 1);
  for (let k = 0; k < topology.adjA.length; k++) { start[topology.adjA[k] + 1]++; start[topology.adjB[k] + 1]++; }
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const fill = start.slice(0, n), list = new Int32Array(start[n]);
  for (let k = 0; k < topology.adjA.length; k++) {
    list[fill[topology.adjA[k]]++] = topology.adjB[k];
    list[fill[topology.adjB[k]]++] = topology.adjA[k];
  }
  nbr = { for: topology, start, list };
  return nbr;
}
/** The part's faces within `r` (the part's own units) of local point `c`, reached from `face` over shared edges. */
function nearFaces(face, c, r) {
  const { start, list } = neighbours();
  const pos = topology.pos, seen = new Set([face]), out = [], todo = [face];
  while (todo.length) {
    const f = todo.pop();
    const o = f * 9;
    const dx = (pos[o] + pos[o + 3] + pos[o + 6]) / 3 - c.x;
    const dy = (pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3 - c.y;
    const dz = (pos[o + 2] + pos[o + 5] + pos[o + 8]) / 3 - c.z;
    if (f !== face && dx * dx + dy * dy + dz * dz > r * r) continue;
    out.push(f);
    for (let i = start[f]; i < start[f + 1]; i++) {
      const g = list[i];
      if (!seen.has(g)) { seen.add(g); todo.push(g); }
    }
  }
  return out;
}
/** Which of local `faces` a wall could hold in the part's present pose. */
function holdableNow(faces) {
  const rot = rotM3.elements, { x: dx, y: dy, z: dz } = lastResult.offset, pos = topology.pos;
  const tri = new Float64Array(9);
  return faces.filter((f) => {
    for (let i = 0; i < 9; i += 3) {
      const x = pos[f * 9 + i], y = pos[f * 9 + i + 1], z = pos[f * 9 + i + 2];
      tri[i] = rot[0] * x + rot[3] * y + rot[6] * z + dx;
      tri[i + 1] = rot[1] * x + rot[4] * y + rot[7] * z + dy;
      tri[i + 2] = rot[2] * x + rot[5] * y + rot[8] * z + dz;
    }
    return holdable(tri, 0);
  });
}
/** The brush's faces for a pick. */
function brushAt(hit) {
  part.updateMatrixWorld();
  const c = part.worldToLocal(hit.point.clone());
  const k = part.getWorldScale(new THREE.Vector3()).x || 1;
  return holdableNow(nearFaces(hit.faceIndex, c, Number(size.value) / k));
}
// ---- what shows ------------------------------------------------------------------
const overlay = (color, opacity, order) => {
  const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
  }));
  m.matrixAutoUpdate = false;
  m.renderOrder = order;
  m.visible = false;
  m.frustumCulled = false;
  scene.add(m);
  return m;
};
const strokeMesh = overlay(0x4aa3ff, 0.75, 12);   // what this stroke has painted
const brushMesh = overlay(0xffffff, 0.35, 13);    // what the brush is over
function show(mesh, faces) {
  mesh.visible = faces.size > 0;
  if (!mesh.visible) return;
  const pos = topology.pos, arr = new Float32Array(faces.size * 9);
  let i = 0;
  for (const f of faces) { arr.set(pos.subarray(f * 9, f * 9 + 9), i); i += 9; }
  mesh.geometry.dispose();
  mesh.geometry = new THREE.BufferGeometry();
  mesh.geometry.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  part.updateMatrixWorld();
  mesh.matrix.copy(part.matrixWorld);
  mesh.matrixWorldNeedsUpdate = true;
  requestRender();
}
// ---- the stroke ------------------------------------------------------------------
let stroke = null;   // { id, faces: Set, erase, centers: world points the eraser crossed }
let hover = null;    // the brush's faces now (a Set), or null
function endStroke(commit) {
  const s = stroke;
  stroke = null;
  controls.enabled = true;
  try { renderer.domElement.releasePointerCapture(s?.id); } catch { /* already released */ }
  strokeMesh.visible = false;
  if (s && commit && s.erase) eraseWalls(s.centers, Number(size.value));
  else if (s && commit && s.faces.size) commitPaint([...s.faces]);
  requestRender();
}
function dab(ev) {
  const hit = pickFace(ev);
  if (!hit) return false;
  if (stroke.erase) stroke.centers.push(hit.point.clone());
  let grew = false;
  for (const f of brushAt(hit)) if (!stroke.faces.has(f)) { stroke.faces.add(f); grew = true; }
  return grew;
}
// Before the orbit controls see the press (capture, on an ancestor), as Move does: a
// press on the part is the brush's, and the controls sit it out.
viewport.addEventListener('pointerdown', (e) => {
  if (stroke || (e.button !== 0 && e.button !== 2) || e.ctrlKey || e.target !== renderer.domElement
      || !paintOn() || uiLocked() || planeBusy()) return;
  if (!pickFace(e)) return;
  stroke = { id: e.pointerId, faces: new Set(), erase: e.button === 2, centers: [] };
  strokeMesh.material.color.set(stroke.erase ? 0xff5a4a : 0x4aa3ff);
  controls.enabled = false;
  renderer.domElement.setPointerCapture(e.pointerId);
  brushMesh.visible = false;
  dab(e);
  show(strokeMesh, stroke.faces);
}, true);
renderer.domElement.addEventListener('pointermove', (e) => {
  if (stroke) {
    if (e.pointerId !== stroke.id) return;
    if (!paintOn()) { endStroke(false); return; }
    // a fast drag skips points: the browser's coalesced moves fill them in
    let grew = false;
    for (const c of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) grew = dab(c) || grew;
    if (grew) show(strokeMesh, stroke.faces);
    return;
  }
  if (!paintOn() || uiLocked() || planeBusy() || e.buttons) { hover = null; brushMesh.visible = false; return; }
  const hit = pickFace(e);
  hover = hit ? new Set(brushAt(hit)) : null;
  renderer.domElement.style.cursor = hit ? 'crosshair' : '';
  show(brushMesh, hover ?? new Set());
});
renderer.domElement.addEventListener('pointerleave', () => { if (!stroke) brushMesh.visible = false; requestRender(); });
renderer.domElement.addEventListener('pointerup', (e) => { if (stroke && e.pointerId === stroke.id) endStroke(paintOn()); });
renderer.domElement.addEventListener('pointercancel', (e) => { if (stroke && e.pointerId === stroke.id) endStroke(false); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && stroke) endStroke(false); });
