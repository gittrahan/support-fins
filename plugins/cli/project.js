// Bambu project augmentation. Original ZIP mesh members remain untouched. For
// sequential negative-bearing objects, derived painted bodies replace active
// references so cutters cannot remove the fins attached to the same object.
import { computeFins, optionsFromDialog } from '../shared/engine/fins_entry.js';
import { meshXML } from '../../web/threemf.js';
import { ProjectZip } from './project-zip.js';
import { ProjectReport, formatProjectReport } from './project-report.js';
import { projectNozzle } from './project-nozzle.js';
import { projectPrintability } from './project-printability.js';
import { supportDiagnosticLine } from '../shared/engine/report.js';
import { negativeComponents, projectPositions, projectModel } from './project-analysis.js';
import { printSpaceParts, startsAboveBed, strandProject } from './project-stranded.js';
import { turningSettings, projectBridgeAngle } from './project-turning-settings.js';
import { turnProjectFins, plateFinCache, turningBounds, turningBoundsOverlap, validateTurningNeighbor } from './project-turning.js';
import { bakeProjectObject } from './project-bake-input.js';
import { sequentialEdits } from './project-sequential.js';
import { runtimeIdentity } from './project-cache.js';
import { projectMaterialSlots, projectMaterialParts, validateProjectMaterialParts, projectMaterialWarnings } from './project-materials.js';
import { xmlTree, child, children, metadata, meta, escapeXML as esc, insert, editXML } from './project-xml.js';

const ROOT = '3D/3dmodel.model', CONFIG = 'Metadata/model_settings.config';
const SETTINGS = 'Metadata/project_settings.config', MARKER = 'Metadata/support_fins_project.json';
const CUTS = 'Metadata/cut_information.xml';
const SUPPORTS = '3D/SupportFins/supports.model';
const CORE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const PROD = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
const REL = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel';
const enc = new TextEncoder();
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const enabled = (v) => v === true || v === 1 || v === '1' || v === 'true';
const positive = (v) => typeof v !== 'boolean' && v != null && String(v).trim() !== '' && Number.isFinite(+v) && +v > 0;

function matrix(text) {
  const m = text ? text.trim().split(/\s+/).map(Number) : identity;
  if (m.length !== 12 || m.some((v) => !Number.isFinite(v))) throw new Error('invalid build transform');
  return m;
}

// Row-vector inverse: convert the engine's world-mm supports into the original
// build object's local frame. Its existing build transform is left untouched.
function inverse(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new Error('singular build transform');
  return [(e * i - f * h), (c * h - b * i), (b * f - c * e),
    (f * g - d * i), (a * i - c * g), (c * d - a * f),
    (d * h - e * g), (b * g - a * h), (a * e - b * d)].map((v) => v / det);
}

function supportMesh({ triangles, vertexIds }, m) {
  const inv = inverse(m), ids = vertexIds && Array.from(vertexIds);
  const points = triangles.map(([px, py, pz]) => {
    const x = px - m[9], y = py - m[10], z = pz - m[11];
    return [x * inv[0] + y * inv[3] + z * inv[6],
      x * inv[1] + y * inv[4] + z * inv[7], x * inv[2] + y * inv[5] + z * inv[8]];
  });
  // A mirrored parent must also mirror the local winding to stay outward in world space.
  const determinant = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6])
    + m[2] * (m[3] * m[7] - m[4] * m[6]);
  if (determinant < 0) for (let j = 0; j < points.length; j += 3) {
    [points[j + 1], points[j + 2]] = [points[j + 2], points[j + 1]];
    if (ids) [ids[j + 1], ids[j + 2]] = [ids[j + 2], ids[j + 1]];
  }
  return meshXML(points, null, null, ids ? { precise: true, vertexIds: ids } : undefined);
}

function pick(items, selectors) {
  if (!selectors.length) return items.filter((o) => o.printable);
  const chosen = new Set();
  for (const s of selectors) {
    const matches = /^\d+$/.test(s) ? items.filter((o) => o.number === +s) : items.filter((o) => o.name === s);
    if (matches.length !== 1) throw new Error(`object ${JSON.stringify(s)} is ${matches.length ? 'ambiguous' : 'missing'}; use --list-objects`);
    if (!matches[0].printable) throw new Error(`object ${s} is not printable`);
    chosen.add(matches[0]);
  }
  return items.filter((o) => chosen.has(o));
}

function regularHeight(settings, config, explicit, variable) {
  if (explicit !== undefined) return explicit;
  if (variable) throw new Error('variable layer heights need an explicit --layer-height for fin generation');
  const own = metadata(config);
  const base = own.layer_height ?? settings.layer_height;
  const heights = children(config, 'part').filter((p) => p.attrs.subtype === 'normal_part' || !p.attrs.subtype)
    .map((p) => metadata(p).layer_height ?? base);
  if (!heights.length) heights.push(base);
  if (heights.some((h) => !positive(h)) || new Set(heights.map(Number)).size !== 1) {
    throw new Error('missing or conflicting regular layer heights; supply --layer-height');
  }
  return +heights[0];
}

