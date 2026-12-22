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
 *     --gap-width <mm> --bad-span <mm>  what makes a bad gap (1.0, 12)
 *     --void-reach <mm>     how far from anything below counts as void (6)
 *     --sweep               also the headline with each setting moved, into --json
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
 * The headline is BAD (straight gaps: longest, count, total) and void mm (line far from
 * anything below, whatever its shape). Neither sees sag, adhesion or removal, and
 * neither has been checked against a print. The rule and thresholds are in measure.js. Coordinates of runs are the site's:
 * the posed part centred on the origin, z = 0 at its bottom. One slice at a time.
 */
import { DEFAULTS, measure, parseGcode, roleOf } from './measure.js';
import { model, pose, splitByFins, triples } from './prep.js';
import { loadProfiles } from './profiles.js';
import { grams, sha, slice, SOLID, SUPPORT_KINDS } from './slice.js';

const VALUED = ['--poses', '--mode', '--opts', '--web', '--slicer', '--support-angle', '--only',
  '--overlap', '--reach', '--gap-width', '--bad-span', '--void-reach', '--cache', '--json', '--runs', '--fins'];
let SWEEPING = false;
const opts = {}, files = [];
for (let i = 0; i < Deno.args.length; i++) {
  const a = Deno.args[i];
  if (VALUED.includes(a)) {
    if (i + 1 >= Deno.args.length) throw new Error(`${a} needs a value`);
    opts[a.slice(2)] = Deno.args[++i];
  } else if (a === '--sweep') SWEEPING = true;
  else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
  else files.push(a);
}
if (!files.length) throw new Error('usage: run.js part.stl... (see the header)');
const POSES = (opts.poses ?? 'up,X30').split(',');
const ONLY = (opts.only ?? 'ours,slicer,control').split(',');
const KINDS = (opts.slicer ?? 'tree').split(',');
if (KINDS.some((k) => !SUPPORT_KINDS[k] || k === 'none')) throw new Error('--slicer takes tree, normal, snug');
const RULE = { minOverlap: +(opts.overlap ?? DEFAULTS.minOverlap), supportReach: +(opts.reach ?? DEFAULTS.supportReach),
  gapWidth: +(opts['gap-width'] ?? DEFAULTS.gapWidth), badSpan: +(opts['bad-span'] ?? DEFAULTS.badSpan),
  voidReach: +(opts['void-reach'] ?? DEFAULTS.voidReach) };
/** --sweep: the headline again with one setting moved at a time. */
const SWEEP = [['reach', 'supportReach', [0.4, 0.6, 0.8, 1.0]], ['width', 'gapWidth', [0.8, 1.2, 1.5]], ['span', 'badSpan', [10, 14, 15, 20]], ['void', 'voidReach', [4, 5, 7, 8]]];
const cache = opts.cache ?? new URL('./out', import.meta.url).pathname;

const WEB = opts.web ? new URL(opts.web.replace(/\/?$/, '/'), `file://${Deno.cwd()}/`).pathname
  : new URL('../../web/', import.meta.url).pathname;
const { computeFins } = await import(`${WEB}../plugins/shared/engine/fins_entry.js`);
const { readSTL } = await import(`${WEB}stl.js`);
const { writeThreeMF, strandedFrom, SEPARATE_CENTRE } = await import(`${WEB}threemf.js`);
const { unzip } = await import(`${WEB}zip.js`);
const WRITER = { writeThreeMF, unzip, SEPARATE_CENTRE };
const { cutNegatives } = await import(`${WEB}cut.js`);

const profiles = await loadProfiles(cache);
if (opts['support-angle']) profiles.process.support_threshold_angle = opts['support-angle'];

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

