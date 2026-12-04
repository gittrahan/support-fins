// Support Fins from a terminal: the command line's logic, with no file system of
// its own. support-fins.js hands it the arguments and a small I/O object (Deno or
// Node), and the tests hand it an in-memory one.
//
// Same engine as every plugin: the part is posed here (--rot), then
// plugins/shared/engine computeFins places the fins exactly as it does for Orca,
// Cura or Fusion. Flags come from options.json, so a flag is a site setting is a
// plugin dialog control.
import { computeFins, optionsFromDialog, optionVisible, schemaFor } from '../shared/engine/fins_entry.js';
import { reportLine } from '../shared/engine/report.js';
import { nozzleChoice } from '../shared/engine/nozzle.js';
import { VERSION } from './version.js';
import { readSTL, writeBinarySTL } from '../../web/stl.js';
import { readThreeMF, writeThreeMF } from '../../web/threemf.js';
import { readOBJ } from '../../web/obj.js';
import { cutNegatives } from '../../web/cut.js';
import { unzip } from '../../web/zip.js';
import { finProject } from './project.js';
import { formatProjectReport } from './project-report.js';

// --- flags from options.json -------------------------------------------------

// sway.on -> --sway, sway.gripFrom -> --sway-grip-from, tineDensity -> --tine-density
export const flagOf = (key) => key.replace(/\.on$/, '').replace(/\./g, '-')
  .replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
// the CLI's options: every host's, and the ones for some hosts only that list it
// (options.json hosts); the MCP server takes these too
export const OPTIONS_SCHEMA = schemaFor('cli');
export const OPTION_FLAGS = new Map(OPTIONS_SCHEMA.options.map((o) => [flagOf(o.key), o]));

// A percent option is typed as the site's slider shows it (0-100), not the entry's 0-1.
export const shown = (o, v) => (o.percent ? +(v * 100).toFixed(6) : v);

export function helpText() {
  const lines = [
    'support-fins -- bake breakaway support fins into a 3D print (printfins.com, from a terminal)',
    '',
    'usage: support-fins <part.stl|part.3mf|part.obj>... [options]',
    '',
    '  -o, --output <file>   where to write (.3mf or .stl); one input only.',
    '                        default: <part>-fins.3mf next to the input',
    '  --rot <x,y,z>         pose the part first, in degrees: the site\'s "X · Y · Z" readout',
    '  --fins-only           write only the fins + bed pad, lined up with the part as it is in',
    '                        your file (so not with --rot); counterbores stay as modelled',
    '  --object <n|name>     which object of a multi-object 3MF or OBJ to fin (1-based)',
    '  --json                one JSON line per file instead of the summary',
    '  --preserve-project    keep a Bambu Studio/MakerWorld project; add fins to all',
    '                        printable objects on their original plates',
    '  --plate <id>          project mode: select a plate ID from the listing; repeat for several',
    '  --list-objects        project mode: plate summary + build-item numbers; write nothing',
    '  --list-plates         project mode: plate IDs and object counts; write nothing',
    '  --check               with --preserve-project: check settings and meshes; write nothing',
    '                        exit 1 if any selected object is incompatible',
    '  --fin-extruder <n>    project mode: existing filament slot for fins (1-based)',
    '  --tine-extruder <n>   project mode: separate FDM tine material (existing slot)',
    '  --interface-extruder <n>  project mode: separate top-interface material',
    '  --interface-mode <flat|all>  with --interface-extruder: flat undersides (default)',
    '                        or all undersides; support bodies keep --fin-extruder',
    '  --match-contact-materials  project mode: match tine/interface source materials',
    '  --contact-fallback-extruder <n>  required with matching; existing slot for unresolved regions',
    '  --disable-native-supports  project mode: disable slicer supports on selected objects',
    '  --turn-fins           project mode: opt in to gradual turns below suitable roofs',
    '  --no-turn-fins        keep ordinary straight fins (default)',
    '  --turn-angle <0-180>  with --turn-fins: absolute top direction in plate XY degrees',
    '                        default: geometry-derived; inspect actual roof paths in the slicer',
    '  --overwrite           project mode: allow replacing an existing output',
    '                        default: <part>-fins-project.3mf; repeat --object to select several',
    '                        nozzle: read from project unless --nozzle overrides fin generation',
    '  --resume              project mode: save/reuse completed-object checkpoints',
    '  --cache-dir <path>    with --resume: cache folder (default: <input>.fins-cache)',
    '  -h, --help            this text',
    '  --version             which build this is',
    '',
    'settings (the site\'s, same defaults):',
  ];
  for (const [flag, o] of OPTION_FLAGS) {
    let arg = '';
    if (o.type === 'choice') arg = ` <${o.choices.map((c) => c.value).join('|')}>`;
    else if (o.type === 'number') arg = o.percent ? ' <0-100>' : ` <${o.min}-${o.max}>`;
    const name = o.type === 'bool' ? (o.default ? `--no-${flag}` : `--${flag}`) : `--${flag}${arg}`;
    // Units only ("mm", "%"): the site's other hints ("light ⟶ firm") are slider ends.
    const unit = o.hint && /^(mm|°|%)/.test(o.hint) ? ` ${o.hint}` : '';
    const what = o.type === 'bool'
      ? `${o.default ? 'turn off' : 'turn on'} ${o.label.toLowerCase()}${o.hint ? ` (${o.hint})` : ''}`
      : `${o.label}${unit}, default ${shown(o, o.default)}`;
    lines.push(`  ${name.padEnd(38)} ${what}`);
  }
  lines.push('', 'Overhangs a fin can\'t reach are reported, not errors: exit 0. Exit 1 = a file',
    'failed; exit 2 = bad arguments. `--` ends the options (for a file named -x.stl).');
  return lines.join('\n');
}

