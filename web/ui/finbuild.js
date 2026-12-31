/**
 * Building the supports: the request options, the Worker (with an inline
 * fallback), and turning a finished buildFins result into the fin and pad meshes
 * on screen. Owns the last build and the triangles the export reads.
 */
import * as THREE from 'three';
import { buildFins, FIN, PAD } from '../fins.js';
import { BRACE, PROP } from '../prop.js';
import { CUT } from '../cutout.js';
import { nozzle, wallLines } from '../nozzle.js';
import { nominalContext } from '../fins/printability.js';
import { firstLayerLevels } from '../prop/levels.js';
import { el } from './dom.js';
import { t } from './i18n.js';
import { scene, meshFrom, ifaceMaterial, clip, requestRender } from './scene.js';
import {
  removeMode, removedIds, syncRemoveUI, cancelRemove, clearFinHover, clearSelectedFin, adoptFins, forgetFins,
} from './remove.js';
import { updateReadout } from './readout.js';
import { staleVerdict } from './verdict.js';
import { islands } from './islands.js';
import {
  drawnTris, drawnMesh, drawMaterial, drawShown, clearPreview, rebuildDrawn,
} from './walls.js';
import { finsVisible, finMode, autoLike } from './settings.js';
import { part, topology, rotM3, lastResult, threshold, updateFit, setSmallHoleHighlight, setCoverageHighlight, setLiveTopology, shade } from './part.js';
import { setStepGrid, stepGate, stepping, syncStepUI, unstep } from './counterbores.js';
import { scheduleParked } from './parkedbuild.js';
import { liveStart, liveMessage, liveEnd, liveStopping, liveWalls } from './livebuild.js';
import { stopOpts } from '../fins/progress.js';
import { syncSupportFindings } from './supportfindings.js';
import { bareOpt } from './leavebare.js';
import { keepOpt } from './keepout.js';

export let finMesh = null;
export let padMesh = null;
export let finTris = [];
export let padTris = [];

/** Show `tris` as the auto fin mesh, replacing the one on screen (used by per-fin
 *  removal, which re-filters the last build without a worker round-trip). */
export function setFinTris(tris) {
  if (finMesh) { scene.remove(finMesh); finMesh.geometry.dispose(); }
  finTris = tris;
  finMesh = meshFrom(finTris, finMaterial, ifaceMaterial);
  updateCoverage();
}

/** Shade the overhang the supports on screen reach (ui/part.js). Called whenever that
 *  set changes: a build, a fin removed or restored, a drawn wall added or removed. */
export function updateCoverage() {
  // mid-rebuild the last build is another pose's or settings': shade nothing from it
  // (refreshFins cleared it) until the new one lands
  if (!finBusy && lastBuilt && currentBuild()) setCoverageHighlight(lastBuilt, buildSource.result, removedIds);
}

export const finMaterial = new THREE.MeshStandardMaterial({
  color: 0x59d98e, roughness: 0.7, metalness: 0.0, side: THREE.DoubleSide,
  clippingPlanes: clip,
});
// The pad is not a fin -- it is a modification to how the part meets the plate,
// and the user has to be able to see at a glance which is which before they
// commit to an export.
export const padMaterial = new THREE.MeshStandardMaterial({
  color: 0xe8b64c, roughness: 0.8, metalness: 0.0, side: THREE.DoubleSide,
  clippingPlanes: clip,
});

export let lastBuilt = null;       // last buildFins result, kept for the bed pad + seating readout
/** The walls + pad the CURRENT mode contributes to the export and the fit check. */
export function activeAdded() {
  return [...activeWalls(), ...padTris];
}

/** The walls alone (activeAdded without the pad). */
export function activeWalls() {
  // Both auto modes bake their geometry into finTris (refreshFins' else branch):
  // Suggest → gripping fins + fallback props, Combined fin → gripping fins only.
  // Only Draw leaves it empty and exports the hand-drawn walls instead.
  const auto = finMode === 'draw' ? [] : finTris;
  const drawn = drawShown() ? drawnTris : [];
  return [...auto, ...drawn];
}

/**
 * Regenerate the fins for the current orientation. Fins live in PRINT space
 * (already rotated and seated), not in the part's local frame, so they are added
 * to the scene rather than parented to the part.
 */
