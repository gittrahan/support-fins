// Interface gap (GitHub #428, web/prop/crestlift.js): PROP.ifaceGap 0 raises the
// interface over flat contacts, after the build, until it touches the part. Pinned here:
//   - the build is the plain one: the same walls, vertex for vertex, but for crests and
//     the body tops under them moved straight up;
//   - the interface touches the part and never enters it, sampled over its faces, under
//     tilted, curved and stepped undersides;
//   - it is still one layer, closed, with the body that layer off the part;
//   - everything that is not a flat contact is unchanged: slopes, Everywhere, off;
//   - the page's strings are translated.
import { WEB, assert, block, loadModel, analyze, fins, prop, rotX, rotY, isClosed } from './_util.js';
import { insidePart, solidClearance } from '../web/inside.js';
import { liftCrests } from '../web/prop/crestlift.js';
import { surfaceZsAt } from '../web/prop/surface.js';
import { seatedPartTris } from '../web/fins/seating.js';
import { partitionSupportMaterials } from '../web/support-materials.js';

const { drawnWall } = await import(`${WEB}draw.js`);
const { PROP, splitInterface } = prop;
const mul = (A, B) => { const o = []; for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) o.push(A[r] * B[c * 3] + A[r + 3] * B[c * 3 + 1] + A[r + 6] * B[c * 3 + 2]); return o; };

function build(name, rot, { ifaceGap = 0, iface = 'flat', mode = 'auto', layerHeight = 0.2, propGap = 0.2, opts = {}, ...tunables } = {}) {
  const topo = loadModel(name), res = analyze(topo, 45, rot);
  try {
    const b = fins.buildFins(topo, res, rot, { mode, bedPad: true, layerHeight, ...opts,
      tunables: { iface, ifaceGap, propGap, ...tunables } });
    return { ...b, ...splitInterface(b.triangles), topo, rot, off: res.offset, part: seatedPartTris(topo, rot, res.offset) };
  } finally { fins.applyTunables({ iface: false, ifaceGap: null, propGap: 0.2, separateTines: false }); }
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v[0] === b[i][0] && v[1] === b[i][1] && v[2] === b[i][2]);

/** How far the crest's faces reach into the part, sampled every 0.1 mm: the deepest
 *  underside found between the crest's bottom and its face. */
function depthIn(iface, part) {
  let deep = 0;
  for (let i = 0; i < iface.length; i += 3) {
    const [A, B, C] = [iface[i], iface[i + 1], iface[i + 2]];
    if (Math.max(A[2], B[2], C[2]) - Math.min(A[2], B[2], C[2]) > 0.15) continue;   // a side
    const n = Math.ceil(Math.max(...[[A, B], [B, C], [C, A]].map(([p, q]) => Math.hypot(p[0] - q[0], p[1] - q[1]))) / 0.1);
    for (let u = 0; u <= n; u++) for (let v = 0; u + v <= n; v++) {
      const a = u / n, b = v / n, c = 1 - a - b, at = (k) => a * A[k] + b * B[k] + c * C[k];
      for (const z of surfaceZsAt(part, at(0), at(1))) if (z < at(2) && z > at(2) - 0.19) deep = Math.max(deep, at(2) - z);
    }
  }
  return deep;
}

/** `on` is `plain` with crests and the body tops under them moved up, nothing else. */
function checkOnlyRaised(plain, on) {
  assert(on.triangles.length === plain.triangles.length, `${on.triangles.length} vertices, ${plain.triangles.length} plain`);
  assert(JSON.stringify(on.fins) === JSON.stringify(plain.fins), 'the fin records differ');
  assert(JSON.stringify(on.bare) === JSON.stringify(plain.bare), 'the bare area differs');
  let up = 0;
  on.triangles.forEach((v, i) => {
    const w = plain.triangles[i], dz = v[2] - w[2];
    assert(v[0] === w[0] && v[1] === w[1] && v[3] === w[3], 'a vertex moved sideways');
    assert(dz >= 0 && dz <= 1.5 * plain.gap + 1e-9, `a vertex moved ${dz}`);
    if (dz > 0) up++;
  });
  assert(up > 0, 'nothing was raised');
}

