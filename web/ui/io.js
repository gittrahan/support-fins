import { t, tn } from './i18n.js';
/**
 * File import: sniff the format, read STL / 3MF / STEP / OBJ into one flat position
 * array, let the user pick objects from a multi-object file, and hand the
 * geometry to setPart(). Also the file input and drag-and-drop.
 */
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { readThreeMF, mergeColors } from '../threemf.js';
import { syncProjectNudge } from './projectnudge.js';
import { projectTarget } from '../threemf/project.js';
import { cutNegatives } from '../cut.js';
import { isStep, readStep, warmStep } from '../step.js';
import { isObj, readOBJ } from '../obj.js';
import { el } from './dom.js';
import { importBanner } from './importerror.js';
import { loadFailure } from './i18n.js';
import { part, topology, setPart } from './part.js';
import { applyUniformFactor } from './scale.js';
import { partObjectOf, restoreSession } from './session.js';
import { freePlate, currentPlate, returnTo, dropEmptyPlate, isBusy } from './plates.js';
import { addSlot, dropAdded, framePlate, joinPlate, othersHistory } from './models.js';
import { setHistory } from './history.js';
import { uiLocked } from './lock.js';
import { seedBareFromBlockers } from './leavebare.js';
import { BLOCKER } from '../fins/blockers.js';
import { enableFinsOnLoad } from './settings.js';

export let importNote = '';
export let lastImportMeta = null;
export let lastImportFormat = null;
let baseImportNote = '';
// A session saved in the 3MF just read (ui/session.js), restored once setPart has
// the part: taken by afterLoad, so it never reaches a later file.
let pendingSession = null;

function meshHealthNote(health) {
  if (!health || health.watertight) return '';
  return tn('The mesh has {n} open edge (a gap or hole) — check the slicer preview.',
    'The mesh has {n} open edges (a gap or hole) — check the slicer preview.', health.openEdges);
}

const banner = importBanner(el('import-error'));
export const showImportError = banner.show;
export const clearImportError = banner.clear;
// a translation that failed to load says so there too (ui/i18n.js)
if (loadFailure) banner.show(loadFailure);
window.addEventListener('languagefail', (e) => banner.show(e.detail.message));

function clearUnitNudge() {
  const nudge = el('unit-nudge');
  if (nudge) nudge.replaceChildren();
}

// answered (converted, or kept as mm): not asked again for this model
let nudgeDone = false;

/** Ask about a tiny STL/OBJ's unit, for the part on screen: after a load, and when a
 *  plate brings its model back. */
function syncUnitNudge() {

  const nudge = el('unit-nudge');
  if (!nudge) return;
  const bb = part?.geometry.boundingBox;
  const maxDim = bb ? Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z) : 0;
  if (nudgeDone || (lastImportFormat !== 'STL' && lastImportFormat !== 'OBJ') || !(maxDim > 0 && maxDim < 10)) {
    nudge.replaceChildren();
    return;
  }
  const mm = maxDim >= 1 ? String(+maxDim.toFixed(2)) : String(+maxDim.toPrecision(3));
  const msg = document.createElement('p');
  msg.className = 'warn-msg';
  msg.textContent = t('Part is very small ({mm} mm across) — exported in inches or metres?', { mm });

  const actions = document.createElement('div');
  actions.className = 'fin-actions';

  const makeBtn = (label, onClick) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn sm action-chip';
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  };

  const answer = (factor) => () => {
    nudgeDone = true;
    clearUnitNudge();
    if (factor) applyUniformFactor(factor);
  };
  actions.append(
    makeBtn(t('Inches → mm (×25.4)'), answer(25.4)),
    makeBtn(t('Metres → mm (×1000)'), answer(1000)),
    makeBtn(t('Keep as mm'), answer(0)),
  );
  nudge.replaceChildren(msg, actions);
}

