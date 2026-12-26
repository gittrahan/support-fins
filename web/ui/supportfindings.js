// Locate geometric preflight findings without changing or removing supports.
import * as THREE from 'three';
import { supportFindings } from '../fins/diagnostics.js';
import { scene, camera, controls, requestRender, MODEL, clip } from './scene.js';
import { focusPoint, glideView } from './camviews.js';
import { liveXY } from './models.js';
import { el } from './dom.js';
import { t } from './i18n.js';

let report = null, findings = [], selected = -1, outline = null;
// The view Show findings zoomed in from, for Hide: { pos, target }, and where the model
// stood -- moving it on the plate shifts the world, and the camera with it (move.js)
let before = null;
function clearOutline() {
  if (!outline) return;
  scene.remove(outline);
  outline.traverse((obj) => {
    obj.geometry?.dispose();
    if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
    else obj.material?.dispose();
  });
  outline = null;
  requestRender();
}
function show() {
  clearOutline();
  const finding = findings[selected];
  el('support-finding-toggle').textContent = t(finding ? 'Hide findings' : 'Show findings');
  el('support-finding-toggle').setAttribute('aria-expanded', String(!!finding));
  el('support-finding-location').hidden = !finding;
  for (const id of ['support-finding-prev', 'support-finding-next']) el(id).hidden = !finding || findings.length < 2;
  if (!finding) { el('support-finding-location').textContent = ''; return; }
  const kind = t({ start: 'Unsupported start', narrow: 'Narrow section', growth: 'Rapid growth' }[finding.kind]);
  const [x0, y0, x1, y1] = finding.bounds;
  const id = finding.piece === 'pad' ? t('Pad') : finding.piece;
  el('support-finding-location').textContent = t('Finding {n} of {total}: {kind}; support {id}, Z {z} mm.',
    { n: selected + 1, total: findings.length, kind, id, z: finding.printZ.toFixed(2) }) + ' '
    + t('X {x0}–{x1} mm, Y {y0}–{y1} mm.', { x0: x0.toFixed(2), x1: x1.toFixed(2), y0: y0.toFixed(2), y1: y1.toFixed(2) });
  const height = finding.layer === 0 ? report.context.firstLayerHeight : report.context.layerHeight;
  const box = new THREE.Box3(new THREE.Vector3(x0, y0, finding.z - height),
    new THREE.Vector3(x1, y1, finding.z));
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z);
  const pin = Math.max(2.5, Math.min(10, span * 0.6));

  outline = new THREE.Group();
  outline.name = 'support-finding';
  outline.layers.disable(MODEL);

  const boxHelper = new THREE.Box3Helper(box, 0xffa828);
  boxHelper.layers.disable(MODEL);
  boxHelper.material.depthTest = false;
  boxHelper.material.clippingPlanes = clip;
  boxHelper.renderOrder = 10;
  outline.add(boxHelper);

  // High-visibility amber beacon pin above the finding center so even a 0.2 mm
  // section stands out clearly on a large model.
  const stemTopZ = finding.z + pin * 1.4;
  const stemGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(center.x, center.y, finding.z),
    new THREE.Vector3(center.x, center.y, stemTopZ),
  ]);
  const stemMat = new THREE.LineBasicMaterial({ color: 0xffa828, depthTest: false, depthWrite: false });
  const stem = new THREE.Line(stemGeo, stemMat);
  stem.layers.disable(MODEL);
  stem.renderOrder = 11;
  outline.add(stem);

  const headGeo = new THREE.OctahedronGeometry(pin * 0.42, 0);
  const headMat = new THREE.MeshBasicMaterial({ color: 0xffa828, depthTest: false, depthWrite: false });
  const head = new THREE.Mesh(headGeo, headMat);
  head.scale.set(0.75, 0.75, 1.15);
  head.position.set(center.x, center.y, stemTopZ + pin * 0.48);
  head.layers.disable(MODEL);
  head.renderOrder = 11;
  outline.add(head);

  const edgeGeo = new THREE.EdgesGeometry(headGeo);
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x14161a, depthTest: false, depthWrite: false });
  const edge = new THREE.LineSegments(edgeGeo, edgeMat);
  edge.scale.copy(head.scale);
  edge.position.copy(head.position);
  edge.layers.disable(MODEL);
  edge.renderOrder = 12;
  outline.add(edge);

  scene.add(outline);
  requestRender();
  focusPoint(center, Math.max(4, span));
}

export function syncSupportFindings(next) {
  if (next !== report) { report = next; findings = supportFindings(next); selected = -1; before = null; }
  el('support-findings').hidden = !findings.length;
  show();
}

el('support-finding-toggle').addEventListener('click', () => {
  if (selected < 0) {
    before = { pos: camera.position.clone(), target: controls.target.clone(), xy: liveXY().slice() };
    selected = 0;
    show();
    return;
  }
  selected = -1;
  show();
  if (!before) return;
  const [x, y] = liveXY(), moved = new THREE.Vector3(before.xy[0] - x, before.xy[1] - y, 0);
  glideView(before.pos.add(moved), before.target.add(moved));
  before = null;
});
for (const [id, delta] of [['support-finding-prev', -1], ['support-finding-next', 1]]) {
  el(id).addEventListener('click', () => {
    if (!findings.length) return;
    selected = (selected + delta + findings.length) % findings.length; show();
  });
}
