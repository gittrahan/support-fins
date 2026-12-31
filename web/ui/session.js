/**
 * SESSION (#214): the supports a user placed by hand, saved inside the 3MF the
 * site exports and restored when that file is opened again -- so a part drawn
 * over yesterday doesn't have to be drawn again.
 *
 * Not the support MESH: the drawn walls themselves (two points each, a sway brace
 * one point), the fin mode and the settings. On the way back in they are real drawn
 * walls again -- selectable, removable, undoable, re-swept when the part turns --
 * and Auto's fins rebuild from the same settings in the same pose, so nothing is
 * doubled and there is nothing to clear. The fins the user removed from them go
 * too: a removal is keyed by the fin's print-space line (ui/finkeys.js finKey), and
 * the part comes back to the same place in print space.
 *
 * Points are stored relative to the centre of the part's bounding box in print
 * space. The reloaded part is the exported part already in that pose, centred on
 * that same box by setPart (whatever bed shift the 3MF items carry), with the
 * rotation reset -- so a stored point IS its new local point.
 */
import { poseChosen } from './posechoice.js';
import * as THREE from 'three';
import { el } from './dom.js';
import { part, topology, rotM3, lastResult } from './part.js';
import { drawnWalls } from './walls.js';
import { finMode, finsVisible } from './settings.js';
import { removedSigs } from './remove.js';
import { bareMarks } from './leavebare.js';
import { keepAreas } from './keepout.js';
import { sessionForm, restoreState, resetHistory, VIEWER_IDS } from './history.js';
import { gapChoice } from '../gap.js';
import { withTallRibs } from './oldform.js';

const SIZE_TOL = 0.05;   // mm: the part read back must be the part saved (float32 round trip)

function boxOf(tris) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of tris) for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; }
  return { centre: lo.map((v, k) => (v + hi[k]) / 2), size: lo.map((v, k) => hi[k] - v) };
}
const round = (v) => Math.round(v * 1e5) / 1e5;

/** The model on screen, as sessionOf reads one. */
const liveModel = () => (part && lastResult ? {
  rot: rotM3.elements, offset: lastResult.offset, finMode, finsVisible, form: sessionForm(),
  walls: drawnWalls, removed: removedSigs, bare: bareMarks, keep: keepAreas,
} : null);

/** The session for an export: `partTris` is the part in print space, as written;
 *  `model` the one written, by default the one on screen (ui/export.js passes a
 *  parked one's: { rot, offset, finMode, finsVisible, form, walls, removed, bare, keep }). */
export function sessionOf(partTris, model = liveModel()) {
  if (!model) return null;
  const { centre, size } = boxOf(partTris);
  // local -> print space exactly as the export maps the part (ui/export.js)
  const r = model.rot, o = model.offset;
  const at = (v) => [
    round(r[0] * v.x + r[3] * v.y + r[6] * v.z + o.x - centre[0]),
    round(r[1] * v.x + r[4] * v.y + r[7] * v.z + o.y - centre[1]),
    round(r[2] * v.x + r[5] * v.y + r[8] * v.z + o.z - centre[2]),
  ];
  // a direction turns with the part but doesn't move with it
  const dir = (n) => [0, 1, 2].map((k) => round(r[k] * n[0] + r[k + 3] * n[1] + r[k + 6] * n[2]));
  return {
    v: 1,
    part: { size: size.map(round) },
    finMode: model.finMode, finsVisible: model.finsVisible,
    form: model.form,
    walls: model.walls.map((d) => d.kind === 'sway' ? { kind: 'sway', a: at(d.a), ...(d.capped ? { capped: true } : {}), ...(d.anchor ? { anchor: true } : {}) }
                                    : d.kind === 'gusset' ? { kind: 'gusset', a: at(d.a), b: at(d.b), n: dir(d.n) }
                                    : { a: at(d.a), b: at(d.b), ...(d.m ? { m: at(d.m) } : {}), ...(d.under ? { under: true } : {}) }),
    removed: [...model.removed],
    // Leave bare's marks (ui/leavebare.js): points on the part, as a wall's ends are
    ...bareOf(model.bare ?? [], at),
    // Keep out's areas (ui/keepout.js): their corners; up is the plate's, as exported
    ...(model.keep?.length ? { keep: model.keep.map((a) => a.corners.map((p) => at({ x: p[0], y: p[1], z: p[2] }))) } : {}),
  };
}

