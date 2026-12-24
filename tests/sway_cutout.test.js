// Sway brace cutouts (web/sway.js + web/cutout.js). Off as shipped (SWAY.cutouts): a wall
// pattern leaves the braces solid. Switched on, with CUT.pattern !== 'none',
// tall sway brace ribs are opened up through cutWall while keeping solid inner/outer
// chords (>= 2.2 mm) and top/bottom rails (>= 2.0 mm). When CUT.pattern === 'none',
// the solid geometry is untouched.

import { WEB, blockTopo, loadModel, analyze, isClosed, insideCount, assert } from './_util.js';

const sway = await import(`${WEB}sway.js`);
const { CUT } = await import(`${WEB}cutout.js`);

const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Runs `fn` with brace cutouts switched on. */
function withCutouts(fn) {
  const was = sway.SWAY.cutouts;
  sway.SWAY.cutouts = true;
  try { fn(); } finally { sway.SWAY.cutouts = was; }
}
const LAYER = 0.2;

function signedVolume(tris) {
  let v = 0;
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0])
        + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

function shells(tris) {
  const key = (p) => p.map((v) => v.toFixed(6)).join(',');
  const parent = new Map();
  const find = (k) => { while (parent.get(k) !== k) k = parent.get(k); return k; };
  for (const p of tris) if (!parent.has(key(p))) parent.set(key(p), key(p));
  for (let i = 0; i < tris.length; i += 3) {
    const a = find(key(tris[i]));
    for (const q of [tris[i + 1], tris[i + 2]]) {
      const b = find(key(q));
      if (a !== b) parent.set(b, a);
    }
  }
  const groups = new Map();
  for (let i = 0; i < tris.length; i += 3) {
    const r = find(key(tris[i]));
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(tris[i], tris[i + 1], tris[i + 2]);
  }
  return [...groups.values()];
}

function assertFiniteNonDegenerate(tris, label) {
  assert(tris.length > 0 && tris.length % 3 === 0, `${label}: invalid triangle count`);
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]];
    for (const p of [a, b, c]) {
      assert(p.length >= 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]),
        `${label}: non-finite coordinate`);
    }
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const area2 = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    assert(area2 > 0, `${label}: zero-area degenerate triangle at ${i / 3}`);
  }
}

Deno.test('sway cutouts: CUT.pattern === none produces exact identical triangles', () => withCutouts(() => {
  const topo = blockTopo(-15, 15, -15, 15, 0, 180);
  const res = analyze(topo, 45, ID);
  const was = CUT.pattern;
  try {
    CUT.pattern = 'none';
    const a = sway.buildSwayBraces(topo, res, ID, { tines: true, layerHeight: LAYER });
    const b = sway.buildSwayBraces(topo, res, ID, { tines: true, layerHeight: LAYER });
    assert(a.count >= 2, 'expected sway braces');
    assert(JSON.stringify(a.triangles) === JSON.stringify(b.triangles),
      'CUT.pattern === none is not byte-identical');
    assert(isClosed(a.triangles), 'solid brace is not closed');
  } finally {
    CUT.pattern = was;
  }
}));

Deno.test('sway cutouts: 180 mm slender block drops volume >= 20% for honeycomb and arch, keeps tines and closedness', () => withCutouts(() => {
  const topo = blockTopo(-15, 15, -15, 15, 0, 180);
  const res = analyze(topo, 45, ID);
  const was = CUT.pattern;
  try {
    CUT.pattern = 'none';
    const solid = sway.buildSwayBraces(topo, res, ID, { tines: true, layerHeight: LAYER });
    const solidVol = signedVolume(solid.triangles);
    assert(solid.count >= 2 && solidVol > 0, 'solid baseline invalid');

    for (const pattern of ['honeycomb', 'arch']) {
      CUT.pattern = pattern;
      const cut = sway.buildSwayBraces(topo, res, ID, { tines: true, layerHeight: LAYER });
      assert(cut.count === solid.count, `${pattern}: brace count ${cut.count} !== ${solid.count}`);
      assert(cut.ribs.every((r) => r.ok), `${pattern}: a rib did not build ok`);
      assert(cut.tines === solid.tines, `${pattern}: tine count ${cut.tines} !== ${solid.tines}`);

      const cutVol = signedVolume(cut.triangles);
      const drop = 1 - cutVol / solidVol;
      assert(drop >= 0.20, `${pattern}: volume drop ${(drop * 100).toFixed(1)}% < 20%`);

      assert(isClosed(cut.triangles), `${pattern}: cut brace mesh is not closed`);
      assertFiniteNonDegenerate(cut.triangles, pattern);
      for (const s of shells(cut.triangles)) {
        assert(signedVolume(s) > 0, `${pattern}: a cut shell is wound inside-out`);
      }

      // Rib (without tines) must never penetrate the part
      const noTines = sway.buildSwayBraces(topo, res, ID, { tines: false, layerHeight: LAYER });
      const inside = insideCount(topo, ID, res.offset,
        noTines.triangles.map((v) => [v[0], v[1], Math.max(v[2], 1e-3)]));
      assert(inside === 0, `${pattern}: ${inside} rib verts penetrated the part`);
    }
  } finally {
    CUT.pattern = 'none';
    CUT.pattern = was;
  }
}));