export function renderImportNote(health = topology?.meshHealth) {
  let base = '';
  if (lastImportMeta?.type === '3MF') {
    const m = lastImportMeta;
    const notes = [];
    if (m.objectsLength > 1) {
      notes.push(m.chosenLength === 1
        ? t('imported “{name}” of {total} objects', { name: m.chosenName, total: m.objectsLength })
        : t('merged {n} of {total} objects into one part', { n: m.chosenLength, total: m.objectsLength }));
    } else if (m.meshes > 1) {
      notes.push(t('merged {n} bodies into one part', { n: m.meshes }));
    }
    if (m.skipped) notes.push(tn('ignored {n} support/non-printable body', 'ignored {n} support/non-printable bodies', m.skipped));
    // a slicer's negative parts are cut out, so the fins are for what prints; they
    // and its modifiers / support blockers go back out in the 3MF export (#104)
    if (m.cut) notes.push(tn('cut out {n} negative part', 'cut out {n} negative parts', m.cut));
    // the export carries the negative parts too, and a slicer draws one over the
    // walls standing in its cut until it slices (#104)
    if (m.cut) notes.push(t('in your slicer, walls inside a negative part show once you slice'));
    if (m.why === 'open') notes.push(t('negative parts not cut: the part is not a closed solid, so its fins are for the uncut shape'));
    else if (m.why === 'whole') notes.push(t('negative parts not cut: they would remove the whole part'));
    else if (m.why === 'load') notes.push(t('negative parts not cut: the cutter did not load (try opening the file again)'));
    else if (m.uncut) notes.push(tn('{n} negative part not cut: it is not a closed solid',
      '{n} negative parts not cut: they are not closed solids', m.uncut));
    if (m.extras) notes.push(tn('kept {n} modifier/support blocker for the 3MF export',
      'kept {n} modifiers/support blockers for the 3MF export', m.extras));
    if (m.blockers) notes.push(tn('imported {n} painted support blocker as Leave bare, for this way up',
      'imported {n} painted support blockers as Leave bare, for this way up', m.blockers));
    if (m.blockersSkipped) notes.push(tn('{n} painted support blocker not applied, so that overhang is supported as usual (Leave bare only takes a whole overhang)',
      '{n} painted support blockers not applied, so those overhangs are supported as usual (Leave bare only takes a whole overhang)', m.blockersSkipped));
    if (m.blockersOver) notes.push(tn('{n} painted support blocker not applied: only {most} can be carried over, so that overhang is supported as usual',
      '{n} painted support blockers not applied: only {most} can be carried over, so those overhangs are supported as usual', m.blockersOver, { most: BLOCKER.most }));
    if (m.blockersCut) notes.push(t('painted support blockers not applied: cutting the negative parts changed the mesh'));
    if (m.unit && m.unit !== 'millimeter') notes.push(t('converted from {unit} to mm', { unit: m.unit }));
    if (m.session === 'restored') {
      notes.push(m.restored
        ? tn('restored {n} hand-placed support and the settings', 'restored {n} hand-placed supports and the settings', m.restored)
        : t('restored the settings'));
    } else if (m.session === 'beside') {
      // added beside a plate's models: the settings are the plate's (ui/models.js)
      notes.push(m.restored
        ? tn('restored {n} hand-placed support; the plate keeps its settings',
          'restored {n} hand-placed supports; the plate keeps its settings', m.restored)
        : t('the plate keeps its settings'));
    } else if (m.session === 'changed') {
      notes.push(t('saved supports not loaded: the part changed since it was exported'));
    } else if (m.session === 'unreadable') {
      notes.push(t('saved supports not loaded: the saved session is damaged'));
    }
    base = notes.length ? `3MF: ${notes.join('; ')}.` : '';
  } else {
    base = baseImportNote;
  }
  const warn = meshHealthNote(health);
  if (base && warn) return `${base} ${warn}`;
  return base || warn;
}   // what the 3MF/STEP reader had to decide (merge, unit, skips) + mesh health

/** The part was taken off the plate (part.js clearPart): its import note goes too. */
export function forgetImport() {
  importNote = '';
  baseImportNote = '';
  lastImportMeta = null;
  lastImportFormat = null;
  pendingSession = null;
  nudgeDone = false;
  const noteEl = el('s-import-note');
  if (noteEl) noteEl.textContent = '';
  // (a failed file's error stays: it isn't about the model being taken off)
  clearUnitNudge();
  syncProjectNudge(null);
}

/** The import note, kept with a plate that is not showing (ui/plates.js). */
export const importState = () => ({ importNote, baseImportNote, lastImportMeta, lastImportFormat, nudgeDone });
export function setImportState(st) {
  importNote = st.importNote;
  baseImportNote = st.baseImportNote ?? '';
  lastImportMeta = st.lastImportMeta;
  lastImportFormat = st.lastImportFormat ?? null;
  nudgeDone = st.nudgeDone ?? false;
}

