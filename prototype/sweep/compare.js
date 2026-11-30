/**
 * Diff two sweep.js runs and sort every difference into BLOCKING regressions vs
 * informational changes.
 *
 *   deno run -A prototype/sweep/compare.js <base.json> <head.json> [--changed <keys.json>]
 *        [--slow <keys.json>] [--retimed <base2.json,base3.json> <head2.json,head3.json>]
 *
 * Exit 1 when anything blocks. "Blocks" means the branch supports LESS than the
 * base somewhere -- the kind of loss a check on the complaint's own part never
 * shows. A deliberate trade (e.g. fewer walls on purpose) still shows up here and
 * has to be explained in the PR; that's the point. `--changed` writes the keys of
 * every case that differs, for vs-base.sh to export and run check_stl.py on.
 *
 * Mesh identity is reported on its own line: `hash` (sweep.js) is left out of the
 * metric comparison, so a base swept before hashes existed still compares on the
 * metrics. A case whose metrics match but whose mesh differs counts as changed
 * (the check_stl pass looks at it) and is listed under info.
 *
 * Speed: a case more than SLOW_X times the base's time AND over SLOW_MS blocks, so
 * a slowdown can't merge unnoticed (the sweep always recorded ms; nothing read it).
 * One timed run is noisy, so vs-base.sh re-times the flagged cases (`--slow` writes
 * their keys, `--slow-only` exits after that) and passes the extra runs in with
 * `--retimed`: each side is then judged on its best run.
 */
const ci = Deno.args.indexOf('--changed');
const changedOut = ci >= 0 ? Deno.args[ci + 1] : null;
const flag = (f) => { const i = Deno.args.indexOf(f); return i >= 0 ? Deno.args[i + 1] : null; };
const positional = Deno.args.filter((a, i) => !a.startsWith('--') && !['--changed', '--slow', '--retimed'].includes(Deno.args[i - 1]) &&
  Deno.args[i - 2] !== '--retimed');              // --retimed takes two values
const [baseF, headF] = positional;
const B = JSON.parse(Deno.readTextFileSync(baseF));
const H = JSON.parse(Deno.readTextFileSync(headF));

// Thresholds: small enough to catch one lost wall or a dropped tine row, large
// enough that float-level wobble in a wall end doesn't cry wolf.
const LEN_MM = 5, LEN_FRAC = 0.05;            // wall length lost
const TINE_N = 3, TINE_FRAC = 0.05;           // tines lost
const LOWTINE_MM = 0.1;                       // lowest tine rising (base grip)
const LOWTINE_REL = 0.05;                     // ...or 5% of its height (web/prop/raster.js gripRise)
// Overhang coverage (sweep.js `cov`, check_stl's metric) is what the proxies
// above stand in for. Losing >2 points blocks (check_diff's rule). And when
// coverage HELD (within COV_HELD of base, or better), lost tines / wall length
// are a layout trade, not a loss -- tube X25 sparse gives up a wedge's tines for
// real walls and covers 51% -> 76%. They are listed under info as a trade.
const COV_PTS = 2, COV_HELD = 0.5;
// Full coverage cases (sweep.js --full) also report bare area and walls inside the
// part. More deep walls, or the deepest going over 0.1 mm deeper, always blocks. Bare area blocks past 50 mm2 and 5%: small
// shifts are normal when one wall moves.
const BARE_MM2 = 50, BARE_FRAC = 0.05, DEEP_MM = 0.1;
// Speed: more than 2x the base's time and over a second. Below a second a 2x is
// mostly JIT and load noise; above it the user waits.
const SLOW_X = 2, SLOW_MS = 1000;

// Best time per case over this run and any re-timed runs (vs-base.sh --retimed).
const ri = Deno.args.indexOf('--retimed');
const reruns = (list) => (list ? list.split(',').filter(Boolean).map((f) => JSON.parse(Deno.readTextFileSync(f))) : []);
const [BR, HR] = ri >= 0 ? [reruns(Deno.args[ri + 1]), reruns(Deno.args[ri + 2])] : [[], []];
const best = (D, runs, k) => Math.min(D[k].ms ?? Infinity, ...runs.map((r) => r[k]?.ms ?? Infinity));
const runsOf = (runs, k) => 1 + runs.filter((r) => r[k]?.ms != null).length;
const isSlow = (b, h) => Number.isFinite(b) && Number.isFinite(h) && h > SLOW_X * b && h > SLOW_MS;   // a row with no ms isn't judged
const slowKeys = Object.keys(B).filter((k) => H[k] && !B[k].error && !H[k].error && isSlow(best(B, BR, k), best(H, HR, k)));
const slowOut = flag('--slow');
if (slowOut) Deno.writeTextFileSync(slowOut, JSON.stringify(slowKeys));
if (Deno.args.includes('--slow-only')) {
  console.log(`${slowKeys.length} case(s) over ${SLOW_X}x the base's time and ${SLOW_MS} ms`);
  Deno.exit(0);
}