class UsageError extends Error {}

/** argv (without the program name) -> { inputs, output, rot, finsOnly, object, json, help, dialog } */
export function parseArgs(argv) {
  const out = { inputs: [], output: null, rot: null, finsOnly: false, object: null, objects: [],
                json: false, help: false, dialog: {}, preserveProject: false, listObjects: false, check: false,
                plates: [], listPlates: false, turnFins: null, turnAngle: null,
                finExtruder: null, tineExtruder: null, interfaceExtruder: null, interfaceMode: null,
                matchContactMaterials: false, contactFallbackExtruder: null,
                disableNativeSupports: false, overwrite: false, resume: false, cacheDir: null };
  let files = false;
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    if (files) { out.inputs.push(a); continue; }
    if (a === '--') { files = true; continue; }
    let value = null;
    const eq = a.startsWith('--') ? a.indexOf('=') : -1;
    if (eq > 0) { value = a.slice(eq + 1); a = a.slice(0, eq); }
    const next = () => {
      if (value !== null) return value;
      if (i + 1 >= argv.length) throw new UsageError(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '-h' || a === '--help') out.help = true;
    else if (a === '--version') out.version = true;
    else if (a === '-o' || a === '--output') out.output = next();
    else if (a === '--rot') out.rot = parseRot(next());
    else if (a === '--fins-only') out.finsOnly = true;
    else if (a === '--object') { out.object = next(); out.objects.push(out.object); }
    else if (a === '--plate') {
      const v = next();
      if (!v.trim() || v.startsWith('--')) throw new UsageError('--plate needs a plate ID (see --list-plates)');
      out.plates.push(v);
    }
    else if (a === '--json') out.json = true;
    else if (a === '--turn-fins' || a === '--no-turn-fins') {
      if (value !== null) throw new UsageError(`${a} takes no value`);
      out.turnFins = a === '--turn-fins';
    }
    else if (a === '--turn-angle') {
      const v = next(), n = Number(v);
      if (!v.trim() || !Number.isFinite(n) || n < 0 || n > 180) throw new UsageError('--turn-angle must be between 0 and 180 degrees');
      out.turnAngle = n === 180 ? 0 : n;
    }
    else if (a === '--cache-dir') {
      out.cacheDir = next();
      if (!out.cacheDir.trim() || out.cacheDir.startsWith('--')) throw new UsageError('--cache-dir needs a directory path');
    }
    else if (['--fin-extruder', '--tine-extruder', '--interface-extruder', '--contact-fallback-extruder'].includes(a)) {
      const v = next();
      if (!/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(+v)) throw new UsageError(`${a} must be a positive integer`);
      out[{ '--fin-extruder': 'finExtruder', '--tine-extruder': 'tineExtruder', '--interface-extruder': 'interfaceExtruder', '--contact-fallback-extruder': 'contactFallbackExtruder' }[a]] = +v;
    } else if (a === '--interface-mode') {
      const v = next();
      if (!['flat', 'all'].includes(v)) throw new UsageError('--interface-mode must be flat or all');
      out.interfaceMode = v;
    } else if (a === '--match-contact-materials') {
      if (value !== null) throw new UsageError(`${a} takes no value`);
      out.matchContactMaterials = true;
    } else if (['--preserve-project', '--list-objects', '--list-plates', '--check', '--disable-native-supports', '--overwrite', '--resume'].includes(a)) {
      if (value !== null) throw new UsageError(`${a} takes no value`);
      out[{ '--preserve-project': 'preserveProject', '--list-objects': 'listObjects', '--check': 'check',
        '--list-plates': 'listPlates',
        '--disable-native-supports': 'disableNativeSupports', '--overwrite': 'overwrite', '--resume': 'resume' }[a]] = true;
    }
    else if (a.startsWith('--')) {
      const neg = a.startsWith('--no-');
      const flag = a.slice(neg ? 5 : 2);
      const o = OPTION_FLAGS.get(flag);
      if (!o) throw new UsageError(`unknown option ${a} (see --help)`);
      if (o.type === 'bool') {
        if (value !== null) throw new UsageError(`${a} takes no value`);
        out.dialog[o.key] = !neg;
      } else {
        if (neg) throw new UsageError(`unknown option ${a} (see --help)`);
        const v = next();
        if (o.type === 'number') {
          const n = Number(v);
          if (v.trim() === '' || !Number.isFinite(n)) throw new UsageError(`--${flag} must be a number, got ${JSON.stringify(v)}`);
          out.dialog[o.key] = o.percent ? n / 100 : n;
        } else {
          out.dialog[o.key] = o.key === 'nozzle' ? nozzleChoice(v) : v;
        }
      }
    } else if (a.startsWith('-') && a !== '-') {
      throw new UsageError(`unknown option ${a} (see --help)`);
    } else {
      out.inputs.push(a);
    }
  }
  return out;
}

