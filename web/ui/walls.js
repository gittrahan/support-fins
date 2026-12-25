import { t, tn } from './i18n.js';
/**
 * Hand-placed supports: the breakaway walls drawn in Draw mode (or the Suggest
 * "+ Add" augment) and sway braces stood with one click, their preview markers,
 * selecting one to remove it, and the Draw Clear button. app.js's pointer
 * dispatch calls drawHover / drawClick while drawActive().
 */
import * as THREE from 'three';
import { drawnWall, DRAW_MIN_LEN } from '../draw.js';
import { paintedLines, PAINT } from '../paintwalls.js';
import { nudgedWall } from '../nudge.js';
import { PROP } from '../prop.js';
import { GUSSET, gussetAt, gussetDir, sideNormal } from '../gusset.js';
import { arcThrough, arcStations } from '../drawarc.js';
import { planGrid } from '../fins/tall.js';
import { padUnder, waveRoom } from '../fins/wavy.js';
import { boxGrid } from '../fins/fill.js';
import { clickStep, shapeOr } from './drawshape.js';
import { swayAtFace, faceIsUpright, faceTakesAnchor } from '../sway.js';
import { initBraceGhost, showBrace, moveTip, hideBrace, dropBrace, braceGrace } from './braceghost.js';
import { sayRefused } from './refusetip.js';
import { el } from './dom.js';
import { onRest } from './rest.js';
import { viewport, renderer, scene, camera, meshFrom, ifaceMaterial, raycaster, pointer, clip, MODEL } from './scene.js';
import { keptHit } from './section.js';
import { removedIds, finUnder } from './remove.js';
import { inFront, selectionKind } from './select.js';
import { histPush } from './history.js';
import { updateReadout } from './readout.js';
import { pickFace } from './pose.js';
import { part, topology, rotM3, lastResult, updateFit } from './part.js';
import { finsVisible, finMode, autoLike, drawAugment } from './settings.js';
import { lastBuilt, pageLevels, swayOpts, updateCoverage } from './finbuild.js';

// ---- draw mode: the user places breakaway walls by hand --------------------
// A drawn wall IS the same kind of support the auto-placer emits, so it shares
// the fin material and the green legend swatch. What is different is who chose
// the line: a person, not a PCA fit -- which is the whole reason it comes out
// straight. Endpoints are stored in the part's LOCAL frame so a wall tracks the
// part through later rotations, the same way the auto fins are rebuilt each time
// the orientation changes.
export let drawnWalls = [];        // committed walls: { a, b, m?: Vector3(local), ok, info } -- m: a curve's third click
export function setDrawnWalls(w) { drawnWalls = w; }
export let drawnMesh = null;
export let drawnTris = [];
export let drawStart = null;       // Vector3 (local) -- first click of a wall in progress
let drawFace = null;              // a gusset in progress: the side face its first click hit
let drawEnd = null;                // Vector3 (local) -- a curve's second click (its other end)
// Line or Curve (local issue 063): a curve is three clicks -- its ends, then a point it
// runs through -- built round the circular arc through all three (drawarc.js).
// Gusset (gusset.js) is two clicks too: a side of the part, then the overhang it holds.
// Remembered per browser (optional).
const SHAPE_KEY = 'support_fins_draw_shape';
let drawShape = 'line';
export const drawShapeNow = () => drawShape;
try { drawShape = shapeOr(localStorage.getItem(SHAPE_KEY)); } catch { /* storage off */ }
export let drawMsg = '';           // last placement result, for the readout
let printTris = null;       // whole part in print space, cached per orientation
let printTrisDirty = true;

export const drawMaterial = new THREE.MeshStandardMaterial({
  color: 0x59d98e, roughness: 0.7, metalness: 0.0, side: THREE.DoubleSide,
  clippingPlanes: clip,
});
// A live, translucent preview of the wall the current drag would make.
const ghostMaterial = new THREE.MeshStandardMaterial({
  color: 0x8ff0bd, roughness: 0.7, transparent: true, opacity: 0.45,
  side: THREE.DoubleSide, clippingPlanes: clip,
});
let ghostMesh = null;
let ghostQueued = null;   // the wall in progress's ghost, built at most once a frame (updatePreview)

// endpoint dot, cursor dot, and the rubber-band line between them. Unit radius;
// sizeMarkers() rescales them every frame to a fixed size ON SCREEN. They used to
// be sized to the part in world mm, which meant zooming in blew the cursor up
// until it hid the very edge you were trying to aim at.
//
// These are a UI overlay, so they draw with depthTest OFF and a high renderOrder:
// the line and dots sit ON the part surface, and an opaque part face (or a fin)
// rendered over them would otherwise win the depth test and hide the guide --
// which is exactly why the band read as "not rendering" on a face seen head-on.
// depthTest off makes them a HUD that is always visible regardless of what's in
// front. transparent:true is set so the renderOrder is honoured in the draw sort.
const guideMat = (color) => new THREE.MeshBasicMaterial(
  { color, depthTest: false, transparent: true });
const drawDot = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), guideMat(0x59d98e));
// The cursor is see-through so the surface under it stays readable; the OS
// crosshair is the precise aim point, this dot just shows the surface hit.
const CURSOR_OK = 0xcffbe4;   // braceghost.js eases it to amber on a refused brace spot
const drawCursor = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14),
  new THREE.MeshBasicMaterial({ color: CURSOR_OK, depthTest: false, transparent: true, opacity: 0.6 }));
const drawDot2 = new THREE.Mesh(drawDot.geometry, drawDot.material);   // a curve's other end
// The band is a straight line, or a curve's arc: a fixed buffer, drawn to its length.
const BAND_MAX = 129;
const bandGeom = new THREE.BufferGeometry();
bandGeom.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(BAND_MAX * 3), 3));
const BAND_OK = 0x6dffab, BAND_BAD = 0xff6b6b;   // red: the wall in progress can't build (too tight)
const drawBand = new THREE.Line(bandGeom,
  new THREE.LineBasicMaterial({ color: BAND_OK, depthTest: false, transparent: true }));
drawBand.frustumCulled = false;   // its endpoints move every frame; stale bounds would cull it
initBraceGhost(drawCursor.material);
for (const o of [drawDot, drawDot2, drawCursor, drawBand]) {
  o.visible = false;
  o.renderOrder = 11;             // above the hoverFace (renderOrder 1) and the part
  scene.add(o);
}

