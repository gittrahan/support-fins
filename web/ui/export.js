/**
 * Export: the oriented part plus the fins/pad, as STL or 3MF. A 3MF holds every
 * model of the plate (ui/models.js), each where it stands; an STL, the model being
 * edited.
 */
import { stepCutters } from './counterbores.js';
import * as THREE from 'three';
import { writeBinarySTL, download } from '../stl.js';
import { writePlate3MF } from '../threemf.js';
import { keepProject } from '../threemf/project.js';
import { syncKeepProject } from './keepproject.js';
import { splitInterface } from '../prop.js';
import { hasSupportRoles } from '../support-materials.js';
import { partitionSupportExport } from '../material-worker-client.js';
import { moveSupportTriangles } from '../support-roles.js';
import { el } from './dom.js';
import { t } from './i18n.js';
import { keepOnScreen } from './menuplace.js';
import { finMode, finsVisible } from './settings.js';
import { part, topology, lastResult, rotM3, partName } from './part.js';
import { activeAdded, buildPending, padTris } from './finbuild.js';
import { sessionOf } from './session.js';
import { sessionForm, settingsKeyOf, VIEWER_IDS } from './history.js';
import { parkedSettled } from './parkedbuild.js';
import { exportName } from '../exportname.js';
import { nozzle } from '../nozzle.js';
import { exportAll, currentPlate, locked } from './plates.js';
import { eachModel, parkedFins, liveXY } from './models.js';
import { currentVolume } from './volume.js';
import { overlapping, arrange } from './arrange.js';

/**
 * Export the part AS ORIENTED, seated on the plate, with the fins as extra
 * solids in the same file. The whole promise of the tool is that the STL prints
 * the same way for whoever opens it, so the orientation has to be baked in --
 * exporting the original frame and hoping the user re-rotates defeats the point.
 */
/**
 * The part geometry AS ORIENTED and seated on the plate, plus the fins, kept in
 * two separate lists. STL flattens them into one solid; 3MF keeps them distinct.
 * Returns null when there is nothing to export.
 */
export function buildExportGeometry() {
  if (!part || !topology || !lastResult) return null;
  return modelGeometry({
    mesh: part, topology, rot: rotM3.elements, offset: lastResult.offset, name: partName,
    // whichever walls the live mode contributes -- hand-drawn in Draw, suggested
    // in Suggest -- plus the pad, all already in print space
    added: activeAdded(), hasPad: finsVisible && padTris.length > 0,
    layerHeight: el('layer-height').valueAsNumber, model: undefined,
  });
}

/**
 * A model's export geometry: `mesh` (its geometry's userData) and `topology` posed
 * `rot`, seated at `offset`, with the supports it `added`; `model`, what its saved
 * session reads (session.js sessionOf; undefined: the one on screen).
 */