function parseRot(s) {
  const v = s.split(',').map((t) => Number(t.trim()));
  if (v.length !== 3 || v.some((n) => !Number.isFinite(n))) {
    throw new UsageError(`--rot takes three angles in degrees, x,y,z -- got ${JSON.stringify(s)}`);
  }
  return v;
}

// --- geometry ---------------------------------------------------------------

/**
 * Column-major 3x3 (three.js Matrix3.elements) for the site's rotation readout:
 * "X a · Y b · Z c" is three.js Euler(a, b, c, 'XYZ'), i.e. R = Rx * Ry * Rz, so the
 * numbers on printfins.com pose the part the same way here.
 */
export function rotationMatrix([ax, ay, az]) {
  const r = (d) => (d * Math.PI) / 180;
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(r(ax)), Math.sin(r(ax)), Math.cos(r(ay)),
    Math.sin(r(ay)), Math.cos(r(az)), Math.sin(r(az))];
  // three.js Matrix4.makeRotationFromEuler, order 'XYZ', stored by column
  return [
    cy * cz, cx * sz + sx * sy * cz, sx * sz - cx * sy * cz,
    -cy * sz, cx * cz - sx * sy * sz, sx * cz + cx * sy * sz,
    sy, -sx * cy, cx * cy,
  ];
}

/** Pose a soup in float64 (Orca poses in double; float32 can flip a borderline tine). */
export function pose(pos, rot) {
  const out = new Float64Array(pos.length);
  if (!rot) { out.set(pos); return out; }
  const m = rotationMatrix(rot);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    out[i] = m[0] * x + m[3] * y + m[6] * z;
    out[i + 1] = m[1] * x + m[4] * y + m[7] * z;
    out[i + 2] = m[2] * x + m[5] * y + m[8] * z;
  }
  return out;
}

const triples = (flat, add = [0, 0, 0]) => {
  const out = new Array(flat.length / 3);
  for (let i = 0, j = 0; i < flat.length; i += 3, j++) {
    out[j] = [flat[i] + add[0], flat[i + 1] + add[1], flat[i + 2] + add[2]];
  }
  return out;
};

// --- one file ---------------------------------------------------------------

/** --object out of a multi-object file: a 1-based index or a name. */
function pickObject(objs, object) {
  if (object === null) {
    throw new Error(`has ${objs.length} objects (${objs.map((o, i) => `${i + 1} ${o.name}`).join(', ')}); `
      + 'pick one with --object');
  }
  const byIndex = /^\d+$/.test(object) ? objs[Number(object) - 1] : null;
  const pick = byIndex || objs.find((o) => o.name === object);
  if (!pick) throw new Error(`no object ${JSON.stringify(object)}; it has ${objs.map((o) => o.name).join(', ')}`);
  return pick;
}