const blocking = { slow: [], error: [], unserved: [], cov: [], wallLen: [], tines: [], lowTine: [], deep: [], bare: [], vanished: [] };
const info = { mesh: [], traded: [], covUp: [], walls: [], squat: [], tinesUp: [], lenUp: [], lowTineDown: [], lowTopDown: [], grams: [], deepDown: [], bareDown: [] };
const changed = [];
for (const k of slowKeys) {
  const n = Math.min(runsOf(BR, k), runsOf(HR, k));
  blocking.slow.push([k, `${best(B, BR, k)} -> ${best(H, HR, k)} ms${n > 1 ? ` (best of ${n})` : ''}`]);
}
let identical = 0;
let hashed = 0, sameMesh = 0;
const strip = (r) => JSON.stringify({ ...r, ms: 0, hash: undefined });

for (const k of Object.keys(B)) {
  const b = B[k], h = H[k];
  if (!h) { blocking.vanished.push([k, 'case missing from head']); continue; }
  const meshDiffers = b.hash != null && h.hash != null && b.hash !== h.hash;
  if (b.hash != null && h.hash != null) { hashed++; if (!meshDiffers) sameMesh++; }
  if (strip(b) === strip(h)) {
    if (!meshDiffers) { identical++; continue; }
    info.mesh.push([k, `${b.hash} -> ${h.hash}`]);
  }
  changed.push(k);
  if (h.error && !b.error) { blocking.error.push([k, h.error]); continue; }
  if (b.error) continue;
  const lost = (x, y, n, f) => x - y > Math.max(n, f * x);
  if (h.unserved > b.unserved) blocking.unserved.push([k, `${b.unserved} -> ${h.unserved} unserved regions`]);
  const hasCov = b.cov != null && h.cov != null;
  if (hasCov && b.cov - h.cov > COV_PTS) blocking.cov.push([k, `${b.cov} -> ${h.cov} %`]);
  if (hasCov && h.cov - b.cov > COV_PTS) info.covUp.push([k, `${b.cov} -> ${h.cov} %`]);
  const held = hasCov && h.cov >= b.cov - COV_HELD;
  const proxy = (cat, d) => (held ? info.traded.push([k, `${d}, coverage ${b.cov} -> ${h.cov} %`]) : blocking[cat].push([k, d]));
  if (lost(b.wallLen, h.wallLen, LEN_MM, LEN_FRAC)) proxy('wallLen', `wall ${b.wallLen} -> ${h.wallLen} mm`);
  if (lost(b.tines, h.tines, TINE_N, TINE_FRAC)) proxy('tines', `tines ${b.tines} -> ${h.tines}`);
  if (b.lowTine != null && (h.lowTine == null || h.lowTine > b.lowTine + Math.max(LOWTINE_MM, LOWTINE_REL * b.lowTine))) {
    blocking.lowTine.push([k, `${b.lowTine} -> ${h.lowTine ?? 'none'} mm`]);
  }
  if (b.deep != null && h.deep != null) {
    if (h.deep > b.deep || h.deepMax > b.deepMax + DEEP_MM) blocking.deep.push([k, `${b.deep} -> ${h.deep} walls inside the part, deepest ${b.deepMax} -> ${h.deepMax} mm`]);
    if (h.deep < b.deep) info.deepDown.push([k, `${b.deep} -> ${h.deep}`]);
    if (h.bare - b.bare > Math.max(BARE_MM2, BARE_FRAC * b.bare)) blocking.bare.push([k, `${b.bare} -> ${h.bare} mm2 bare`]);
    if (b.bare - h.bare > Math.max(BARE_MM2, BARE_FRAC * b.bare)) info.bareDown.push([k, `${b.bare} -> ${h.bare} mm2`]);
  }
  if (h.walls !== b.walls) info.walls.push([k, `${b.walls} -> ${h.walls}`]);
  if (h.squat !== b.squat) info.squat.push([k, `${b.squat} -> ${h.squat}`]);
  if (h.tines > b.tines) info.tinesUp.push([k, `${b.tines} -> ${h.tines}`]);
  if (h.wallLen > b.wallLen + LEN_MM) info.lenUp.push([k, `${b.wallLen} -> ${h.wallLen}`]);
  if (b.lowTine != null && h.lowTine != null && h.lowTine < b.lowTine - LOWTINE_MM) info.lowTineDown.push([k, `${b.lowTine} -> ${h.lowTine}`]);
  if (b.lowTop != null && h.lowTop != null && h.lowTop < b.lowTop - 0.1) info.lowTopDown.push([k, `${b.lowTop} -> ${h.lowTop}`]);
  if (Math.abs(h.grams - b.grams) > 0.5) info.grams.push([k, `${b.grams} -> ${h.grams} g`]);
}