Deno.test('sway cutouts: bar.stl honeycomb drops volume >= 20% and keeps tines unchanged', () => withCutouts(() => {
  const topo = loadModel('bar');
  const res = analyze(topo, 45, ID);
  const was = CUT.pattern;
  try {
    CUT.pattern = 'none';
    const solid = sway.buildSwayBraces(topo, res, ID, { tines: true, layerHeight: LAYER });
    const solidVol = signedVolume(solid.triangles);
    assert(solid.count >= 2 && solidVol > 0, 'bar.stl solid baseline invalid');

    CUT.pattern = 'honeycomb';
    const cut = sway.buildSwayBraces(topo, res, ID, { tines: true, layerHeight: LAYER });
    assert(cut.count === solid.count && cut.ribs.every((r) => r.ok), 'bar.stl honeycomb build failed');
    assert(cut.tines === solid.tines, `bar.stl tine count ${cut.tines} !== ${solid.tines}`);
    const drop = 1 - signedVolume(cut.triangles) / solidVol;
    assert(drop >= 0.20, `bar.stl honeycomb volume drop ${(drop * 100).toFixed(1)}% < 20%`);
    assert(isClosed(cut.triangles), 'bar.stl honeycomb mesh is not closed');
    assertFiniteNonDegenerate(cut.triangles, 'bar.stl honeycomb');
  } finally {
    CUT.pattern = 'none';
    CUT.pattern = was;
  }
}));

Deno.test('sway cutouts: hand-placed swayAtFace with honeycomb builds closed cut brace', () => withCutouts(() => {
  const topo = blockTopo(-15, 15, -15, 15, 0, 180);
  const res = analyze(topo, 45, ID);
  let side = -1;
  for (let f = 0; f < topo.nFaces; f++) {
    if (topo.nrm[f * 3 + 1] < -0.9) { side = f; break; }
  }
  const was = CUT.pattern;
  try {
    CUT.pattern = 'none';
    const solid = sway.swayAtFace(topo, res, ID, side, [0, -15, 180], { tines: true, layerHeight: LAYER });
    assert(solid.ok, 'hand solid failed');
    CUT.pattern = 'honeycomb';
    const cut = sway.swayAtFace(topo, res, ID, side, [0, -15, 180], { tines: true, layerHeight: LAYER });
    assert(cut.ok, `hand honeycomb failed: ${cut.reason}`);
    assert(cut.tines === solid.tines, `hand tine count ${cut.tines} !== ${solid.tines}`);
    const drop = 1 - signedVolume(cut.tris) / signedVolume(solid.tris);
    assert(drop >= 0.20, `hand honeycomb volume drop ${(drop * 100).toFixed(1)}% < 20%`);
    assert(isClosed(cut.tris), 'hand honeycomb mesh not closed');
    assertFiniteNonDegenerate(cut.tris, 'hand honeycomb');
  } finally {
    CUT.pattern = 'none';
    CUT.pattern = was;
  }
}));

Deno.test('sway cutouts: as shipped, a wall cutout pattern leaves every brace solid', () => {
  const topo = blockTopo(-15, 15, -15, 15, 0, 180);
  const res = analyze(topo, 45, ID);
  const was = CUT.pattern;
  const build = () => JSON.stringify(sway.buildSwayBraces(topo, res, ID, { tines: true, layerHeight: LAYER }).triangles);
  try {
    CUT.pattern = 'none';
    const solid = build();
    for (const pattern of ['honeycomb', 'arch', 'diamond']) {
      CUT.pattern = pattern;
      assert(build() === solid, `${pattern} changed a brace`);
    }
  } finally {
    CUT.pattern = was;
  }
});
