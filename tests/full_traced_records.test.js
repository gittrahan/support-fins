// Full coverage on traced fins: what each build hands the page and the exporters.
import { loadModel, analyze, fins, rotX, assert } from './_util.js';

import { PROP } from '../web/prop.js';

const { deepWalls } = await import('../prototype/sweep/deep.js');
const { liveProgress, stopOpts } = await import('../web/fins/progress.js');

const OPTS = { mode: 'full', bedPad: true, tines: true, tineDensity: 0, layerHeight: 0.2 };
// (both hold traced fins and fill walls; ushape a rim fin too)
const SCENES = [['torus', 30], ['ushape', 30], ['hexprism', 30], ['tube', 60]];
const built = (name, deg, extra = {}) => {
  const topo = loadModel(name), rot = rotX(deg), res = analyze(topo, 45, rot);
  return { topo, rot, res, b: fins.buildFins(topo, res, rot, { ...OPTS, ...extra }) };
};

Deno.test('full traced records: each fin owns its triangles, so removing one removes exactly it', () => {
  for (const [name, deg] of SCENES) {
    const { b } = built(name, deg);
    const owner = new Int32Array(b.triangles.length).fill(-1);
    assert(new Set(b.fins.map((f) => f.id)).size === b.fins.length, `${name}: two fins share an id`);
    for (const f of b.fins) {
      // a fin's own triangles close up: every edge met once each way
      const edges = new Map();
      for (const [lo, hi] of f.triRanges) {
        assert(lo >= 0 && hi <= b.triangles.length && (hi - lo) % 3 === 0, `${name}: fin ${f.id} range ${lo}-${hi}`);
        for (let i = lo; i < hi; i += 3) {
          for (let e = 0; e < 3; e++) {
            assert(owner[i + e] === -1, `${name}: fins ${f.id} and ${owner[i + e]} share triangles`);
            const [p, q] = [b.triangles[i + e], b.triangles[i + ((e + 1) % 3)]].map((v) => v.slice(0, 3).map((x) => Math.round(x * 1e4)).join());
            if (p !== q) edges.set(p < q ? `${p}|${q}` : `${q}|${p}`, (edges.get(p < q ? `${p}|${q}` : `${q}|${p}`) ?? 0) + (p < q ? 1 : -1));
          }
          owner[i] = owner[i + 1] = owner[i + 2] = f.id;
        }
      }
      assert([...edges.values()].every((v) => v === 0), `${name}: fin ${f.id} is left open without the rest`);
    }
    assert(owner.every((v) => v >= 0), `${name}: triangles that belong to no fin`);
  }
});

Deno.test('full traced records: no wall body runs inside the part', () => {
  for (const [name, deg] of SCENES) {
    const { topo, rot, res, b } = built(name, deg);
    const deep = deepWalls(topo.pos, rot, res.offset, b.fins, b.triangles);
    assert(deep.walls === 0, `${name}: ${deep.walls} walls inside the part, to ${deep.max.toFixed(2)} mm`);
  }
});

// closest plan distance between two wall-top lines
const planGap = (a, b) => {
  const toSeg = (p, s, t) => {
    const dx = t[0] - s[0], dy = t[1] - s[1], L = dx * dx + dy * dy;
    const u = L ? Math.max(0, Math.min(1, ((p[0] - s[0]) * dx + (p[1] - s[1]) * dy) / L)) : 0;
    return Math.hypot(p[0] - s[0] - u * dx, p[1] - s[1] - u * dy);
  };
  let gap = Infinity;
  for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) {
    gap = Math.min(gap, toSeg(a[i], b[j - 1], b[j]), toSeg(a[i - 1], b[j - 1], b[j]), toSeg(b[j], a[i - 1], a[i]), toSeg(b[j - 1], a[i - 1], a[i]));
  }
  return gap;
};

Deno.test('full traced records: a fill wall stands off every traced and rim fin', () => {
  let fills = 0, rims = 0;
  for (const [name, deg] of SCENES) {
    const { b } = built(name, deg);
    const traced = b.fins.filter((f) => f.traced && !f.fill);
    rims += traced.filter((f) => f.traced === 'rim').length;
    for (const w of b.fins.filter((f) => f.fill)) {
      fills++;
      for (const f of traced) {
        const gap = planGap(w.line, f.line);
        assert(gap >= PROP.th / 2 + PROP.sideClear, `${name}: a fill wall ${gap.toFixed(2)} mm from a ${f.traced} fin`);
      }
    }
  }
  assert(fills > 0 && rims > 0, `precondition: ${fills} fill walls, ${rims} rim fins`);
});

Deno.test('full traced records: the coverage slider spaces the fins, and denser leaves no more bare', () => {
  const at = (coverage) => built('plate', 30, { coverage }).b;
  const [a, m, z] = [at(0), at(0.5), at(1)];
  const n = (b) => b.fins.filter((f) => f.traced === 'fin').length;
  assert(n(a) < n(m) && n(m) < n(z), `parallel fins ${n(a)}, ${n(m)}, ${n(z)}`);
  assert(z.bare.area <= m.bare.area + 1, `bare ${m.bare.area.toFixed(0)} -> ${z.bare.area.toFixed(0)} mm2`);
});

Deno.test('full traced records: Stop part-way builds the fins and exactly the fill walls shown', () => {
  const topo = loadModel('torus'), rot = rotX(30), res = analyze(topo, 45, rot);
  const msgs = [], progress = liveProgress(OPTS, (m) => msgs.push(m));
  const whole = fins.buildFins(topo, res, rot, { ...OPTS, progress });
  assert(progress.shown > 3, `precondition: ${progress.shown} fill walls shown`);
  const k = progress.shown >> 1, stopped = fins.buildFins(topo, res, rot, stopOpts(OPTS, k));
  const lines = (b, fill) => b.fins.filter((f) => !!f.fill === fill && f.kind !== 'wedge').map((f) => JSON.stringify(f.line));
  assert(lines(stopped, false).join() === lines(whole, false).join(), 'the traced fins changed');
  assert(lines(stopped, true).length === k, `${lines(stopped, true).length} fill walls after stopping at ${k}`);
  assert(stopped.fill.stopped === true, 'the build does not say it was stopped');
});