async function readPart(path, bytes, object, warn = () => {}) {
  if (/\.3mf$/i.test(path)) {
    // Our own export holds part + fins as one object: finning it would put fins
    // under the old fins. Refuse rather than print that.
    const model = (await unzip(bytes)).get('3D/3dmodel.model');
    if (model && new TextDecoder().decode(model).includes('<metadata name="Application">Support Fins</metadata>')) {
      throw new Error('already has fins (a Support Fins export): fin the original part instead');
    }
    const m = await readThreeMF(bytes);
    const objs = m.objects || [];
    // a slicer's negative parts are cut out, as on the site, and the fins built
    // for the cut part; a 3MF output carries them and the modifiers and support
    // blockers back out beside the part as the file had it, as the site does (#104)
    const prepared = async (o) => {
      const c = await cutNegatives(o);
      const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
      const why = { open: 'the part is not a closed solid, so its fins are for the uncut shape',
        whole: 'they would remove the whole part', load: 'the cutter did not load' }[c.why];
      if (why) warn(`negative parts not cut: ${why}`);
      else if (c.uncut) warn(`${plural(c.uncut, 'negative part', 'negative parts')} not cut: not a closed solid`);
      return { positions: c.positions, slicer: o.extras?.length ? { positions: o.positions, extras: o.extras } : null };
    };
    if (objs.length <= 1 && object === null) return objs.length ? prepared(objs[0]) : { positions: m.positions };
    return prepared(pickObject(objs, object));
  }
  if (/\.stl$/i.test(path)) return { positions: readSTL(bytes) };
  if (/\.obj$/i.test(path)) {
    // OBJ has no unit (read as mm); several `o` objects pick like a 3MF plate's
    const objs = readOBJ(bytes).objects;
    return { positions: (objs.length === 1 && object === null ? objs[0] : pickObject(objs, object)).positions };
  }
  throw new Error('reads .stl, .3mf and .obj only');
}

const sameFile = (a, b) => a.replace(/^\.[\\/]/, '') === b.replace(/^\.[\\/]/, '');

function defaultOutput(input, finsOnly) {
  const base = input.replace(/\.(stl|3mf|obj)$/i, '');
  return finsOnly ? `${base}-fins-only.stl` : `${base}-fins.3mf`;
}

/**
 * Fin one file. The part is written as the engine sees it: posed, centred over the
 * plate origin, on z = 0 -- the site's export frame -- with the fins in that frame.
 */
export async function finFile(input, args, io, engineOptions) {
  if (args.preserveProject) return finProject(input, args, io);
  const output = args.output ?? defaultOutput(input, args.finsOnly);
  if (!/\.(3mf|stl)$/i.test(output)) throw new Error(`output ${output}: write .3mf or .stl`);
  if (args.finsOnly && !/\.stl$/i.test(output)) throw new Error('--fins-only writes an .stl');
  if (sameFile(output, input)) throw new Error(`won't overwrite the input; pick another -o`);
  const warn = (line) => io.err(`support-fins: ${input}: warning: ${line}`);
  const read = await readPart(input, await io.read(input), args.object, warn);
  const posed = pose(read.positions, args.rot);
  // Bridge counterbores is on unless turned off, as on the site; --fins-only leaves the
  // part to you, so its counterbores stay as modelled (and get fins)
  const bridge = !args.finsOnly && (engineOptions.bridgeCounterbores ?? OPTION_FLAGS.get('bridge-counterbores').default);
  const build = (bridgeCounterbores) => computeFins(posed, { ...engineOptions, bridgeCounterbores, diagnostics: true });
  let built = build(bridge);
  // the steps come off the part here (seated, as the fins), except in a 3MF that keeps
  // the slicer's negative parts: they go in it as one more, for the slicer to cut, as
  // the site writes it. A part they can't be cut from is built as modelled instead.
  const keepsNegatives = !!read.slicer && /\.3mf$/i.test(output);
  let steps = built.counterbores.map((c) => ({ kind: 'negative', name: 'counterbore steps', positions: c.triangles }));
  let cut = steps.length && !keepsNegatives ? await stepped(posed, built.offset, steps) : null;
  if (steps.length && !keepsNegatives && !cut) {
    warn('counterbores left as modelled: the steps could not be cut from this part (is it a closed solid?)');
    built = build(false);
    steps = [];
  }
  const { triangles, offset, stats, diagnostics } = built;
  const name = (input.split(/[\\/]/).pop() || 'part').replace(/\.(stl|3mf|obj)$/i, '');
  if (args.finsOnly && triangles.length === 0) {
    return { input, output: null, stats, diagnostics, report: `${reportLine(stats)}; no fins, nothing written` };
  }
  // The fins come back in the engine's seated frame. --fins-only maps them back onto
  // the part as it is in the file (fin - offset); otherwise the part moves to them.
  const fins = triples(triangles, args.finsOnly ? [-offset.x, -offset.y, -offset.z] : [0, 0, 0]);
  const at = [offset.x, offset.y, offset.z];
  // an STL is the cut part: the modifiers and blockers can't go in it -- said, not
  // dropped quietly
  const rest = read.slicer?.extras.filter((e) => e.kind !== 'negative').length ?? 0;
  if (rest && !/\.3mf$/i.test(output)) {
    warn(`left out ${rest} ${rest === 1 ? 'modifier/support blocker' : 'modifiers/support blockers'}: an STL can't carry them, write a .3mf`);
  }
  const part = triples(cut ?? posed, at);
  const blob = args.finsOnly ? writeBinarySTL(fins, `${name} fins`)
    : /\.3mf$/i.test(output) ? await threeMF(part, fins, name, read.slicer, args.rot, at, steps)
    : writeBinarySTL([...part, ...fins], name);
  await io.write(output, new Uint8Array(await blob.arrayBuffer()));
  return { input, output, stats, diagnostics, report: reportLine(stats) };
}

