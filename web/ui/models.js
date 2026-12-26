/**
 * Several models on one plate (ui/plates.js). A plate holds a list of model slots,
 * one of them live -- the one every tool works on -- and the rest parked, drawn
 * where they stand (ui/plateview.js). A click on a parked model swaps it in the way
 * a plate switch does: the live one is stashed as it stands (part.js stashPart keeps
 * the mesh and its weld; history.js takeState its walls, removals and pose) and the
 * clicked one brought back as undo restores a state.
 *
 * The fin settings (every field, the mode, fins on or off) are the plate's, not a
 * model's: models on one plate print in one job, and setting each one alike was a
 * chore. A change made on the live model rebuilds the parked ones' fins in the
 * background (ui/parkedbuild.js). So is the undo history, one for the plate: a step
 * remembers whose it was, and undoing it edits that model again (history.js).
 *
 * The live model stays at the origin, where every tool, fin key, saved session and
 * cached sweep expects it. A slot's `xy` is where it stands on its plate, and the
 * bed, the plates and the parked models are drawn shifted by minus the live one's;
 * the camera moves with the shift, so nothing jumps on screen.
 */
import * as THREE from 'three';
import { el } from './dom.js';
import { camera, controls, frame } from './scene.js';
import { part, lastResult, clearPart, stashPart, unstashPart } from './part.js';
import { takeState, takeHistory, setHistory, restoreState, applySettings, settingsKey, VIEWER_IDS } from './history.js';
import { scaleState, setScaleState } from './scale.js';
import { importState, setImportState } from './io.js';
import { activeAdded, buildPending, padTris } from './finbuild.js';
import { sectionState, restoreSection } from './section.js';
import { suggestState, restoreSuggestions } from './suggest.js';
import { currentVolume } from './volume.js';
import { ghostFins, parkMesh, glide } from './plateview.js';
import { currentPlate, isBusy, redraw } from './plates.js';
import { slotGrid, GAP } from './arrange.js';
import { rasterize, placed, shared, dilate, bedGrid, take, findSpot } from './footprint.js';

/** A model's place on a plate. `stash` holds it while parked; the live slot's is
 *  null (its state is the live one), and so is an empty plate's one slot. */
export const slot = (xy = [0, 0]) => ({ stash: null, ghost: null, xy });

/** Where the live model stands on the plate being edited. */
export const liveXY = () => {
  const p = currentPlate();
  return p.models[p.live].xy;
};

/** The live model's slot, which an undo step is tagged with (history.js). */
export const liveSlot = () => {
  const p = currentPlate();
  return p?.models[p.live];
};

/** Edit slot `m` (an undo step's model): false when it is no longer on the plate. */
export function focusSlot(m) {
  const plate = currentPlate(), k = plate.models.indexOf(m);
  if (k < 0) return false;
  if (k !== plate.live) swap(k, false);
  return true;
}

/** Put `plate`'s live model and its state away, leaving the page empty. */
export function park(plate) {
  const m = plate.models[plate.live];
  if (!part) { m.stash = null; return; }
  // read before stashPart: it resets the history, scale, import note, cut and list
  const state = takeState(), scale = scaleState(), imp = importState();
  plate.history = takeHistory();
  plate.settings = { form: state.form, finMode: state.finMode, finsVisible: state.finsVisible };
  const section = sectionState(), suggest = suggestState();
  // Left before its fins were built (they build in the worker): the parked copy
  // keeps the fins it had when it was last parked, if the pose is still that one.
  const last = m.ghost, pending = buildPending();   // before stashPart: it drops the build
  m.ghost = null;
  // `added`: the supports it adds, in print space, as the export writes them
  let fins, added = [], hasPad = false;
  if (last && pending && part.quaternion.equals(last.quat)) fins = last.fins;
  else {
    if (last?.fins) last.fins.geometry.dispose();
    added = [...activeAdded()];
    hasPad = added.length > 0 && padTris.length > 0;
    fins = ghostFins(added);
  }
  const rec = stashPart();
  parkMesh(rec.mesh);
  // the settings its fins were built under (a build still in flight: none yet)
  const finsKey = pending ? null : settingsKey();
  m.stash = { part: rec, fins, added, hasPad, finsKey, state, scale, imp, section, suggest };
}

/** Bring `plate`'s live slot back (stashed, or empty) under the plate's settings;
 *  the page is empty. The viewer's own settings stay as they are. */