/** The part was rescaled (ui/scale.js): the supports a saved session brought back
 *  are gone with it, so the note no longer says they were restored. */
export function forgetSessionNote() {
  if (!lastImportMeta?.session && !lastImportMeta?.blockers) return;
  lastImportMeta.session = null;
  lastImportMeta.restored = null;
  lastImportMeta.blockers = null;     // the marks start over at a new size, as walls do
  importNote = renderImportNote();
  const noteEl = el('s-import-note');
  if (noteEl) noteEl.textContent = importNote;
}

const loader = new STLLoader();

/**
 * Sniff the format from the CONTENT, not the extension. A 3MF is an OPC package,
 * so it opens with the ZIP magic; an STL never does. Going by bytes means a file
 * saved as .stl by a slicer that actually wrote a 3MF (it happens), or a .3mf the
 * user renamed, still lands in the right parser.
 */
function isZip(buffer) {
  if (buffer.byteLength < 4) return false;
  const b = new Uint8Array(buffer, 0, 4);
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

/** A three.js BufferGeometry from a flat mm position array (the STL layout). */
function geometryFromPositions(positions) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geometry;
}

/** Concatenate several picked objects' position arrays into one part. */
function mergeObjectPositions(objs) {
  if (objs.length === 1) return objs[0].positions;
  let total = 0;
  for (const o of objs) total += o.positions.length;
  const all = new Float32Array(total);
  let off = 0;
  for (const o of objs) { all.set(o.positions, off); off += o.positions.length; }
  return all;
}

/** The painted blockers of `objs` as one array per face of the merged part, each the
 *  share of the face painted (null when none). */
function mergeSupportBlockers(objs) {
  if (!objs.some((o) => o.supportBlockers?.length)) return null;
  const out = new Float32Array(objs.reduce((n, o) => n + o.positions.length / 9, 0));
  let off = 0;
  for (const o of objs) {
    o.supportBlockers?.forEach((f, i) => { out[off + f] = o.supportBlockerShares[i]; });
    off += o.positions.length / 9;
  }
  return out;
}

/**
 * A 3MF plate can hold several distinct objects (a Bambu/MakerWorld download
 * usually does) and this tool fins ONE part. Show the list and resolve to the
 * chosen objects, or null on cancel. Largest by triangle count is pre-selected
 * (the model, not its base/skirt); checking several merges them. Esc cancels,
 * Enter loads.
 */
function pickObjects(objects) {
  const modal = el('picker');
  const list = el('picker-list');
  const hint = el('picker-hint');
  const loadBtn = el('picker-load');
  const cancelBtn = el('picker-cancel');

  // Largest first -- but our own 3MF export's "<name> supports" object (the separate
  // form, threemf.js) goes last, so re-importing an export pre-selects the part, not
  // a tine-heavy support object that happens to have more triangles.
  const ours = (o) => / supports$/.test(o.name ?? '') ? 1 : 0;
  const order = objects.map((_, i) => i)
    .sort((a, b) => ours(objects[a]) - ours(objects[b]) || objects[b].tris - objects[a].tris);
  list.replaceChildren();
  const boxes = [];
  order.forEach((idx, rank) => {
    const o = objects[idx];
    const li = document.createElement('li');
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = rank === 0;                   // largest (not our supports) pre-selected
    cb.dataset.idx = String(idx);
    cb.addEventListener('change', refresh);
    const name = document.createElement('span');
    name.className = 'pk-name';
    name.textContent = o.name;
    const meta = document.createElement('span');
    meta.className = 'pk-meta';
    const s = o.bbox.size.map((v) => Math.round(v));
    meta.textContent = `${o.tris.toLocaleString()} ${t('tris')} · ${s[0]}×${s[1]}×${s[2]} mm`;
    label.append(cb, name, meta);
    li.append(label);
    list.append(li);
    boxes.push(cb);
  });

  const selected = () => boxes.filter((b) => b.checked).map((b) => objects[+b.dataset.idx]);
  function refresh() {
    const n = selected().length;
    loadBtn.disabled = n === 0;
    loadBtn.textContent = n > 1 ? t('Merge {n} & load', { n }) : t('Load');
    hint.textContent = n > 1 ? t('{n} selected — merged into one part', { n }) : '';
  }
  refresh();
  modal.hidden = false;

  return new Promise((resolve) => {
    function close(result) {
      modal.hidden = true;
      loadBtn.removeEventListener('click', onLoad);
      cancelBtn.removeEventListener('click', onCancel);
      removeEventListener('keydown', onKey);
      resolve(result);
    }
    function onLoad() { const sel = selected(); if (sel.length) close(sel); }
    function onCancel() { close(null); }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
      else if (e.key === 'Enter') { e.preventDefault(); onLoad(); }
    }
    loadBtn.addEventListener('click', onLoad);
    cancelBtn.addEventListener('click', onCancel);
    addEventListener('keydown', onKey);
  });
}