const R96 = mul(rotY(7), rotX(96));
const CASES = [
  ['portal', rotX(90)], ['plus', rotX(90)], ['lowledge', rotX(0)], ['lbracket', rotY(8)], ['staircase', rotY(8)], ['plate', rotX(5)],
  // curved undersides, and the poses where raising during the build changed the rows picked
  ['tube', rotX(90)], ['tube', rotX(8)], ['tube', R96], ['ramp', R96], ['torus', rotX(8)], ['cylinder', rotX(99)], ['arch', rotY(95)], ['portal', rotX(99)],
];
const WAYS = { auto: { mode: 'auto' }, prop: { mode: 'prop' }, 'full + long walls': { mode: 'full', opts: { longWalls: true } },
  'full + separate walls': { mode: 'full', opts: { separateWalls: true } }, 'full + curved walls': { mode: 'full', opts: { curvedWalls: true } } };
for (const [name, rot] of CASES) {
  Deno.test(`interface gap 0: ${name} ${[...rot].map((v) => v.toFixed(2)).slice(4, 6)} -- the plain build, its interfaces raised to touch and never enter`, () => {
    let some = 0;
    for (const [way, o] of Object.entries(WAYS)) {
      // 0.12 mm layers: the body then stands closer to the part than a weld check allows
      for (const [layerHeight, propGap] of way === 'auto' ? [[0.2, 0.2], [0.12, 0.24]] : [[0.2, 0.2]]) {
        const plain = build(name, rot, { ...o, ifaceGap: null, layerHeight, propGap });
        if (!plain.iface.length) continue;
        some++;
        const on = build(name, rot, { ...o, layerHeight, propGap });
        checkOnlyRaised({ ...plain, gap: propGap }, on);
        assert(isClosed(on.body) && isClosed(on.iface), `${way}: not closed`);
        const near = solidClearance(on.topo, rot, on.off, on.iface, 0.3);
        assert(near && near.d < 0.01, `${way}: the interface stops ${near?.d} mm off the part`);
        const deep = depthIn(on.iface, on.part), was = depthIn(plain.iface, plain.part);
        assert(deep <= was + 0.01, `${way}: the interface runs ${deep} mm into the part (${was} plain)`);
      }
    }
    assert(some > 0, 'no flat contact in any mode: this proves nothing');
  });
}

Deno.test('interface gap 0: every flat contact of a level ceiling is on it, one layer thick', () => {
  for (const [layerHeight, propGap] of [[0.2, 0.2], [0.12, 0.24]]) {
    const plain = build('portal', rotX(90), { ifaceGap: null, layerHeight, propGap });
    const on = build('portal', rotX(90), { layerHeight, propGap });
    const top = (t) => t.reduce((m, v) => Math.max(m, v[2]), -Infinity);
    const ceiling = top(plain.iface) + propGap;
    for (const v of on.iface) {
      assert(Math.abs(v[2] - ceiling) < 1e-6 || Math.abs(v[2] - (ceiling - layerHeight - 0.01)) < 1e-6, `an interface corner at ${v[2]}, ceiling ${ceiling}`);
    }
    assert(Math.abs(top(on.body) - (ceiling - layerHeight)) < 1e-6, `body top ${top(on.body)}, want a layer under ${ceiling}`);
  }
});

Deno.test('interface gap 0: slopes, Everywhere, Tines only, resin and off build exactly what they did', () => {
  for (const [name, rot, iface, more] of [['cube', rotX(35), 'flat'], ['portal', rotX(90), 'all'], ['portal', rotX(90), false], ['portal', rotX(90), 'tines'],
    ['portal', rotX(90), 'flat', { tineDir: 'vertical' }]]) {
    try {
      const a = build(name, rot, { iface, ifaceGap: null, ...more }), b = build(name, rot, { iface, ...more });
      assert(same(a.triangles, b.triangles), `${name} ${iface}: the interface gap moved something`);
    } finally { fins.applyTunables({ tineDir: 'horizontal' }); }
  }
});

