import * as THREE from 'three';
import { t } from './i18n.js';
/**
 * The camera view buttons in the View popover (#350): one click glides the camera
 * square onto a side of the part (ui/viewpresets.js), keeping the target and zoom.
 * View only -- no undo, nothing saved.
 */
import { el } from './dom.js';
import { camera, controls, renderer, requestRender } from './scene.js';
import { VIEWS, dirPosition, orbitLerp } from './viewpresets.js';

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

/** Glide the camera round to look back along `dir` at the target, same distance.
 *  The view cube (ui/viewcube.js) uses it too. */
export function glideTo(dir) {
  const tgt = controls.target.clone();
  const from = camera.position.clone().sub(tgt).toArray();
  const to = dirPosition(dir, [0, 0, 0], Math.hypot(...from));
  // An orbit still easing out from a drag would carry on past the view, off square.
  controls._sphericalDelta.set(0, 0, 0);
  controls._panOffset.set(0, 0, 0);
  const t0 = performance.now(), run = ++gliding;
  const step = (now) => {
    if (run !== gliding) return;
    const k = Math.min(1, (now - t0) / EASE_MS);
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    camera.position.fromArray(orbitLerp(from, to, e)).add(tgt);
    controls.update();
    requestRender();
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Smoothly move the camera target to `point` and zoom in along the current view
 *  direction so a small feature of `radius` mm is clearly framed. */
export function focusPoint(point, radius = 8) {
  const toTgt = point.isVector3 ? point.clone() : new THREE.Vector3(point[0], point[1], point[2]);
  const fromTgt = controls.target.clone();
  const fromPos = camera.position.clone();
  const offset = fromPos.clone().sub(fromTgt);
  const curDist = offset.length();
  const dir = curDist > 1e-6 ? offset.divideScalar(curDist) : new THREE.Vector3(0.62, -0.72, 0.55).normalize();
  const idealDist = Math.max(28, radius * 5);
  const targetDist = curDist > 1e-6 ? Math.min(curDist, idealDist) : idealDist;
  const toPos = toTgt.clone().addScaledVector(dir, targetDist);
  controls._sphericalDelta.set(0, 0, 0);
  controls._panOffset.set(0, 0, 0);
  const t0 = performance.now(), run = ++gliding;
  const step = (now) => {
    if (run !== gliding) return;
    const k = Math.min(1, (now - t0) / EASE_MS);
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    controls.target.lerpVectors(fromTgt, toTgt, e);
    camera.position.lerpVectors(fromPos, toPos, e);
    controls.update();
    requestRender();
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
