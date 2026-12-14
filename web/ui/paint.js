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
/** Squared distance from point (px, py, pz) to triangle `f` of the part (closest-point test, Ericson). */
function triDist2(f, px, py, pz) {
  const q = topology.pos, o = f * 9;
  const ax = q[o], ay = q[o + 1], az = q[o + 2];
  const abx = q[o + 3] - ax, aby = q[o + 4] - ay, abz = q[o + 5] - az;
  const acx = q[o + 6] - ax, acy = q[o + 7] - ay, acz = q[o + 8] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let u, v;
  if (d1 <= 0 && d2 <= 0) { u = 0; v = 0; }
  else {
    const bpx = px - q[o + 3], bpy = py - q[o + 4], bpz = pz - q[o + 5];
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    const cpx = px - q[o + 6], cpy = py - q[o + 7], cpz = pz - q[o + 8];
    const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) { u = 1; v = 0; }
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) { u = d1 / (d1 - d3); v = 0; }
    else if (d6 >= 0 && d5 <= d6) { u = 0; v = 1; }
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) { u = 0; v = d2 / (d2 - d6); }
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); u = 1 - w; v = w; }
    else { const den = 1 / (va + vb + vc); u = vb * den; v = vc * den; }
  }
  const dx = px - (ax + abx * u + acx * v), dy = py - (ay + aby * u + acy * v), dz = pz - (az + abz * u + acz * v);
  return dx * dx + dy * dy + dz * dz;
}
/** The part's faces within `r` (the part's own units) of local point `c`, reached from `face` over shared edges. */
function nearFaces(face, c, r) {
  const { start, list } = neighbours();
  const seen = new Set([face]), out = [], todo = [face];
  while (todo.length) {
    const f = todo.pop();
    // by the face's nearest point, not its centre: a big face with the brush on its edge is under it
    if (f !== face && triDist2(f, c.x, c.y, c.z) > r * r) continue;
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
// A face can be far bigger than the brush (a CAD part's underside is a few triangles), so
// the overlay is the faces the brush touched cut to the brush itself: a fragment is drawn
// only within the brush radius of some dab, which on a flat face is a circle, and the
// stroke is those circles joined. The dabs ride in a float texture, 2048 to a row.
const ROW = 2048, ROWS = 4, MAX_DABS = ROW * ROWS;
function overlay(color, opacity, order) {
  const dabs = new THREE.DataTexture(new Float32Array(MAX_DABS * 4), ROW, ROWS, THREE.RGBAFormat, THREE.FloatType);
  dabs.minFilter = dabs.magFilter = THREE.NearestFilter;
  const uniforms = { uDabs: { value: dabs }, uCount: { value: 0 }, uR: { value: 1 } };
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec3 vDabPos;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n  vDabPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = 'varying vec3 vDabPos;\nuniform sampler2D uDabs;\nuniform int uCount;\nuniform float uR;\n'
      + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  bool inBrush = false;
  for (int i = 0; i < uCount; i++) {
    vec3 d = texelFetch(uDabs, ivec2(i & ${ROW - 1}, i >> 11), 0).xyz - vDabPos;
    if (dot(d, d) <= uR * uR) { inBrush = true; break; }
  }
  if (!inBrush) discard;`);
  };
  const m = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  m.userData.dabs = { tex: dabs, uniforms };
  m.matrixAutoUpdate = false;
  m.renderOrder = order;
  m.visible = false;
  m.frustumCulled = false;
  scene.add(m);
  return m;
}
const strokeMesh = overlay(0x4aa3ff, 0.75, 12);   // what this stroke has painted
const brushMesh = overlay(0xffffff, 0.35, 13);    // what the brush is over
/** Show `faces` of the part cut to the brush at `dabs` ([x, y, z] world points). */
function show(mesh, faces, dabs) {
  mesh.visible = faces.size > 0 && dabs.length > 0;
  if (!mesh.visible) return;
  const pos = topology.pos, arr = new Float32Array(faces.size * 9);
  let i = 0;
  for (const f of faces) { arr.set(pos.subarray(f * 9, f * 9 + 9), i); i += 9; }
  mesh.geometry.dispose();
  mesh.geometry = new THREE.BufferGeometry();
  mesh.geometry.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  const { tex, uniforms } = mesh.userData.dabs;
  const n = Math.min(dabs.length, MAX_DABS);
  for (let k = 0; k < n; k++) tex.image.data.set(dabs[k], k * 4);
  tex.needsUpdate = true;
  uniforms.uCount.value = n;
  uniforms.uR.value = Number(size.value);
  part.updateMatrixWorld();
  mesh.matrix.copy(part.matrixWorld);
  mesh.matrixWorldNeedsUpdate = true;
  requestRender();
}
// ---- the stroke ------------------------------------------------------------------
let stroke = null;   // { id, faces: Set, erase, dabs: the world points the brush went down on }
let hover = null;    // the brush's faces now (a Set), or null
function endStroke(commit) {
  const s = stroke;
  stroke = null;
  controls.enabled = true;
  try { renderer.domElement.releasePointerCapture(s?.id); } catch { /* already released */ }
  strokeMesh.visible = false;
  const r = Number(size.value);
  if (s && commit && s.erase) eraseWalls(s.dabs.map((d) => ({ x: d[0], y: d[1], z: d[2] })), r);
  else if (s && commit && s.faces.size) commitPaint([...s.faces], s.dabs, r);
  requestRender();
}
function dab(ev) {
  const hit = pickFace(ev);
  if (!hit) return false;
  // the points the brush went down on, thinned to a third of its radius apart: the walls
  // are cut to these (a big triangle is painted whole, the brush is only what it touched)
  const last = stroke.dabs[stroke.dabs.length - 1], gap = Number(size.value) / 3;
  if (last && Math.hypot(hit.point.x - last[0], hit.point.y - last[1], hit.point.z - last[2]) < gap) return false;
  stroke.dabs.push([hit.point.x, hit.point.y, hit.point.z]);
  for (const f of brushAt(hit)) stroke.faces.add(f);
  return true;   // the stroke grew: the overlay is redrawn
}
// Before the orbit controls see the press (capture, on an ancestor), as Move does: a
// press on the part is the brush's, and the controls sit it out.
viewport.addEventListener('pointerdown', (e) => {
  if (stroke || (e.button !== 0 && e.button !== 2) || e.ctrlKey || e.target !== renderer.domElement
      || !paintOn() || uiLocked() || planeBusy()) return;
  if (!pickFace(e)) return;
  stroke = { id: e.pointerId, faces: new Set(), erase: e.button === 2, dabs: [], at: { x: e.clientX, y: e.clientY } };
  strokeMesh.material.color.set(stroke.erase ? 0xff5a4a : 0x4aa3ff);
  controls.enabled = false;
  renderer.domElement.setPointerCapture(e.pointerId);
  brushMesh.visible = false;
  dab(e);
  show(strokeMesh, stroke.faces, stroke.dabs);
}, true);
renderer.domElement.addEventListener('pointermove', (e) => {
  if (stroke) {
    if (e.pointerId !== stroke.id) return;
    if (!paintOn()) { endStroke(false); return; }
    // a fast drag skips points: the browser's coalesced moves fill them in
    let grew = false;
    for (const c of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) {
      // a quick flick jumps many pixels between events: pick along the way so no gap is left
      const from = stroke.at, n = from ? Math.ceil(Math.hypot(c.clientX - from.x, c.clientY - from.y) / 6) : 1;
      for (let k = 1; k <= n; k++) {
        grew = dab(from ? { clientX: from.x + ((c.clientX - from.x) * k) / n, clientY: from.y + ((c.clientY - from.y) * k) / n } : c) || grew;
      }
      stroke.at = { x: c.clientX, y: c.clientY };
    }
    if (grew) show(strokeMesh, stroke.faces, stroke.dabs);
    return;
  }
  if (!paintOn() || uiLocked() || planeBusy() || e.buttons) { hover = null; brushMesh.visible = false; return; }
  const hit = pickFace(e);
  hover = hit ? new Set(brushAt(hit)) : null;
  renderer.domElement.style.cursor = hit ? 'crosshair' : '';
  show(brushMesh, hover ?? new Set(), hit ? [[hit.point.x, hit.point.y, hit.point.z]] : []);
});
renderer.domElement.addEventListener('pointerleave', () => { if (!stroke) brushMesh.visible = false; requestRender(); });
renderer.domElement.addEventListener('pointerup', (e) => { if (stroke && e.pointerId === stroke.id) endStroke(paintOn()); });
renderer.domElement.addEventListener('pointercancel', (e) => { if (stroke && e.pointerId === stroke.id) endStroke(false); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && stroke) endStroke(false); });