function filament(settings, config, explicit) {
  const count = Array.isArray(settings.filament_colour) ? settings.filament_colour.length : 0;
  const own = metadata(config);
  let n = explicit;
  if (n == null) {
    // Zero means inherited. Prefer the object's base, not a painted triangle.
    n = +own.extruder > 0 ? +own.extruder : null;
    if (n == null) {
      const slots = children(config, 'part').filter((p) => p.attrs.subtype === 'normal_part' || !p.attrs.subtype)
        .map((p) => +metadata(p).extruder).filter((v) => v > 0);
      const unique = [...new Set(slots)];
      if (unique.length === 1) n = unique[0];
      else if (unique.length === 0 && count === 1) n = 1;
    }
  }
  if (!Number.isInteger(n) || n < 1 || n > count) throw new Error(`cannot resolve an existing filament slot (1..${count}); supply --fin-extruder`);
  return n;
}

function setMetadata(node, key, value, edits, appended) {
  const existing = children(node, 'metadata').filter((m) => m.attrs.key === key);
  if (existing.length > 1) throw new Error(`duplicate ${key} setting`);
  if (existing.length) edits.push([existing[0].start, existing[0].end, meta(key, value)]);
  else appended.push(meta(key, value));
}

export async function finProject(input, args, io) {
  const report = new ProjectReport(args.check);
  try {
    const result = await processProject(input, args, io, report);
    if (args.listObjects || args.listPlates) return result;
    const data = report.data();
    return { ...result, ...data, report: `${result.report}\n${formatProjectReport(data)}` };
  } catch (e) {
    if (!args.listObjects && !args.listPlates) e.projectReport = report.data();
    throw e;
  }
}

