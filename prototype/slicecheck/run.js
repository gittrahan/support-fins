/**
 * What gets printed over air: a part with our supports against the same part with
 * OrcaSlicer's own, both sliced for a Bambu Lab A1 (0.4 nozzle, 0.20 mm, Generic PLA).
 *
 *   deno run -A prototype/slicecheck/run.js part.stl... [options]
 *     --poses up,X30        (default up,X30; X<deg> / Y<deg>, as probe.js)
 *     --mode full|auto      our Placement (default full)
 *     --opts <json>         engine options merged into computeFins, e.g. '{"longWalls":false}'
 *     --web <checkout>/web  build ours with another checkout's engine
 *     --slicer tree,normal,snug   the slicer's supports, one row each (default tree)
 *     --support-angle <deg> the slicer's threshold angle (default: the profile's, 30)
 *     --only ours,slicer,control  (default all three)
 *     --overlap <0..1> --reach <mm>   the held rule (measure.js; 0.25, 0.5)
 *     --cache <dir>         profiles and G-code (default prototype/slicecheck/out)
 *     --json <file>         every row, with the worst runs
 *     --runs <n>            print the n worst runs under each row (default 0)
 *     --fins <file.stl>     use this mesh as "our supports" instead of the engine's (in
 *                           the posed part's file coordinates; for checking a layout)
 *
 * `!`: the slicer's CLI stopped on a G-code path conflict between the two objects and
 * was run again with --no-check (the desktop app shows such a conflict as a warning).
 * `ours*`: OrcaSlicer refused the site's two-object 3MF (the reason is in --json,
 * `locked`), so the row is the one-object form the CLI writes.
 *
 * The rule and its thresholds are in measure.js. Coordinates of runs are the site's:
 * the posed part centred on the origin, z = 0 at its bottom. One slice at a time.
 */
import { DEFAULTS, insideAt, measure, parseGcode, roleOf } from './measure.js';
import { loadProfiles } from './profiles.js';
import { grams, sha, slice, SOLID, SUPPORT_KINDS } from './slice.js';

const VALUED = ['--poses', '--mode', '--opts', '--web', '--slicer', '--support-angle', '--only',
  '--overlap', '--reach', '--cache', '--json', '--runs', '--fins'];
const opts = {}, files = [];
for (let i = 0; i < Deno.args.length; i++) {
  const a = Deno.args[i];
  if (VALUED.includes(a)) {
    if (i + 1 >= Deno.args.length) throw new Error(`${a} needs a value`);
    opts[a.slice(2)] = Deno.args[++i];
  } else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
  else files.push(a);
}
if (!files.length) throw new Error('usage: run.js part.stl... (see the header)');
const POSES = (opts.poses ?? 'up,X30').split(',');
const ONLY = (opts.only ?? 'ours,slicer,control').split(',');
const KINDS = (opts.slicer ?? 'tree').split(',');
if (KINDS.some((k) => !SUPPORT_KINDS[k] || k === 'none')) throw new Error('--slicer takes tree, normal, snug');
const RULE = { minOverlap: +(opts.overlap ?? DEFAULTS.minOverlap), supportReach: +(opts.reach ?? DEFAULTS.supportReach) };
const cache = opts.cache ?? new URL('./out', import.meta.url).pathname;

const WEB = opts.web ? new URL(opts.web.replace(/\/?$/, '/'), `file://${Deno.cwd()}/`).pathname
  : new URL('../../web/', import.meta.url).pathname;
const { computeFins } = await import(`${WEB}../plugins/shared/engine/fins_entry.js`);
const { readSTL } = await import(`${WEB}stl.js`);
const { writeThreeMF, strandedFrom, SEPARATE_CENTRE } = await import(`${WEB}threemf.js`);
const { unzip } = await import(`${WEB}zip.js`);
const { cutNegatives } = await import(`${WEB}cut.js`);

const profiles = await loadProfiles(cache);
if (opts['support-angle']) profiles.process.support_threshold_angle = opts['support-angle'];

function pose(pos, name) {
  const m = name.match(/^(up|[XY]-?\d+(\.\d+)?)$/);
  if (!m) throw new Error(`pose ${name}: up, X<deg> or Y<deg>`);
  const out = Float64Array.from(pos);
  if (name === 'up') return out;
  const r = +name.slice(1) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  for (let i = 0; i < out.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (name[0] === 'X') { out[i + 1] = c * y - s * z; out[i + 2] = s * y + c * z; }
    else { out[i] = c * x + s * z; out[i + 2] = -s * x + c * z; }
  }
  return out;
}

const triples = (flat, add) => {
  const out = new Array(flat.length / 3);
  for (let i = 0, j = 0; i < flat.length; i += 3, j++) out[j] = [flat[i] + add[0], flat[i + 1] + add[1], flat[i + 2] + add[2]];
  return out;
};