// Pointer is in wall-placement mode (draw mode, or Suggest with the add toggle on).
// Gates the draw interaction, the gizmo, and face-lay.
export const drawActive = () => finsVisible && (finMode === 'draw' || drawAugment);
// Auto / Full with Sway braces or Anchor fins on: the pointer stands braces on upright
// sides, or anchors on a back that faces up (hover previews, a click stands one)
// without "+ Add a fin". Every other click still just orbits -- the ghost
// shows before the click, and Ctrl-Z takes a brace back, so a stray click is never a
// silent change.
export const braceActive = () => finsVisible && autoLike() && !drawAugment && braceTool();
// Either tool stands the same rib (sway.js): Sway braces on upright sides (and
// Auto's own braces), Anchor fins (GH #351) by hand only, on any side a rib stands
// against -- upright, or a back leaning up to 45 degrees, curved or not.
const braceTool = () => el('sway').checked || el('anchor').checked;
// Which a spot stands: a sway brace on an upright side with Sway braces on, else an anchor.
const anchorAt = (faceIndex) => !(el('sway').checked && faceIsUpright(topology, rotM3.elements, faceIndex));
// Hand-drawn walls contribute to the display and the export. In Draw mode that's
// always; in Suggest it's whenever the user has drawn any (they persist after the
// add toggle is switched off, so you can orbit and export without losing them).
export const drawShown = () =>
  finsVisible && (finMode === 'draw' || (autoLike() && (drawAugment || drawnWalls.length > 0)));

// Marker radii in CSS pixels, whatever the zoom.
const DOT_PX = 5, CURSOR_PX = 4;
/** Scale the draw markers so they keep a fixed on-screen size at any zoom. */
export function sizeMarkers() {
  // World mm per CSS pixel at a point's depth, for the perspective camera.
  const mmPerPx = (p) => 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)
    * camera.position.distanceTo(p) / Math.max(1, viewport.clientHeight);
  if (drawDot.visible) drawDot.scale.setScalar(DOT_PX * mmPerPx(drawDot.position));
  if (drawDot2.visible) drawDot2.scale.setScalar(DOT_PX * mmPerPx(drawDot2.position));
  if (drawCursor.visible) drawCursor.scale.setScalar(CURSOR_PX * mmPerPx(drawCursor.position));
}

/** The whole part in PRINT space (rotated + seated), rebuilt only when the
 *  orientation changes. This is the surface a drawn wall's contact line samples,
 *  the same transform export bakes in. */
export function partPrintTriangles() {
  if (printTris && !printTrisDirty) return printTris;
  printTris = printTriangles(topology, rotM3.elements, lastResult.offset);
  printTrisDirty = false;
  return printTris;
}

/** `topology` posed `rot` and seated at `offset` (analyze's), as one flat array. */
export function printTriangles(topology, rot, { x: dx, y: dy, z: dz }) {
  const { pos, nFaces } = topology;
  const a = new Float64Array(nFaces * 9);
  for (let i = 0; i < a.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    a[i]     = rot[0] * x + rot[3] * y + rot[6] * z + dx;
    a[i + 1] = rot[1] * x + rot[4] * y + rot[7] * z + dy;
    a[i + 2] = rot[2] * x + rot[5] * y + rot[8] * z + dz;
  }
  return a;
}

/** Drop any wall-in-progress and hide every transient draw visual. */
export function clearPreview() {
  drawStart = drawEnd = drawFace = null;
  ghostQueued = null;   // a frame already queued would rebuild the dropped wall's ghost
  drawDot.visible = drawDot2.visible = drawCursor.visible = drawBand.visible = false;
  dropGhost();
  showGhostMsg('');
  syncBack();
}

/** Backspace: take back the last point of the wall in progress (a curve's end, or
 *  its start -- which drops the wall). True when there was one. */
export function undoDrawPoint() {
  if (!drawStart) return false;
  if (drawEnd) {
    drawEnd = null;
    ghostQueued = null;   // nor a queued curve ghost bring its message back
    drawDot2.visible = false;
    showGhostMsg('');
    if (ghostMesh) { scene.remove(ghostMesh); ghostMesh.geometry.dispose(); ghostMesh = null; }
    part.updateMatrixWorld();
    if (drawCursor.visible) updatePreview(drawCursor.position);
    else drawBand.visible = false;
    syncBack();
  } else {
    clearPreview();
  }
  updateReadout(lastBuilt);
  return true;
}

/** A refused gusset's reason in the page's language (its numbers kept out of the key). */
const gussetWhy = (r) => t(r.why ?? r.reason, r.params);

/** The band's points: the straight line, or a curve's arc ending at the cursor. */
function setBand(pts) {
  const pos = bandGeom.attributes.position, n = Math.min(pts.length, BAND_MAX);
  for (let i = 0; i < n; i++) pos.setXYZ(i, pts[i].x, pts[i].y, pts[i].z);
  pos.needsUpdate = true;
  bandGeom.setDrawRange(0, n);
}

/** World points round the arc a -> b through m (a straight line when in line). */
function arcPoints(a, b, m) {
  const c = arcThrough([a.x, a.y], [b.x, b.y], [m.x, m.y]);
  if (!c) return [a, b];
  const step = Math.max(0.25, Math.abs(c.sweep) * c.r / (BAND_MAX - 1));
  return arcStations([a.x, a.y, a.z], [b.x, b.y, b.z], [m.x, m.y, m.z], step, 3)
    .slice(0, BAND_MAX).map((p) => new THREE.Vector3(p[0], p[1], p[2]));
}

// A curve the ghost can't build says why in the readout, as soon as it can't
// (a placed wall's refusal already does): changed only when the reason does.
let ghostMsg = '';
function showGhostMsg(msg, what = 'curve') {
  drawBand.material.color.setHex(msg ? BAND_BAD : BAND_OK);
  if (msg === ghostMsg) return;
  ghostMsg = msg;
  drawMsg = !msg ? ''
    : what === 'gusset' ? t('can’t place this gusset: {reason}', { reason: t(msg) })
    : t('can’t place this curve: {reason}', { reason: t(msg) });
  updateReadout(lastBuilt);
}

// Ends snap to another drawn wall's end within this many CSS pixels, so curves chain
// into a ring (two arcs; one closed loop could not be pulled off the part).
const SNAP_PX = 10;
/** A copy of `p` (world), or the drawn wall end it is within SNAP_PX of on screen. Curves
 *  only: a straight wall lands where it is clicked, as it always has. */
function snapEnd(p) {
  if (drawShape !== 'curve') return p.clone();
  const tol = SNAP_PX * 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)
    * camera.position.distanceTo(p) / Math.max(1, viewport.clientHeight);
  let best = null, bd = tol;
  const q = new THREE.Vector3();
  for (const w of drawnWalls) {
    if (w.kind) continue;   // only drawn walls have ends to snap to
    for (const end of [w.a, w.b]) {
      part.localToWorld(q.copy(end));
      const d = q.distanceTo(p);
      if (d < bd) { bd = d; best = q.clone(); }
    }
  }
  return best ?? p.clone();   // a copy: callers turn it into the part's frame in place
}

function dropGhost() {
  if (ghostMesh) { scene.remove(ghostMesh); ghostMesh.geometry.dispose(); ghostMesh = null; }
  braceShown = null;
  dropBrace();
}