function modelGeometry({ mesh, topology, rot, offset, name: partName, added, hasPad, layerHeight, model }) {
  const dz = offset.z;
  const dx = offset.x, dy = offset.y;
  const { pos } = topology;
  // flat local [x,y,z]... (less `shift`: the file's frame back to the part's) to
  // print-space vertices
  const toPrint = (flat, shift = [0, 0, 0]) => {
    const out = new Array(flat.length / 3);
    for (let v = 0; v < out.length; v++) {
      const x = flat[v * 3] - shift[0], y = flat[v * 3 + 1] - shift[1], z = flat[v * 3 + 2] - shift[2];
      out[v] = [
        rot[0] * x + rot[3] * y + rot[6] * z + dx,
        rot[1] * x + rot[4] * y + rot[7] * z + dy,
        rot[2] * x + rot[5] * y + rot[8] * z + dz,
      ];
    }
    return out;
  };

  const partTris = toPrint(pos);
  const finTris = [...added];
  const base = partName.replace(/\.(stl|3mf|step|stp)$/i, '') || 'part';
  // A file with a slicer's own parts (#104) goes out as the file had it: the part
  // uncut, with its negative parts, modifiers and blockers posed the same way --
  // the fins are for the cut part, which the slicer cuts again. `partTris` stays
  // the part the fins were built for (the session and the STL use it).
  const { slicer, centre } = mesh.geometry.userData;
  const kept = slicer && centre ? {
    partTris: toPrint(slicer.positions, centre),
    colors: slicer.colors,
    extras: [...slicer.extras.map((e) => ({ kind: e.kind, name: e.name, settings: e.settings, tris: toPrint(e.positions, centre) })),
      // the counterbore steps (ui/counterbores.js) cut the part the fins are for; the
      // uncut part written here takes them as a negative part, as the slicer's own
      ...stepCutters(mesh).map((e) => ({ kind: 'negative', name: 'counterbore steps', tris: toPrint(e.positions),
        ...((model ? model.form['material-format'] : el('material-format').value) === 'prusa2' ? { settings: { prusa2: [] } } : {}) }))],
  } : null;
  // the settings the slicer must match, carried in the file name (#279)
  const savedNozzle = model ? Number(model.form.nozzle ?? nozzle) : nozzle;
  const savedFirstLayer = model ? Number(model.form['first-layer'] ?? 0.2) : el('first-layer').valueAsNumber;
  const name = (stem, ext) => exportName(`${base}-${stem}`, ext, { nozzle: savedNozzle, layerHeight, firstLayer: savedFirstLayer });
  // Interface gap: None (GitHub #428): the flat contacts' interface touches the part, so
  // it must print in a material of its own
  const val = (id) => (model ? model.form[id] : el(id).value);
  const touching = val('iface') === 'flat' && val('iface-gap') === '0' && val('tine-dir') !== 'vertical'
    && finTris.some((v) => v[3] === 1);
  const capturedSession = sessionOf(partTris, model);
  return { partTris, finTris, hasPad, touching, base, name, nozzle: savedNozzle, layerHeight, firstLayer: savedFirstLayer, colors: mesh.geometry.userData.colors ?? null, slicer: kept,
           materialFormat: model ? model.form['material-format'] ?? 'components' : el('material-format').value,
           session: () => capturedSession };
}

/**
 * A parked model of `plate` (ui/models.js) as buildExportGeometry gives the live one,
 * from its stash: its fins are kept to the plate's settings (ui/parkedbuild.js), so
 * it needs no making live. `shown`: `plate` is the one being edited, whose settings
 * are the page's.
 */
function parkedGeometry(m, plate, shown) {
  const s = m.stash, mesh = s.part.mesh;
  const rot = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(mesh.quaternion)).elements;
  const st = shown ? { form: sessionForm(), finMode, finsVisible } : plate.settings;
  const form = Object.fromEntries(Object.entries(st.form).filter(([id]) => !VIEWER_IDS.has(id)));
  return modelGeometry({
    mesh, topology: s.part.topology, rot, offset: mesh.position, name: s.part.name, added: s.added,
    hasPad: s.hasPad,
    layerHeight: shown ? el('layer-height').valueAsNumber : Number(st.form['layer-height']),
    model: { rot, offset: mesh.position, finMode: st.finMode, finsVisible: st.finsVisible, form,
             walls: s.state.walls, removed: s.state.removedSigs, bare: s.state.bareMarks,
             keep: s.state.keepAreas },
  });
}

/** `g` (buildExportGeometry) moved to `xy`, its model's spot on the plate. */
function placed(g, [x, y]) {
  const at = (tris) => tris.map((p) => { const q = p.slice(); q[0] += x; q[1] += y; return q; });
  const slicer = g.slicer && { ...g.slicer, partTris: at(g.slicer.partTris),
    extras: g.slicer.extras.map((e) => ({ ...e, tris: at(e.tris) })) };
  return { ...g, partTris: at(g.partTris), finTris: moveSupportTriangles(g.finTris, x, y), slicer };
}

/** Is every parked model of `plate` (not the one edited) built under its settings? */
export function plateReady(plate) {
  if (!plate.settings) return !plate.models.some((m) => m.stash);
  const key = settingsKeyOf(plate.settings);
  return plate.models.every((m) => !m.stash || m.stash.finsKey === key);
}