function extent(...lists) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const t of lists) for (const p of t) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  return hi.map((v, k) => v - lo[k]);
}
const fitsA1 = (e) => e[0] <= 250 && e[1] <= 250 && e[2] <= 256;

/** The part and our fins as the site exports them (counterbore steps cut off). */
async function build(posed) {
  if (opts.fins) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    posed.forEach((v, i) => { lo[i % 3] = Math.min(lo[i % 3], v); hi[i % 3] = Math.max(hi[i % 3], v); });
    const at = [-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]];
    return { part: triples(posed, at), fins: triples(readSTL(await Deno.readFile(opts.fins)), at), stats: { given: opts.fins } };
  }
  const options = { mode: opts.mode ?? 'full', bridgeCounterbores: true, ...JSON.parse(opts.opts ?? '{}') };
  let built = computeFins(posed, options);
  const at = () => [built.offset.x, built.offset.y, built.offset.z];
  let soup = posed, cutAt = null;
  if (built.counterbores.length) {
    const seated = Float64Array.from(posed, (v, i) => v + at()[i % 3]);
    const c = await cutNegatives({ positions: seated, extras: built.counterbores.map((b) => ({ kind: 'negative', name: 'counterbore steps', positions: b.triangles })) });
    if (c.why || c.cut !== built.counterbores.length) built = computeFins(posed, { ...options, bridgeCounterbores: false });
    else { soup = Float64Array.from(c.positions); cutAt = [0, 0, 0]; }
  }
  return { part: triples(soup, cutAt ?? at()), fins: triples(built.triangles, [0, 0, 0]), stats: built.stats };
}

/** writeThreeMF's bytes, the plate shift on the part, and an id. `locked` is the
 *  CLI's and plugins' one-object form instead of the site's two objects. */
async function model(part, fins, locked = false) {
  // only the two-object form with supports shifts its build items onto the plate:
  // give the other forms the same shift
  let by = [0, 0];
  if (locked || !fins.length) {
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (const p of [...part, ...fins]) for (let k = 0; k < 2; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    by = lo.map((v, k) => Math.max(SEPARATE_CENTRE - (v + hi[k]) / 2, 5 - v));
    const move = (p) => [p[0] + by[0], p[1] + by[1], p[2]];
    part = part.map(move);
    fins = fins.map(move);
  }
  const bytes = new Uint8Array(await (await writeThreeMF(part, fins, 'part', { separate: !locked })).arrayBuffer());
  const xml = new TextDecoder().decode((await unzip(bytes)).get('3D/3dmodel.model'));
  const t = xml.match(/<item [^>]*transform="([^"]+)"/)?.[1].split(' ').map(Number);
  return { bytes, id: await sha(xml), shift: t ? [t[9], t[10]] : by };
}

/** Walls inside the part's object (folded in for GitHub #476, or the one-object
 *  form) carry the part's label: tell them apart by where the line is. */
function roleWith(stranded, shift) {
  if (!stranded.length) return roleOf;
  const testers = new Map();
  return (seg, layer) => {
    const r = roleOf(seg);
    if (r !== 0) return r;
    let inside = testers.get(layer.z);
    if (!inside) testers.set(layer.z, inside = insideAt(stranded, layer.z - (layer.h || 0.2) / 2));
    return inside((seg.x0 + seg.x1) / 2 - shift[0], (seg.y0 + seg.y1) / 2 - shift[1]) ? 1 : 0;
  };
}

async function run(part, fins, supports, label, locked = false) {
  const m = await model(part, fins, locked);
  const t0 = performance.now();
  const solid = await slice(m, profiles, { ...SUPPORT_KINDS[supports], ...SOLID }, cache);
  const normal = await slice(m, profiles, SUPPORT_KINDS[supports], cache);
  const g = parseGcode(solid.gcode), n = parseGcode(normal.gcode);
  const cut = locked ? -Infinity : fins.length ? strandedFrom(fins) : Infinity;
  const stranded = [];
  for (let i = 0; i + 2 < fins.length; i += 3) {
    if (Math.min(fins[i][2], fins[i + 1][2], fins[i + 2][2]) >= cut) stranded.push(fins[i], fins[i + 1], fins[i + 2]);
  }
  const role = roleWith(stranded, m.shift);
  const r = measure(g.layers, { ...RULE, role, thresholds: DEFAULTS.thresholds });
  for (const run of r.runs) {
    for (const k of ['from', 'mid', 'to']) run[k] = [+(run[k][0] - m.shift[0]).toFixed(1), +(run[k][1] - m.shift[1]).toFixed(1), run[k][2]];
  }
  // filament: the supports object, the slicer's Support features, and walls inside
  // the part's object
  let supE = 0, allE = 0;
  for (const layer of n.layers) for (const seg of layer.segs) {
    allE += seg.e;
    if (role(seg, layer) === 1) supE += seg.e;
  }
  console.error(`  ${label}: ${solid.cached && normal.cached ? 'cached' : 'sliced'} ${((performance.now() - t0) / 1000).toFixed(0)}s`);
  // the same rule with twice the reach: what is left unheld even read kindly
  const lax = measure(g.layers, { ...RULE, supportReach: 2 * RULE.supportReach, role });
  return { ...r, conflict: solid.conflict || normal.conflict, lax: { longest: lax.longest, longestStraight: lax.longestStraight, unheldMm: lax.unheldMm, over: lax.over }, supportG: grams(supE), totalG: grams(allE), time: n.time, strandedTris: stranded.length / 3 };
}

