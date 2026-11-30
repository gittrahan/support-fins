/**
 * Time real parts on two builds of the engine: the base (default origin/main) and
 * this checkout. The sweep (prototype/sweep) runs small stress models; this runs
 * the big real parts a user waits on.
 *
 *   deno run -A prototype/perf/time-real.js [--base <ref>] [--runs 3] [--poses flat,x30]
 *        [--coverage 0,0.5,1] [part.stl ...]
 *
 * Each build is the app's call (web/finworker.js): analyze(topo, 45, rot), then
 * buildFins(topo, res, rot, {mode: 'auto', bedPad: true}), with `coverage` added
 * when --coverage is given. Every build runs in its own process, base and head
 * alternately, so neither side gets the other's warm JIT or a quieter minute; the
 * table shows each side's best run. It also prints what each build made (walls,
 * unserved regions, bare area, triangles, a mesh hash) and says where base and
 * head differ, so a speedup can show it changed nothing.
 *
 * Parts: the ones named below, found in prototype/examples/real or web/dev-models
 * (git-ignored, so a linked worktree also looks in the main checkout); the names or
 * paths listed in prototype/perf/parts-extra.txt (git-ignored, one a line: parts we
 * can't name in public); and any .stl paths given. A part that isn't found is named
 * and skipped. Load: other jobs skew timings, so it prints the load average first.
 */
const PARTS = ['tall_medieval_castle_1368053', 'buster', 'voron_filter_housing'];
const SELF = new URL(import.meta.url).pathname;
const HERE = SELF.replace(/\/[^/]+$/, '');
const ROOT = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');

// ---- child: one build, printed as JSON ------------------------------------
if (Deno.args[0] === '--one') {
  const [, web, stl, pose, opts] = Deno.args;
  const { buildTopology, analyze } = await import(`${web}/overhangs.js`);
  const { buildFins } = await import(`${web}/fins.js`);
  const bytes = Deno.readFileSync(stl);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(80, true), pos = new Float32Array(n * 9);
  for (let f = 0; f < n; f++) for (let i = 0; i < 9; i++) pos[f * 9 + i] = dv.getFloat32(84 + f * 50 + 12 + i * 4, true);
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
  const d = (30 * Math.PI) / 180, c = Math.cos(d), s = Math.sin(d);
  const rot = { flat: [1, 0, 0, 0, 1, 0, 0, 0, 1], x30: [1, 0, 0, 0, c, s, 0, -s, c] }[pose];
  const t0 = performance.now();
  const res = analyze(topo, 45, rot);
  const b = buildFins(topo, res, rot, { mode: 'auto', bedPad: true, ...JSON.parse(opts) });
  const ms = performance.now() - t0;
  // FNV-1a over every vertex's float64 bits, as the sweep's mesh hash
  const buf = new DataView(new ArrayBuffer(8));
  let h = 0x811c9dc5;
  for (const tris of [b.triangles, b.padTriangles || []]) {
    for (const v of tris) {
      for (let k = 0; k < 3; k++) { buf.setFloat64(0, v[k]); for (let i = 0; i < 8; i++) h = Math.imul(h ^ buf.getUint8(i), 0x01000193); }
    }
  }
  console.log(JSON.stringify({
    ms: Math.round(ms), tris: n,
    out: {
      walls: (b.props || []).filter((p) => p.line && p.line.length).length,
      unserved: typeof b.unserved === 'number' ? b.unserved : (b.unserved?.length ?? 0),
      bare: Math.round((b.bare?.area ?? 0) * 100) / 100,
      triangles: b.triangles.length / 3 + (b.padTriangles || []).length / 3,
      hash: (h >>> 0).toString(16),
    },
  }));
  Deno.exit(0);
}

// ---- parent ---------------------------------------------------------------
const opt = (name, dflt) => { const i = Deno.args.indexOf(`--${name}`); return i >= 0 ? Deno.args[i + 1] : dflt; };
const valued = new Set(['--base', '--runs', '--poses', '--coverage']);
const given = Deno.args.filter((a, i) => !a.startsWith('--') && !valued.has(Deno.args[i - 1]));
const BASE = opt('base', 'origin/main'), RUNS = Number(opt('runs', 3));
const POSES = opt('poses', 'flat,x30').split(',');
const COVS = opt('coverage', '') ? opt('coverage').split(',').map(Number) : [null];

const sh = (cmd, args) => {
  const o = new Deno.Command(cmd, { args, stdout: 'piped', stderr: 'piped' }).outputSync();
  return { ok: o.success, out: new TextDecoder().decode(o.stdout).trim(), err: new TextDecoder().decode(o.stderr).trim() };
};
const isFile = (p) => { try { return Deno.statSync(p).isFile; } catch { return false; } };