/**
 * The last guess: an STL, or nothing we read. The picker lets any file through on
 * Android (index.html #file), and STLLoader reads junk as a DataView range error
 * or an empty part.
 */
function parseStl(buffer) {
  let geometry = null;
  try { geometry = loader.parse(buffer); } catch { /* not an STL */ }
  if (!geometry?.getAttribute('position')?.count) throw new Error('not an STL, 3MF, STEP or OBJ file');
  return geometry;
}

/**
 * Bytes in, three.js geometry out, for any format (or null if the user cancels
 * the object picker). The 3MF and STEP readers hand back the same flat mm
 * position array STLLoader produces, so everything downstream (setPart, the
 * weld, the whole engine) is unchanged.
 */
async function parseModel(buffer) {
  if (!isZip(buffer)) {
    let geometry, format, note = '';
    if (isStep(buffer)) {
      format = 'STEP';
      const stepRes = await parseStep(buffer);
      if (!stepRes) return null;
      ({ geometry, note } = stepRes);
    } else if (isObj(buffer)) {
      format = 'OBJ';
      const objRes = await parseObj(buffer);
      if (!objRes) return null;
      ({ geometry, note } = objRes);
    } else {
      format = 'STL';
      geometry = parseStl(buffer);
    }
    // A 3MF read before this one no longer speaks for the part (a language switch
    // re-renders its note); a cancelled picker keeps the part, and its note.
    lastImportMeta = null;
    lastImportFormat = format;
    nudgeDone = false;
    baseImportNote = note;
    importNote = renderImportNote(null);
    return geometry;
  }

  const rawBytes = new Uint8Array(buffer);
  const { objects, unit, skipped, session, project } = await readThreeMF(rawBytes, { withBuildIndex: true });

  // One object loads straight in; a plate of several goes to the picker so the
  // user chooses which body to fin rather than us merging distinct models. A file
  // the site exported (it carries a session) is the part and its supports: the part
  // loads, and the supports come back from the session, not as a mesh.
  const own = session ? partObjectOf(objects) : null;
  let chosen = own ? [own] : objects;
  if (!own && objects.length > 1) {
    chosen = await pickObjects(objects);
    if (!chosen) return null;               // cancelled: keep the current part
  }

  const cuts = await cutChosen(chosen);
  const geometry = geometryFromPositions(mergeObjectPositions(cuts.objects));
  // the slicer project it came from, for "3MF (Keep project)" (ui/keepproject.js)
  const target = own ? null : await projectTarget(rawBytes, chosen.length === 1 ? chosen[0].buildIndex : null);
  if (target) geometry.userData.project = { bytes: rawBytes, index: chosen[0].buildIndex, ...target };
  // the part's painted/material colours, by triangle, for the 3MF export (#236);
  // the triangles keep their order all the way there
  geometry.userData.colors = mergeColors(cuts.objects);
  const blockers = mergeSupportBlockers(cuts.objects);
  if (blockers) geometry.userData.supportBlockers = blockers;
  // A slicer's own parts go back out in the 3MF export, beside the part AS THE FILE
  // HAD IT: the slicer makes the cut again, so moving or deleting a negative part
  // there does what it says, and no paint is lost to the cut (#104).
  const extras = chosen.flatMap((o) => o.extras ?? []);
  if (extras.length) {
    geometry.userData.slicer = { positions: mergeObjectPositions(chosen), colors: mergeColors(chosen), extras };
  }
  chosen = cuts.objects;

  // Say what we decided for them: which/how many bodies, any support bodies left
  // on the plate, and any unit conversion.
  const notes = [];
  if (objects.length > 1) {
    notes.push(chosen.length === 1
      ? t('imported “{name}” of {total} objects', { name: chosen[0].name, total: objects.length })
      : t('merged {n} of {total} objects into one part', { n: chosen.length, total: objects.length }));
  } else if (chosen[0].meshes > 1) {
    notes.push(t('merged {n} bodies into one part', { n: chosen[0].meshes }));
  }
  if (skipped) notes.push(tn('ignored {n} support/non-printable body', 'ignored {n} support/non-printable bodies', skipped));
  if (unit && unit !== 'millimeter') notes.push(t('converted from {unit} to mm', { unit }));
  lastImportMeta = {
    type: '3MF',
    objectsLength: objects.length,
    chosenLength: chosen.length,
    chosenName: chosen[0]?.name,
    meshes: chosen[0]?.meshes ?? 1,
    skipped,
    extras: chosen.reduce((n, o) => n + (o.extras?.filter((e) => e.kind !== 'negative').length ?? 0), 0),
    cut: cuts.cut,
    uncut: cuts.uncut,
    why: cuts.why,
    blockersCut: cuts.blockersCut,
    unit,
    session: own ? 'pending' : null,
    project: own ? null : project ?? null,   // the slicer profile it was saved with (ui/projectnudge.js)
  };
  lastImportFormat = '3MF';
  baseImportNote = '';
  pendingSession = own ? session : null;
  importNote = renderImportNote(null);

  return geometry;
}