// Support generation used to run inline on the main thread, which froze the whole
// page (orbit, buttons, sliders) for however long a build took -- a couple of
// seconds on a large or badly-posed part. buildFins is pure mesh math with no
// DOM/three.js dependency, so it runs in a Worker instead (web/finworker.js): the
// current fins stay on screen, greyed, while the new ones compute, and the UI
// stays live. A generation counter drops the reply from a pose that has since
// been superseded, and if a Worker can't be created (e.g. the page was opened
// from file://) it falls back to building inline.
let finWorker;               // undefined = not tried yet, null = unavailable, else a Worker
let workerTopoId = 0;        // topoId currently resident in finWorker (0 = none)
const topoIds = new WeakMap();
let nextTopoId = 1;
const topoIdOf = (topo) => {
  let id = topoIds.get(topo);
  if (!id) topoIds.set(topo, (id = nextTopoId++));
  return id;
};
let finGen = 0;              // bumped per request; a reply with a stale id is ignored
let finT0 = 0;               // start time of the in-flight build, for the readout timing
let lastOpts = null;
let buildSource = null;
const currentBuild = () => finsVisible && buildSource?.topology === topology
  && buildSource?.result === lastResult && buildSource?.mode === finMode;
let finSpinnerTimer = null;  // shows the spinner only if a build runs past ~1s
let finBusy = false;         // a worker build is outstanding (used to supersede it)
let inspectionBusy = false, inspectionFrame = null, inspectionTimer = null;
export const inspectionPending = () => inspectionBusy;
/** A worker build is outstanding: the fins on screen are the last settings', not
 *  the current ones -- Export waits, so a file never carries the wrong ones (#279). */
// or the live part's counterbore cut (ui/counterbores.js), which its build waits on
export const buildPending = () => finBusy || stepping();
/** The build on screen and the request + analysis it came from, for a coverage
 *  report (ui/report.js) -- null while a newer one is pending or none is shown. */
export const builtRequest = () => (currentBuild() && !finBusy && lastBuilt && lastOpts
  ? { built: lastBuilt, opts: lastOpts, result: buildSource.result } : null);

// Reveal the spinner only for builds that actually run long, so a sub-second
// rebuild never flashes it. Cleared the moment the build lands (applyBuilt).
function armSpinner() {
  clearTimeout(finSpinnerTimer);
  // Short delay so a quick build never shows it at all; the 0.5s CSS fade-in (the
  // .show class) then eases it on rather than snapping. The spinner is always in
  // the layout, so toggling the class transitions reliably every time -- the
  // earlier display:none/hidden toggle skipped the fade unpredictably.
  finSpinnerTimer = setTimeout(() => el('spinner').classList.add('show', 'build'), 300);
}
function clearSpinner() {
  clearTimeout(finSpinnerTimer);
  finSpinnerTimer = null;
  el('spinner').classList.remove('show', 'build');
}

/** The build request for the settings on the page; `isl`, the Full coverage island
 *  starts of the model built (the live one's by default: ui/parkedbuild.js has its
 *  own). */