const COLS = [['case', 34], ['variant', 9], ['span', 6], ['spans>=10', 9], ['longest', 8], ['loose', 7], ['>=5 n/mm', 11], ['>=10 n/mm', 11], ['>=20 n/mm', 11], ['air/cant/loop', 13], ['unheld mm', 10], ['lax span', 8], ['lax >=10', 9], ['sup g', 7], ['total g', 8], ['time', 7]];
const line = (cells) => cells.map((c, i) => String(c).padEnd(COLS[i][1])).join(' ');
const rows = [];
console.log(line(COLS.map((c) => c[0])));
for (const file of files) {
  const name = file.split('/').pop().replace(/\.(stl|3mf)$/i, '');
  const bytes = await Deno.readFile(file);
  const pos = /\.3mf$/i.test(file)
    ? (await (await import(`${WEB}threemf.js`)).readThreeMF(bytes)).positions : readSTL(bytes);
  for (const p of POSES) {
    const tag = `${name} ${p}`;
    console.error(tag);
    let built;
    try { built = await build(pose(pos, p)); }
    catch (e) { console.log(line([tag, 'ours', `engine failed: ${e.message}`])); continue; }
    const size = extent(built.part);
    if (!fitsA1(size)) { console.log(line([tag, '-', `skipped: ${size.map((v) => v.toFixed(0)).join(' x ')} mm does not fit the A1`])); continue; }
    const variants = {
      // the site's two objects; where the slicer refuses them (the part alone has no
      // first layer), the one-object form, marked ours*
      ours: async () => {
        try { return await run(built.part, built.fins, 'none', 'ours'); }
        catch (e) {
          if (!/refused/.test(e.message)) throw e;
          const r = await run(built.part, built.fins, 'none', 'ours*', true);
          return { ...r, locked: e.message };
        }
      },
      control: () => run(built.part, [], 'none', 'control'),
      ...Object.fromEntries(KINDS.map((k) => [k, () => run(built.part, [], k, k)])),
    };
    for (const v of ONLY.flatMap((v) => (v === 'slicer' ? KINDS : [v]))) {
      let r;
      try {
        if (v === 'ours' && !fitsA1(extent(built.part, built.fins))) throw new Error('part + fins do not fit the A1');
        r = await variants[v]();
      } catch (e) {
        console.log(line([tag, v, e.message]));
        rows.push({ case: tag, variant: v, error: e.message });
        if (opts.json) await Deno.writeTextFile(opts.json, JSON.stringify({ rule: RULE, rows }, null, 1));
        continue;
      }
      const o = (T) => `${r.over[T].n}/${r.over[T].mm.toFixed(0)}`;
      console.log(line([tag, `${v}${r.locked ? '*' : ''}${r.conflict ? '!' : ''}`, r.longestStraight.toFixed(1), r.over[10].straight, r.longest.toFixed(1), r.longestLoose.toFixed(1), o(5), o(10), o(20),
        `${r.over[5].air}/${r.over[5].cantilever}/${r.over[5].loop}`, r.unheldMm.toFixed(0), r.lax.longestStraight.toFixed(1), r.lax.over[10].n, r.supportG.toFixed(1), r.totalG.toFixed(1),
        r.time ? `${(r.time / 60).toFixed(0)}m` : '-']));
      for (const q of r.runs.slice(0, +(opts.runs ?? 0))) {
        console.log(`    ${q.len.toFixed(1)} mm (straight ${q.straight.toFixed(1)}) ${q.kind} (${q.feat}) z ${q.z}  ${q.from.slice(0, 2)} -> ${q.to.slice(0, 2)}`);
      }
      rows.push({ case: tag, variant: v, ...r, stats: v === 'ours' ? built.stats : undefined });
      if (opts.json) await Deno.writeTextFile(opts.json, JSON.stringify({ rule: RULE, rows }, null, 1));
    }
  }
}