async function processProject(input, args, io, report) {
  if (!/\.3mf$/i.test(input)) throw new Error('--preserve-project reads a Bambu Studio/MakerWorld .3mf');
  const output = args.output ?? input.replace(/\.3mf$/i, '-fins-project.3mf');
  if (!/\.3mf$/i.test(output)) throw new Error('--preserve-project writes a .3mf');
  const listing = args.listObjects || args.listPlates;
  if (!listing && !args.check) {
    if (!io.checkProjectOutput || !io.writeProject) throw new Error('project output requires an atomic file-system writer');
    // In a batch, this output may alias a different input (including by hard link).
    // --overwrite authorizes replacing old outputs, never any of the source files.
    for (const source of args.inputs) await io.checkProjectOutput(source, output, args.overwrite);
  }
  const zip = new ProjectZip(await io.read(input));
  if (zip.entries.has(MARKER) || zip.entries.has(SUPPORTS)) throw new Error('this project already has generated fins; use the original project');
  // The layout, not the application name, is what this edits: Bambu Studio and its
  // forks (OrcaSlicer, QIDI Studio, ...) all write these members and plates.
  if (![ROOT, CONFIG, SETTINGS].every((n) => zip.entries.has(n))) {
    throw new Error('--preserve-project needs a Bambu Studio-style project (Bambu Studio, OrcaSlicer, QIDI Studio): '
      + `${[CONFIG, SETTINGS].filter((n) => !zip.entries.has(n)).join(', ') || ROOT} missing`);
  }
  const [rootXML, configXML, settingsText] = await Promise.all([zip.text(ROOT), zip.text(CONFIG), zip.text(SETTINGS)]);
  const root = xmlTree(rootXML), config = xmlTree(configXML);
  if (root.attrs.unit !== 'millimeter') throw new Error('project mode currently requires millimeter units');
  const settings = JSON.parse(settingsText);
  const resources = child(root, 'resources'), build = child(root, 'build');
  if (!resources || !build) throw new Error('missing project resources/build');
  const objects = new Map(children(resources, 'object').map((o) => [o.attrs.id, o]));
  const configs = new Map(children(config, 'object').map((o) => [o.attrs.id, o]));
  if (objects.size !== children(resources, 'object').length || configs.size !== children(config, 'object').length) {
    throw new Error('duplicate project object IDs');
  }
  const plates = children(config, 'plate');
  if (!plates.length) throw new Error('no plates in the project settings; save it from Bambu Studio, OrcaSlicer or QIDI Studio');
  const membership = new Map(), plateCounts = new Map();
  plates.forEach((p, i) => {
    const id = metadata(p).plater_id ?? String(i + 1);
    // An empty or repeated ID only matters where plates are picked or listed by it;
    // plain generation ran on such projects before --plate and still does.
    if (!id.trim() || plateCounts.has(id)) {
      if (listing || args.plates.length) throw new Error(`empty or duplicate plate ID ${JSON.stringify(id)}; save distinct plates in the slicer`);
    } else plateCounts.set(id, { id, objects: 0, printableObjects: 0 });
    for (const instance of children(p, 'model_instance')) {
      const md = metadata(instance), key = `${md.object_id}:${md.instance_id}`;
      if (membership.has(key)) throw new Error('ambiguous plate membership');
      membership.set(key, { plate: id, node: p });
    }
  });
  const occurrences = new Map();
  const items = children(build, 'item').map((item, index) => {
    const id = item.attrs.objectid, instance = occurrences.get(id) ?? 0;
    occurrences.set(id, instance + 1);
    const cfg = configs.get(id), object = objects.get(id);
    return { number: index + 1, id, item, config: cfg, object, instance,
      name: cfg ? metadata(cfg).name || object?.attrs.name || `Object ${index + 1}` : `Object ${index + 1}`,
      printable: item.attrs.printable !== '0' && item.attrs.printable !== 'false',
      plate: membership.get(`${id}:${instance}`)?.plate ?? null };
  });
  for (const item of items) {
    const plate = plateCounts.get(item.plate);
    if (plate) { plate.objects++; if (item.printable) plate.printableObjects++; }
  }
  const requestedPlates = new Set(args.plates);
  for (const id of requestedPlates) {
    const plate = plateCounts.get(id);
    if (!plate) throw new Error(`plate ${JSON.stringify(id)} is missing; use --list-plates`);
    if (!listing && !plate.printableObjects) throw new Error(`plate ${JSON.stringify(id)} has no printable objects; use --list-plates`);
  }
  // Keep original build ordinals: filtering must not change --object numbers or
  // the buildIndex used by the mesh reader. Names resolve inside these plates.
  const inPlates = items.filter((o) => !requestedPlates.size || requestedPlates.has(o.plate));
  if (listing) {
    const summaries = [...plateCounts.values()].filter((p) => !requestedPlates.size || requestedPlates.has(p.id));
    const report = summaries.map((p) => `Plate ${p.id}: ${p.objects} objects, ${p.printableObjects} printable`);
    const result = { input, output: null, plates: summaries };
    if (args.listObjects) {
      result.objects = inPlates.map(({ number, id, name, printable, plate }) => ({ number, id, name, printable, plate }));
      report.push(...inPlates.map((o) =>
        `${o.number}: ${o.name} (resource ${o.id}, plate ${o.plate ?? '?'}, ${o.printable ? 'printable' : 'not printable'})`));
    }
    return { ...result, report: report.join('\n') };
  }
  const selected = pick(inPlates, args.objects);
  report.select(selected);
  if (!selected.length) throw new Error('no printable objects selected');
  const warn = (s) => io.err(`support-fins: ${input}: ${s}`);
  // Objects named with --object must all work; in the every-object default a model
  // this mode can't handle is left as it was, with a warning, so the rest get fins.
  const skipOrThrow = (o, e) => {
    const message = `object ${o.number} (${o.name}): ${e.message}`;
    Object.assign(report.object(o), { reason: e.message,
      status: args.check ? 'incompatible' : args.objects.length ? 'failed' : 'skipped' });
    if (args.check) return null;
    if (args.objects.length) throw new Error(message);
    warn(`skipped ${message}`);
    return null;
  };
  // Variable layer heights are per object, numbered by object order (1-based), not
  // resource ID: Bambu renumbers resources when it saves and keeps these numbers.
  const variableIDs = new Set();
  for (const name of zip.entries.keys()) {
    if (/layer_heights_profile\.txt$/i.test(name)) {
      for (const m of (await zip.text(name)).matchAll(/^object_id=(\d+)\|/gm)) variableIDs.add(+m[1]);
    } else if (/layer_config_ranges\.xml$/i.test(name)) {
      for (const o of children(xmlTree(await zip.text(name)), 'object')) variableIDs.add(+o.attrs.id);
    }
  }
  const order = new Map(children(resources, 'object').map((o, i) => [o.attrs.id, i + 1]));
  const plans = selected.map((o) => {
    try {
      if (!o.object || !o.config || !o.plate) throw new Error('missing object settings or plate assignment');
      if (occurrences.get(o.id) !== 1) throw new Error('shared build instances are not supported yet; make each instance independent in the slicer');
      if (!child(o.object, 'components') || child(o.object, 'mesh')) throw new Error('expected a Bambu component assembly');
      const negativeCount = negativeComponents(o.object, o.config);
      const transform = matrix(o.item.attrs.transform); inverse(transform);
      const variable = variableIDs.has(order.get(o.id));
      const height = regularHeight(settings, o.config, args.dialog.layerHeight, variable);
      const slot = filament(settings, o.config, args.finExtruder);
      const materialSlots = projectMaterialSlots(settings, args, slot);
      const materialOptions = { supportMaterials: !!materialSlots,
        interfaceMode: args.interfaceExtruder != null ? args.interfaceMode ?? 'flat' : false };
      const { warning: nozzleWarning, ...nozzle } = projectNozzle(settings, args.dialog.nozzle);
      // Bridge counterbores stays off here: a kept project keeps its parts as they
      // are, so nothing would take the steps off and the rings would be left bare
      const options = optionsFromDialog({ ...args.dialog, layerHeight: height, nozzle: nozzle.nozzle, bridgeCounterbores: false }, 'cli');
      const own = metadata(o.config);
      const native = enabled(own.enable_support ?? settings.enable_support)
        || children(o.config, 'part').some((p) => enabled(metadata(p).enable_support));
      // By-object printing finishes one object before the next starts, so the fins
      // can't be their own object there: they become a part of the model. A plate
      // can override the project's print sequence.
      const sequence = metadata(membership.get(`${o.id}:${o.instance}`).node).print_sequence ?? settings.print_sequence;
      const byObject = /object/i.test(String(sequence ?? ''));
      let turning = null, turningWarning = null;
      if (args.turnFins) {
        try {
          if (materialSlots) throw new Error('turning fins do not yet support separate support materials');
          turning = { ...turningSettings(settings, { options, byObject, variable, height, nozzle: nozzle.nozzle }), bridgeAngle: projectBridgeAngle(settings, o.config) }; }
        catch (e) { turningWarning = `${e.message}; normal straight fins will be generated.`; }
      }
      options.diagnostics = projectPrintability(settings, { byObject, variable, resin: options.tineDir === 'vertical' });
      const result = report.object(o);
      Object.assign(result, nozzle);
      if (turningWarning) result.warnings.push(turningWarning);
      if (nozzle.nozzleSource === 'override') result.warnings.push('nozzle override applies to fin generation only; saved printer settings are unchanged');
      if (nozzleWarning) result.warnings.push(nozzleWarning);
      if (native && !args.disableNativeSupports) result.warnings.push('native slicer supports remain enabled; both native supports and fins may print');
      if (byObject) result.warnings.push('prints by object: any generated fins become a part of this model, so their tines weld to it');
      if (args.disableNativeSupports && children(o.config, 'metadata').filter((m) => m.attrs.key === 'enable_support').length > 1) {
        throw new Error('duplicate enable_support setting');
      }
      return { ...o, transform, height, slot, materialSlots, materialOptions, ...nozzle, options, native, byObject, negativeCount, turning, turningWarning,
        bake: byObject && negativeCount > 0 };
    } catch (e) { return skipOrThrow(o, e); }
  }).filter(Boolean);
  if (!plans.length && !args.check) throw new Error('none of the selected objects can take fins in project mode (see the warnings above)');
  if (!args.check && plans.some((p) => p.native) && !args.disableNativeSupports) {
    warn('native slicer supports remain enabled; both native supports and fins may print. Use --disable-native-supports to turn them off on selected objects.');
  }
  if (args.resume && !io.openProjectCache) throw new Error('--resume requires a file-system checkpoint store');
  const cache = args.resume ? await io.openProjectCache({ input, bytes: zip.bytes,
    selection: { objects: selected.map((o) => o.number), explicit: args.objects.length > 0 },
    settings: { dialog: args.dialog, finExtruder: args.finExtruder, disableNativeSupports: args.disableNativeSupports,
      ...(args.turnFins ? { turnFins: true, turnAngle: args.turnAngle } : {}),
      ...(plans.some((p) => p.materialSlots) ? { tineExtruder: args.tineExtruder, interfaceExtruder: args.interfaceExtruder,
        interfaceMode: args.interfaceMode } : {}) },
    cacheDir: args.cacheDir, warn }) : null;
  const rootEdits = [], configEdits = [], supportObjects = [], results = [];
  // Bambu's cut-editing records use first-occurrence object ordinals, not
  // resource IDs or build-item numbers (unselected shared instances can exist).
  const cutOrder = new Map([...new Set(items.map((o) => o.id))].map((id, i) => [id, String(i + 1)]));
  const cutXML = plans.some((p) => p.bake) && zip.entries.has(CUTS) ? await zip.text(CUTS) : null;
  const cutRecords = cutXML === null ? [] : children(xmlTree(cutXML), 'object'), cutEdits = [];
  const newResources = [], newItems = [], plateInstances = new Map(), derived = new Map(), conversions = [];
  let buildIdentity;
  const identityForBake = () => buildIdentity ??= runtimeIdentity();
  let nextIdentify = 1 + Math.max(0, ...plates.flatMap((p) => children(p, 'model_instance'))
    .map((i) => +metadata(i).identify_id).filter(Number.isFinite));
  let nextID = Math.max(0, ...[...objects.keys(), ...children(config, 'object')
    .flatMap((o) => children(o, 'part').map((p) => p.attrs.id))].map((id) => {
      if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(+id)) throw new Error('invalid resource ID');
      return +id;
    })) + 1;
  const allocate = () => {
    if (!Number.isSafeInteger(nextID)) throw new Error('project resource IDs are exhausted');
    return String(nextID++);
  };
  let prefix = Object.entries(root.attrs).find(([k, v]) => k.startsWith('xmlns:') && v === PROD)?.[0].slice(6);
  if (!prefix) {
    if (root.attrs['xmlns:p']) throw new Error('unsupported production namespace');
    prefix = 'p';
    rootEdits.push([root.open - 1, root.open - 1, ` xmlns:p="${PROD}"`]);
  }
  const rootBytes = enc.encode(rootXML), configBytes = enc.encode(configXML);
  const neighbors = plateFinCache();
  // Stable plate groups bound neighbor storage and avoid recomputation when
  // build-item ordinals interleave plates. Report identities stay unchanged.
  const work = args.turnFins ? [...new Set(plans.map(p=>p.plate))].flatMap(id=>plans.filter(p=>p.plate===id)) : plans;
  const acceptedTurns = new Map(); // compact world bounds, never analysis meshes
  // Load only this object's dependency tree. Discard the inflated meshes and
  // parsed geometry before the next object, instead of retaining an entire plate.
  for (const p of work) {
    if (!args.check) warn(`object ${p.number}/${items.length}, plate ${p.plate}: ${p.name}; layer ${p.height} mm, filament ${p.slot}, nozzle ${p.nozzle} mm (${p.nozzleSource})`);
    let generated = await cache?.load(p.number);
    if (generated && (p.bake && generated.triangles.length && !generated.baked || !p.bake && generated.baked)) {
      warn(`object ${p.number}: incomplete conversion checkpoint; recomputing`);
      generated = null;
    }
    if (generated && p.turning && (!Number.isInteger(generated.stats?.turnedFins)
      || !Number.isInteger(generated.stats?.turningSkipped) || !Array.isArray(generated.stats?.turningReasons)
      || !Array.isArray(generated.stats?.turningDetails)
      || generated.stats.turningDetails.length !== generated.stats.turnedFins
      || generated.stats.turningDetails.some((d) => !['min', 'max'].every((k) => d.bounds?.[k]?.length === 3 && d.bounds[k].every(Number.isFinite))))) {
      warn(`object ${p.number}: incomplete turning checkpoint; recomputing`);
      generated = null;
    }
    if (generated && (p.materialSlots || generated.materialParts)) {
      try {
        if (!p.materialSlots) throw new Error('unexpected support materials');
        validateProjectMaterialParts(generated.materialParts, p.materialSlots, generated.triangles.length > 0);
      } catch (e) {
        warn(`object ${p.number}: ${e.message}; recomputing`);
        generated = null;
      }
    }
    const reused = !!generated;
    try {
      if (!generated) {
        let positions, baked;
        if (p.bake) {
          const conversion = await bakeProjectObject(zip.bytes, { buildIndex: p.number - 1, identity: identityForBake });
          ({ analysisPositions: positions, ...baked } = conversion);
        } else positions = await projectPositions(zip, rootBytes, configBytes, p);
        if (args.check) {
          if (p.turning) report.object(p).warnings.push('Turning settings are compatible; roof eligibility, connections and clearance require generation and final slicing.');
          if (baked) {
            // Validate the same replacement serialization and manifest mappings,
            // without generating fins, publishing output or opening checkpoints.
            const edits = sequentialEdits(baked, p, { rootXML, configRoot: config, allocate, exists: (n) => zip.entries.has(n), prefix,
              disableNativeSupports: args.disableNativeSupports });
            editXML(rootXML, edits.root); editXML(configXML, [...edits.config, insert(p.config, edits.partsXML)]);
            report.object(p).warnings.push(...baked.warnings,
              'Compatibility only: cuts are baked only if fins are generated; printer clearance and sequential order still need slicer validation.');
          }
          Object.assign(report.object(p), { status: 'compatible', layerHeight: p.height, filament: p.slot });
          if (p.materialSlots) report.object(p).warnings.push('Support material slots are compatible; material partitioning and slicing require generation.');
          continue;
        }
        if (!p.turning) generated = computeFins(positions, p.options, p.materialOptions);
        if (p.turning) generated = await turnProjectFins({
          positions, options: p.options, dimensions: p.turning, angle: args.turnAngle, gap: p.options.gap,
          validate: async (candidate) => {
            const bounds = turningBounds(candidate);
            if ((acceptedTurns.get(p.plate) ?? []).some((other) => turningBoundsOverlap(bounds, other, p.turning.sideGap))) {
              throw new Error('turn overlaps an earlier turned support envelope');
            }
            // Decode neighbors serially, including unselected objects. A missing
            // plate assignment cannot establish separation from this plate.
            for (const other of items.filter((o) => o.number !== p.number && o.printable && (!o.plate || o.plate === p.plate))) {
              if (!other.object || !other.config) throw new Error('another printable object cannot be inspected');
              const neighbor = await projectPositions(zip, rootBytes, configBytes,
                { ...other, negativeCount: negativeComponents(other.object, other.config) });
              await validateTurningNeighbor(candidate, neighbor, p.turning.sideGap);
              const planned = plans.find((q) => q.number === other.number);
              if (planned) {
                // Future objects may turn too; check their unchanged supports
                // here, then reserve successful turn envelopes in plate order.
                const flat = neighbors.get(p.plate, other.number, neighbor, planned.options);
                try { await validateTurningNeighbor(candidate, flat, p.turning.sideGap); }
                catch (e) { throw new Error(`neighboring generated supports: ${e.message}`); }
              }
            }
          },
        });
        if (p.materialSlots) generated = await projectMaterialParts(generated, p.materialSlots);
        if (baked && generated.triangles.length) generated.baked = baked;
      }
      const { triangles, offset, stats } = generated;
      // Gather this object's edits and commit them only once nothing can throw, so a
      // skipped object leaves the project exactly as it was.
      const appended = [], own = { root: [], config: [], supports: [], resources: [], items: [], instances: [], members: new Map() };
      let replacedParts = new Set();
      let conversionMapping = null;
      let supportID = null;
      const notes = [];
      let refused = null;
      if (triangles.length) {
        const supports = printSpaceParts(generated, p.slot);
        const split = p.byObject ? null : await strandProject(supports, offset, async () => !p.negativeCount ? []
          : (await projectModel(zip, rootBytes, configBytes, p)).extras.filter((e) => e.kind === 'negative').map((e) => e.positions));
        const name = `${p.name} supports`;
        const solids = (materials, onPart = false) => {
          const components = [], parts = [];
          for (const material of materials) {
            const { role, filament } = material;
            const id = allocate(), suffix = role ? ` ${{ body: 'bodies', tine: 'tines', interface: 'top interfaces' }[role]}` : '';
            // The ON_PART suffix keeps joined supports out of the model on reimport.
            const label = onPart ? `${p.name}${suffix} supports on part` : name + suffix;
            own.supports.push(`<object id="${id}" type="model" name="${esc(label)}" p:UUID="${crypto.randomUUID()}">`
              + `${supportMesh(material, p.transform)}</object>`);
            components.push(`<component objectid="${id}" ${prefix}:path="/${SUPPORTS}" ${prefix}:UUID="${crypto.randomUUID()}" transform="${identity.join(' ')}"/>`);
            parts.push(`<part id="${id}" subtype="normal_part">${meta('name', label)}${meta('extruder', filament)}`
              // Saved feature filaments can otherwise override the part's extruder.
              + (role ? ['wall_filament', 'sparse_infill_filament', 'solid_infill_filament']
                .map((key) => meta(key, filament)).join('') : '')
              + `${meta('matrix', '1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1')}</part>`);
          }
          return { component: components.join(''), part: parts.join('') };
        };
        if (p.byObject) {
          const { component, part } = solids(supports);
          warn(`object ${p.number} (${p.name}) prints by object: its fins are a part of it, so their tines weld to it`);
          if (startsAboveBed(offset)) {
            refused = 'floating';
            notes.push('the fins start above the bed, because part of the object under them was not analysed or the object floats, '
              + 'and as a part of the model the slicer may print them in mid-air without a warning. Do not print this plate without checking it in the slicer preview');
          }
          if (generated.baked) {
            const edits = sequentialEdits(generated.baked, p, { rootXML, configRoot: config, allocate,
              exists: (n) => zip.entries.has(n) || derived.has(n), prefix, support: component,
              disableNativeSupports: args.disableNativeSupports });
            own.root.push(...edits.root); own.config.push(...edits.config);
            own.members = edits.members; replacedParts = edits.replacedParts;
            conversionMapping = { number: p.number, fingerprint: generated.baked.fingerprint,
              materialPolicy: generated.baked.materialPolicy, parts: edits.mappings, removed: generated.baked.removed };
            appended.push(edits.partsXML);
          } else own.root.push(insert(child(p.object, 'components'), component));
          appended.push(part);
        } else {
          if (split.own.length) {
            // Their own object, as the site's 3MF does: its own perimeters, so a tine only
            // touches the part. Same build transform and plate, so it opens in register.
            const { component, part } = solids(split.own);
            supportID = allocate();
            own.resources.push(`<object id="${supportID}" ${prefix}:UUID="${crypto.randomUUID()}" type="model">`
              + `<components>${component}</components></object>`);
            own.items.push(`<item objectid="${supportID}" ${prefix}:UUID="${crypto.randomUUID()}"`
              + ` transform="${esc(p.item.attrs.transform ?? identity.join(' '))}" printable="1"/>`);
            own.config.push([p.config.end, p.config.end, `<object id="${supportID}">${meta('name', name)}`
              + `${meta('extruder', p.slot)}${meta('enable_support', '0')}${part}</object>`]);
            own.instances.push(`<model_instance>${meta('object_id', supportID)}${meta('instance_id', '0')}`
              + `${meta('identify_id', nextIdentify++)}</model_instance>`);
          }
          if (split.onPart.length) {
            // " supports on part" (common.js ON_PART): reading this file back leaves them
            // out of the model
            const { component, part } = solids(split.onPart, true);
            own.root.push(insert(child(p.object, 'components'), component));
            appended.push(part);
            notes.push(split.own.length
              ? 'some fins can\'t stand in the supports object (it would have empty layers), so they are a part of the model and their tines weld to it; check them in the slicer preview'
              : 'no fin can stand as a supports object (none reaches the bed), so all are a part of the model and their tines weld to it; check in the slicer preview that each one stands on the model');
          }
          refused = split.refused;
          if (refused) {
            notes.push((refused === 'floating'
              ? 'the fins start above the bed, because part of the object under them was not analysed or the object floats, '
                + 'so none joined the model'
              : 'the supports object has empty layers or starts above the bed, and a negative part reaches those fins, '
                + 'so they could not join the model')
              + '; the slicer may refuse this plate. Do not print it without slicing it first');
          }
        }
      }
      if (args.disableNativeSupports) {
        setMetadata(p.config, 'enable_support', '0', own.config, appended);
        for (const part of children(p.config, 'part')) {
          if (replacedParts.has(part)) continue;
          const set = children(part, 'metadata').filter((m) => m.attrs.key === 'enable_support');
          for (const m of set) own.config.push([m.start, m.end, meta('enable_support', '0')]);
        }
      }
      if (appended.length) own.config.push(insert(p.config, appended.join('')));
      // Detect overlapping edits while this object can still be skipped without
      // affecting earlier completed objects or publishing a partial conversion.
      editXML(rootXML, [...own.root]); editXML(configXML, [...own.config]);
      rootEdits.push(...own.root); configEdits.push(...own.config); supportObjects.push(...own.supports);
      for (const [name, xml] of own.members) derived.set(name, xml);
      if (conversionMapping) {
        conversions.push(conversionMapping);
        // Connector volume indices and editable cut identities no longer refer
        // to the baked bodies. Do not let a stale index designate a fin instead.
        for (const node of cutRecords.filter((n) => n.attrs.id === cutOrder.get(p.id))) {
          cutEdits.push([node.start, node.end, '']);
        }
      }
      newResources.push(...own.resources); newItems.push(...own.items);
      if (own.instances.length) {
        const plate = membership.get(`${p.id}:${p.instance}`).node;
        plateInstances.set(plate, [...(plateInstances.get(plate) ?? []), ...own.instances]);
      }
      results.push({ number: p.number, id: p.id, name: p.name, plate: p.plate, supportObject: supportID,
        nozzle: p.nozzle, nozzleSource: p.nozzleSource,
        layerHeight: p.height, filament: p.slot, triangles: triangles.length / 9, stats, diagnostics: generated.diagnostics });
      report.object(p).status = refused ? 'unprintable' : triangles.length ? 'processed' : 'no_supports';
      report.object(p).warnings.push(...notes);
      for (const message of notes) warn(`object ${p.number} (${p.name}): ${message}`);
      if (p.turning) {
        acceptedTurns.set(p.plate, [...(acceptedTurns.get(p.plate) ?? []), ...stats.turningDetails.map((d) => d.bounds)]);
        const warnings = [
          ...(stats.turnedFins ? [`${stats.turnedFins} fin(s) turned below a roof; inspect roof strand direction and removal clearance in the slicer. Lower foundations are unchanged.`] : []),
          ...(stats.turningSkipped ? [`${stats.turningSkipped} fin(s) retained unchanged: ${stats.turningReasons.join('; ')}`] : []),
        ];
        report.object(p).warnings.push(...warnings);
        for (const message of warnings) warn(`object ${p.number} (${p.name}): ${message}`);
      }
      report.object(p).diagnostics = generated.diagnostics;
      const diagnosticWarning = supportDiagnosticLine(stats);
      if (diagnosticWarning) report.object(p).warnings.push(diagnosticWarning);
      if (generated.materialParts) {
        const materials = generated.materialParts.map(({ role, filament, triangles }) => ({ role, filament, triangles: triangles.length / 9 }));
        results.at(-1).materials = report.object(p).materials = materials;
        const warnings = projectMaterialWarnings(generated.materialParts, args);
        report.object(p).warnings.push(...warnings);
        for (const message of warnings) warn(`object ${p.number} (${p.name}): ${message}`);
      }
      if (generated.baked) {
        const warnings = [...generated.baked.warnings,
          'The output contains baked cuts; its cutters are no longer independently editable. Keep the original project for future changes.'];
        report.object(p).warnings.push(...warnings);
        for (const message of warnings) warn(`object ${p.number} (${p.name}): ${message}`);
      }
    } catch (e) { skipOrThrow(p, e); continue; }
    // A cache write failure must abort even in the default skip-on-object-error
    // mode. Save only after all of this object's edits have succeeded.
    if (cache && !reused) await cache.save(p.number, generated);
  }
  if (args.check) {
    // These small manifests are needed when writing a project. Check their
    // readability too, without constructing geometry or an output archive.
    xmlTree(await zip.text('[Content_Types].xml'));
    for (const name of zip.entries.keys()) if (name.endsWith('.rels')) xmlTree(await zip.text(name));
    return { input, output: null, objects: [], report: 'Project compatibility check; generation and slicing have not been tested.' };
  }
  if (!results.length) throw new Error('no objects could be finned (see the warnings above)');
  if (newResources.length) {
    rootEdits.push(insert(resources, newResources.join('')), insert(build, newItems.join('')));
  }
  for (const [plate, instances] of plateInstances) configEdits.push(insert(plate, instances.join('')));
  const changes = new Map(derived);
  if (cutEdits.length) changes.set(CUTS, editXML(cutXML, cutEdits));
  // Slicing caches cannot describe the augmented model. Keep custom_gcode_per_layer.xml:
  // it contains user-authored pauses/filament changes, not the generated toolpath.
  const stale = new Set([...zip.entries.keys()].filter((n) =>
    /\.(?:gcode|bgcode)$/i.test(n) || /^Metadata\/(?:slice_info\.config|plate_\d+\.json)$/i.test(n)));
  for (const plate of plates) {
    for (const m of children(plate, 'metadata')) {
      if (/^(?:gcode_file|thumbnail_file|thumbnail_no_light_file|top_file|pick_file|slice_prediction|slice_weight)$/.test(m.attrs.key)) {
        if (m.attrs.value && zip.entries.has(m.attrs.value)) stale.add(m.attrs.value);
        configEdits.push([m.start, m.end, '']);
      }
    }
  }
  for (const name of stale) changes.set(name, null);
  changes.set(ROOT, editXML(rootXML, rootEdits));
  changes.set(CONFIG, editXML(configXML, configEdits));
  changes.set(MARKER, JSON.stringify({ version: 1, objects: results, needsReslice: true,
    ...(conversions.length ? { bakedObjects: conversions } : {}) }));
  if (supportObjects.length) {
    changes.set(SUPPORTS, `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="${CORE}" xmlns:p="${PROD}"><resources>${supportObjects.join('')}</resources></model>`);
    const name = '3D/_rels/3dmodel.model.rels';
    const text = zip.entries.has(name) ? await zip.text(name)
      : '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    const node = xmlTree(text), used = new Set(children(node, 'Relationship').map((r) => r.attrs.Id));
    let id = 'support-fins'; while (used.has(id)) id += '-1';
    const relationships = [`<Relationship Id="${id}" Type="${REL}" Target="/${SUPPORTS}"/>`];
    used.add(id);
    for (const target of derived.keys()) {
      let name = 'support-fins-converted'; while (used.has(name)) name += '-1';
      used.add(name);
      relationships.push(`<Relationship Id="${name}" Type="${REL}" Target="/${target}"/>`);
    }
    changes.set(name, editXML(text, [insert(node, relationships.join(''))]));
  }
  const typesText = await zip.text('[Content_Types].xml'), types = xmlTree(typesText), typeEdits = [];
  if (!children(types, 'Default').some((n) => n.attrs.Extension === 'json')) {
    typeEdits.push(insert(types, '<Default Extension="json" ContentType="application/json"/>'));
  }
  for (const node of children(types, 'Override')) if (stale.has(node.attrs.PartName?.replace(/^\//, ''))) typeEdits.push([node.start, node.end, '']);
  if (typeEdits.length) changes.set('[Content_Types].xml', editXML(typesText, typeEdits));
  // Remove relationships to discarded preview/toolpath members.
  for (const name of zip.entries.keys()) {
    if (!name.endsWith('.rels')) continue;
    const text = changes.get(name) ?? await zip.text(name), node = xmlTree(text);
    const base = name.includes('/_rels/') ? name.slice(0, name.lastIndexOf('/_rels/') + 1) : '';
    const edits = children(node, 'Relationship').filter((n) => {
      const target = n.attrs.Target ?? '';
      return stale.has(target.startsWith('/') ? target.slice(1) : base + target);
    }).map((n) => [n.start, n.end, '']);
    if (edits.length) changes.set(name, editXML(text, edits));
  }
  const blob = await zip.patch(changes);
  await io.writeProject(input, output, new Uint8Array(await blob.arrayBuffer()), args.overwrite);
  report.outputWritten = true;
  if (cache) await cache.finish();
  warn('project preserved; slice it again in Bambu Studio before printing.');
  const refused = report.data().summary.unprintable;
  const count = results.some((r) => r.materials) ? supportObjects.length : results.filter((r) => r.triangles).length;
  return { input, output, objects: results, report: `${results.length - refused} objects processed, `
    + (refused ? `${refused} with supports the slicer may refuse or print in mid-air, ` : '')
    + `${count} support parts added; re-slice in Bambu Studio` };
}
