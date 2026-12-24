/**
 * Show removal arrows (View popover): beside each support on screen, the way it comes
 * off the part (../pullway.js). Display only, off by default, remembered.
 */
import * as THREE from 'three';
import { el } from './dom.js';
import { scene, requestRender } from './scene.js';
import { part } from './part.js';
import { lastBuilt, finMaterial, buildPending } from './finbuild.js';
import { finsVisible, finMode } from './settings.js';
import { drawnTris, drawnWalls, drawShown } from './walls.js';
import { removedIds } from './remove.js';
import { pullWay, PULL } from '../pullway.js';

const SHOW_KEY = 'sf.showRemoval';
const COLOR = 0xffb454;      // not the fins' green: the arrows stand in front of them
const lineMat = new THREE.LineBasicMaterial({ color: COLOR, depthTest: false, transparent: true });
const headMat = new THREE.MeshBasicMaterial({ color: COLOR, depthTest: false, transparent: true });
const headGeo = new THREE.ConeGeometry(0.9, 2.6, 12).rotateZ(-Math.PI / 2).translate(-1.3, 0, 0);   // tip at the origin, along +X

const group = new THREE.Group();
scene.add(group);
const toggle = el('show-removal');
try { toggle.checked = localStorage.getItem(SHOW_KEY) === '1'; } catch { /* storage off */ }

/** The supports on screen: { line, zLo, zHi }. */
function supports() {
  const span = (line, tris, ranges) => {
    let zLo = Infinity, zHi = -Infinity;
    for (const [a, b] of ranges) for (let i = a; i < b; i++) { zLo = Math.min(zLo, tris[i][2]); zHi = Math.max(zHi, tris[i][2]); }
    return { line, zLo, zHi };
  };
  const out = [];
  if (finMode !== 'draw') {
    for (const f of lastBuilt?.fins ?? []) {
      const line = f.line?.length > 1 ? f.line : f.foot;
      if (line?.length > 1 && !removedIds.has(f.id)) out.push(span(line, lastBuilt.triangles, f.triRanges ?? []));
    }
  }
  if (drawShown()) {
    for (const w of drawnWalls) {
      const line = w.info?.top ?? w.info?.foot;      // a sway brace has only its foot
      if (w.ok && line?.length > 1) out.push(span(line, drawnTris, [[w.triStart * 3, w.triEnd * 3]]));
    }
  }
  return out;
}

const ray = new THREE.Raycaster();
const from = new THREE.Vector3(), dir = new THREE.Vector3();
function blocked(p, d, mm) {
  ray.set(from.set(...p), dir.set(d[0], d[1], 0));
  ray.near = 0;
  ray.far = mm;
  return ray.intersectObject(part, false).length > 0;
}

// Asked again only for a support that changed: a build redraws every arrow, and so does
// removing one fin.
let ways = new Map(), waysFor = '';
function wayOf(s, centre) {
  const pose = `${part.geometry.uuid} ${part.matrixWorld.elements.join()}`;
  if (pose !== waysFor) { ways = new Map(); waysFor = pose; }
  const key = JSON.stringify(s);
  if (!ways.has(key)) ways.set(key, pullWay(s.line, s.zLo, s.zHi, centre, blocked));
  return ways.get(key);
}

function draw() {
  for (const o of group.children) if (o.isLineSegments) o.geometry.dispose();
  group.clear();
  requestRender();
  // finMaterial goes transparent while the fins on screen are the old pose's
  if (!toggle.checked || !part || !finsVisible || buildPending() || finMaterial.transparent) return;
  part.updateMatrixWorld();
  const c = new THREE.Box3().setFromBufferAttribute(part.geometry.getAttribute('position')).applyMatrix4(part.matrixWorld).getCenter(new THREE.Vector3());
  const pts = [];
  for (const s of supports()) {
    const w = wayOf(s, [c.x, c.y]);
    if (!w) continue;
    const len = Math.min(PULL.reach - 1, Math.max(5, (s.zHi - s.zLo) * 0.3));
    const tip = [w.from[0] + w.dir[0] * len, w.from[1] + w.dir[1] * len, w.from[2]];
    pts.push(...w.from, tip[0] - w.dir[0] * 2, tip[1] - w.dir[1] * 2, tip[2]);
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.set(...tip);
    head.rotation.z = Math.atan2(w.dir[1], w.dir[0]);
    head.renderOrder = 9;
    group.add(head);
  }
  if (!pts.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const shafts = new THREE.LineSegments(g, lineMat);
  shafts.renderOrder = 9;
  group.add(shafts);
}

// once per change, after everything it touches has settled
let queued = false;
function sync() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; draw(); });
}
toggle.addEventListener('change', () => {
  try { localStorage.setItem(SHOW_KEY, toggle.checked ? '1' : '0'); } catch { /* storage off */ }
  sync();
});
document.addEventListener('supportschange', sync);
document.addEventListener('partchange', sync);
// a drag greys the fins without a new build: the Fins row is what says so
new MutationObserver(sync).observe(el('s-fins'), { childList: true, characterData: true, subtree: true });
sync();