/** Rebuild the committed drawn walls for the current orientation. */
export function rebuildDrawn() {
  if (drawnMesh) { scene.remove(drawnMesh); drawnMesh.geometry.dispose(); drawnMesh = null; }
  drawnTris = [];
  syncClear();
  if (!drawShown() || !topology || !lastResult) { syncSelection(); updateCoverage(); return; }
  part.updateMatrixWorld();
  drawnTris = sweepDrawn({
    topology, res: lastResult, rot: rotM3.elements, tris: partPrintTriangles(), walls: drawnWalls,
    toWorld: (v, out) => part.localToWorld(out.copy(v)),
    auto: finsVisible && autoLike() ? lastBuilt : null, gone: removedIds,
  });
  drawnMesh = meshFrom(drawnTris, drawMaterial, ifaceMaterial);
  braceMemo.stamp = null;   // the braces a preview stands clear of have moved
  if (braceShown) dropGhost();
  syncSelection();
  updateCoverage();     // what these walls hold, or no longer hold
}

/**
 * Stand a model's hand-placed supports for its pose, under the settings on the
 * page: the live model's (rebuildDrawn) or a parked one's (ui/parkedbuild.js).
 * Sets each wall's ok / info / triangle range and returns the triangles. `ctx`:
 * { topology, res, rot, tris (the part in print space), walls, toWorld(local, out),
 * auto (Auto's build on screen, or null), gone (its removed fin ids) }.
 */
export function sweepDrawn({ topology, res, rot, tris, walls, toWorld, auto: built, gone }) {
  const out = [];
  // Both Draw and the Suggest "+ Add" augment place the SAME thing now: hand-drawn
  // under-overhang breakaway walls. Each wall is stored as two local endpoints and
  // re-swept against the part's current pose, so a wall that no longer reaches the
  // part (rotated away) is flagged by drawnWall rather than dropped silently.
  // Drawn walls grip with the same tine comb the auto fins use when Tines is on.
  const drawOpts = { tines: el('tines').checked,
                     tineDensity: el('tine-density').valueAsNumber / 100,
                     layerHeight: el('layer-height').valueAsNumber,
                     levels: pageLevels(),
                     plateOnly: el('plate-only').checked,
                     braceTall: el('tall-ribs').checked,
                     wavy: el('wavy-fins').checked,
                     topo: topology, rot, offset: res.offset };
  // A tall drawn wall's ribs keep sideClear off the walls drawn before it and off
  // Auto's supports and pad when they're on screen (draw.js braceTall): a rib fused
  // into a neighbour no longer breaks away by itself. (Walls drawn later don't check
  // back -- drawn walls never check each other -- and Auto's ribs, built in the
  // Worker, can't see drawn walls.)
  const ribGrid = planGrid();
  if (built) {
    for (const rec of built.fins ?? []) {
      if (gone.has(rec.id)) continue;
      for (const [a, b] of rec.triRanges ?? []) ribGrid.add(built.triangles.slice(a, b), 'auto');
    }
    if (built.padTriangles?.length) ribGrid.add(built.padTriangles, 'auto');
  }
  let gridded = 0;
  drawOpts.braceClear = (rib) => {
    ribGrid.add(out.slice(gridded));   // walls drawn since the last rib
    gridded = out.length;
    return !ribGrid.hits(rib);
  };
  // A wavy wall keeps off Auto's supports and every other drawn wall, crossings aside
  // (fins/wavy.js waveRoom). The drawn walls are all stood flat first, so one drawn after
  // it counts too, whether or not that one can wave; then as each stands, its bent self.
  let waveGrid = null, onPad, current = null;
  const lines = new Map();
  drawOpts.waveClear = (moved, flat, line) => {
    if (!waveGrid) {
      waveGrid = planGrid();
      for (const rec of built?.fins ?? []) {
        if (!gone.has(rec.id)) for (const [a, b] of rec.triRanges ?? []) waveGrid.add(built.triangles.slice(a, b), rec);
        lines.set(rec, rec.line);
      }
      if (built?.padTriangles?.length) onPad = padUnder(built.padTriangles);
      for (const w of walls) {
        const r = w.kind ? null : stand(w, { wavy: false });
        if (r?.ok) { waveGrid.add(r.tris, w); lines.set(w, r.top); }
      }
    }
    if (!waveRoom(waveGrid, current, line, (g) => lines.get(g), onPad)(moved, flat)) return false;
    waveGrid.add(moved, current);
    return true;
  };
  const wa = new THREE.Vector3(), wb = new THREE.Vector3(), wm = new THREE.Vector3();
  const toArr = (v) => [v.x, v.y, v.z];
  const stand = (w, more = {}) => {
    const a = toArr(toWorld(w.a, wa)), b = toArr(toWorld(w.b, wb));
    // a painted wall was checked following down-facing surfaces only (`under`): re-stood the same way
    const wallOpts = w.under ? { ...drawOpts, under: true } : drawOpts;
    return drawnWall(a, b, tris, 0, { ...wallOpts, ...(w.m ? { through: toArr(toWorld(w.m, wm)) } : {}), ...more });
  };
  // Everything a hand-placed brace has to keep clear of: Auto's braces and walls
  // (when Auto's supports are on screen), then each hand-placed brace as it is
  // re-stood, so a rotation that brings two together is reported rather than fused.
  const auto = autoSupports(built, gone);
  const braces = [...auto.braces];
  // ...and what a gusset has to keep clear of: the same supports, in 3D (a gusset
  // stands up the side, so a plan-only grid like ribGrid would read the bed pad under
  // it as a clash). Built at the first gusset, then topped up with everything stood since.
  let gussetGrid = null, gussetGridded = 0;
  const gussetSupports = () => {
    gussetGrid ??= supportGrid(built, gone, []);
    gussetGrid.add(out.slice(gussetGridded));
    gussetGridded = out.length;
    return gussetGrid;
  };
  for (const w of walls) {
    current = w;
    // Each support remembers which triangles of the merged mesh are its own, so a
    // click on the mesh can be traced back to the support to select / remove.
    w.triStart = out.length / 3;
    if (w.kind === 'sway') {
      // A hand-placed sway brace: re-stood on the same face at the same spot, so
      // it follows the part when it turns (and says why if that face no longer
      // stands upright, or now runs into an earlier brace). A capped one stops at
      // its clicked point's height; the rest run up the whole face.
      toWorld(w.a, wa);
      const r = swayAtFace(topology, res, rot, w.face,
                           [wa.x, wa.y, wa.z], { ...swayOpts(), full: !w.capped, ...(w.anchor ? { anchor: true } : {}) },
                           { braces, walls: auto.walls });
      w.ok = r.ok;
      w.info = r;
      if (r.ok) { braces.push(r); for (const t of r.tris) out.push(t); }
      w.triEnd = out.length / 3;
      continue;
    }
    if (w.kind === 'gusset') {
      // A gusset: re-stood off the same side (its kept normal), out to the same
      // overhang point, so it follows the part when it turns (and says why when that
      // side no longer stands upright under an overhang).
      toWorld(w.a, wa);
      toWorld(w.b, wb);
      const r = gussetAt(toArr(wa), toArr(wb), w.n, tris, { ...drawOpts, supports: gussetSupports() });
      w.ok = r.ok;
      w.info = r;
      if (r.ok) for (const t of r.tris) out.push(t);
      w.triEnd = out.length / 3;
      continue;
    }
    const r = stand(w);
    w.ok = r.ok;
    w.info = r;
    if (r.ok) for (const t of r.tris) out.push(t);
    w.triEnd = out.length / 3;
  }
  return out;
}