export function unpark(plate) {
  const m = plate.models[plate.live], s = m.stash;
  if (s) {
    // a model put back from a removal onto a plate that had none keeps its own
    const own = plate.settings ?? s.state;
    const form = { ...s.state.form, ...own.form };
    for (const id of VIEWER_IDS) {
      const f = el(id);
      form[id] = f.type === 'checkbox' ? f.checked : f.value;
    }
    setImportState(s.imp);
    unstashPart(s.part);
    restoreState({ ...s.state, form, finMode: own.finMode, finsVisible: own.finsVisible });
    setScaleState(s.scale);
    restoreSection(s.section);
    restoreSuggestions(s.suggest);
    // off screen while the model is live, kept in case it is left before its build lands
    s.fins?.removeFromParent();
    m.ghost = { fins: s.fins, quat: s.part.mesh.quaternion.clone() };
  } else if (plate.settings) {
    applySettings(plate.settings);    // an empty plate's next model takes them too
  }
  if (plate.history) setHistory(plate.history);
  m.stash = null;      // only once it is live: a throw above keeps the model
}

/** Add model loaded a file beside the plate's models: the plate's undo history goes
 *  on past it (setPart started a fresh one). */
export function joinPlate() {
  const plate = currentPlate();
  if (plate.history) setHistory(plate.history);
}

/** About to load a file in place of the live model of a plate of several: the
 *  plate's undo less that model's steps, to set back once it has loaded (setPart
 *  starts a fresh history) -- null on a plate of one, where nothing else has any. */
export function othersHistory() {
  const plate = currentPlate(), me = plate.models[plate.live];
  if (plate.models.length < 2) return null;
  const { undo, redo } = takeHistory();
  // a move step names its models inside (history.js pushMoves): keep the others' moves
  const keep = (list) => list.flatMap((s) => {
    if (!s.moves) return s.who === me ? [] : [s];
    const moves = s.moves.filter((x) => x.who !== me);
    return moves.length ? [{ moves }] : [];
  });
  return { undo: keep(undo), redo: keep(redo) };
}

/** Free what a parked slot holds (a removal past its Undo). */
export function disposeSlot(m) {
  const s = m.stash;
  if (!s) return;
  s.part.mesh.removeFromParent();
  s.part.mesh.geometry.dispose();
  if (s.fins) { s.fins.removeFromParent(); s.fins.geometry.dispose(); }
  m.stash = null;      // the plate's undo steps still name the slot: let the mesh go
}

/** Swap the live model for slot `k` of the same plate. The world shifts by the
 *  difference of their spots: the camera goes with it, then pans to the model. */
function swap(k, quiet) {
  const plate = currentPlate();
  const from = plate.models[plate.live].xy, to = plate.models[k].xy;
  const pos = camera.position.clone(), target = controls.target.clone();
  park(plate);
  plate.live = k;
  unpark(plate);
  redraw();
  if (quiet) return;
  const d = new THREE.Vector3(from[0] - to[0], from[1] - to[1], 0);
  pos.add(d);
  target.add(d);
  // unstashPart framed the model: keep the view's direction and distance instead,
  // aimed at the model's middle
  const aim = new THREE.Vector3(0, 0, controls.target.z);
  camera.position.copy(pos).add(aim).sub(target);
  controls.target.copy(aim);
  controls.update();
  glide(pos, target);
}

/** Edit model `k` of the plate being edited (a click on it). */
export function select(k) {
  const plate = currentPlate();
  if (isBusy() || k === plate.live || k < 0 || k >= plate.models.length) return;
  swap(k, false);
}

/** The XY box a parked model and its fins cover on its plate. */
export function footprint(m) {
  const { mesh } = m.stash.part, b = new THREE.Box3();
  mesh.updateMatrix();
  b.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrix);
  if (m.stash.fins) {
    m.stash.fins.geometry.computeBoundingBox();
    b.union(m.stash.fins.geometry.boundingBox);
  }
  return [b.min.x + m.xy[0], b.min.y + m.xy[1], b.max.x + m.xy[0], b.max.y + m.xy[1]];
}

/** A parked model of the plate being edited hangs off the bed (dragged there:
 *  ui/move.js), its fins counted; the 3MF writes it where it stands. */
export function parkedOff() {
  const p = currentPlate(), v = currentVolume(), e = 1e-6;
  return p.models.some((m, k) => {
    if (k === p.live || !m.stash) return false;
    const [x0, y0, x1, y1] = footprint(m);
    return x0 < -v.x / 2 - e || x1 > v.x / 2 + e || y0 < -v.y / 2 - e || y1 > v.y / 2 + e;
  });
}

/** Where a model of footprint `grid` (ui/footprint.js, about its own spot) goes on
 *  `plate`, GAP mm clear of its parked models but `skip`: the free spot nearest the
 *  bed's centre, or past the others' right edge when the bed has none. */