/** `bare` (points) and `blockers` (painted blockers' marks, fins/blockers.js, two
 *  points and an area: a key of their own, so an older page still reads the rest). */
function bareOf(marks, at) {
  const xyz = (p, i = 0) => at({ x: p[i], y: p[i + 1], z: p[i + 2] });
  const bare = marks.filter((p) => p.length === 3).map((p) => xyz(p));
  const blockers = marks.filter((p) => p.length === 7).map((p) => [...xyz(p), ...xyz(p, 3), p[6]]);
  return { ...(bare.length ? { bare } : {}), ...(blockers.length ? { blockers } : {}) };
}

/** Which of a 3MF's objects is the part a session was saved with: the export names
 *  the supports "<name> supports", so the one object that isn't. Null if unclear. */
export function partObjectOf(objects) {
  const parts = objects.filter((o) => !/ supports$/.test(o.name));
  return parts.length === 1 ? parts[0] : null;
}

/** The face of the (local) part nearest `p`: a sway brace stands on a face, and the
 *  writer drops degenerate triangles, so the saved index wouldn't survive. */
function nearestFace(p) {
  const tri = new THREE.Triangle(), q = new THREE.Vector3();
  const { pos, nFaces } = topology;
  let best = -1, bestD = Infinity;
  for (let f = 0; f < nFaces; f++) {
    const o = f * 9;
    tri.set(tri.a.set(pos[o], pos[o + 1], pos[o + 2]), tri.b.set(pos[o + 3], pos[o + 4], pos[o + 5]),
            tri.c.set(pos[o + 6], pos[o + 7], pos[o + 8]));
    const d = tri.closestPointToPoint(p, q).distanceToSquared(p);
    if (d < bestD) { bestD = d; best = f; }
  }
  return best;
}

