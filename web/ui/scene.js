/**
 * The three.js stage every other UI module draws into: renderer, camera, orbit
 * controls, lights, the build plate, and the helpers that put a triangle list on
 * screen or aim the camera at the part.
 *
 * COORDINATES: Z up, millimetres, bed plane at z = 0 (see app.js).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import './pick.js';     // every Mesh raycast through a BVH (pointer picks on dense parts)
import { el } from './dom.js';
import { t } from './i18n.js';
import { guardedCanvas } from './glguard.js';
import { HOME_DIR } from './viewpresets.js';
import { showGlFail, watchGl } from './glfail.js';

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

// ---------------------------------------------------------------- scene setup

export const viewport = el('viewport');
// No WebGL at all: say so before the throw stops the page loading (#387).
export const renderer = (() => {
  try { return new THREE.WebGLRenderer({ antialias: true, canvas: guardedCanvas() }); }
  catch (e) { showGlFail('start'); throw e; }
})();
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
// Label the canvas: a screen reader otherwise announces a bare "canvas". The 3D
// itself isn't reachable non-visually, but the live stats panel carries the same
// state as text, so this points there.
renderer.domElement.setAttribute('role', 'img');
const labelCanvas = () => renderer.domElement.setAttribute('aria-label', t('Interactive 3D preview of the loaded part. '
  + 'Orientation and support stats are reported as text in the panel on the left.'));
labelCanvas();
window.addEventListener('languagechange', labelCanvas);
viewport.appendChild(renderer.domElement);
// Section view (section.js): the model materials share this array as their
// clippingPlanes, so the cut is one push / clear. Guides and the plate never clip.
renderer.localClippingEnabled = true;
export const clip = [];
// The model (part + every support mesh) also sits on this layer, so the section's
// ghost pass can draw just the model again. The lights join it to light that pass.
export const MODEL = 1;

export const scene = new THREE.Scene();
scene.background = new THREE.Color(0x14161a);

export const camera = new THREE.PerspectiveCamera(45, 1, 1, 5000);
camera.up.set(0, 0, 1);

export const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

// Lighting is a legibility requirement here, not decoration: overhangs are on the
// UNDERSIDE, so the user spends most of their time looking up at the part. A
// conventional key-from-above rig leaves exactly the faces this tool exists to
// show sitting in the dark, so the ground bounce is bright and there is a real
// light underneath the plate.
scene.add(new THREE.HemisphereLight(0xbcd2ff, 0x7d8492, 2.0));
const key = new THREE.DirectionalLight(0xffffff, 1.5);
key.position.set(0.6, -1, 1.4);
scene.add(key);
const fill = new THREE.DirectionalLight(0xffffff, 0.5);
fill.position.set(-1, 0.7, 0.5);
scene.add(fill);
const under = new THREE.DirectionalLight(0xffffff, 0.9);
under.position.set(-0.35, 0.55, -1.2);
scene.add(under);
for (const l of scene.children) l.layers.enable(MODEL);

// ---------------------------------------------------------- render on demand
// The scene used to be drawn every frame, idle or not: with antialiasing at up to
// 2x pixel ratio over a 1.56M-face part (and a big part's supports, millions more
// triangles) that kept the GPU busy and the laptop warm while nothing moved. Now
// app.js's tick draws while something may be changing -- any input on the page,
// the orbit easing out (OrbitControls 'change' fires every frame its damping
// moves), a mesh added or removed (which is how a worker build lands) -- for a
// second after the last such sign, and otherwise only every IDLE_MS, so anything
// that changes the scene some other way still shows within half a second.
export const IDLE_MS = 500;
let activeUntil = 0;
/** Keep drawing every frame for the next `ms`. */
export function requestRender(ms = 1000) {
  activeUntil = Math.max(activeUntil, performance.now() + ms);
}
export const renderActive = (now) => now < activeUntil;
for (const type of ['pointerdown', 'pointerup', 'keydown', 'keyup',
                    'input', 'change', 'click', 'resize', 'drop']) {
  addEventListener(type, () => requestRender(), { capture: true, passive: true });
}
// Hovering or scrolling sidebars / menus shouldn't wake 60fps redraws on dense meshes.
for (const type of ['pointermove', 'wheel']) {
  renderer.domElement.addEventListener(type, () => requestRender(), { passive: true });
}
document.addEventListener('visibilitychange', () => requestRender());
controls.addEventListener('change', () => requestRender());
for (const k of ['add', 'remove']) {
  const own = scene[k].bind(scene);
  scene[k] = (...objects) => { requestRender(); return own(...objects); };
}
requestRender();   // startup
// A lost context (driver reset) leaves the view black: show why, and redraw on restore.
watchGl(renderer.domElement, () => requestRender());

