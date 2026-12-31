// Interface gap (GitHub #428, web/prop/crest.js crestTop): PROP.ifaceGap 0 lets the
// interface over a flat contact touch the part. Pinned here:
//   - the same walls stand as at the support gap, at coarse and fine layers;
//   - the interface touches the part, never enters it, also under a tilted "flat" face;
//   - it is one layer, still closed, and the body under it stays a layer off the part;
//   - everything that is not a flat contact is unchanged: slopes, Everywhere, off;
//   - the page's strings are translated.
import { WEB, assert, block, loadModel, analyze, fins, prop, rotX, rotY, isClosed } from './_util.js';
import { insidePart, solidClearance } from '../web/inside.js';
import { partitionSupportMaterials } from '../web/support-materials.js';

const { drawnWall } = await import(`${WEB}draw.js`);
const { PROP, atPlainGap, splitInterface } = prop;

function build(name, rot, { ifaceGap = 0, iface = 'flat', mode = 'auto', layerHeight = 0.2, propGap = 0.2, ...tunables } = {}) {
  const topo = loadModel(name), res = analyze(topo, 45, rot);
  try {
    const b = fins.buildFins(topo, res, rot, { mode, bedPad: true, layerHeight,
      tunables: { iface, ifaceGap, propGap, ...tunables } });
    return { ...b, ...splitInterface(b.triangles), topo, rot, off: res.offset };
  } finally { fins.applyTunables({ iface: false, ifaceGap: null, propGap: 0.2, separateTines: false }); }
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v[0] === b[i][0] && v[1] === b[i][1] && v[2] === b[i][2]);

const CASES = [['portal', rotX(90)], ['plus', rotX(90)], ['lowledge', rotX(0)],
  ['lbracket', rotY(8)], ['staircase', rotY(8)], ['plate', rotX(5)]];
for (const [name, rot] of CASES) for (const mode of ['auto', 'full', 'prop']) {
  Deno.test(`interface gap 0: ${name} ${mode} -- the same walls, touching and never inside the part`, () => {
    // 0.12 mm layers: the body then stands closer to the part than a weld check allows
    for (const [layerHeight, propGap] of [[0.2, 0.2], [0.12, 0.24]]) {
      const plain = build(name, rot, { ifaceGap: null, mode, layerHeight, propGap });
      const on = build(name, rot, { mode, layerHeight, propGap });
      assert(on.iface.length > 0, 'no interface to test');
      assert(on.fins.length === plain.fins.length, `${on.fins.length} walls, ${plain.fins.length} at the support gap`);
      assert(on.iface.length === plain.iface.length, 'a different set of interfaces');
      assert(isClosed(on.body) && isClosed(on.iface), 'not closed');
      const near = solidClearance(on.topo, rot, on.off, on.iface, 0.3);
      assert(near && near.d < 0.03, `the interface stops ${near?.d} mm off the part`);
      const was = solidClearance(plain.topo, rot, plain.off, plain.iface, 0.3);
      assert(!was || was.d > 0.13, 'the plain build already touches: this proves nothing');
      for (const v of on.iface) {
        assert(!insidePart(on.topo, rot, on.off, v[0], v[1], v[2] - 0.002), `interface vertex ${v} is inside the part`);
      }
    }
  });
}

Deno.test('interface gap 0: one layer of interface, its top on a flat ceiling', () => {
  for (const [layerHeight, propGap] of [[0.2, 0.2], [0.12, 0.24]]) {
    const plain = build('portal', rotX(90), { ifaceGap: null, layerHeight, propGap });
    const on = build('portal', rotX(90), { layerHeight, propGap });
    const top = (t) => t.reduce((m, v) => Math.max(m, v[2]), -Infinity);
    const ceiling = top(plain.iface) + propGap;
    assert(Math.abs(top(on.iface) - ceiling) < 1e-6, `top ${top(on.iface)}, ceiling ${ceiling}`);
    assert(Math.abs(top(on.body) - (ceiling - layerHeight)) < 1e-6, `body top ${top(on.body)}, want a layer under ${ceiling}`);
  }
});

Deno.test('interface gap 0: slopes, Everywhere and off build exactly what they did', () => {
  for (const [name, rot, iface] of [['cube', rotX(35), 'flat'], ['portal', rotX(90), 'all'], ['portal', rotX(90), false], ['portal', rotX(90), 'tines']]) {
    const a = build(name, rot, { iface, ifaceGap: null }), b = build(name, rot, { iface });
    assert(same(a.triangles, b.triangles), `${name} ${iface}: the interface gap moved something`);
  }
});

Deno.test('interface gap 0: a wall standing on the part keeps its foot gap', () => {
  const L = new Float32Array([...block(-40, 40, -10, 10, 0, 5), ...block(-40, 40, -10, 10, 35, 39)]);
  PROP.iface = 'flat'; PROP.ifaceGap = 0;
  try {
    const on = drawnWall([-30, 0, 35], [30, 0, 35], L, 0), plain = atPlainGap(() => drawnWall([-30, 0, 35], [30, 0, 35], L, 0));
    assert(on.ok && plain.ok, on.reason ?? plain.reason);
    const z = (r, f) => f(...r.tris.map((v) => v[2]));
    assert(Math.abs(z(on, Math.max) - 35) < 1e-6 && Math.abs(z(plain, Math.max) - 34.8) < 1e-6, 'the top');
    assert(z(on, Math.min) === z(plain, Math.min), 'the foot moved');
    assert(PROP.ifaceGap === 0, 'atPlainGap did not put the gap back');
  } finally { PROP.iface = false; PROP.ifaceGap = null; }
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
  const said = [...src.matchAll(/t\('(Interface gap is None[^']+|Change the interface filament)'\)/g)].map((m) => m[1]);
  assert(said.length === 3, `${said.length} export strings found, want 3`);
  for (const lang of ['nl', 'de', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    for (const key of ['Interface gap', 'Same as Support gap', 'None (touching)', tip[1], ...said]) {
      assert(dict[key] && dict[key] !== key, `${lang}: missing ${key}`);
    }
  }
});