export function finOpts(isl = islands) {
  return { mode: finMode,
           bedPad: el('bed-pad').value !== 'off',
           plateOnly: el('plate-only').checked,
           autoGussets: (el('auto-gussets')?.checked && !el('plate-only')?.checked) || undefined,
           longWalls: el('long-walls').checked,   // Full coverage only (fins/rows.js)
           // Full coverage's (#309); in Auto only resin's (Vertical tines tick it), the box hidden there
           separateWalls: el('separate-walls').checked && (finMode === 'full' || el('tine-dir').value === 'vertical'),
           tallRibs: el('tall-ribs').checked,     // face ribs on tall walls (fins/tall.js)
           wavyFins: el('wavy-fins').checked,     // bend the walls into a wave (fins/wavy.js)
           // Curved walls (prop/curved.js): Full coverage only (Auto's traced fins follow curves)
           curvedWalls: finMode === 'full' && el('curved-walls').checked ? true : undefined,
           tines: el('tines').checked,
           tineDensity: el('tine-density').valueAsNumber / 100,
           layerHeight: el('layer-height').valueAsNumber,
           levels: pageLevels(),                  // the First layer field (prop/levels.js)
           diagnostics: nominalContext(el('layer-height').valueAsNumber, nozzle, PROP.footGap,
                                       el('first-layer').valueAsNumber || el('layer-height').valueAsNumber),
           // Full coverage walls the island starts too (fins/fill.js): found here, on
           // the page, since the Worker's topology has no vertex ids (deleted below)
           islands: finMode === 'full' ? isl : undefined,
           // Full coverage aims at every reachable overhang: the slider is Auto's
           coverage: finMode === 'full' ? FIN.coverDefault : el('coverage').valueAsNumber / 100,
           // the overhangs marked Leave bare (ui/leavebare.js): Auto and Full build round them
           leaveBare: autoLike() ? bareOpt() : undefined,
           // the areas of the plate no support may stand in (ui/keepout.js)
           keepOut: autoLike() ? keepOpt() : undefined,
           // Auto places sway braces itself; in Draw they are clicked on by hand.
           sway: autoLike() && el('sway').checked ? { on: true, ...swayOpts() } : undefined,
           // The clearances have to travel WITH the request: the build runs in a
           // Worker with its own copy of fins.js / prop.js, which never sees what
           // the gap and pad fields set on this page's copy (fins.js
           // applyTunables). Without this, Auto mode always built the defaults.
           tunables: { roundFeet: FIN.roundFeet, padH: FIN.padH,
                       padGrab: PAD.grab, padStyle: PAD.style, padCustom: { ...PAD.custom },
                       propGap: PROP.gap,
                       sideClearance: PROP.sideClear,
                       bottomGap: el('bottom-gap').valueAsNumber,
                       bottomAnchors: el('bottom-anchors').checked,
                       tallRibsHeight: BRACE.tallH,
                       cutout: CUT.pattern,
                       iface: PROP.iface, ifaceGap: PROP.ifaceGap,
                       separateTines: PROP.separateTines,
                       // tine direction (#309): resin pins instead of the comb
                       tineDir: PROP.tineDir, pinDepth: PROP.pinDepth,
                       nozzle, wallLines } };
}

/** The print's layer boundaries for the Layer height and First layer fields, or null
 *  when they match (prop/levels.js firstLayerLevels): every build on the page, Auto's
 *  and the hand-placed walls and braces, takes the same. */
export function pageLevels() {
  return firstLayerLevels(el('layer-height').valueAsNumber, el('first-layer').valueAsNumber);
}
// counterbore steps snap to the same grid (ui/counterbores.js)
setStepGrid(() => ({ levels: pageLevels(), layerHeight: el('layer-height').valueAsNumber }));

/** The engine settings a Worker needs to build what this page would: the same
 *  ones an Auto build sends (Suggest's Worker scores poses with them). */
export function supportTunables() { return finOpts().tunables; }

/** The Sway braces settings. The gap is passed explicitly -- sway.js takes the
 *  clearance (PROP.gap) as an option instead of reading FIN/PROP itself. */
export function swayOpts() {
  const num = (id, d) => (Number.isFinite(el(id).valueAsNumber) ? el(id).valueAsNumber : d);
  return { roundFeet: FIN.roundFeet, uncappedDepth: el('full-brace-depth').checked,
           gripFrom: num('sway-from', 0),
           tineSpacing: num('sway-spacing', 6),
           reach: num('sway-depth', 15) / 100,
           crossRise: Math.max(10, Math.min(90, num('sway-cross-height', 50))) / 100,
           gap: PROP.gap,
           tines: el('tines').checked,
           iface: PROP.iface,
           layerHeight: el('layer-height').valueAsNumber,
           levels: pageLevels(),
           // "Brace tall walls" cross-ribs a brace over its start height, the same
           // threshold the drawn walls use; unticked leaves the brace plain.
           crossAbove: el('tall-ribs').checked ? BRACE.tallH : Infinity };
}