// ---- selecting a hand-placed support, to remove it -------------------------
// A click on a drawn wall or sway brace selects it (drawn in amber); Delete /
// Backspace or the "Remove selected" button takes it out, and Undo brings it back.
// Held as the wall OBJECT, not an index, so an undo/clear that replaces the list
// simply drops a selection that no longer exists.
export let selectedWall = null;
let selMesh = null;
const selMaterial = new THREE.MeshStandardMaterial({
  color: 0xffb347, roughness: 0.6, metalness: 0.0, side: THREE.DoubleSide,
  polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  clippingPlanes: clip,
});

/** Re-draw the highlight for the current selection, or clear a stale one. */
function syncSelection() {
  if (selMesh) { scene.remove(selMesh); selMesh.geometry.dispose(); selMesh = null; }
  if (selectedWall && (!drawShown() || !drawnWalls.includes(selectedWall) || !selectedWall.ok)) {
    selectedWall = null;
  }
  if (selectedWall) {
    selMesh = meshFrom(drawnTris.slice(selectedWall.triStart * 3, selectedWall.triEnd * 3), selMaterial);
    selMesh?.layers.disable(MODEL);   // an overlay: the section's glass draws the wall once
  }
  el('draw-remove').hidden = !selectedWall;
}

/** The hand-placed support under the pointer, if it is nearer than the part. */
function pickSupport(ev) {
  if (!drawnMesh) return null;
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1,
              -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = keptHit(raycaster.intersectObject(drawnMesh, false));
  if (!hit || hit.faceIndex == null) return null;
  if (!inFront(hit, part ? keptHit(raycaster.intersectObject(part, false)) : null)) return null;
  return drawnWalls.find((w) => w.ok && hit.faceIndex >= w.triStart && hit.faceIndex < w.triEnd) ?? null;
}

/** One readout line naming what is selected and how to remove it. */
export function selectedNote() {
  const i = selectedWall.info ?? {};
  const what = selectedWall.kind === 'sway'
    ? t(selectedWall.anchor ? 'anchor fin {mm}mm tall' : 'sway brace {mm}mm tall', { mm: Math.round(i.height ?? 0) })
    : selectedWall.kind === 'gusset'
      ? t('gusset {mm}mm out from the side', { mm: Math.round(i.reach ?? 0) })
      : t('wall {mm}mm long', { mm: Math.round(i.length ?? 0) });
  const tines = (i.tines ? `, ${t('{n} tines', { n: i.tines })}` : '')
    + (i.sideTines ? `, ${tn('{n} side tine', '{n} side tines', i.sideTines)}` : '');
  return t('selected: {what}{tines}. Press Delete or Remove selected to take it out (Esc to keep it)', { what, tines });
}

const claimWall = selectionKind('wall', () => {
  if (!selectedWall) return;
  selectedWall = null;
  syncSelection();
  updateReadout(lastBuilt);
});

export function selectWall(w) {
  claimWall();
  selectedWall = selectedWall === w ? null : w;   // a second click deselects
  drawMsg = '';
  syncSelection();
  updateReadout(lastBuilt);
}

export function removeSelected() {
  if (!selectedWall) return;
  histPush();
  drawnWalls = drawnWalls.filter((w) => w !== selectedWall);
  selectedWall = null;
  drawMsg = '';
  rebuildDrawn();
  syncDrawControls();   // the last one gone in Auto hides Clear again
  updateReadout(lastBuilt);
  updateFit();
}

/** Show the endpoint / cursor / band, and a live ghost of the wall in progress. A
 *  curve with both ends down bends through the cursor: its third click. */
function updatePreview(hitPoint) {
  // a wall end snaps onto another wall's end; a curve's third click goes where it's put
  const p = drawEnd ? hitPoint : snapEnd(hitPoint);
  drawCursor.position.copy(p);
  drawCursor.visible = true;
  if (!drawStart) { drawBand.visible = false; return; }
  part.updateMatrixWorld();
  const aWorld = part.localToWorld(drawStart.clone());
  const bWorld = drawEnd ? part.localToWorld(drawEnd.clone()) : null;
  drawDot.position.copy(aWorld);
  drawDot.visible = true;
  if (bWorld) { drawDot2.position.copy(bWorld); drawDot2.visible = true; }
  setBand(bWorld ? arcPoints(aWorld, bWorld, p) : [aWorld, p]);
  drawBand.visible = true;

  // Build the ghost wall at most once per frame: one wall over the whole part is
  // a few ms, fine occasionally but not at raw pointer-move rates.
  const already = !!ghostQueued;
  ghostQueued = bWorld ? [aWorld, bWorld, p.clone()] : [aWorld, p.clone()];
  if (already) return;
  requestAnimationFrame(() => {
    const q = ghostQueued;
    ghostQueued = null;
    if (!q || !drawStart || !drawActive()) return;
    if (ghostMesh) { scene.remove(ghostMesh); ghostMesh.geometry.dispose(); ghostMesh = null; }
    const tris = partPrintTriangles();
    const [ga, gb, gm] = q;
    if (drawFace !== null) {
      // a gusset in progress: the ghost is the fin the second click stands, and a
      // spot it can't reach says why at once (the band turns red)
      const r = gussetAt([ga.x, ga.y, ga.z], [gb.x, gb.y, gb.z], drawFace, tris,
                         { topo: topology, rot: rotM3.elements, offset: lastResult.offset,
                           supports: supportsOnScreen() });
      if (r.ok) { ghostMesh = meshFrom(r.tris, ghostMaterial); ghostMesh?.layers.disable(MODEL); }
      showGhostMsg(r.ok ? '' : gussetWhy(r), 'gusset');
      return;
    }
    const ghostOpts = { braceTall: el('tall-ribs').checked,   // the ghost shows its ribs
                        wavy: el('wavy-fins').checked, plateOnly: el('plate-only').checked,
                        ...(gm ? { through: [gm.x, gm.y, gm.z] } : {}) };
    const { r } = wallFor([ga.x, ga.y, ga.z], [gb.x, gb.y, gb.z], tris, ghostOpts);   // slid out where a click would slide it
    if (r.ok) { ghostMesh = meshFrom(r.tris, ghostMaterial); ghostMesh?.layers.disable(MODEL); }
    // a curve says at once why it can't bend that tight; a straight wall in progress
    // keeps today's quiet ghost (its end is not chosen yet)
    showGhostMsg(gm && !r.ok && /too tight/.test(r.reason) ? r.reason : '');
  });
}

