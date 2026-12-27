/**
 * "3MF (Keep project)": the fins put into the slicer project the part came from
 * (Bambu Studio, OrcaSlicer, a MakerWorld download), so its plates, colours and
 * profiles stay. Pure: bytes in, bytes out. The writing is the command line's
 * --preserve-project (projectwrite.js); this decides whether the page can use it
 * for the object the user picked, and gives it the fins on screen.
 */
import { zipDeflate } from '../zip.js';
import { ProjectZip } from './projectzip.js';
import { children, metadata } from './projectxml.js';
import {
  checkItem, CONFIG, filament, inverse, MARKER, matrix, printsByObject, ProjectEdit, readProject, ROOT, SETTINGS, SUPPORTS,
} from './projectwrite.js';
import { negativesReach, PLATE_Z } from './write.js';
import { strandProject } from './projectstranded.js';

/**
 * Can the object at build position `index` (readThreeMF's buildIndex) of this file
 * take fins in place? null when the file is no slicer project; else { why }, null
 * when it can or: 'several' (no index: objects merged into one part), 'finned' (it has our fins already), 'copies' (one object placed
 * several times), 'hidden' (set not to print), 'cutters' (prints by object, where the fins join the model and its
 * negative parts would cut them), 'other' (a layout this can't edit).
 */
export async function projectTarget(bytes, index) {
  let zip;
  try { zip = new ProjectZip(bytes); } catch { return null; }
  if (![ROOT, CONFIG, SETTINGS].every((n) => zip.entries.has(n))) return null;
  if (zip.entries.has(MARKER) || zip.entries.has(SUPPORTS)) return { why: 'finned' };
  if (index == null) return { why: 'several' };
  try {
    const project = await readProject(zip), o = project.items[index];
    if (project.occurrences.get(o.id) > 1) return { why: 'copies' };
    checkItem(project, o);
    if (!o.printable) return { why: 'hidden' };
    inverse(matrix(o.item.attrs.transform));
    new ProjectEdit(zip, project);              // ids and namespaces it can add to
    const cutters = children(o.config, 'part').some((p) => p.attrs.subtype === 'negative_part');
    return { why: cutters && printsByObject(project, o) ? 'cutters' : null };
  } catch { return { why: 'other' }; }
}

/** Does the object float over the plate in its file, or sink into it? The page seats it
 *  by its lowest point, so its fins and pad would be for a plate at another height. */
export const offPlate = (offset, centre) => Math.abs(centre[2] - offset.z) > PLATE_Z;

/** The project's own filament slot for the object, or its first part's. */
function slotOf(project, o) {
  try { return filament(project.settings, o.config); } catch { /* several, or none named */ }
  return children(o.config, 'part').map((p) => +metadata(p).extruder).find((n) => n > 0) ?? 1;
}

/**
 * The project with fins for the object at build position `index`, the slicer's own
 * supports off for that object alone.
 *
 * `parts`: the fins, [{ triangles, role?, vertexIds? }], in print space, which is the
 * file's own frame less `centre` plus `offset` (the part must be as the file has it:
 * not turned, not resized). `negatives`: the object's negative parts, flat in the
 * file's frame.
 * @returns { blob, joined, apart }: `joined` 'all' (the plate prints by object) or
 *   'some' when fins are a part of the model, so their tines fuse to it; `apart` when
 *   fins no slicer takes as an object of their own had to stay one
 */
export async function keepProject(bytes, { index, parts, offset, centre = [0, 0, 0], negatives = [] }) {
  const zip = new ProjectZip(bytes), project = await readProject(zip), edit = new ProjectEdit(zip, project);
  const item = project.items[index];
  checkItem(project, item);
  const p = { ...item, transform: matrix(item.item.attrs.transform), slot: slotOf(project, item) };
  const d = [centre[0] - offset.x, centre[1] - offset.y, centre[2] - offset.z];
  const world = parts.filter((m) => m.triangles.length).map((m) => ({ ...m, filament: p.slot,
    triangles: m.triangles.map((q) => [q[0] + d[0], q[1] + d[1], q[2] + d[2]]) }));
  if (!world.length) throw new Error('no fins to add');
  const byObject = printsByObject(project, p), own = edit.begin();
  // the user can give each named part its own filament in the slicer
  const options = { pinFeatures: false };
  let joined = null, apart = false;
  if (byObject) {
    if (negatives.length && negativesReach(negatives.map((n) => ({ kind: 'negative', tris: triples(n) })), world.flatMap((m) => m.triangles))) {
      throw new Error('a negative part of this object would cut the fins');
    }
    edit.joinPart(own, p, world, { ...options, onPart: true });
    joined = 'all';
  } else {
    const split = await strandProject(world, { z: -d[2] }, () => negatives);
    if (split.own.length) edit.standAlone(own, p, split.own, options);
    if (split.onPart.length) { edit.joinPart(own, p, split.onPart, { ...options, onPart: true }); joined = 'some'; }
    apart = !!split.refused;
  }
  edit.nativeSupportsOff(own, p);
  edit.commit(own, p);
  const changes = await edit.changes({ version: 1, needsReslice: true, objects: [{ number: p.number, id: p.id, name: p.name, plate: p.plate }] });
  return { blob: await zip.patch(changes, zipDeflate), joined, apart };
}

const triples = (flat) => Array.from({ length: flat.length / 3 }, (_, i) => [flat[3 * i], flat[3 * i + 1], flat[3 * i + 2]]);