/**
 * Every model of `plate` where it stands, each its buildExportGeometry: the live one
 * as it is on screen when `plate` is the one being edited, the parked ones from
 * their stashes. A plate of one is that one as it is (its session too).
 */
export function plateGeometry(plate = currentPlate()) {
  const shown = plate === currentPlate();
  const gs = plate.models.map((m, k) => {
    if (shown && k === plate.live) {
      const g = buildExportGeometry();
      return g && placed(g, m.xy);
    }
    return m.stash ? placed(parkedGeometry(m, plate, shown), m.xy) : null;
  }).filter(Boolean);
  return gs;
}

/** The plate being edited the old way, each model made live in turn to build it
 *  (when its parked builds would not settle). */
async function plateGeometryLive() {
  return (await eachModel((xy) => {
    const g = buildExportGeometry();
    return g && placed(g, xy);
  })).filter(Boolean);
}

/** A file name for the plate `gs`: the model's own, or the first one's and a count. */
const plateName = (gs, stem, ext) =>
  gs[0].name(gs.length === 1 ? stem : `and-${gs.length - 1}-more-${stem}`, ext);

/** Let the progress text paint before a support material partition (WASM). */
async function materialProgress(gs) {
  materialExport = gs.some((g) => hasSupportRoles(g.finTris));
  el('export-progress').hidden = !materialExport;
  if (materialExport) {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
}

/** `g`'s fins as separate material parts (Separate tine material), or undefined. */
async function partitionFins(g) {
  if (!hasSupportRoles(g.finTris)) return undefined;
  const { parts, warnings } = await partitionSupportExport(g.finTris, { nozzle: g.nozzle, layerHeight: g.layerHeight });
  if (warnings?.narrowTines) exportWarnings.push(`${g.base}: ${t('Some tine sections are narrower than the selected nozzle or fall between layers. The slicer may omit grip contacts. Check every tine material in preview before printing.')}`);
  else if (warnings?.status === 'incomplete') exportWarnings.push(`${g.base}: ${t('Tine printability could not be checked. Inspect every tine material in slicer preview before printing.')}`);
  return parts;
}

/** `g`'s fins as a kept project takes them: its material parts, or the body and the
 *  interface crest. */
async function supportParts(g) {
  await materialProgress([g]);
  const parts = await partitionFins(g);
  if (parts) return parts;
  const { body, iface } = splitInterface(g.finTris);
  return iface.length ? [{ role: 'body', triangles: body }, { role: 'interface', triangles: iface }] : [{ triangles: body }];
}

// The three formats, each given the plate's models (plateGeometry). All share the
// print-space geometry, so a fins-only STL lines up with the part when both are
// imported into one plate.
const FORMATS = {
  // STL flattens part + fins into one solid.
  'export-stl': (gs) => [writeBinarySTL(gs.flatMap((g) => [...g.partTris, ...g.finTris]), gs[0].base),
                         plateName(gs, 'fins', '.stl')],
  // 3MF states millimeters, so the file opens correctly oriented and support-free
  // in Bambu Studio, OrcaSlicer, or PrusaSlicer without a re-scale or a re-rotate.
  // It writes the supports as their OWN object, so the slicer slices them apart and
  // a tine only touches the part (GitHub #38, the grip coupon's split print) -- all but
  // walls a slicer would refuse as an object of their own, which join the part's object
  // (threemf/write.js strandedFrom, #476). The
  // site offers only this form: the old one-object assembly kept the pair from being
  // arranged apart, too small a gain for tines that fuse. It also carries the
  // session (ui/session.js), so opening it here again brings the drawn walls back.
  // With Interface material on, the walls' tops and the tines go in a second part of
  // the supports object, to set to the second filament (prop/crest.js); off, there
  // are none to split. Several models are each their own objects, in one file
  // (threemf.js writePlate3MF); the session is one model's, so only a plate of one
  // carries it.
  'export-3mf': async (gs) => {
    // Capture the session before the optional asynchronous partition. The user
    // can edit the page while WASM loads; this file stays with its snapshot.
    const session = gs.length === 1 ? gs[0].session() : null, bed = { ...currentVolume() };
    // Let the progress text paint before WASM initialization or inline fallback.
    // Geometry, session, placement and bed above already belong to this export.
    await materialProgress(gs);
    const models = [];
    for (const g of gs) {
      const { body, iface } = splitInterface(g.finTris);
      const own = g.slicer ?? g;
      const materialParts = await partitionFins(g);
      models.push({ partTris: own.partTris, finTris: materialParts ? [] : body, name: g.base,
        iface: materialParts ? [] : iface, materialParts, materialFormat: g.materialFormat, colors: own.colors, extras: g.slicer?.extras ?? [] });
    }
    // each where it stands on the plate, the plate's centre the bed's (ui/move.js)
    return [await writePlate3MF(models, { title: gs[0].base, separate: true, bed, session }),
            plateName(gs, 'fins', '.3mf')];
  },
  // Just the fins + pad (issue #5). One body, so 3MF would add nothing over STL.
  'export-fins': (gs) => [writeBinarySTL(gs.flatMap((g) => g.finTris), `${gs[0].base} fins`),
                          plateName(gs, 'fins-only', '.stl')],
};

let exporting = false;
const btn = el('export');
const menu = el('export-menu');

const place = keepOnScreen(menu);

function setOpen(open) {
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  if (open) {
    // nothing to write until a part is loaded; no fins-only file without fins; and
    // nothing while a rebuild is out -- the old fins under the new settings' name
    const ready = !!(part && topology && lastResult) && !buildPending() && !exporting;
    el('export-stl').disabled = el('export-3mf').disabled = !ready;
    // STL and Fins only write the model being edited; 3MF the whole plate, whose
    // parked models' fins count too
    const noFins = activeAdded().length === 0 && !parkedFins();
    el('export-fins').disabled = !ready || activeAdded().length === 0;
    syncKeepProject(ready, activeAdded().length > 0);
    // the landing promises fins baked in: say so when the file would have none --
    // with fins off, the button to click; with them on (Draw with nothing drawn yet,
    // or a part with no overhang), just that the file is the part alone
    const note = el('export-nofins');
    note.hidden = !ready || !noFins;
    note.textContent = finsVisible ? t('No supports on this plate: STL and 3MF write the part alone.')
                                   : t('No fins yet: STL and 3MF write the part alone. Click Add fins first.');
    // models that collide print into each other: say so where the file is written
    // (the plate's 3MF; an STL is the model being edited alone), Arrange to hand
    const clash = ready && overlapping();
    el('export-clash').hidden = el('export-arrange').hidden = !clash;
    place();
    menu.querySelector('button:not(:disabled):not([hidden])')?.focus();
  }
}

btn.addEventListener('click', () => setOpen(menu.hidden));
/** Own the entire user action, including parked builds, partition and serialization.
 * Export-all stages its files before downloading, so a failure writes nothing. */
let materialExport = false, exportWarnings = [];
let exportedPlates = 0, handoffMaterial = false, exportedPad = false, exportedTouching = false, exportedHeights = [];

const fmtMm = (v) => String(+Number(v).toFixed(2));

function hideHandoff() {
  const box = el('export-handoff');
  if (box) box.hidden = true;
}

function showHandoff({ title, format, nozzle: noz, layerHeight: lh, firstLayer: fl, hasPad, materialParts, touching }) {
  const box = el('export-handoff');
  const titleEl = el('handoff-title');
  const listEl = el('handoff-list');
  if (!box || !titleEl || !listEl) return;

  titleEl.textContent = title;
  listEl.replaceChildren();

  const addItem = (...nodes) => {
    const li = document.createElement('li');
    li.append(...nodes);
    listEl.append(li);
  };
  const bold = (txt) => {
    const s = document.createElement('strong');
    s.textContent = txt;
    return s;
  };
  const kept = format === 'export-project';
  addItem(bold(kept ? t('Slice the project again') : t('Turn slicer supports OFF')),
    ...(kept ? [` — ${t('Slicer supports are off for this object. The others keep their settings.')}`] : []),
    ...(hasPad ? [` ${t('Turn auto-brim off too.')}`] : []));

  const layerReliant = format !== 'export-fins' || !el('layerh-fld')?.hidden;
  // Export all gives a list, one per plate: name every height a file was made for
  const heights = (v) => [...new Set([].concat(v).map(Number).filter((n) => n > 0))];
  const lhs = heights(lh), fls = heights(fl);
  if (layerReliant && Number(noz) > 0 && lhs.length) {
    const parts = [`${fmtMm(noz)} mm ${t('nozzle')}`, `${lhs.map(fmtMm).join(' / ')} mm ${t('layers')}`];
    if (fls.some((v) => Math.abs(v - 0.2) > 1e-6)) {
      parts.push(`${fls.map(fmtMm).join(' / ')} mm ${t('first layer')}`);
    }
    addItem(bold(t('Match profile:')), ` ${parts.join(' · ')}`);
  }

  // whole sentences, so a translation can order them its own way
  if (format === 'export-3mf' || format === 'all') {
    addItem(bold(t('Keep objects together')),
      ` — ${t('Don’t use Auto-Arrange. “No config, geometry only” and, in Bambu Studio, “G-code path conflict” messages are expected.')}`);
  }

  if (kept) {
    addItem(bold(t('Keep objects together')), ` — ${t('Don’t use Auto-Arrange: it moves the supports away from the part.')}`);
  }

  if (materialParts) {
    addItem(bold(t('Assign filaments')),
      ` — ${t('Give each named support part (bodies, tines, interfaces) its filament in the slicer’s object list.')}`);
  }

  if (touching && format !== 'export-stl' && format !== 'export-fins') {
    addItem(bold(t('Change the interface filament')),
      ` — ${t('Interface gap is None, so the interface part touches the model. In the model’s own material it will fuse.')}`);
  }

  box.hidden = false;
}

async function runExport(fn) {
  if (exporting) return;
  exporting = true;
  hideHandoff();
  el('export-error').hidden = true;
  el('export-warning').hidden = true;
  exportWarnings = [];
  materialExport = false;
  el('export-progress').hidden = true;
  btn.disabled = true;
  setOpen(false);
  try {
    await fn();
    el('export-warning').textContent = exportWarnings.join(' ');
    el('export-warning').hidden = !exportWarnings.length;
  }
  catch (error) {
    const message = materialExport
      ? `${t('Could not export support material parts. No file was written.')} ${t('Turn off Separate tine material and retry. If Interface material is Tines only, choose Off as well.')}`
      : t('Could not export. No file was written.');
    el('export-error').textContent = `${message} ${error.message}`;
    el('export-error').hidden = false;
    setOpen(true);
  } finally {
    exporting = false;
    btn.disabled = false;
    el('export-progress').hidden = true;
    if (!menu.hidden) setOpen(true);
  }
}
for (const [id, write] of Object.entries(FORMATS)) {
  el(id).addEventListener('click', () => runExport(async () => {
    let gs;
    if (id !== 'export-3mf' || currentPlate().models.length === 1) {
      const g = buildExportGeometry();
      gs = g ? [id === 'export-3mf' ? placed(g, liveXY()) : g] : null;
    } else {
      const plate = currentPlate();
      gs = await whileWaiting(async () => {
        const settled = await parkedSettled();
        if (currentPlate() !== plate) return plateReady(plate) ? plateGeometry(plate) : null;
        return settled ? plateGeometry() : locked(plateGeometryLive);
      });
    }
    if (!gs?.length) return;
    // an STL has no parts to give the interface a filament of its own
    if (id !== 'export-3mf' && gs.some((g) => g.touching)) {
      exportWarnings.push(t('Interface gap is None, but an STL can’t keep the interface as its own part. Printed in one material with the model, these supports will fuse to it. Export 3MF, or set Interface gap to Same as Support gap.'));
    }
    const [blob, filename] = await write(gs);
    download(blob, filename);
    const first = gs[0];
    showHandoff({
      title: t('Exported {name} — Next in your slicer', { name: filename }),
      format: id,
      nozzle: first.nozzle,
      layerHeight: first.layerHeight,
      firstLayer: first.firstLayer,
      hasPad: gs.some((g) => g.hasPad),
      materialParts: materialExport,
      touching: gs.some((g) => g.touching),
    });
  }));
}

let waiting = false;     // an export is waiting on parked builds: a second click waits too
/** Run `fn` (an export waiting on parked builds) with the spinner up, once. */
export async function whileWaiting(fn) {
  if (waiting) return null;
  waiting = true;
  const spin = setTimeout(() => el('spinner').classList.add('show'), 300);
  try {
    return await fn();
  } finally {
    clearTimeout(spin);
    if (!buildPending()) el('spinner').classList.remove('show');
    waiting = false;
  }
}
el('export-arrange').addEventListener('click', () => {
  setOpen(false);
  arrange();
});
el('export-project').addEventListener('click', () => runExport(async () => {
  const g = buildExportGeometry(), { userData } = part.geometry, offset = { ...lastResult.offset };
  const parts = await supportParts(g);
  const { blob, joined, apart } = await keepProject(userData.project.bytes, {
    index: userData.project.index, offset, centre: userData.centre,
    parts: parts ?? [], negatives: (userData.slicer?.extras ?? []).filter((e) => e.kind === 'negative').map((e) => e.positions),
  });
  if (joined === 'all') exportWarnings.push(t('This project prints by object, so the supports are part of the model and their tines fuse to it.'));
  if (apart) exportWarnings.push(t('A negative part of this object reaches some supports, so the slicer may refuse them. Slice the project and check them before printing.'));
  const filename = g.name('fins-project', '.3mf');
  download(blob, filename);
  showHandoff({ title: t('Exported {name} — Next in your slicer', { name: filename }), format: 'export-project',
    nozzle: g.nozzle, layerHeight: g.layerHeight, firstLayer: g.firstLayer, hasPad: g.hasPad, materialParts: materialExport, touching: g.touching });
}));

// Every plate, one 3MF each (ui/plates.js); shown only with more than one plate.
el('export-all').addEventListener('click', () => runExport(async () => {
  exportedPlates = 0;
  handoffMaterial = exportedPad = exportedTouching = false;
  exportedHeights = [];
  await exportAll();
  if (exportedPlates > 0) {
    showHandoff({
      title: t('Exported all plates — Next in your slicer'),
      format: 'all',
      nozzle,
      layerHeight: exportedHeights.map((g) => g.layerHeight),
      firstLayer: exportedHeights.map((g) => g.firstLayer),
      hasPad: exportedPad,
      materialParts: handoffMaterial,
      touching: exportedTouching,
    });
  }
}));

/** `gs` (plateGeometry) as a 3MF, [blob, name], for Export all plates; null when
 *  there is nothing to write. A promise: the file is deflated. */
export const plate3MF = async (gs) => {
  if (!gs.length) return null;
  const res = await FORMATS['export-3mf'](gs);
  if (res) {
    exportedPlates++;
    exportedHeights.push({ layerHeight: gs[0].layerHeight, firstLayer: gs[0].firstLayer });
    exportedPad ||= gs.some((g) => g.hasPad);
    exportedTouching ||= gs.some((g) => g.touching);
    if (materialExport) handoffMaterial = true;
  }
  return res;
};

/** The plate being edited the old way (plateGeometryLive), for Export all plates
 *  when one's parked builds are not current (it holds the plates still). */
export const plate3MFLive = async () => plate3MF(await plateGeometryLive());

el('handoff-close')?.addEventListener('click', hideHandoff);
document.addEventListener('partchange', hideHandoff);

// click-away / Esc close it, the usual menu contract
document.addEventListener('pointerdown', (e) => {
  if (!menu.hidden && !e.target.closest('.menu-wrap')) setOpen(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!menu.hidden) { setOpen(false); btn.focus(); return; }
  const box = el('export-handoff');
  if (box && !box.hidden) hideHandoff();
});