/** The wall between two print-space points, slid out from the part if its foot won't fit
 *  and every support on screen stays clear (nudge.js); a curve is built where it was drawn. */
const wallFor = (a, b, tris, opts) => (opts.through ? { r: drawnWall(a, b, tris, 0, opts), a, b, moved: 0 }
  : nudgedWall(a, b, tris, (p, q) => drawnWall(p, q, tris, 0, opts), (w) => !supportsOnScreen().hits(w, PROP.sideClear)));

/** Commit the wall from `drawStart` to `bWorld` (through `mWorld` for a curve), if it can build. */
function placeWall(bWorld, mWorld = null) {
  part.updateMatrixWorld();
  const aWorld = part.localToWorld(drawStart.clone());
  const tris = partPrintTriangles();
  const { r, a, b, moved } = wallFor([aWorld.x, aWorld.y, aWorld.z], [bWorld.x, bWorld.y, bWorld.z], tris,
                      // (with the topology, so a wall the rebuild will refuse for its ends
                      // against a side wall is refused here, not listed as failed)
                      { topo: topology, rot: rotM3.elements, offset: lastResult.offset,
                        plateOnly: el('plate-only').checked,
                        ...(mWorld ? { through: [mWorld.x, mWorld.y, mWorld.z] } : {}) });
  if (!r.ok) {
    // a curve too tight keeps its ends: the next click tries a wider bend
    if (mWorld && /too tight/.test(r.reason)) { showGhostMsg(r.reason); return; }
    clearPreview();   // (clears a curve's live message first)
    drawMsg = t('couldn’t place that wall: {reason}', { reason: t(r.reason) });
    sayRefused(drawMsg);
    updateReadout(lastBuilt);
    return;
  }
  drawMsg = '';
  histPush();
  const local = (p) => part.worldToLocal(new THREE.Vector3(...p));
  drawnWalls.push({ a: moved ? local(a) : drawStart.clone(), b: moved ? local(b) : part.worldToLocal(bWorld.clone()),
                    ...(mWorld ? { m: part.worldToLocal(mWorld.clone()) } : {}) });
  clearPreview();
  rebuildDrawn();
  updateReadout(lastBuilt);
  updateFit();
}

/** Commit the gusset off the side clicked first (`drawStart` on `drawFace`) out to `bWorld`. */
function placeGusset(bWorld) {
  part.updateMatrixWorld();
  const aWorld = part.localToWorld(drawStart.clone());
  const r = gussetAt([aWorld.x, aWorld.y, aWorld.z], [bWorld.x, bWorld.y, bWorld.z], drawFace,
                     partPrintTriangles(), { topo: topology, rot: rotM3.elements, offset: lastResult.offset,
                                             supports: supportsOnScreen() });
  if (!r.ok) {
    // keep the side: the next click tries another reach
    showGhostMsg(gussetWhy(r), 'gusset');
    return;
  }
  drawMsg = '';
  histPush();
  drawnWalls.push({ kind: 'gusset', n: sideNormal(topology, drawFace), a: drawStart.clone(),
                   b: part.worldToLocal(bWorld.clone()) });
  clearPreview();
  rebuildDrawn();
  updateReadout(lastBuilt);
  updateFit();
}

/**
 * The supports Auto has ALREADY placed, as things a hand-placed brace must avoid.
 *
 * Auto builds in the Worker, so the page has no other way to know where its braces
 * and walls stand: without this, a brace you click can land on top of an Auto one
 * (or face it across a channel) and the two fuse into one piece that won't break
 * away. Empty unless Auto's supports are actually on screen, and fins the user has
 * removed are left out -- they aren't there to hit.
 */
function autoSupports(built = finsVisible && autoLike() ? lastBuilt : null, removed = removedIds) {
  if (!built) return { braces: [], walls: [] };
  const outlines = built.sway?.braces ?? [];
  const braces = [], walls = [];
  let k = 0;   // sway records and their outlines are emitted in the same order
  for (const rec of built.fins ?? []) {
    const gone = removed.has(rec.id);
    if (rec.kind === 'sway') {
      const outline = outlines[k++];
      if (outline && !gone) braces.push(outline);
    } else if (!gone && Array.isArray(rec.line) && rec.line.length) {
      walls.push(rec.line);
    }
  }
  return { braces, walls };
}

/**
 * Every support a gusset keeps clear of, gridded in 3D (fins/fill.js's boxGrid): the
 * fins of Auto's build `built` less the `removed` ones, and the hand-placed supports'
 * triangles `drawn`. Not the bed pad: a gusset stands up a side, nowhere near the plate.
 */
function supportGrid(built, removed, drawn) {
  const g = boxGrid();
  for (const rec of built?.fins ?? []) {
    if (removed.has(rec.id)) continue;
    for (const [a, b] of rec.triRanges ?? []) g.add(built.triangles.slice(a, b));
  }
  g.add(drawn);
  return g;
}

/** supportGrid for the supports on screen now, for a gusset being placed: kept until
 *  they change, so the ghost doesn't re-grid them every frame. */
let placingGrid = { stamp: null, grid: null };
function supportsOnScreen() {
  const built = finsVisible && autoLike() ? lastBuilt : null;
  const stamp = [built, removedIds, removedIds.size, drawnTris];
  if (!placingGrid.stamp || placingGrid.stamp.some((v, i) => v !== stamp[i])) {
    placingGrid = { stamp, grid: supportGrid(built, removedIds, drawnTris) };
  }
  return placingGrid.grid;
}

// ---- sway brace preview: hover an upright side to see what a click stands ----
// The ghost IS the brace the click builds (both go through braceAt). Its top follows
// the cursor; in the top quarter of what a brace could reach there it snaps to the
// whole face, the height a brace always had before the clicked-height cap. A spot
// that can't take one turns the cursor amber and says why, before any click.
// braceghost.js fades and eases what this shows, so moving about doesn't flash.
const SNAP_TOP = 0.75;
const STEP_Z = 1;   // capped tops in 1 mm steps, so a creeping cursor reuses its ghost
const MEMO_MAX = 200;
let braceMemo = { stamp: null, map: new Map() };
let braceShown = null;   // the braceAt key the ghost and tip show now

/**
 * The brace a click at print-space point `p` on face `faceIndex` stands, as
 * { r: swayAtFace's result, full, point, key }: `point` is the spot it stands at
 * (x, y to the mm, a capped top to STEP_Z), which placeSway stores. Memoised until
 * the pose, the settings or the supports it stands clear of change.
 */