/**
 * Cut each chosen object's negative parts out of it (cut.js), so the fins are
 * built for the shape that prints. Up to a few seconds on a scanned negative,
 * so under the spinner; a file with none costs nothing.
 */
async function cutChosen(chosen) {
  const tally = { objects: chosen, cut: 0, uncut: 0, why: null };
  if (!chosen.some((o) => o.extras?.some((e) => e.kind === 'negative'))) return tally;
  const spinner = el('spinner'), labelEl = el('spinner-label');
  const label = labelEl.textContent;
  labelEl.textContent = t('cutting negative parts…');
  spinner.classList.add('show');
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));   // let it paint first
  try {
    tally.objects = [];
    for (const o of chosen) {
      const c = await cutNegatives(o);
      tally.cut += c.cut; tally.uncut += c.uncut; tally.why ||= c.why;
      // a cut renumbers the faces: the paint no longer says where (said on import)
      if (c.cut && o.supportBlockers) tally.blockersCut = true;
      tally.objects.push({ ...o, positions: c.positions, colors: c.colors,
        supportBlockers: c.cut ? null : o.supportBlockers });
    }
  } finally {
    spinner.classList.remove('show');
    labelEl.textContent = label;
  }
  return tally;
}

/**
 * STEP goes through the CAD kernel (lazy: the first STEP of a session pays for
 * a ~7.6 MB download), then through the same picker as a multi-object 3MF.
 */
async function parseStep(buffer) {
  const spinner = el('spinner'), labelEl = el('spinner-label');
  const label = labelEl.textContent;
  labelEl.textContent = t('reading STEP…');
  spinner.classList.add('show');
  let objects;
  try {
    ({ objects } = await readStep(new Uint8Array(buffer)));
  } finally {
    spinner.classList.remove('show');
    labelEl.textContent = label;
  }

  let chosen = objects;
  if (objects.length > 1) {
    chosen = await pickObjects(objects);
    if (!chosen) return null;
  }
  const notes = [t('tessellated at 0.01 mm')];
  if (objects.length > 1) {
    notes.unshift(chosen.length === 1
      ? t('imported “{name}” of {total} objects', { name: chosen[0].name, total: objects.length })
      : t('merged {n} of {total} objects into one part', { n: chosen.length, total: objects.length }));
  }
  const note = `STEP: ${notes.join('; ')}.`;
  return { geometry: geometryFromPositions(mergeObjectPositions(chosen)), note };
}

/** OBJ: text, no unit (read as mm), and a file of several `o` objects goes
 *  through the same picker as a multi-object 3MF. */
async function parseObj(buffer) {
  const { objects } = readOBJ(new Uint8Array(buffer));
  let chosen = objects;
  if (objects.length > 1) {
    chosen = await pickObjects(objects);
    if (!chosen) return null;
  }
  let note = '';
  if (objects.length > 1) {
    note = chosen.length === 1
      ? `OBJ: ${t('imported “{name}” of {total} objects', { name: chosen[0].name, total: objects.length })}.`
      : `OBJ: ${t('merged {n} of {total} objects into one part', { n: chosen.length, total: objects.length })}.`;
  }
  return { geometry: geometryFromPositions(mergeObjectPositions(chosen)), note };
}