const sum = (D, f) => Object.values(D).reduce((s, r) => s + (r[f] || 0), 0);
const n = Object.keys(B).length;
console.log(`${n} cases: ${identical} identical, ${changed.length} changed`);
console.log(hashed ? `meshes  ${sameMesh}/${hashed} byte-identical to base` : 'meshes  not compared (base run has no mesh hash)');
console.log(`totals  tines ${sum(B, 'tines')} -> ${sum(H, 'tines')}   wall length ${Math.round(sum(B, 'wallLen'))} -> ${Math.round(sum(H, 'wallLen'))} mm` +
            `   plastic ${Math.round(sum(B, 'grams'))} -> ${Math.round(sum(H, 'grams'))} g   time ${sum(B, 'ms')} -> ${sum(H, 'ms')} ms`);
const both = Object.keys(B).filter((k) => B[k].cov != null && H[k]?.cov != null);
const mean = (D) => (both.length ? (both.reduce((s, k) => s + D[k].cov, 0) / both.length).toFixed(1) : 'n/a');
console.log(`mean overhang coverage ${mean(B)}% -> ${mean(H)}%  (${both.length} cases with overhangs)`);

if (both.some((k) => B[k].deep != null)) {
  console.log(`full coverage  bare ${sum(B, 'bare')} -> ${sum(H, 'bare')} mm2   walls inside the part ${sum(B, 'deep')} -> ${sum(H, 'deep')}`);
}

const LABEL = {
  slow: `case got SLOWER (>${SLOW_X}x and >${SLOW_MS} ms)`,
  deep: 'walls INSIDE the part rose', bare: 'bare area ROSE',
  deepDown: 'walls inside the part fell', bareDown: 'bare area fell',
  mesh: 'mesh changed, metrics identical',
  error: 'NEW CRASH', unserved: 'overhang region went UNSERVED', cov: `overhang coverage LOST (>${COV_PTS} pts)`,
  traded: 'tines/wall lost, coverage held (trade)', covUp: `overhang coverage gained (>${COV_PTS} pts)`,
  wallLen: 'wall length LOST (coverage fell)',
  tines: 'tines LOST (coverage fell)', lowTine: 'lowest tine ROSE (base grip)', vanished: 'case missing',
  walls: 'wall count changed', squat: 'squat walls changed', tinesUp: 'tines gained', lenUp: 'wall length gained',
  lowTineDown: 'lowest tine lowered', lowTopDown: 'walls reach lower', grams: 'plastic changed >0.5g',
};
let blocked = 0;
console.log('\nBLOCKING (the branch supports less than the base):');
for (const [cat, rows] of Object.entries(blocking)) {
  blocked += rows.length;
  console.log(`  ${rows.length ? '✗' : '✓'} ${LABEL[cat]}: ${rows.length}`);
  for (const [k, d] of rows) console.log(`      ${k.padEnd(40)} ${d}`);
}
console.log('\ninfo:');
for (const [cat, rows] of Object.entries(info)) {
  console.log(`    ${LABEL[cat]}: ${rows.length}`);
  if (cat === 'mesh' || cat === 'deepDown' || cat === 'bareDown' || (cat === 'traded' && Deno.args.includes('--trades'))) for (const [k, d] of rows) console.log(`      ${k.padEnd(40)} ${d}`);
}

if (changedOut) Deno.writeTextFileSync(changedOut, JSON.stringify(changed));
console.log(blocked ? `\n${blocked} blocking regression(s).` : '\nNo blocking regressions.');
Deno.exit(blocked ? 1 : 0);