function braceAt(faceIndex, p) {
  // an anchor may stand shorter and deeper than a brace (sway.js SWAY.anchor)
  const anchor = anchorAt(faceIndex), opts = { ...swayOpts(), ...(anchor ? { anchor: true } : {}) };
  const stamp = [lastResult, lastBuilt, removedIds, drawnWalls, drawnWalls.length, finsVisible, autoLike(),
                 rotM3.elements.join(), JSON.stringify(swayOpts())];
  if (!braceMemo.stamp || braceMemo.stamp.some((v, i) => v !== stamp[i])) braceMemo = { stamp, map: new Map() };
  const memo = (key, f) => {
    const m = braceMemo.map;
    if (!m.has(key)) {
      m.set(key, f());
      if (m.size > MEMO_MAX) m.delete(m.keys().next().value);   // oldest first
    }
    return m.get(key);
  };
  const auto = autoSupports();
  const avoid = { braces: [...auto.braces, ...drawnWalls.filter((w) => w.kind === 'sway' && w.ok).map((w) => w.info)],
                  walls: auto.walls };
  // x, y to the mm, slid back onto the face's plane: the stored point has to stay on
  // the face, or a reopened session's nearestFace can pick the one beside it
  const n = topology.nrm, r = rotM3.elements, f = faceIndex * 3;
  const nx = r[0] * n[f] + r[3] * n[f + 1] + r[6] * n[f + 2], ny = r[1] * n[f] + r[4] * n[f + 1] + r[7] * n[f + 2];
  const rx = Math.round(p[0]), ry = Math.round(p[1]), off = ((rx - p[0]) * nx + (ry - p[1]) * ny) / (nx * nx + ny * ny || 1);
  const x = rx - off * nx, y = ry - off * ny, at = `${faceIndex}|${rx}|${ry}${anchor ? '|a' : ''}`;
  const full = memo(at, () => swayAtFace(topology, lastResult, rotM3.elements, faceIndex, [x, y, p[2]],
                                         { ...opts, full: true }, avoid));
  if (!full.ok || p[2] >= SNAP_TOP * full.height) return { r: full, full: true, point: [x, y, p[2]], key: at };
  const z = Math.max(STEP_Z, Math.round(p[2] / STEP_Z) * STEP_Z), key = `${at}|${z}`;
  return { r: memo(key, () => swayAtFace(topology, lastResult, rotM3.elements, faceIndex, [x, y, z], opts, avoid)),
           full: false, point: [x, y, z], key };
}

/** Hovering an upright side with Sway braces on: ghost + tip for the brace a click there stands. */
function updateBracePreview(hit, ev) {
  drawCursor.position.copy(hit.point);
  drawCursor.visible = true;
  drawBand.visible = drawDot.visible = false;
  moveTip(ev.clientX + 16, ev.clientY + 16);
  // the full brace is built once the cursor rests, not per move: a new spot is tens of ms
  // on a big part, and the cursor dot above already follows every move (ui/rest.js)
  braceRest.poke({ face: hit.faceIndex, p: [hit.point.x, hit.point.y, hit.point.z] });
}

const braceRest = onRest((q) => {
  // the model may have gone while the cursor rested (removed by key or drop)
  if (!q || drawStart || !topology || !lastResult || !(drawActive() || braceActive())) return;
  const b = braceAt(q.face, q.p);
  if (b.key === braceShown) return;
  braceShown = b.key;
  const mm = Math.round(b.r.height ?? 0), anchor = anchorAt(q.face);
  showBrace(b.r.ok ? b.r.tris : null, b.r.height ?? 0,
            !b.r.ok ? t(b.r.reason)
            : b.full ? t(anchor ? 'Anchor · full height {mm} mm' : 'Brace · full height {mm} mm', { mm })
            : t(anchor ? 'Anchor · {mm} mm · move up for full height' : 'Brace · {mm} mm · move up for full height', { mm }),
            !b.r.ok);
});

renderer.domElement.addEventListener('pointerleave', () => {
  braceRest.cancel();
  if (!drawStart) { drawCursor.visible = false; braceShown = null; hideBrace(false); }
});

/** The pointer is on the part but off an upright side: the dot follows it, and the
 *  brace stays a moment (an edge or a small facet on the way) before it fades. */
function slipOff(hit, keepCursor) {
  braceRest.cancel();
  // back on the part inside a grace begun off it: Draw's cursor stays after all
  if (!braceShown && keepCursor && braceGrace()) hideBrace(true, null);
  if (!braceShown) return false;
  braceShown = null;
  drawCursor.position.copy(hit.point);
  hideBrace(true, keepCursor ? null : () => { drawCursor.visible = false; });
  return true;
}

/** Stand a sway brace (or an anchor fin) on the face the user clicked: the one its preview showed. */
function placeSway(hit) {
  braceRest.cancel();
  const { r, full, point } = braceAt(hit.faceIndex, [hit.point.x, hit.point.y, hit.point.z]);
  const anchor = anchorAt(hit.faceIndex);
  dropGhost();
  if (!r.ok) {
    drawMsg = t(anchor ? 'couldn’t place that anchor: {reason}' : 'couldn’t place that brace: {reason}', { reason: t(r.reason) });
    updateReadout(lastBuilt);
    return;
  }
  drawMsg = '';
  histPush();
  part.updateMatrixWorld();
  drawnWalls.push({ kind: 'sway', face: hit.faceIndex, ...(full ? {} : { capped: true }), ...(anchor ? { anchor: true } : {}),
                    a: part.worldToLocal(new THREE.Vector3(point[0], point[1], point[2])) });
  rebuildDrawn();
  syncDrawControls();   // Auto's first brace by hand brings up Clear / Remove selected
  updateReadout(lastBuilt);
  updateFit();
}

/** Show Clear whenever hand-drawn walls are shown (they stay in Suggest after
 *  "+ Add" is switched off), but the click hint only while a click places one. */
export function syncDrawControls() {
  el('draw-controls').hidden = !drawShown();
  el('draw-hint').hidden = el('draw-shape').hidden = !drawActive();
  for (const b of el('draw-shape').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.shape === drawShape));
  el('paint-size-fld').hidden = !(drawActive() && drawShape === 'paint');
  el('draw-hint').innerHTML = drawShape === 'paint'
    ? t('Brush over the overhangs you want held. Walls are laid under what you paint and stop short of anything in the way. Right-drag erases walls. Press off the part to orbit; Ctrl-Z takes a stroke back.')
    : drawShape === 'gusset'
    ? t('Click a side of the part under an overhang, then the point on the overhang the gusset should reach out to. It runs square off the side, its underside climbing at {angle}° so nothing under it touches the plate. Backspace takes back the side; Esc or right-click cancels.', { angle: GUSSET.angle })
    : drawShape === 'curve'
    ? t('Click the two ends of a curved wall on the red faces, then a point it runs through — out past the ends for a bigger arc. Ends snap to another wall’s end, so two curves close a ring. Backspace takes back a point; Esc or right-click cancels.')
    : t('Click two points across an overhang — straight onto the red faces — to lay a breakaway wall along that line. Hover an upright side to preview a sway brace: its top follows the cursor, and near the top of the side it runs full height. Click to stand it. Esc or right-click cancels.')
      + (el('anchor').checked ? ' ' + t('Anchor fins: hover a back that faces up, leaning up to 45°, to preview one, and click to stand it.') : '');
  syncBack();
  syncClear();
}