/** setPart, then the saved session if the file carried one (the import note says
 *  how many supports came back, or why none did). `beside`: added to a plate of
 *  models, whose settings and undo history go on (ui/models.js) -- as they do when
 *  the file takes the place of one of several. */
function afterLoad(geometry, name, beside = false) {
  const s = pendingSession;
  pendingSession = null;
  const others = beside ? null : othersHistory();
  beside ||= !!others;
  const rejoin = () => (others ? setHistory(others) : beside && joinPlate());
  setPart(geometry, name);
  rejoin();
  let restoredSession = false;
  if (s && lastImportMeta) {
    let r = { why: 'unreadable' };
    try { r = restoreSession(s, beside); } catch (err) { console.error(err); }
    rejoin();
    restoredSession = !r.why;
    lastImportMeta.restored = r.n ?? null;
    lastImportMeta.session = r.why ?? (beside ? 'beside' : 'restored');
  }
  if (!restoredSession && geometry.userData.supportBlockers) {
    const { applied, skipped, over } = seedBareFromBlockers(geometry.userData.supportBlockers);
    if (lastImportMeta) Object.assign(lastImportMeta, { blockers: applied, blockersSkipped: skipped, blockersOver: over });
  }
  importNote = renderImportNote();
  const noteEl = el('s-import-note');
  if (noteEl) noteEl.textContent = importNote;    // the load's report already ran
  if (beside) framePlate();     // setPart framed the new model alone
  if (!restoredSession && !beside) enableFinsOnLoad();
  syncNudges();
}

/** Load `file` onto the plate being edited: in place of its model, or with `add`
 *  beside its models (ui/models.js). */
async function loadFile(file, add = false) {
  if (!file) return;
  // the plate it was imported to, which a click on another tab may have left while
  // the file was read (a STEP kernel download, a 3MF's object picker)
  const plate = currentPlate(), before = importState();
  let prev = -1;
  try {
    const read = await landing(plate, before, await parseModel(await file.arrayBuffer()));
    if (!read) return;
    if (add) prev = park(read);
    afterLoad(read.geometry, file.name, prev >= 0);
  } catch (err) {
    console.error(err);
    if (prev >= 0) dropAdded(prev);
    showImportError(t('Could not read {name}: {msg}', { name: file.name, msg: err.message }));
  }
}

/**
 * `geometry`, read, once it can land on `plate`: after an export switching through
 * the models (it holds them still), with the file's own import note and saved
 * session in place -- parseModel wrote them over the page's, which a switch of
 * plates or Add model's park puts away with the model on screen. `before`: the
 * page's import state when the read began. { geometry, mine, own } (the file's
 * state, the model on screen's), or null when there is no geometry or the plate
 * was deleted meanwhile.
 */
async function landing(plate, before, geometry) {
  const mine = { ...importState(), pendingSession };
  while (isBusy()) await new Promise((r) => setTimeout(r, 100));
  if (!geometry || !returnTo(plate)) return null;
  // untouched since the read: the model on screen's state is the one from before it
  const own = importNote === mine.importNote
    && baseImportNote === mine.baseImportNote
    && lastImportMeta === mine.lastImportMeta
    && lastImportFormat === mine.lastImportFormat ? before : importState();
  setImportState(mine);
  pendingSession = mine.pendingSession;
  return { geometry, mine, own };
}

/** Add model: park the model on screen with its own import note, then make room
 *  for the file read (ui/models.js) with the file's. The slot that was live, for
 *  dropAdded if the load fails. */
function park({ geometry, mine, own }) {
  setImportState(own);
  const prev = addSlot(geometry);
  setImportState(mine);
  pendingSession = mine.pendingSession;
  return prev;
}

/** One file replaces the showing plate's model, as it always has; several go one to
 *  a plate (ui/plates.js), starting on this one if it is empty. In turn: a 3MF's
 *  object picker waits for its answer before the next file is read. */