// Hand-placed walls: the page raises them once they all stand (web/ui/walls.js sweepDrawn).
function drawn(part, a, b, opts = {}) {
  PROP.iface = 'flat';
  try {
    const r = drawnWall(a, b, part, 0, opts);
    assert(r.ok, r.reason);
    PROP.ifaceGap = 0;
    const on = liftCrests(r.tris, part);
    PROP.ifaceGap = null;
    assert(liftCrests(r.tris, part) === r.tris, 'with no gap of its own the wall is a copy');
    return { plain: r.tris, on };
  } finally { PROP.iface = false; PROP.ifaceGap = null; }
}

Deno.test('interface gap 0: a drawn wall standing on the part touches above and keeps its foot gap', () => {
  const L = new Float32Array([...block(-40, 40, -10, 10, 0, 5), ...block(-40, 40, -10, 10, 35, 39)]);
  const { plain, on } = drawn(L, [-30, 0, 35], [30, 0, 35]);
  const z = (t, f) => f(...t.map((v) => v[2]));
  assert(Math.abs(z(on, Math.max) - 35) < 1e-6 && Math.abs(z(plain, Math.max) - 34.8) < 1e-6, 'the top');
  assert(z(on, Math.min) === z(plain, Math.min), 'the foot moved');
});

Deno.test('interface gap 0: a ceiling step or a rib beside a drawn line stops the rise', () => {
  const step = new Float32Array([...block(-16, 0, -14, 14, 20, 25), ...block(0, 16, -14, 14, 19.5, 25), ...block(20, 24, -14, 14, 0, 25)]);
  const rib = new Float32Array([...block(-20, 20, -10, 10, 20, 25), ...block(-20, 20, -0.6, -0.25, 19.85, 20), ...block(24, 28, -10, 10, 0, 25)]);
  for (const [part, a, b, opts] of [[step, [-10, -8, 20], [10, 8, 19.5], { under: true }], [rib, [-15, 0.2, 20], [15, 0.2, 20]]]) {
    const { plain, on } = drawn(part, a, b, opts);
    const { iface, body } = splitInterface(on);
    assert(iface.length > 0 && isClosed(iface) && isClosed(body), 'no closed interface to test');
    const deep = depthIn(iface, part), was = depthIn(splitInterface(plain).iface, part);
    assert(deep <= was + 0.01, `${deep} mm into the part (${was} plain)`);
  }
});

Deno.test('interface gap 0: with Separate tine material, the parts still partition', async () => {
  const on = build('lbracket', rotY(8), { separateTines: true });
  const { parts } = await partitionSupportMaterials(on.triangles.filter((v) => v[4]));
  const roles = parts.map((p) => p.role);
  assert(roles.includes('body') && roles.includes('interface'), roles.join());
});

Deno.test('interface gap: translated in every locale', async () => {
  const html = await Deno.readTextFile(new URL('../web/index.html', import.meta.url));
  const tip = html.match(/id="iface-gap-fld"[^>]*title="([^"]+)"/);
  assert(tip, 'the Interface gap field has a tooltip');
  const src = await Deno.readTextFile(new URL('../web/ui/export.js', import.meta.url));
  const said = [...src.matchAll(/t\('(Interface gap is 0 mm[^']+|Change the interface filament|Use 3MF instead)'\)/g)].map((m) => m[1]);
  assert(said.length === 4, `${said.length} export strings found, want 4`);
  for (const lang of ['nl', 'de', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    for (const key of ['Interface gap', 'Same', tip[1], ...said]) {
      assert(dict[key] && dict[key] !== key, `${lang}: missing ${key}`);
    }
  }
});