/** "Clear all" shows while there is a hand-placed support for it to clear: beside Auto's
 *  own fins, which it leaves alone, it looked broken (GitHub #531). */
function syncClear() { el('draw-clear').hidden = !drawnWalls.length; }

/** "Back one point" shows while a wall is half drawn. */
function syncBack() { el('draw-back').hidden = !drawStart; }

for (const b of el('draw-shape').querySelectorAll('button')) {
  b.addEventListener('click', () => {
    if (drawShape === b.dataset.shape) return;
    drawShape = shapeOr(b.dataset.shape);
    try { localStorage.setItem(SHAPE_KEY, drawShape); } catch { /* storage off */ }
    clearPreview();   // a wall half drawn as the other shape starts over
    updateReadout(lastBuilt);
    syncDrawControls();
  });
}
el('draw-back').addEventListener('click', () => undoDrawPoint());

// Clear acts on the hand-drawn breakaway walls -- the thing both Draw and the
// Suggest "+ Add" augment now place. Undo is the sidebar's (and Ctrl-Z).
el('draw-clear').addEventListener('click', () => {
  if (!drawnWalls.length) return;
  histPush();
  drawnWalls = [];
  drawMsg = '';
  clearPreview();
  rebuildDrawn();
  syncDrawControls();   // in Auto with adding off, nothing is left to control
  updateReadout(lastBuilt);
  updateFit();
});
el('draw-remove').addEventListener('click', removeSelected);

export function setDrawMsg(v) { drawMsg = v; }
/**
 * Is a hand-drawn wall already standing at a point (print space)? Built from the contact
 * lines the sweep left on each wall, densified, in a grid; a point is held when one is
 * within PAINT.clearance in plan and PAINT.clearZ in height -- a second wall there would
 * fuse with it and not break away.
 */
function standingAt() {
  const cell = PAINT.clearance, grid = new Map();
  const key = (i, j) => i * 73856093 ^ j * 19349663;
  const put = (x, y, z) => {
    const k = key(Math.floor(x / cell), Math.floor(y / cell));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([x, y, z]);
  };
  for (const w of drawnWalls) {
    const top = w.info?.top;
    if (!w.ok || !top?.length) continue;
    for (let i = 0; i < top.length; i++) {
      const a = top[i], b = top[Math.min(i + 1, top.length - 1)];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell / 2)));
      for (let k = 0; k < n; k++) {
        put(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, a[2] + ((b[2] - a[2]) * k) / n);
      }
    }
  }
  if (!grid.size) return null;
  return (x, y, z) => {
    const ci = Math.floor(x / cell), cj = Math.floor(y / cell);
    for (let i = ci - 1; i <= ci + 1; i++) {
      for (let j = cj - 1; j <= cj + 1; j++) {
        for (const p of grid.get(key(i, j)) ?? []) {
          if ((p[0] - x) ** 2 + (p[1] - y) ** 2 <= cell * cell && Math.abs(p[2] - z) <= PAINT.clearZ) return true;
        }
      }
    }
    return false;
  };
}
/**
 * The eraser (right-drag in Paint): take away the stretch of every hand-drawn wall that
 * runs within `r` mm of any of `centers` (world points on the surface the brush crossed).
 * A straight wall is cut there and its ends kept, so a stroke across the middle of a long
 * wall leaves the two ends standing; a curved wall, a gusset or a brace goes whole or not
 * at all (a brace and a gusset are left alone). One undo step. Returns how many walls it touched.
 */
export function eraseWalls(centers, r) {
  centers = centers.map((c) => (Array.isArray(c) ? { x: c[0], y: c[1], z: c[2] } : c));
  if (!part || !centers.length || !drawnWalls.length) return 0;
  const near = (p) => centers.some((c) => (p[0] - c.x) ** 2 + (p[1] - c.y) ** 2 + (p[2] - c.z) ** 2 <= r * r);
  const out = [];
  let touched = 0;
  const plan = drawnWalls.map((w) => {
    const top = w.info?.top;
    if (w.kind === 'sway' || w.kind === 'gusset' || !w.ok || !top?.length) return { w, keep: [w] };
    const hit = top.map(near);
    if (!hit.some(Boolean)) return { w, keep: [w] };
    touched++;
    if (w.m) return { w, keep: [] };
    // the runs of stations the brush missed, each a wall of its own
    const keep = [];
    for (let i = 0; i < top.length; ) {
      if (hit[i]) { i++; continue; }
      let j = i;
      while (j + 1 < top.length && !hit[j + 1]) j++;
      const a = top[i], b = top[j];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= DRAW_MIN_LEN) {
        keep.push({ a: part.worldToLocal(new THREE.Vector3(a[0], a[1], a[2])),
                    b: part.worldToLocal(new THREE.Vector3(b[0], b[1], b[2])),
                    ...(w.under ? { under: true } : {}) });
      }
      i = j + 1;
    }
    return { w, keep };
  });
  if (!touched) return 0;
  histPush();
  for (const { keep } of plan) out.push(...keep);
  drawnWalls = out;
  if (selectedWall && !drawnWalls.includes(selectedWall)) { selectedWall = null; syncSelection(); }
  drawMsg = '';
  rebuildDrawn();
  updateReadout(lastBuilt);
  updateFit();
  return touched;
}
/**
 * A brush stroke ends: lay walls under the faces it painted (paintwalls.js picks the
 * rows; drawnWall decides whether each stretch can stand, and a stretch it refuses is
 * halved). One undo step. Returns { added, refused, held }.
 */
export function commitPaint(faces, dabs = null, radius = 0) {
  if (!part || !topology || !lastResult || !faces.length) return { added: 0, refused: 0, held: 0 };
  part.updateMatrixWorld();
  const tris = partPrintTriangles();
  const opts = { topo: topology, rot: rotM3.elements, offset: lastResult.offset, under: true,
                 plateOnly: el('plate-only').checked };
  const { lines, refused, held, covered } = paintedLines(tris, faces, topology,
    (a, b) => drawnWall(a, b, tris, 0, opts).ok,
    { occupied: standingAt(), slide: (a, b) => { const w = wallFor(a, b, tris, opts); return w.r.ok ? w : null; }, ...(dabs ? { dabs, radius } : {}) });
  if (!lines.length) {
    drawMsg = covered && !refused
      ? t('walls already stand there — nothing new to add')
      : held
      ? t('couldn’t place a wall under that paint: {reason}', { reason: t('every stretch runs into the part or is too short') })
      : t('nothing there needs holding — paint the downward-facing surfaces (red)');
    sayRefused(drawMsg);
    updateReadout(lastBuilt);
    return { added: 0, refused, held };
  }
  histPush();
  const fresh = lines.map(({ a, b }) => ({ a: part.worldToLocal(new THREE.Vector3(...a)),
                                           b: part.worldToLocal(new THREE.Vector3(...b)), under: true }));
  drawnWalls.push(...fresh);
  rebuildDrawn();
  // the full sweep (tines, ribs, the other walls) can refuse one the quick check passed
  const failed = fresh.filter((w) => w.ok === false);
  if (failed.length) {
    drawnWalls = drawnWalls.filter((w) => !failed.includes(w));
    rebuildDrawn();
  }
  const added = fresh.length - failed.length;
  drawMsg = refused || failed.length
    ? tn('painted: {n} wall placed; {skipped} stretches too tight or in the way were skipped',
         'painted: {n} walls placed; {skipped} stretches too tight or in the way were skipped', added,
         { skipped: refused + failed.length })
    : '';
  updateReadout(lastBuilt);
  updateFit();
  return { added, refused, held };
}
/** The part turned or changed: the cached print-space triangles are stale. */
export function markPrintTrisDirty() { printTrisDirty = true; }