async function loadFiles(files) {
  if (files.length) clearImportError();   // once: each file's error stays up
  if (files.length === 1) return loadFile(files[0]);
  for (const file of files) {
    freePlate();
    await loadFile(file);
  }
  dropEmptyPlate();
}

// Clear the input once the file is taken: otherwise choosing the SAME file again
// (after cancelling its object picker, say) changes nothing and fires no change.
el('file').addEventListener('change', (e) => {
  loadFiles([...e.target.files]);
  e.target.value = '';
});
// The stats card's Add model: every file chosen goes onto this plate, beside the
// models already on it, in turn (a 3MF's object picker waits for its answer).
el('file-add').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) clearImportError();
  for (const file of files) await loadFile(file, true);
});
el('add-part').addEventListener('click', () => el('file-add').click());
// the landing card's and empty plate's Import + Sample buttons (index.html #drop)
el('drop-import')?.addEventListener('click', () => el('file').click());
el('empty-import').addEventListener('click', () => el('file').click());
for (const id of ['drop-sample', 'empty-sample']) {
  const btn = el(id);
  btn?.addEventListener('click', async () => {
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = t('Loading…');
    try {
      await loadURL('samples/round-stand.stl');   // prototype/samples/gen_round_stand.py
    } catch (err) {
      console.error(err);
      alert(`${t('Could not load sample model:')}\n${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  });
}

/** Load a model that is already on the web (the sample model, a demo link). */
export async function loadURL(url) {
  clearImportError();
  const plate = currentPlate();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const read = await landing(plate, importState(), await parseModel(await res.arrayBuffer()));
  if (!read) return;   // picker cancelled, or its plate deleted
  const { geometry } = read;
  afterLoad(geometry, url.split('/').pop());
  // Drop ?stl= once it has been consumed: the path is nobody's business but the
  // user's, and a stale one in the address bar is misleading after they open a
  // different file.
  history.replaceState(null, '', location.pathname);
}

const isStepName = (name) => /\.(step|stp)$/i.test(name || '');
const isStepType = (type) => /^(model|application)\/(x-)?step\b/i.test(type || '');

function hasStepTransfer(dt) {
  if (!dt) return false;
  if (dt.files) {
    for (const f of dt.files) {
      if (isStepName(f.name) || isStepType(f.type)) return true;
    }
  }
  if (dt.items) {
    for (const item of dt.items) {
      if (isStepType(item.type)) return true;
      if (item.kind === 'file' && typeof item.getAsFile === 'function') {
        try {
          const f = item.getAsFile();
          if (f && (isStepName(f.name) || isStepType(f.type))) return true;
        } catch { /* browsers may deny getAsFile during dragenter */ }
      }
    }
  }
  return false;
}

function syncNudges() { syncUnitNudge(); syncProjectNudge(part ? lastImportMeta : null); }
document.addEventListener('partchange', syncNudges);
window.addEventListener('languagechange', syncNudges);
// set to match by hand, or undone: the question goes, or is asked again. A hand edit away
// from settings that did match is the answer.
window.addEventListener('change', (e) => {
  if (!['nozzle', 'layer-height', 'first-layer'].includes(e.target?.id)) return;
  if (e.isTrusted && part && lastImportMeta && !el('project-nudge').hasChildNodes()) lastImportMeta.projectAnswered = true;
  syncProjectNudge(part ? lastImportMeta : null);
});

document.addEventListener('partsizechange', () => {
  if (part?.geometry?.boundingBox) {
    const bb = part.geometry.boundingBox;
    const maxDim = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z);
    if (maxDim >= 10) clearUnitNudge();
  }
  const next = renderImportNote();
  if (next !== importNote) {
    importNote = next;
    const noteEl = el('s-import-note');
    if (noteEl) noteEl.textContent = importNote;
  }
});

const drop = el('drop');
let dragDepth = 0;
addEventListener('dragenter', (e) => {
  e.preventDefault();
  if (hasStepTransfer(e.dataTransfer)) warmStep();
  if (dragDepth++ === 0) drop.classList.remove('hidden'), drop.classList.add('armed');
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('dragleave', () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    drop.classList.remove('armed');
    if (part) drop.classList.add('hidden');
  }
});
addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  drop.classList.remove('armed');
  if (part) drop.classList.add('hidden');
  if (uiLocked()) return;      // a live Full build (ui/lock.js): the part stays until it lands
  loadFiles([...e.dataTransfer.files]);
});
