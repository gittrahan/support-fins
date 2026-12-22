// A level ceiling inside a larger sloped sheet (fins/levelpatch.js): the traced fins
// used to run down the sheet's slope there, along or near the slicer's bridge lines.
// It is its own sheet now, and the two keep to their sides of the cut.
import { buildTopology, analyze, fins, block, assert } from './_util.js';
import { PROP } from '../web/prop.js';
import { splitLevelPatches } from '../web/fins/levelpatch.js';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const built = (tris) => {
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: new Float32Array(tris) } : null) });
  return fins.buildFins(topo, analyze(topo, 45, I), I, { mode: 'auto', bedPad: true, tines: true, coverage: 0.5 });
};
const solid = (...args) => [...block(...args)];
const turned = (tris, deg) => {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), o = [...tris];
  for (let i = 0; i < o.length; i += 3) [o[i], o[i + 1]] = [tris[i] * c - tris[i + 1] * s, tris[i] * s + tris[i + 1] * c];
  return o;
};
// a closed slab y0..y1: underside zb(x) over `xs`, flat top at `top`
const slab = (xs, zb, top, y0, y1) => {
  const t = [], quad = (a, b, c, d) => t.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i + 1 < xs.length; i++) {
    const [a, b] = [xs[i], xs[i + 1]], za = zb(a), zc = zb(b);
    quad([a, y0, za], [a, y1, za], [b, y1, zc], [b, y0, zc]);
    quad([a, y0, top], [b, y0, top], [b, y1, top], [a, y1, top]);
    quad([a, y0, za], [b, y0, zc], [b, y0, top], [a, y0, top]);
    quad([a, y1, za], [a, y1, top], [b, y1, top], [b, y1, zc]);
  }
  const [a, b] = [xs[0], xs.at(-1)];
  quad([a, y0, zb(a)], [a, y0, top], [a, y1, top], [a, y1, zb(a)]);
  quad([b, y0, zb(b)], [b, y1, zb(b)], [b, y1, top], [b, y0, top]);
  return t;
};
const span = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
const T30 = Math.tan(Math.PI / 6);
// a `w` x `d` level ceiling at z 25 off a post on its y < 0 side, running on into a
// 30 deg roof 50 long: one sheet, sloped on the whole (its fins run x, down the roof)
const patch = (w, d = 14) => [...solid(0, w + 50, -10, 0, 0, 58),
  ...slab([0, w, w + 50], (x) => (x <= w ? 25 : 25 + (x - w) * T30), 58, -0.01, d)];
// a flat ceiling between two walls, chamfered `m` wide at both sides
const chamfered = (flat, m, s) => [...solid(-10, 0, 0, 30, 0, 60), ...solid(flat + 2 * m, flat + 2 * m + 10, 0, 30, 0, 60),
  ...slab([-0.01, m, m + flat, 2 * m + flat + 0.01], (x) => (x < m ? 25 - (m - x) * s : x > m + flat ? 25 - (x - m - flat) * s : 25), 60, 0, 30)];

const dir = (q) => {
  const [p, r] = [q.line[0], q.line.at(-1)];
  return (Math.atan2(r[1] - p[1], r[0] - p[0]) * 180 / Math.PI + 180) % 180;
};
const off = (deg, want) => Math.abs(((deg - want + 270) % 180) - 90);
const all = (walls, want, what) => assert(walls.length > 0 && walls.every((q) => off(dir(q), want) < 1.5),
  `${what}: runs ${walls.map((q) => dir(q).toFixed(0)).join(',') || 'nowhere'}, expected ${want}`);
const level = (q) => q.line.every((p) => p[2] < 25.5);
const roof = (q) => q.line.some((p) => p[2] > 30);
// every wall's end against every wall running another way, plan centre line distance
const crossGap = (b) => {
  let best = Infinity;
  for (const q of b.props) {
    for (const w of b.props) {
      if (off(dir(q), dir(w)) < 45) continue;
      for (const p of [q.line[0], q.line.at(-1)]) {
        for (let i = 1; i < w.line.length; i++) {
          const [a, c] = [w.line[i - 1], w.line[i]], dx = c[0] - a[0], dy = c[1] - a[1], L = dx * dx + dy * dy;
          const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
          best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
        }
      }
    }
  }
  return best;
};
// two walls side by side: their faces a side clearance apart
const APART = 0.6 + PROP.sideClear - 0.01;