// ---- the draw pointer (app.js dispatches here while drawActive()) ----------

/** Pointer move: the cursor, band and ghost wall track the surface under it. */
export function drawHover(ev) {
  if (drawShape === 'paint') { renderer.domElement.style.cursor = ''; return; }   // the brush is ui/paint.js's
  const hit = pickFace(ev);
  if (hit && swayHit(hit)) {
    updateBracePreview(hit, ev);
    renderer.domElement.style.cursor = 'crosshair';
  } else if (hit) {
    slipOff(hit, true);   // Draw's own cursor carries on over the rest of the part
    updatePreview(hit.point);
    renderer.domElement.style.cursor = 'crosshair';
  } else if (!drawStart) {
    drawBand.visible = false;
    braceAway();   // off the part: a gap crossed on the way doesn't blink the brace
    renderer.domElement.style.cursor = '';
  } else {
    braceRest.cancel();
    drawCursor.visible = drawBand.visible = false;
    braceShown = null;
    hideBrace(false);
    if (ghostMesh) { scene.remove(ghostMesh); ghostMesh.geometry.dispose(); ghostMesh = null; }
    renderer.domElement.style.cursor = '';
  }
}

/** braceActive's pointer move: true when it showed a brace (the cursor is on an
 *  upright side); otherwise it hides its preview and the caller's hover runs. */
export function braceHover(ev) {
  const hit = pickFace(ev);
  if (hit && swayHit(hit) && !finUnder(ev)) {
    updateBracePreview(hit, ev);
    renderer.domElement.style.cursor = 'crosshair';
    return true;
  }
  if (hit && (slipOff(hit, false) || braceGrace())) {
    drawCursor.position.copy(hit.point);   // still fading in its grace: keep following
    return false;
  }
  braceAway();   // off the part, or on it with no brace shown: the dot goes too
  return false;
}

/** The pointer left the part (a gap, the background) or is over the rotate rings
 *  without dragging: the same grace as slipOff, then the preview and its dot go. */
export function braceAway() {
  braceRest.cancel();
  if (!braceShown && !braceGrace()) {
    // the crosshair too, even with the dot already gone (a build landing hides it)
    drawCursor.visible = false;
    renderer.domElement.style.cursor = '';
    return;
  }
  braceShown = null;
  hideBrace(true, () => { drawCursor.visible = false; renderer.domElement.style.cursor = ''; });
}

/** Fade braceActive's ghost and tip and hide its cursor (an orbit or a ring drag
 *  has the pointer). */
export function dropBracePreview() {
  braceRest.cancel();
  braceShown = null;
  hideBrace(false);
  drawCursor.visible = false;
  renderer.domElement.style.cursor = '';
}

/** braceActive's click: select a support placed by hand, or stand a brace on an
 *  upright side; true when it did. Anywhere else is left to the caller (an orbit,
 *  the rings). */
export function braceClick(e) {
  const sup = pickSupport(e);
  if (sup) { selectWall(sup); return true; }
  if (finUnder(e)) return false;   // a fin in front of the side: the click selects it
  const hit = pickFace(e);
  if (!hit || !swayHit(hit)) return false;
  claimWall();                     // an auto fin's selection goes with the click
  if (selectedWall) { selectedWall = null; syncSelection(); }
  placeSway(hit);
  return true;
}

/** With Sway braces on, a click on an UPRIGHT side (no wall half-drawn) stands a brace;
 *  with Anchor fins on, a click on an upright side or an up-facing back stands an anchor. */
const swayHit = (hit) => !drawStart && braceTool() && !(drawActive() && (drawShape === 'gusset' || drawShape === 'paint'))
  && (el('anchor').checked ? faceTakesAnchor : faceIsUpright)(topology, rotM3.elements, hit.faceIndex);

/** A click: select a placed support, stand a sway brace, or set / commit a wall end. */
export function drawClick(e) {
  if (drawShape === 'paint') return;   // a dab, laid on the press (ui/paint.js)
  // A click on a support you placed selects it (for Delete / Remove selected),
  // unless a wall is half-drawn -- then the click is its second point.
  if (!drawStart) {
    const sup = pickSupport(e);
    if (sup) { selectWall(sup); return; }
  }
  const hit = pickFace(e);
  if (!hit) return;
  if (selectedWall) { selectedWall = null; syncSelection(); }
  // With Sway braces on, a single click on an UPRIGHT side stands a brace there;
  // a click on anything else still starts a two-point wall as before.
  if (swayHit(hit)) {
    placeSway(hit);
    return;
  }
  const step = clickStep(drawShape, { start: drawStart, end: drawEnd, side: drawFace });
  if (step === 'reach') { placeGusset(hit.point.clone()); return; }
  if (step === 'side') {
    if (!gussetDir(topology, rotM3.elements, hit.faceIndex)) {
      drawMsg = t('couldn’t start a gusset there: {reason}',
                  { reason: t('start a gusset on a side of the part — an upright face under the overhang') });
      updateReadout(lastBuilt);
      return;
    }
    dropGhost();
    drawStart = part.worldToLocal(hit.point.clone());
    drawFace = hit.faceIndex;
    drawMsg = '';
    updatePreview(hit.point);
    updateReadout(lastBuilt);
    syncBack();
    return;
  }
  if (step === 'start') {
    dropGhost();   // a brace still fading in its grace is not what this click starts
    drawStart = part.worldToLocal(snapEnd(hit.point));
    drawMsg = '';
    updatePreview(hit.point);
    updateReadout(lastBuilt);
    syncBack();
  } else if (step === 'end') {
    drawEnd = part.worldToLocal(snapEnd(hit.point));
    updatePreview(hit.point);
  } else if (drawEnd) {
    placeWall(part.localToWorld(drawEnd.clone()), hit.point.clone());
  } else {
    placeWall(hit.point.clone());
  }
}
