// Fins into a slicer's own project (Bambu Studio, OrcaSlicer, QIDI Studio): what the
// command line's --preserve-project and the site's "3MF (Keep project)" both write.
// Only the small manifests are edited, by offset; every mesh, plate, picture and
// setting that isn't about the finned object stays the bytes it was.
import { meshXML } from './write.js';
import { xmlTree, child, children, metadata, meta, escapeXML as esc, insert, editXML } from './projectxml.js';

export const ROOT = '3D/3dmodel.model', CONFIG = 'Metadata/model_settings.config';
export const SETTINGS = 'Metadata/project_settings.config', MARKER = 'Metadata/support_fins_project.json';
export const SUPPORTS = '3D/SupportFins/supports.model';
const CORE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const PROD = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
const REL = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel';
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const ROLE_NAMES = { body: 'bodies', tine: 'tines', interface: 'top interfaces' };

export function matrix(text) {
  const m = text ? text.trim().split(/\s+/).map(Number) : identity;
  if (m.length !== 12 || m.some((v) => !Number.isFinite(v))) throw new Error('invalid build transform');
  return m;
}

// Row-vector inverse: convert the engine's world-mm supports into the original
// build object's local frame. Its existing build transform is left untouched.
export function inverse(m) {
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
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const q of points) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); }
  return { xml: meshXML(points, null, null, ids ? { precise: true, vertexIds: ids } : undefined), centre: lo.map((v, k) => (v + hi[k]) / 2) };
}

/**
 * The Assemble pose that stands an object where `pose` stands its neighbour of the same
 * local frame and build transform. The slicer moves the origin of an object of one part
 * to its mesh's `centre`, in the build transform but not in the pose, so the pose has to
 * be for that origin. It also gives a pose the build transform's scale,
 * and drops its mirror (a mirrored pose isn't handled here).
 */
function poseAt(pose, build, centre) {
  const a = matrix(pose), origin = a.slice(9);
  for (let axis = 0; axis < 3; axis++) {
    const length = (m) => Math.hypot(m[3 * axis], m[3 * axis + 1], m[3 * axis + 2]);
    const scale = length(build) / length(a);
    for (let k = 0; k < 3; k++) origin[k] += centre[axis] * a[3 * axis + k] * scale;
  }
  if (!origin.every(Number.isFinite)) throw new Error('invalid assembly pose');
  return [...pose.trim().split(/\s+/).slice(0, 9), ...origin.map((v) => +v.toFixed(6))].join(' ');
}