function makeFinWorker() {
  const w = new Worker(new URL('../finworker.js', import.meta.url), { type: 'module' });
  w.onmessage = (e) => {
    if (w !== finWorker || e.data.id !== finGen) return;
    if (e.data.inspection || e.data.inspectionError) {
      if (!inspectionBusy) return;
      inspectionBusy = false;
      if (!currentBuild()) return;
      lastBuilt.inspectionPending = false;
      if (e.data.inspectionError) lastBuilt.inspectionUnavailable = true;
      else Object.assign(lastBuilt, e.data.inspection);
      updateReadout(lastBuilt);
      return;
    }
    if (!finBusy) return;
    // a live Full build's walls and bar (ui/livebuild.js), on the way
    if (e.data.progress) { if (currentBuild()) liveMessage(e.data.progress, hideStale); return; }
    // A drag re-analyses on every frame but requests new fins only on release.
    // An old reply during the drag must not land on the newer analysis.
    if (!currentBuild()) { finBusy = false; clearSpinner(); liveEnd(); return; }
    finBusy = false;
    if (e.data.error) {                            // worker failed -- build inline so support still appears
      inline(lastOpts);
      return;
    }
    applyBuilt(e.data.built);
  };
  // A worker-level error must not leave the UI wedged (spinner up, fins greyed):
  // drop to inline for good, and rebuild the request it dropped inline now --
  // otherwise the panel sits on "generating supports…" until the next change.
  // preventDefault: a handled worker crash is not a page error (the badge in
  // index.html would light up for a build that recovered inline)
  w.onerror = (e) => {
    e.preventDefault();
    if (w !== finWorker) return;
    const dropped = finBusy && currentBuild();
    if (inspectionBusy && currentBuild()) {
      lastBuilt.inspectionPending = false;
      lastBuilt.inspectionUnavailable = true;
      updateReadout(lastBuilt);
    }
    inspectionBusy = false;
    finWorker = null; workerTopoId = 0; finBusy = false; clearSpinner(); liveEnd();
    if (dropped) refreshFins();
  };
  return w;
}

function getFinWorker() {
  if (finWorker === undefined) {
    try { finWorker = makeFinWorker(); } catch { finWorker = null; }
  }
  return finWorker;
}

// Abandon an in-flight build when a newer pose arrives. Without this, rapid pose
// changes (Suggest → lay flat → rotate) queued 2-3 slow builds behind each other
// in the single worker, so the fresh result only landed many seconds later --
// the spinner looked stuck and the stale fins lingered. Terminating discards the
// running + queued work so only the latest pose computes.
function supersedeBuild() {
  cancelInspection();
  finGen++;
  buildSource = null;
  if (finBusy && finWorker) { finWorker.terminate(); finWorker = undefined; workerTopoId = 0; }
  finBusy = false;
  liveEnd();
}

function cancelInspection() {
  cancelAnimationFrame(inspectionFrame); clearTimeout(inspectionTimer);
  inspectionFrame = inspectionTimer = null;
  if (inspectionBusy && finWorker) { finWorker.terminate(); finWorker = undefined; workerTopoId = 0; }
  inspectionBusy = false;
}

function scheduleInspection(built) {
  if (!lastOpts.diagnostics || lastOpts.tunables?.tineDir === 'vertical' || !autoLike()) return;
  // With no Worker, show the fins but do not add a long synchronous inspection
  // to the fallback. Absence of a check must never look like a passing report.
  if (!finWorker) { built.inspectionUnavailable = true; return; }
  const id = finGen, worker = finWorker;
  built.inspectionPending = inspectionBusy = true;
  // A task after this rendering opportunity lets the mesh appear before the
  // worker starts inspecting. Export/rotation do not wait for diagnostics.
  inspectionFrame = requestAnimationFrame(() => {
    inspectionFrame = null;
    inspectionTimer = setTimeout(() => {
      inspectionTimer = null;
      if (id !== finGen || worker !== finWorker || !currentBuild() || lastBuilt !== built) return;
      try { worker.postMessage({ type: 'inspect', id }); }
      catch {
        inspectionBusy = built.inspectionPending = false;
        built.inspectionUnavailable = true;
        updateReadout(built);
      }
    }, 0);
  });
}

/** The last build's fins, greyed under a live build, go once its new walls are in. */
function hideStale() {
  for (const m of [finMesh, padMesh]) if (m) m.visible = false;
  requestRender();
}

/**
 * Stop on a live Full build (ui/livebuild.js): the Worker can't be told mid-build,
 * so it ends, and the layout shown is built alone, up to the walls shown
 * (fins/progress.js stopOpts) -- the same walls, a complete build. It lands as any
 * build does, and its readout says it stopped.
 */
function postWorkerBuild(worker, id, topo, result, rot, opts) {
  const topoId = topoIdOf(topo);
  if (workerTopoId !== topoId) {
    worker.postMessage({ type: 'setTopology', topoId, topology: workerTopology(topo) });
    workerTopoId = topoId;
  }
  worker.postMessage({ id, topoId, result, rot, opts });
}