/**
 * The 3MF output. A file with a slicer's own parts goes out as the file had it:
 * the part uncut beside its negative parts, modifiers and blockers, all posed the
 * same way, for the slicer to cut again -- in the SEPARATE form, since a negative
 * part cuts every part of its object and the walls in its hole are among them.
 */
function threeMF(part, fins, name, slicer, rot, at, steps = []) {
  if (!slicer) return writeThreeMF(part, fins, name);
  const placed = (flat) => triples(pose(flat, rot), at);
  return writeThreeMF(placed(slicer.positions), fins, name, { separate: true,
    extras: [...slicer.extras.map((e) => ({ kind: e.kind, name: e.name, settings: e.settings, tris: placed(e.positions) })),
      ...steps.map((e) => ({ kind: e.kind, name: e.name, tris: triples(e.positions) }))] });
}

/** The posed part with the counterbore steps (seated) taken off; null when they
 *  can't be cut. Cut in the seated frame, centred on the origin, where Manifold's
 *  float32 vertices lose least; the shifts either side are float64. */
async function stepped(posed, offset, steps) {
  const at = [offset.x, offset.y, offset.z];
  const seated = Float64Array.from(posed, (v, i) => v + at[i % 3]);
  const c = await cutNegatives({ positions: seated, extras: steps });
  if (c.why || c.cut !== steps.length) return null;
  return Float64Array.from(c.positions, (v, i) => v - at[i % 3]);
}

// --- the command ------------------------------------------------------------

/**
 * @param {string[]} argv  arguments after the program name
 * @param {{read(path):Promise<Uint8Array>, write(path, bytes):Promise<void>,
 *          out(line):void, err(line):void}} io
 * @returns {Promise<number>} exit code: 0 ok, 1 a file failed, 2 bad arguments
 */