/** The filament slot (1-based) an object's fins take: its own base filament. */
export function filament(settings, config, explicit) {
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

/**
 * A project's manifests, and its build items as what a user sees: `items`, each
 * { number (1-based build order), id, item, config, object, instance, name, printable,
 * plate }. `strictPlates`: refuse an empty or repeated plate ID (it only matters
 * where plates are picked or listed by it).
 */
export async function readProject(zip, { strictPlates = false } = {}) {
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
      if (strictPlates) throw new Error(`empty or duplicate plate ID ${JSON.stringify(id)}; save distinct plates in the slicer`);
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
  return { rootXML, configXML, settings, root, config, resources, build, objects, plates, membership, plateCounts, occurrences, items };
}

/** The build item's object can take fins in place, as it is (throws why not). */
export function checkItem(project, o) {
  if (!o.object || !o.config || !o.plate) throw new Error('missing object settings or plate assignment');
  if (project.occurrences.get(o.id) !== 1) throw new Error('shared build instances are not supported yet; make each instance independent in the slicer');
  if (!child(o.object, 'components') || child(o.object, 'mesh')) throw new Error('expected a Bambu component assembly');
}

/** Is `o`'s plate printed one object after another? A plate can override the project. */
export function printsByObject({ membership, settings }, o) {
  const sequence = metadata(membership.get(`${o.id}:${o.instance}`).node).print_sequence ?? settings.print_sequence;
  return /object/i.test(String(sequence ?? ''));
}

/**
 * The edits that put fins into a project (readProject). One object at a time: begin()
 * gathers its edits, commit() takes them once nothing about it can throw, so an object
 * that fails leaves the project as it was; changes() is every changed ZIP member.
 * An object `p` is readProject's item plus { transform, slot }.
 */
export class ProjectEdit {
  constructor(zip, project) {
    this.zip = zip;
    this.project = project;
    this.rootEdits = []; this.configEdits = [];
    this.supports = []; this.resources = []; this.items = [];
    this.plateInstances = new Map();
    const { root, objects, config, plates } = project;
    this.nextIdentify = 1 + Math.max(0, ...plates.flatMap((p) => children(p, 'model_instance'))
      .map((i) => +metadata(i).identify_id).filter(Number.isFinite));
    this.nextID = Math.max(0, ...[...objects.keys(), ...children(config, 'object')
      .flatMap((o) => children(o, 'part').map((p) => p.attrs.id))].map((id) => {
        if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(+id)) throw new Error('invalid resource ID');
        return +id;
      })) + 1;
    this.allocate = () => {
      if (!Number.isSafeInteger(this.nextID)) throw new Error('project resource IDs are exhausted');
      return String(this.nextID++);
    };
    this.prefix = Object.entries(root.attrs).find(([k, v]) => k.startsWith('xmlns:') && v === PROD)?.[0].slice(6);
    if (!this.prefix) {
      if (root.attrs['xmlns:p']) throw new Error('unsupported production namespace');
      this.prefix = 'p';
      this.rootEdits.push([root.open - 1, root.open - 1, ` xmlns:p="${PROD}"`]);
    }
  }

  begin() {
    return { root: [], config: [], appended: [], supports: [], resources: [], items: [], instances: [] };
  }

  /** `materials` ({ triangles in the project's world mm, filament, role?, vertexIds? })
   *  as solids of `p`'s frame: the component and part entries that place them, and the
   *  mesh's `centre` in that frame when there is only one. */
  solids(own, p, materials, { onPart = false, pinFeatures = true } = {}) {
    const { prefix } = this, components = [], parts = [];
    let centre = null;
    for (const material of materials) {
      const { role, filament } = material;
      const id = this.allocate(), suffix = role ? ` ${ROLE_NAMES[role]}` : '';
      // The ON_PART suffix keeps joined supports out of the model on reimport.
      const label = onPart ? `${p.name}${suffix} supports on part` : `${p.name} supports${suffix}`;
      const mesh = supportMesh(material, p.transform);
      centre = materials.length === 1 ? mesh.centre : null;
      own.supports.push(`<object id="${id}" type="model" name="${esc(label)}" p:UUID="${crypto.randomUUID()}">`
        + `${mesh.xml}</object>`);
      components.push(`<component objectid="${id}" ${prefix}:path="/${SUPPORTS}" ${prefix}:UUID="${crypto.randomUUID()}" transform="${identity.join(' ')}"/>`);
      parts.push(`<part id="${id}" subtype="normal_part">${meta('name', label)}${meta('extruder', filament)}`
        // Saved feature filaments can otherwise override the part's extruder.
        + (role && pinFeatures ? ['wall_filament', 'sparse_infill_filament', 'solid_infill_filament']
          .map((key) => meta(key, filament)).join('') : '')
        + `${meta('matrix', '1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1')}</part>`);
    }
    return { component: components.join(''), part: parts.join(''), centre };
  }

  /** `materials` as an object of their own, as the site's 3MF does: its own perimeters,
   *  so a tine only touches the part. Same build transform and plate as `p`, so it
   *  opens in register. Returns its id. */
  standAlone(own, p, materials, options) {
    const { component, part, centre } = this.solids(own, p, materials, options), { prefix } = this;
    const id = this.allocate();
    own.resources.push(`<object id="${id}" ${prefix}:UUID="${crypto.randomUUID()}" type="model">`
      + `<components>${component}</components></object>`);
    own.items.push(`<item objectid="${id}" ${prefix}:UUID="${crypto.randomUUID()}"`
      + ` transform="${esc(p.item.attrs.transform ?? identity.join(' '))}" printable="1"/>`);
    own.config.push([p.config.end, p.config.end, `<object id="${id}">${meta('name', `${p.name} supports`)}`
      + `${meta('extruder', p.slot)}${meta('enable_support', '0')}${part}</object>`]);
    own.instances.push(`<model_instance>${meta('object_id', id)}${meta('instance_id', '0')}`
      + `${meta('identify_id', this.nextIdentify++)}</model_instance>`);
    this.assemble(own, p, id, centre);
    return id;
  }

  /** Object `id` (in `p`'s own frame; `centre` as solids() gives it) where `p` stands in
   *  the slicer's Assemble view.
   *  That view has a pose of its own per object, and one it isn't told is taken from the
   *  plate: beside a saved pose, the fins stood away from the model (#610). No saved
   *  pose: the slicer takes both from the plate, together. `p`'s own pose is kept. */
  assemble(own, p, id, centre) {
    const pose = children(this.project.config, 'assemble').flatMap((a) => children(a, 'assemble_item'))
      .filter(({ attrs: a }) => a.object_id === p.id && a.volume_id === undefined && (a.instance_id ?? '0') === String(p.instance)).at(-1);
    if (!pose?.attrs.transform) return;
    const { offset } = pose.attrs;
    let transform;
    try { transform = poseAt(pose.attrs.transform, p.transform, centre ?? [0, 0, 0]); } catch { return; }   // unreadable: add none
    own.config.push([pose.end, pose.end, `<assemble_item object_id="${id}" instance_id="0" transform="${esc(transform)}"`
      + `${offset === undefined ? '' : ` offset="${esc(offset)}"`}/>`]);
  }

  /** `materials` as more parts of `p`'s own object: they print as one with it. */
  joinPart(own, p, materials, options) {
    const { component, part } = this.solids(own, p, materials, options);
    own.root.push(insert(child(p.object, 'components'), component));
    own.appended.push(part);
  }

  /** The slicer's own supports off for `p` alone; the project's setting and the other
   *  objects keep theirs. */
  nativeSupportsOff(own, p, except = new Set()) {
    setMetadata(p.config, 'enable_support', '0', own.config, own.appended);
    for (const part of children(p.config, 'part')) {
      if (except.has(part)) continue;
      const set = children(part, 'metadata').filter((m) => m.attrs.key === 'enable_support');
      for (const m of set) own.config.push([m.start, m.end, meta('enable_support', '0')]);
    }
  }

  commit(own, p) {
    const { rootXML, configXML, membership } = this.project;
    if (own.appended.length) own.config.push(insert(p.config, own.appended.join('')));
    // Detect overlapping edits while this object can still be skipped without
    // affecting earlier completed objects or publishing a partial conversion.
    editXML(rootXML, [...own.root]); editXML(configXML, [...own.config]);
    this.rootEdits.push(...own.root); this.configEdits.push(...own.config);
    this.supports.push(...own.supports); this.resources.push(...own.resources); this.items.push(...own.items);
    if (own.instances.length) {
      const plate = membership.get(`${p.id}:${p.instance}`).node;
      this.plateInstances.set(plate, [...(this.plateInstances.get(plate) ?? []), ...own.instances]);
    }
  }

  /** Every changed member (null: dropped) for ProjectZip.patch. `marker` is MARKER's
   *  JSON; `derived` more members to add with a relationship each. */
  async changes(marker, derived = new Map()) {
    const { zip, project: { rootXML, configXML, resources, build, plates } } = this;
    const rootEdits = [...this.rootEdits], configEdits = [...this.configEdits];
    if (this.resources.length) {
      rootEdits.push(insert(resources, this.resources.join('')), insert(build, this.items.join('')));
    }
    for (const [plate, instances] of this.plateInstances) configEdits.push(insert(plate, instances.join('')));
    const changes = new Map(derived);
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
    changes.set(MARKER, JSON.stringify(marker));
    if (this.supports.length) {
      changes.set(SUPPORTS, `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="${CORE}" xmlns:p="${PROD}"><resources>${this.supports.join('')}</resources></model>`);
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
    return changes;
  }
}