function stopLive() {
  if (!finBusy || !currentBuild()) return;
  const opts = stopOpts(lastOpts, liveWalls());
  liveStopping();
  finGen++;
  if (finWorker) { finWorker.terminate(); finWorker = undefined; workerTopoId = 0; }
  lastOpts = opts;
  const worker = getFinWorker();
  if (!worker) { finBusy = false; inline(opts); return; }
  try {
    postWorkerBuild(worker, finGen, topology, lastResult, rotM3.elements, opts);
  } catch {
    finBusy = false;
    inline(opts);
  }
}

/** Build on the page and show it: the fallback when the Worker can't. A throw still
 *  ends a live build (ui/livebuild.js), or the page would stay locked. */
function inline(opts) {
  // No retained worker build exists after fallback.
  if (finWorker) finWorker.terminate();
  finWorker = null;
  workerTopoId = 0;
  try { applyBuilt(buildFins(topology, lastResult, rotM3.elements, { ...opts, diagnostics: null })); } finally { liveEnd(); }
}

export function refreshFins() {
  // a setting changed: the Suggest rows drop figures measured without it (suggest.js)
  queueMicrotask(() => document.dispatchEvent(new Event('supportschange')));
  setSmallHoleHighlight(null);
  setCoverageHighlight(null);
  scheduleParked();                    // the parked models follow the plate's settings
  if (!finsVisible || !lastResult || !topology) {
    // fins off: the part as modelled too -- the counterbore steps ride with the fins
    if (part?.userData.step) { setLiveTopology(unstep(part)); syncStepUI(part); shade(); }
    supersedeBuild();                  // no build wanted now: drop any in-flight one so it can't re-add fins
    clearSpinner();
    for (const m of [finMesh, padMesh]) { if (m) { scene.remove(m); m.geometry.dispose(); } }
    finMesh = padMesh = null;
    clearFinHover();
    finTris = padTris = [];
    forgetFins();
    if (removeMode) cancelRemove();
    clearPreview();
    rebuildDrawn();
    updateReadout(null);
    return;
  }

  // a downward counterbore is cut into its stepped bridges first (ui/counterbores.js):
  // the build waits for the cut, and runs on the part that prints
  if (stepGate({ mesh: part, topology, result: lastResult, rot: rotM3.elements, threshold, setTopology: setLiveTopology, reshade: shade,
    waiting: () => { supersedeBuild(); markFinsStale(); armSpinner(); } })) return;

  finT0 = performance.now();
  lastOpts = finOpts();
  supersedeBuild();                    // discard any older in-flight pose before starting this one
  buildSource = { topology, result: lastResult, mode: finMode };
  const worker = getFinWorker();
  if (!worker) {                       // no worker available: build inline (old behaviour)
    for (const m of [finMesh, padMesh]) { if (m) { scene.remove(m); m.geometry.dispose(); } }
    finMesh = padMesh = null;
    finTris = padTris = [];
    inline(lastOpts);
    return;
  }

  // Leave the current fins on screen (greyed) until the fresh build lands, so the
  // viewport never blanks mid-recalc. markFinsStale also shows "generating supports…";
  // the spinner joins it only if the build runs past the arm delay.
  finBusy = true;
  markFinsStale();
  // Full coverage builds live (ui/livebuild.js): walls as they go in, a bar, Stop; the
  // page locks meanwhile. The others keep the spinner.
  const live = finMode === 'full';
  if (live) liveStart(stopLive);
  else armSpinner();

  // inside.js caches its spatial grid on topology._insideGrid, and that grid holds
  // a CLOSURE (`cell`) which structured-clone cannot copy. The grid only exists
  // once something has queried the part on the main thread -- which Suggest
  // orientation does -- so before that postMessage(topology) worked and after it
  // threw DataCloneError, leaving the build wedged. postWorkerBuild sends a shallow
  // copy without the cache once per topology (setTopology) and subsequent rebuilds
  // send only { id, topoId, result, rot, opts }, keeping the worker's own
  // _insideGrid warm. If a clone ever fails anyway, build inline so the UI can
  // never get stuck waiting on a reply.
  try {
    postWorkerBuild(worker, finGen, topology, lastResult, rotM3.elements,
                    live ? { ...lastOpts, live: true } : lastOpts);
  } catch (err) {
    console.warn('support worker postMessage failed; building inline', err);
    finBusy = false;
    liveEnd();
    for (const m of [finMesh, padMesh]) { if (m) { scene.remove(m); m.geometry.dispose(); } }
    finMesh = padMesh = null;
    finTris = padTris = [];
    inline(lastOpts);
  }
}