export async function run(argv, io) {
  let args, engineOptions;
  try {
    args = parseArgs(argv);
    if (args.help) { io.out(helpText()); return 0; }
    if (args.version) { io.out(`support-fins ${VERSION}`); return 0; }
    if (args.inputs.length === 0) throw new UsageError('no input file (see --help)');
    if (args.output && args.inputs.length > 1) throw new UsageError('-o takes one input; with several, each is written next to its input');
    if (args.preserveProject && (args.rot || args.finsOnly)) {
      throw new UsageError('--preserve-project keeps the existing pose and writes a full project; do not combine with --rot or --fins-only');
    }
    if (!args.preserveProject && (args.turnFins !== null || args.turnAngle !== null)) {
      throw new UsageError('--turn-fins, --no-turn-fins and --turn-angle require --preserve-project');
    }
    if (args.turnAngle !== null && !args.turnFins) throw new UsageError('--turn-angle requires --turn-fins');
    if (!args.preserveProject && (args.check || args.listObjects || args.listPlates || args.plates.length
        || args.finExtruder !== null || args.disableNativeSupports || args.overwrite)) {
      throw new UsageError('--plate, --check, --list-objects, --list-plates, --fin-extruder, --disable-native-supports and --overwrite require --preserve-project');
    }
    if (!args.preserveProject && (args.tineExtruder !== null || args.interfaceExtruder !== null || args.interfaceMode !== null)) {
      throw new UsageError('--tine-extruder, --interface-extruder and --interface-mode require --preserve-project');
    }
    if (!args.preserveProject && (args.matchContactMaterials || args.contactFallbackExtruder !== null)) throw new UsageError('contact material matching requires --preserve-project');
    if (args.matchContactMaterials !== (args.contactFallbackExtruder !== null)) throw new UsageError('--match-contact-materials requires --contact-fallback-extruder, and vice versa');
    if (args.matchContactMaterials && (args.tineExtruder !== null || args.interfaceExtruder !== null)) throw new UsageError('choose contact matching or fixed tine/interface filaments');
    if (args.interfaceMode !== null && args.interfaceExtruder === null && !args.matchContactMaterials) throw new UsageError('--interface-mode requires --interface-extruder or --match-contact-materials');
    if ((args.matchContactMaterials || args.tineExtruder !== null || args.interfaceExtruder !== null) && args.dialog.tineDir === 'vertical') {
      throw new UsageError('separate support materials require horizontal FDM tines');
    }
    if (args.check && (args.listObjects || args.listPlates || args.output || args.overwrite)) {
      throw new UsageError('--check writes nothing; do not combine with --list-objects, --list-plates, --output or --overwrite');
    }
    if (args.listObjects && args.listPlates) throw new UsageError('use --list-objects or --list-plates, not both');
    if (!args.preserveProject && args.objects.length > 1) throw new UsageError('repeat --object only with --preserve-project');
    if (args.resume && !args.preserveProject) throw new UsageError('--resume requires --preserve-project');
    if (args.cacheDir !== null && !args.resume) throw new UsageError('--cache-dir requires --resume');
    for (const [on, flag] of [[args.listObjects, '--list-objects'], [args.listPlates, '--list-plates'], [args.check, '--check']]) {
      if (on && args.resume) throw new UsageError(`${flag} does not generate fins; do not combine with --resume`);
    }
    if (args.finsOnly && args.rot) {
      throw new UsageError('--fins-only lines up with the part as it is in your file, so it can\'t take --rot: '
        + 'pose the part in your file, or write part + fins (.3mf)');
    }
    engineOptions = optionsFromDialog(args.dialog, 'cli');
    if (engineOptions.bottomAnchors && engineOptions.bottomGap === 0) {
      io.err('support-fins: warning: --bottom-anchors does nothing with --bottom-gap 0; use a positive bottom gap');
    }
    // No setting the math ignores goes by silently (the site hides these controls).
    for (const key of Object.keys(args.dialog)) {
      if (!optionVisible(key, args.dialog)) io.err(`support-fins: warning: --${flagOf(key)} does nothing with these settings`);
    }
  } catch (e) {
    // optionsFromDialog speaks in the entry's units; say it in the flag's.
    io.err(`support-fins: ${e instanceof UsageError ? e.message : flagMessage(e.message)}`);
    return 2;
  }
  let failed = 0;
  for (const input of args.inputs) {
    try {
      const r = await finFile(input, args, io, engineOptions);
      io.out(args.json ? JSON.stringify(r) : `${r.input} -> ${r.output ?? '(nothing)'}: ${r.report}`);
      if (args.check && r.summary.incompatible) failed++;
    } catch (e) {
      failed++;
      io.err(args.json ? JSON.stringify({ input, error: e.message, ...(e.projectReport ?? {}) })
        : `support-fins: ${input}: ${e.message}` + (e.projectReport ? `\n${formatProjectReport(e.projectReport)}` : ''));
    }
  }
  return failed ? 1 : 0;
}

// "coverage must be 0..1 (a percent control's value / 100), got 1.5" -> "--coverage must be 0..100, got 150"
function flagMessage(msg) {
  const m = msg.match(/^(\S+) must be (\S+?)\.\.(\S+?)(?: \(a percent[^)]*\))?, got (.*)$/);
  const o = m && OPTIONS_SCHEMA.options.find((x) => x.key === m[1]);
  if (!o) {
    const k = msg.match(/^(\S+) /);
    const opt = k && OPTIONS_SCHEMA.options.find((x) => x.key === k[1]);
    return opt ? `--${flagOf(opt.key)}${msg.slice(k[1].length)}` : msg;
  }
  const got = Number(m[4]);
  return `--${flagOf(o.key)} must be ${shown(o, o.min)}..${shown(o, o.max)}, got ${Number.isFinite(got) ? shown(o, got) : m[4]}`;
}