Deno.test('traced level patch: the ceiling is crossed, the roof as before, turned any way about z', () => {
  for (const a of [0, 3, 5, 10, 15, 30, 45]) {
    const b = built(turned(patch(40), a)), fin = b.props.filter((q) => q.traced === 'fin');
    all(fin.filter(level), a + 90, `the ceiling at ${a}`);
    all(fin.filter(roof), a, `the roof at ${a}`);
    assert(fin.filter(level).length === 6 && fin.filter(roof).length === 3, `at ${a}: ${fin.length} fins`);
    assert(b.bare.area < 1, `at ${a}: ${b.bare.area.toFixed(0)} mm2 bare`);
    assert(crossGap(b) >= APART, `at ${a}: a fin ${crossGap(b).toFixed(2)} mm from one of the other piece's`);
  }
});

Deno.test('traced level patch: neither side runs over the cut', () => {
  // two ceilings on one stepped roof
  const b = built([...solid(0, 110, -10, 0, 0, 70), ...slab([0, 30, 50, 80, 110],
    (x) => (x <= 30 ? 25 : x <= 50 ? 25 + (x - 30) * 0.6 : x <= 80 ? 37 : 37 + (x - 80) * 0.6), 70, -0.01, 14)]);
  assert(crossGap(b) >= APART, `ends ${crossGap(b).toFixed(2)} mm from a fin across them`);
  assert(b.bare.area < 1, `${b.bare.area.toFixed(0)} mm2 bare`);
});

Deno.test('traced level patch: a sheet already running the patch\'s way stays whole', () => {
  // a barrel underside, radius 150, between a post and a side block: its level crown
  // is crossed by the walls down its sides as they are
  const b = built([...solid(-10, 0, -4, 30, 0, 60), ...slab(span(0, 70, 140), (x) => 15 + 150 - Math.sqrt(150 * 150 - (x - 35) ** 2), 60, 0, 30),
                   ...solid(0, 70, -4, 0, 40, 60)]);
  assert(b.bare.area < 10, `${b.bare.area.toFixed(0)} mm2 bare`);
  const long = b.props.filter((q) => q.traced === 'fin' && q.span > 25);
  assert(long.length === 5, `${long.length} fins down the barrel's far side, expected one each line`);
});

// a sheet of `cells`: level over i < 0, a 30 deg slope down x past it
const sheet = () => {
  const own = new Map();
  for (let i = -10; i < 10; i++) {
    for (let j = 0; j < 10; j++) own.set(i * 100003 + j, { i, j, n: i < 0 ? [0, 0, -1] : [0.5, 0, -0.866], a: 1 });
  }
  return { id: 0, own, kind: 'area' };
};
const split = (halfWidth, across, S = sheet(), kind = 'area') => {
  const sheets = [S];
  splitLevelPatches(sheets, (T) => Object.assign(T, { kind, halfWidth, area: T.own.size }), {
    level: 0.05, bandHalf: 5, headingOf: () => ({ u: [1, 0] }), acrossOf: () => across,
    cell: 1, minRun: 6.35, tiny: 12,
  });
  return sheets;
};

Deno.test('traced level patch: cut out only where wider than a band and running another way', () => {
  assert(split(5, [0, 1]).length === 1, 'a patch no wider than a band');
  assert(split(9, [0, 1], sheet(), 'band').length === 1, 'a wide ring round a hole stays a band of its sheet');
  assert(split(9, [1, 0]).length === 1, 'a patch running the sheet\'s way');
  const [rest, level] = split(9, [0, 1], Object.assign(sheet(), { halfWidth: 42 }));
  assert(rest.halfWidth === 42 && rest.kind === 'area', 'what is left is not measured again: a border is no ring');
  assert(level.own.size === 100 && rest.own.size === 100, `${level.own.size} + ${rest.own.size} cells`);
  assert(rest.mates === level.mates && rest.mates.has(rest) && rest.mates.has(level), 'the two are cut mates');
  assert(rest.cutRest && !level.cutRest, 'only what is left of the sheet is the rest');
  // (cells -10..-1 are level: cells 0..n-1 of slope are a run of n-1)
  const short = (n) => Object.assign(sheet(), { own: new Map([...sheet().own].filter(([, m]) => m.i < n)) });
  assert(split(9, [0, 1], short(7)).length === 1, 'no cut that leaves a strip too short for a fin');
  assert(split(9, [0, 1], short(8)).length === 2, 'a strip with room for one is cut off');
  // a few sloped cells left beside the patch are no piece of the sheet to hold a cut back
  const sliver = sheet();
  for (let j = 0; j < 5; j++) sliver.own.set(-11 * 100003 + j, { i: -11, j, n: [0.5, 0, -0.866], a: 1 });
  assert(split(9, [0, 1], sliver).length === 2, 'a sliver stopped the cut');
  const flat = sheet();
  for (const m of flat.own.values()) if (m.i > 0) m.n = [0.01, 0, -1];
  assert(split(9, [0, 1], flat).length === 1, 'a sheet level as a whole is laid across its bridge already');
});