const point = (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
/** A setting a field can take: a checkbox's boolean, a menu's option, a number. */
function settable(id, v) {
  const f = document.getElementById(id);
  if (!f) return false;
  if (f.type === 'checkbox') return typeof v === 'boolean';
  if (typeof v !== 'string') return false;
  if (f.tagName === 'SELECT') return [...f.options].some((o) => o.value === v);
  if (f.type === 'number' || f.type === 'range') return v.trim() !== '' && Number.isFinite(Number(v));
  return true;
}
/** Is `s` whole? Checked before anything is applied, so a hand-edited file can't
 *  leave the page half restored. (The settings are not part of it: see formOf.) */
function readable(s) {
  if (s.finMode !== undefined && ![...el('fin-mode').options].some((o) => o.value === s.finMode)) return false;
  if (s.finsVisible !== undefined && typeof s.finsVisible !== 'boolean') return false;
  if (s.removed !== undefined && !(Array.isArray(s.removed) && s.removed.every((x) => typeof x === 'string'))) return false;
  if (s.bare !== undefined && !(Array.isArray(s.bare) && s.bare.every(point))) return false;
  if (s.blockers !== undefined && !(Array.isArray(s.blockers) && s.blockers.every((a) => Array.isArray(a) && a.length === 7 && a.every(Number.isFinite)))) return false;
  if (s.keep !== undefined && !(Array.isArray(s.keep) && s.keep.every((c) => Array.isArray(c) && c.length === 4 && c.every(point)))) return false;
  return Array.isArray(s.walls ?? []) && (s.walls ?? []).every((w) =>
    w && point(w.a) && (w.kind === 'sway' || (w.kind === 'gusset' && point(w.b) && point(w.n)) || (w.kind === undefined && point(w.b) && (w.m === undefined || point(w.m)))));
}

/** A form saved while Support gap was in mm, with the choice it is now (../gap.js). */
function withGap(form) {
  if (form.gap === undefined) return form;
  const h = Number(form['layer-height'] ?? el('layer-height').value);
  return { ...form, gap: gapChoice(form.gap, h) };
}

/** The saved settings each field can take. One it can't -- a number field left
 *  blank, a menu option a later version renamed -- keeps the field as it is rather
 *  than costing the user the walls they drew. */
const formOf = (form) => (form && typeof form === 'object'
  // a session saved before Wall lines was built at 2, not at what the page has now,
  // and before Long walls, tall-wall ribs, Curved walls and Bridge counterbores without them (the nozzle and the viewer's
  // settings stay as this browser has them, even from a file saved before they were left out)
    ? { 'side-clearance': '0.35', 'bottom-gap': '0.2', 'bottom-anchors': false,
      'iface-gap': 'same', 'separate-tines': false, 'material-format': 'components', 'rounded-feet': false, 'wall-lines': '2', 'long-walls': false, 'auto-gussets': false, 'tall-ribs': false, 'wavy-fins': false, 'curved-walls': false, 'separate-walls': false, 'step-bores': false,
      'sway-cross-height': '50', 'tall-ribs-mm': '100', anchor: false, ...Object.fromEntries(Object.entries(withTallRibs(withGap(form)))
    .filter(([id, v]) => !VIEWER_IDS.has(id) && settable(id, v))) }
  : {});

/**
 * Restore `s` onto the part setPart just loaded: { n } supports restored, or
 * { why: 'changed' } when the part read back isn't the one the session was saved
 * with (re-saved and edited in a slicer, say), { why: 'unreadable' } when the
 * session itself is malformed -- either way it then loads as a plain part. `beside`:
 * the part was added to a plate of models (ui/models.js), whose fin settings it takes
 * rather than bring its own -- they are the plate's.
 */
export function restoreSession(s, beside = false) {
  if (!part || !topology || !s) return { why: 'unreadable' };
  if (!readable(s)) return { why: 'unreadable' };
  const bb = part.geometry.boundingBox;
  const size = [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z];
  if (!point(s.part?.size) || size.some((v, k) => Math.abs(v - s.part.size[k]) > SIZE_TOL)) return { why: 'changed' };
  const vec = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  const walls = [];
  for (const w of s.walls ?? []) {
    if (w.kind === 'sway') {
      const a = vec(w.a);
      // a brace saved before the clicked-height cap ran up the whole face: it still does
      walls.push({ kind: 'sway', face: nearestFace(a), a, capped: w.capped === true, ...(w.anchor === true ? { anchor: true } : {}),
                   ok: false, info: null });
    } else if (w.kind === 'gusset') {
      // its side by the saved normal: nearestFace(a) can pick the arm's underside, as
      // near a point on the side's top edge (the part comes back unturned, so print
      // space is the part's own)
      walls.push({ kind: 'gusset', n: [...w.n], a: vec(w.a), b: vec(w.b), ok: false, info: null });
    } else walls.push({ a: vec(w.a), b: vec(w.b), ...(w.m ? { m: vec(w.m) } : {}), ...(w.under === true ? { under: true } : {}), ok: false, info: null });
  }
  restoreState({
    quat: [0, 0, 0, 1], walls, load: null, removedSigs: s.removed ?? [], bareMarks: [...(s.bare ?? []), ...(s.blockers ?? [])],
    keepAreas: (s.keep ?? []).map((corners) => ({ corners, up: [0, 0, 1] })),
    finMode: beside ? finMode : s.finMode ?? finMode,
    finsVisible: beside ? finsVisible : s.finsVisible ?? true, drawAugment: false,
    form: beside ? {} : formOf(s.form),
  });
  poseChosen(part);
  resetHistory();          // a fresh part: undo starts here, not at the plain load
  return { n: walls.length };
}