/** `topo` as a Worker build takes it: without the page's caches (see refreshFins). */
export function workerTopology(topo) {
  const msg = { ...topo };
  delete msg._insideGrid;
  delete msg.vid;         // islands.js's too: the engine never reads it (19 MB at 1.5M faces)
  delete msg._vgraph;     // islands.js's vertex graph: the page's, and big (6 ints a face)
  delete msg._faceAdj;    // counterbore.js's face adjacency: the page's (3 ints a face)
  return msg;
}

// Turn a finished buildFins result into meshes + readout. Shared by the worker
// reply and the inline fallback. buildFins runs in BOTH modes: in Suggest it
// places the walls; in Draw it is called only for the bed pad + seating verdict
// (a tilted part rests on an edge and needs a pad however its walls are placed,
// and that logic lives in fins/pad.js + fins/seating.js), so Draw ignores the
// suggested walls and shows the hand-drawn ones instead.
function applyBuilt(built) {
  if (!currentBuild()) return;
  requestRender();      // a worker build lands outside any input event
  finBusy = false;
  clearSpinner();
  liveEnd();
  for (const m of [finMesh, padMesh]) { if (m) { scene.remove(m); m.geometry.dispose(); } }
  finMesh = padMesh = null;
  clearFinHover();
  finTris = padTris = [];
  // Undo the grey markFinsStale applied to the shared materials.
  finMaterial.transparent = padMaterial.transparent = ifaceMaterial.transparent = false;
  finMaterial.opacity = padMaterial.opacity = ifaceMaterial.opacity = 1;

  lastBuilt = built;
  setSmallHoleHighlight(built, buildSource.result);
  padTris = built.padTriangles;
  padMesh = meshFrom(padTris, padMaterial);

  if (finMode === 'draw') {
    // Draw exports the hand-placed walls, not auto fins -- no per-fin records.
    forgetFins();
    rebuildDrawn();
  } else {
    clearPreview();
    // Per-fin records are rebuilt and the removals re-applied (ui/remove.js), so a
    // removal survives a same-orientation rebuild. The fin mesh is the FILTERED
    // triangle set; exporters read finTris unchanged.
    finTris = adoptFins(built);
    finMesh = meshFrom(finTris, finMaterial, ifaceMaterial);
    // In Suggest, also (re)build any hand-drawn walls layered on top. rebuildDrawn
    // self-gates on drawShown(), so it clears them when none apply.
    rebuildDrawn();
  }
  scheduleInspection(built);
  updateReadout(built, performance.now() - finT0);
  updateFit();
  // Restore-all visibility keys off removedIds (this orientation's removals), which
  // is only known after the reconcile above -- refresh it once the build lands.
  syncRemoveUI();
}

/**
 * Stabilize mode does NOT claim to serve every overhang -- it claims to keep a
 * tilted part standing. So the readout reports the fins AND what is still red,
 * rather than implying the red went away. Overstating this is how a tool loses
 * someone on their first print.
 */
/** Grey the fins while a drag is in flight, so nothing on screen is a lie. */
export function markFinsStale() {
  clearSelectedFin();   // its amber overlay is the old pose's
  cancelInspection();
  syncSupportFindings(null);
  for (const m of [finMesh, padMesh, drawnMesh]) if (m) for (const mat of [m.material].flat()) mat.opacity = 0.25;
  finMaterial.transparent = padMaterial.transparent = drawMaterial.transparent = ifaceMaterial.transparent = true;
  el('s-fins').textContent = t('generating supports…');
  // Locations and warnings belong to the completed pose/settings. Do not leave
  // them under the generating label while a drag or replacement build is active.
  staleVerdict();
  el('s-fin-info').title = '';
  el('s-fin-info').hidden = true;
  el('report-row').hidden = true;     // nothing current to report (ui/report.js) until it lands
}