async function run(part, fins, supports, label, locked = false) {
  const m = await model(part, fins, WRITER, locked);
  m.id = await sha(m.xml);
  const t0 = performance.now();
  const solid = await slice(m, profiles, { ...SUPPORT_KINDS[supports], ...SOLID }, cache);
  const normal = await slice(m, profiles, SUPPORT_KINDS[supports], cache);
  const g = parseGcode(solid.gcode), n = parseGcode(normal.gcode);
  const cut = locked ? -Infinity : fins.length ? strandedFrom(fins) : Infinity;
  const stranded = [];
  for (let i = 0; i + 2 < fins.length; i += 3) {
    if (Math.min(fins[i][2], fins[i + 1][2], fins[i + 2][2]) >= cut) stranded.push(fins[i], fins[i + 1], fins[i + 2]);
  }
  const gl = splitByFins(g.layers, stranded, m.shift);
  const r = measure(gl, { ...RULE, thresholds: DEFAULTS.thresholds });
  for (const list of [r.runs, r.gaps]) for (const run of list) {
    for (const k of ['from', 'mid', 'to']) if (run[k]) run[k] = [+(run[k][0] - m.shift[0]).toFixed(1), +(run[k][1] - m.shift[1]).toFixed(1), run[k][2]];
  }
  const sweep = [];
  if (SWEEPING) for (const [name, key, values] of SWEEP) for (const value of values) {
    const q = measure(gl, { ...RULE, [key]: value });
    sweep.push({ name, value, badLongest: q.badLongest, badCount: q.badCount, voidMm: q.voidMm });
  }
  // filament: the supports object, the slicer's Support features, and walls inside
  // the part's object
  let supE = 0, allE = 0;
  for (const layer of splitByFins(n.layers, stranded, m.shift)) for (const seg of layer.segs) {
    allE += seg.e;
    if (roleOf(seg) === 1) supE += seg.e;
  }
  console.error(`  ${label}: ${solid.cached && normal.cached ? 'cached' : 'sliced'} ${((performance.now() - t0) / 1000).toFixed(0)}s`);
  return { ...r, sweep, conflict: solid.conflict || normal.conflict, supportG: grams(supE), totalG: grams(allE), time: n.time, strandedTris: stranded.length / 3 };
}

const COLS = [['case', 34], ['variant', 9], ['BAD long', 9], ['BAD n', 6], ['BAD mm', 7], ['void mm', 8], ['far mm', 7], ['span', 6], ['longest', 8], ['>=5 n/mm', 11], ['>=20 n/mm', 11], ['unheld mm', 10], ['sup g', 7], ['total g', 8], ['time', 7]];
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
          if (!/empty (first|initial) layer/i.test(e.message)) throw e;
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
      console.log(line([tag, `${v}${r.locked ? '*' : ''}${r.conflict ? '!' : ''}`, r.badLongest.toFixed(1), r.badCount, r.badMm.toFixed(0), r.voidMm.toFixed(0), r.farMm.toFixed(0),
        r.longestStraight.toFixed(1), r.longest.toFixed(1), o(5), o(20), r.unheldMm.toFixed(0), r.supportG.toFixed(1), r.totalG.toFixed(1),
        r.time ? `${(r.time / 60).toFixed(0)}m` : '-']));
      for (const q of r.gaps.slice(0, +(opts.runs ?? 0))) {
        console.log(`    bad gap ${q.len.toFixed(1)} mm, ${q.width} mm from anything (${q.feat}) z ${q.z}  ${q.from.slice(0, 2)} -> ${q.to.slice(0, 2)}`);
      }
      for (const q of r.runs.slice(0, +(opts.runs ?? 0))) {
        console.log(`    run ${q.len.toFixed(1)} mm (straight ${q.straight.toFixed(1)}) ${q.kind} (${q.feat}) z ${q.z}  ${q.from.slice(0, 2)} -> ${q.to.slice(0, 2)}`);
      }
      rows.push({ case: tag, variant: v, ...r, stats: v === 'ours' ? built.stats : undefined });
      if (opts.json) await Deno.writeTextFile(opts.json, JSON.stringify({ rule: RULE, rows }, null, 1));
    }
  }
}