// a linked worktree has no git-ignored parts of its own: look in the main checkout too
const common = sh('git', ['-C', ROOT, 'rev-parse', '--path-format=absolute', '--git-common-dir']).out.replace(/\/\.git\/?$/, '');
const roots = [...new Set([ROOT, common].filter(Boolean))];
const find = (name) => {
  if (name.includes('/')) return isFile(name.replace(/^~/, Deno.env.get('HOME'))) ? name.replace(/^~/, Deno.env.get('HOME')) : null;
  return roots.flatMap((r) => ['prototype/examples/real', 'web/dev-models'].map((d) => `${r}/${d}/${name.replace(/\.stl$/, '')}.stl`)).find(isFile) ?? null;
};
const extra = roots.flatMap((r) => {
  try { return Deno.readTextFileSync(`${r}/prototype/perf/parts-extra.txt`).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')); } catch { return []; }
});
const parts = [], missing = [];
for (const name of new Set(given.length ? given : [...PARTS, ...extra])) {
  const p = find(name);
  if (p) parts.push([p.split('/').pop().replace(/\.stl$/, ''), p]); else missing.push(name);
}
if (missing.length) console.error(`not found, skipped: ${missing.join(', ')}`);
if (!parts.length) { console.error('no parts to time'); Deno.exit(2); }

console.log(`load ${sh('uptime', []).out.replace(/.*load averages?: /, '')}  (timings are noisy above ~3)`);
const busy = sh('pgrep', ['-fl', 'deno|pytest']).out.split('\n').filter((l) => l && !l.includes(SELF));
if (busy.length) console.log(`also running:\n  ${busy.join('\n  ')}`);

const tmp = Deno.makeTempDirSync({ prefix: 'sf-perf.' });
const wt = `${tmp}/base`;
sh('git', ['-C', ROOT, 'fetch', '-q', 'origin']);
const cleanup = () => { sh('git', ['-C', ROOT, 'worktree', 'remove', '--force', wt]); try { Deno.removeSync(tmp, { recursive: true }); } catch { /* gone */ } };
if (!sh('git', ['-C', ROOT, 'worktree', 'add', '-q', '--detach', wt, BASE]).ok) { console.error(`can't check out ${BASE}`); cleanup(); Deno.exit(2); }
// Ctrl-C (or a kill) stops the run between builds; the build it interrupted is dropped
let stopped = null;
for (const sig of ['SIGINT', 'SIGTERM']) Deno.addSignalListener(sig, () => { stopped = sig; });
console.log(`base ${sh('git', ['-C', wt, 'log', '--oneline', '-1']).out.slice(0, 72)}`);
console.log(`head ${sh('git', ['-C', ROOT, 'log', '--oneline', '-1']).out.slice(0, 72)}${sh('git', ['-C', ROOT, 'diff', '--quiet', '--', 'web']).ok ? '' : ' + uncommitted web/ changes'}`);

const one = async (web, stl, pose, cov) => {
  const o = await new Deno.Command(Deno.execPath(), {
    args: ['run', '-A', '--v8-flags=--max-old-space-size=8192', SELF, '--one', web, stl, pose, JSON.stringify(cov == null ? {} : { coverage: cov })],
    stdout: 'piped', stderr: 'piped' }).output();
  if (!o.success) return { error: new TextDecoder().decode(o.stderr).trim().split('\n').slice(-3).join(' | ') || `exit ${o.code}` };
  return JSON.parse(new TextDecoder().decode(o.stdout).trim().split('\n').pop());
};

let differ = 0;
try {
  cases: for (const [name, stl] of parts) {
    for (const pose of POSES) {
      for (const cov of COVS) {
        const label = `${name} ${pose}${cov == null ? '' : ` cov${cov}`}`;
        const runs = { base: [], head: [] };
        for (let i = 0; i < RUNS; i++) {
          // alternate which side goes first, so neither always gets the cooler machine
          const order = i % 2 ? ['head', 'base'] : ['base', 'head'];
          for (const side of order) {
            const r = await one(side === 'base' ? `${wt}/web` : `${ROOT}/web`, stl, pose, cov);
            if (stopped) break cases;
            runs[side].push(r);
          }
        }
        const fail = [...runs.base, ...runs.head].find((r) => r.error);
        if (fail) { console.log(`${label}: ${fail.error}`); continue; }
        const best = (side) => Math.min(...runs[side].map((r) => r.ms));
        const [b, h] = [best('base'), best('head')];
        // every run of both sides must have built the same thing: a build that varies
        // between its own runs is named too, so a "differs" isn't read as the change's
        const outs = (side) => [...new Set(runs[side].map((r) => JSON.stringify(r.out)))];
        const [ob, oh] = [outs('base'), outs('head')];
        const same = ob.length === 1 && oh.length === 1 && ob[0] === oh[0];
        if (!same) differ++;
        const tris = `${Math.round(runs.base[0].tris / 1000)}k`;
        console.log(`${label.padEnd(44)} ${tris.padStart(5)}  base ${(b / 1000).toFixed(2)} s  head ${(h / 1000).toFixed(2)} s  ${(h / b).toFixed(2)}x  ${same ? 'output same' : 'OUTPUT DIFFERS'}`);
        if (!same) {
          for (const [side, o] of [['base', ob], ['head', oh]]) {
            console.log(`    ${side} ${o.join('\n         ')}${o.length > 1 ? `   (varies between its own ${RUNS} runs)` : ''}`);
          }
        }
      }
    }
  }
} finally { cleanup(); }
if (stopped) { console.log(`\nstopped (${stopped})`); Deno.exit(130); }
console.log(`\nbest of ${RUNS} each, base and head alternately, one process a build; output ${differ ? `DIFFERS on ${differ} case(s)` : 'the same on every case'}`);
Deno.exit(differ ? 1 : 0);