function spot(plate, grid, skip = []) {
  const v = currentVolume(), bed = bedGrid(v.x, v.y);
  const others = plate.models.filter((m) => m.stash && !skip.includes(m)).map((m) => placed(slotGrid(m, false), m.xy));
  for (const g of others) take(bed, g);
  const at = grid && findSpot(bed, grid, GAP);
  if (at) return at;
  const right = Math.max(v.x / 2, ...others.filter(Boolean).map((g) => g.x0 + g.w));
  return grid ? [Math.ceil(right + GAP - grid.x0), Math.round(-(grid.y0 + grid.h / 2))] : [right + GAP, 0];
}

/**
 * Make room for `geometry` on the plate being edited, about to be setPart: the live
 * model is parked and a new slot, at a free spot, is the live one. An empty plate
 * takes it in its own slot.
 */
export function addSlot(geometry) {
  const plate = currentPlate(), prev = plate.live;
  if (!part) return -1;
  // as setPart will stand it, centred on its spot; its fins are still to come
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox, cx = (bb.min.x + bb.max.x) / 2, cy = (bb.min.y + bb.max.y) / 2;
  const grid = rasterize(geometry.getAttribute('position').array, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -cx, -cy, 0, 1]);
  park(plate);
  plate.models.push(slot(spot(plate, grid)));
  plate.live = plate.models.length - 1;
  return prev;
}

/** The file addSlot made room for did not load: drop its slot, and slot `prev`
 *  (the one live before) is again. */
export function dropAdded(prev) {
  const plate = currentPlate();
  if (prev < 0 || plate.live !== plate.models.length - 1 || !plate.models[prev]) return;
  clearPart();
  plate.models.pop();
  plate.live = prev;
  unpark(plate);
  redraw();
}

/**
 * Put the parked `slots` (a removal's Undo) back on `plate` beside its models: each
 * where it stood, unless something put there since covers that spot -- then at the
 * free spot nearest the centre, as Add model would.
 */
export function putBack(plate, slots) {
  for (const m of slots) {
    const grid = slotGrid(m, false), near = dilate(placed(grid, m.xy), GAP);
    const clash = plate.models.some((o) => o.stash && shared(near, placed(slotGrid(o, false), o.xy)).length);
    if (clash) m.xy = spot(plate, grid, [m]);
    plate.models.push(m);
  }
}

/** Point the camera at the plate being edited as an import does at one part (scene.js
 *  frame), backed off to take in every model on it. */
export function framePlate() {
  const plate = currentPlate(), [lx, ly] = liveXY(), box = new THREE.Box3();
  if (part && lastResult) {
    const { x, y, z } = lastResult.size;
    box.set(new THREE.Vector3(-x / 2, -y / 2, 0), new THREE.Vector3(x / 2, y / 2, z));
  }
  plate.models.forEach((m, k) => {
    if (k === plate.live || !m.stash) return;
    const { mesh } = m.stash.part, b = new THREE.Box3();
    mesh.updateMatrix();
    b.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrix);
    box.union(b.translate(new THREE.Vector3(m.xy[0] - lx, m.xy[1] - ly, 0)));
  });
  if (box.isEmpty()) return;
  const mid = box.getCenter(new THREE.Vector3());
  frame(box.getSize(new THREE.Vector3()));
  camera.position.x += mid.x;
  camera.position.y += mid.y;
  controls.target.set(mid.x, mid.y, controls.target.z);
  controls.update();
}

/** Does any parked model of the plate being edited have fins (Export fins only)? */
export const parkedFins = () => currentPlate().models.some((m) => m.stash?.fins);

/**
 * Take the live model off the plate being edited (Remove model): its slot, parked,
 * for an Undo to put back. A plate of several goes on with the model before it;
 * the last one leaves the plate empty.
 */
export function takeLive() {
  const plate = currentPlate();
  const k = plate.live, m = plate.models[k];
  if (plate.models.length === 1) {
    park(plate);
    plate.models = [slot()];
    plate.live = 0;
    redraw();
    return m;
  }
  swap(k === 0 ? 1 : k - 1, false);
  plate.models.splice(k, 1);
  if (plate.live > k) plate.live--;
  redraw();
  return m;
}

const tick = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * `fn(xy)` for every model of the plate being edited, each live in turn with its
 * supports built (they build in the worker), then back to the one that was live,
 * the camera where it was. For an export of the whole plate; the caller holds the
 * plates still (plates.js locked).
 */
export async function eachModel(fn) {
  const plate = currentPlate(), back = plate.live;
  const pos = camera.position.clone(), target = controls.target.clone();
  const out = [];
  try {
    for (let k = 0; k < plate.models.length; k++) {
      if (k !== plate.live) swap(k, true);
      if (!part) continue;
      await tick(0);
      while (buildPending()) await tick(50);
      out.push(fn(plate.models[k].xy));
    }
  } finally {
    if (plate.live !== back && plate.models[back]) swap(back, true);
    camera.position.copy(pos);
    controls.target.copy(target);
    controls.update();
  }
  return out;
}