Deno.test('traced level patch: chamfered ceilings keep their coverage', () => {
  // [shape, mm2 bare before the cut]
  for (const [flat, m, s, most] of [[30, 3, 0.9, 225], [30, 5, 0.9, 297], [30, 8, 0.7, 368], [14, 8, 0.7, 165]]) {
    const b = built(chamfered(flat, m, s));
    assert(b.bare.area <= most, `${flat} flat, ${m} chamfer: ${b.bare.area.toFixed(0)} mm2 bare, at most ${most}`);
  }
});

// `n` level treads 30 long and 14 wide beside a post, a riser 3 up over 6 after each
const stairs = (n) => {
  const xs = [0], z = [25];
  for (let i = 0; i < n; i++) { xs.push(xs.at(-1) + 30, xs.at(-1) + 36); z.push(z.at(-1), z.at(-1) + 3); }
  const top = z.at(-1) + 10;
  return [...solid(0, xs.at(-1), -10, 0, 0, top), ...slab(xs, (x) => z[xs.indexOf(x)], top, -0.01, 14)];
};

Deno.test('traced level patch: stepped ceilings are not cut into strips with no room for a fin', () => {
  for (const n of [2, 5, 20]) {
    for (const deg of [0, 10, 45]) {
      const b = built(turned(stairs(n), deg));
      assert(b.props.length <= 3 && b.bare.area < 1,
        `${n} treads turned ${deg}: ${b.props.length} walls, ${b.bare.area.toFixed(0)} mm2 bare`);
    }
  }
});

Deno.test('traced level patch: a finger of the rest keeps its own cells', () => {
  // a 14 x 14 level ceiling running on into a 30 deg roof whose downhill is 10 deg off x
  const k = Math.tan(10 * Math.PI / 180);
  const under = (x, y) => 25 + T30 * Math.max(0, (x - 14) + (y - 7) * k);
  const t = [], quad = (a, b, c, d) => t.push(...a, ...b, ...c, ...a, ...c, ...d);
  const V = (i, j) => { const x = i / 2, y = -0.01 + 14.02 * j / 20; return [x, y, under(x, y)]; };
  const U = (p) => [p[0], p[1], 70];
  for (let i = 0; i < 160; i++) {
    for (let j = 0; j < 20; j++) {
      const [a, b, c, d] = [V(i, j), V(i, j + 1), V(i + 1, j + 1), V(i + 1, j)];
      quad(a, b, c, d); quad(U(a), U(d), U(c), U(b));
    }
    quad(V(i, 0), V(i + 1, 0), U(V(i + 1, 0)), U(V(i, 0)));
    quad(V(i, 20), U(V(i, 20)), U(V(i + 1, 20)), V(i + 1, 20));
  }
  for (let j = 0; j < 20; j++) {
    quad(V(0, j), U(V(0, j)), U(V(0, j + 1)), V(0, j + 1));
    quad(V(160, j), V(160, j + 1), U(V(160, j + 1)), U(V(160, j)));
  }
  const b = built([...t, ...solid(0, 80, -10, 0, 0, 70), ...solid(0, 80, 14, 24, 0, 70)]);
  assert(b.bare.area < 120, `${b.bare.area.toFixed(0)} mm2 bare`);
});

Deno.test('traced level patch: a horizontal bore, an arch roof and a wide crown keep their walls', () => {
  const bore = built([...slab(span(0, 30, 30), (x) => (x <= 7 || x >= 23 ? 0 : 15 + Math.sqrt(Math.max(0, 64 - (x - 15) ** 2))), 30, 0, 40)]);
  const axis = bore.props.filter((q) => q.traced === 'fin');
  all(axis, 90, 'bore');
  assert(axis.every((q) => q.span > 35), 'a bore wall cut short');
  const arch = built([...solid(-10, 0, 0, 14, 0, 45), ...solid(40, 50, 0, 14, 0, 45),
                      ...slab(span(-0.01, 40.01, 40), (x) => 20 + 0.6 * Math.sqrt(Math.max(0, 400 - (x - 20) ** 2)), 45, 0, 14)]);
  const over = arch.props.filter((q) => q.traced === 'fin');
  all(over, 0, 'arch');
  assert(over.length === 3, `arch: ${over.length} fins`);
  const wide = built([...solid(-10, 0, 0, 40, 0, 60), ...solid(40, 50, 0, 40, 0, 60),
    ...slab(span(-0.01, 40.01, 120), (x) => 25 + Math.sqrt(150 * 150 - (x - 20) ** 2) - Math.sqrt(150 * 150 - 400), 60, 0, 40)]);
  assert(wide.bare.area < 131, `arch r150: ${wide.bare.area.toFixed(0)} mm2 bare`);
});
