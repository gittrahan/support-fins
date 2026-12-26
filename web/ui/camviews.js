import * as THREE from 'three';
import { t } from './i18n.js';
/**
 * The camera view buttons in the View popover (#350): one click glides the camera
 * square onto a side of the part (ui/viewpresets.js), keeping the target and zoom.
 * View only -- no undo, nothing saved.
 */
import { el } from './dom.js';
import { camera, controls, renderer, requestRender } from './scene.js';
import { VIEWS, HOME_DIR, dirPosition, orbitLerp } from './viewpresets.js';

const row = el('cam-views');

function render() {
  row.innerHTML = '';
  row.setAttribute('aria-label', t('Camera view'));
  for (const [key, v] of Object.entries(VIEWS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn sm';
    b.textContent = t(v.label);
    b.title = t(v.hint);
    b.addEventListener('click', () => glideTo(v.dir));
    row.appendChild(b);
  }
}
render();
window.addEventListener('languagechange', render);

const EASE_MS = 450;
let gliding = 0;   // a second click mid-glide takes over from the first
/** Stop a glide where it is (a drag on the view cube or canvas takes over). */
export const stopGlide = () => { gliding++; };

// Yield camera control immediately when the user grabs or scrolls the viewport.
for (const ev of ['pointerdown', 'wheel']) {
  renderer.domElement.addEventListener(ev, stopGlide, { passive: true });
}

/** Stop an orbit or pan still easing out from a drag: it would carry the camera on
 *  past the view it is sent to. */
export function dropInertia() {
  controls._sphericalDelta.set(0, 0, 0);
  controls._panOffset.set(0, 0, 0);
}

/** Glide the camera to `toPos` looking at `toTarget` (Vector3s): the target slides
 *  over while the camera swings round it (viewpresets.js orbitLerp). */
export function glideView(toPos, toTarget) {
  const fromTarget = controls.target.clone();
  const from = camera.position.clone().sub(fromTarget).toArray();
  const to = toPos.clone().sub(toTarget).toArray();
  dropInertia();
  const t0 = performance.now(), run = ++gliding;
  const step = (now) => {
    if (run !== gliding) return;
    const k = Math.min(1, (now - t0) / EASE_MS);
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    controls.target.lerpVectors(fromTarget, toTarget, e);
    camera.position.fromArray(orbitLerp(from, to, e)).add(controls.target);
    controls.update();
    requestRender();
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Glide the camera round to look back along `dir` at the target, same distance.
 *  The view cube (ui/viewcube.js) uses it too. */
export function glideTo(dir) {
  const tgt = controls.target.clone();
  const to = dirPosition(dir, tgt.toArray(), camera.position.distanceTo(tgt));
  glideView(new THREE.Vector3(...to), tgt);
}

/** Smoothly move the camera target to `point` and zoom in along the current view
 *  direction so a small feature of `radius` mm is clearly framed. */
export function focusPoint(point, radius = 8) {
  const toTgt = point.isVector3 ? point.clone() : new THREE.Vector3(point[0], point[1], point[2]);
  const offset = camera.position.clone().sub(controls.target);
  const curDist = offset.length();
  const dir = curDist > 1e-6 ? offset.divideScalar(curDist) : new THREE.Vector3(...HOME_DIR).normalize();
  const idealDist = Math.max(28, radius * 5);
  const targetDist = curDist > 1e-6 ? Math.min(curDist, idealDist) : idealDist;
  glideView(toTgt.clone().addScaledVector(dir, targetDist), toTgt);
}