// ------------------------------------------------------------------ the plate

export const plate = new THREE.Group();
scene.add(plate);

/** Grid + volume wireframe for a bed `sx` x `sy` mm and `sz` mm of headroom. */
export function buildPlate(sx, sy, sz) {
  plate.clear();
  const hx = sx / 2, hy = sy / 2;
  const step = 10;

  // grid lines on z=0, brighter every 50mm
  const minor = [], major = [];
  for (let x = -Math.floor(hx / step) * step; x <= hx; x += step) {
    (Math.abs(x) % 50 === 0 ? major : minor).push(x, -hy, 0, x, hy, 0);
  }
  for (let y = -Math.floor(hy / step) * step; y <= hy; y += step) {
    (Math.abs(y) % 50 === 0 ? major : minor).push(-hx, y, 0, hx, y, 0);
  }
  for (const [pts, color, opacity] of [[minor, 0x2b303a, 0.9], [major, 0x3d4552, 1]]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    plate.add(new THREE.LineSegments(
      g, new THREE.LineBasicMaterial({ color, transparent: true, opacity })));
  }

  // bed outline
  const edge = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-hx, -hy, 0), new THREE.Vector3(hx, -hy, 0),
    new THREE.Vector3(hx, hy, 0), new THREE.Vector3(-hx, hy, 0),
    new THREE.Vector3(-hx, -hy, 0),
  ]);
  plate.add(new THREE.Line(edge, new THREE.LineBasicMaterial({ color: 0x5b6472 })));

  // build volume
  const box = new THREE.Box3(
    new THREE.Vector3(-hx, -hy, 0), new THREE.Vector3(hx, hy, sz));
  const helper = new THREE.Box3Helper(box, 0x39414f);
  helper.material.transparent = true;
  helper.material.opacity = 0.55;
  plate.add(helper);
}

/** Point the camera at the part, backed off far enough to see all of it. */
export function frame(size) {
  const reach = Math.max(size.x, size.y, size.z, 40);
  // The 45° field of view is vertical: a portrait phone sees far less across, so
  // back off until the part fits the width too. Any window wider than tall (every
  // desktop) keeps the old distance.
  const dist = reach * 2.1 * Math.max(1, 0.7 / camera.aspect);
  camera.position.set(...HOME_DIR.map((c) => c * dist));
  camera.near = Math.max(0.5, reach / 200);
  camera.far = dist * 12;
  camera.updateProjectionMatrix();
  controls.target.set(0, 0, size.z / 2);
  controls.update();
}

/** The interface crest's colour (prop/crest.js): the second material's part. */
export const ifaceMaterial = new THREE.MeshStandardMaterial({
  color: 0x9b6bff, roughness: 0.7, metalness: 0.0, side: THREE.DoubleSide,
  clippingPlanes: clip,
});

/**
 * Upload a triangle list into the scene, or null if there is nothing to show.
 * Given `iface`, the interface crest's tagged triangles (v[3] === 1) draw in it:
 * one geometry group per run, so a face index still addresses `tris` as before.
 */
export function meshFrom(tris, material, iface = null) {
  if (!tris.length) return null;
  const arr = new Float32Array(tris.length * 3);
  for (let i = 0; i < tris.length; i++) {
    arr[i * 3] = tris[i][0];
    arr[i * 3 + 1] = tris[i][1];
    arr[i * 3 + 2] = tris[i][2];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  g.computeVertexNormals();
  let mat = material;
  if (iface && tris.some((v) => v[3] === 1)) {
    for (let i = 0; i < tris.length; ) {
      const k = tris[i][3] === 1 ? 1 : 0;
      let j = i + 3;
      while (j < tris.length && (tris[j][3] === 1 ? 1 : 0) === k) j += 3;
      g.addGroup(i, j - i, k);
      i = j;
    }
    mat = [material, iface];
  }
  const m = new THREE.Mesh(g, mat);
  m.layers.enable(MODEL);
  scene.add(m);
  return m;
}

// Shared by every pointer pick (part faces, fins, hand-placed supports).
export const raycaster = new THREE.Raycaster();
export const pointer = new THREE.Vector2();

export function resize() {
  const w = viewport.clientWidth, h = viewport.clientHeight;
  renderer.setSize(w, h);          // must update CSS size too, or a 2x DPR
  camera.aspect = w / h;           // canvas lays out at 2x and we see a quadrant
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
