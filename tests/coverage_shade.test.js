// The covered shade (web/coverageshade.js) is the engine's held area, not a guess
// from each triangle's middle: a short wall under a plate-sized triangle shades
// what it reaches and no more.
import { WEB, assert, assertClose, blockTopo, analyze, buildTopology, fins } from './_util.js';

const { coverageShade } = await import(`${WEB}coverageshade.js`);
const { bareArea } = await import(`${WEB}fins/fill.js`);
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** A 120 x 120 ceiling 20 mm up: two triangles, on a thin post. */
function table() {
  const post = blockTopo(-3, 3, -3, 3, 0, 20), top = blockTopo(-60, 60, -60, 60, 20, 23);
  const pos = new Float32Array(post.pos.length + top.pos.length);
  pos.set(post.pos); pos.set(top.pos, post.pos.length);
  return buildTopology({ getAttribute: () => ({ array: pos }) });
}

const triArea = (t, i) => {
  const u = [0, 1, 2].map((k) => t[i + 3 + k] - t[i + k]), v = [0, 1, 2].map((k) => t[i + 6 + k] - t[i + k]);
  return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
};

/** What the page would show covered, mm2: whole faces and the skin. */
function shaded(topo, got) {
  let a = 0;
  for (let f = 0; f < topo.nFaces; f++) if (got.mask[f]) a += topo.area[f];
  for (let i = 0; i < got.tris.length; i += 9) a += triArea(got.tris, i);
  return a;
}

/** A 4 mm wall top just under the ceiling, under the middle of its first big triangle. */
function shortWall(topo, res) {
  const f = [...Array(topo.nFaces).keys()].find((i) => res.kept[i] && topo.area[i] > 5000);
  const off = [res.offset.x, res.offset.y, res.offset.z];
  const c = [0, 1, 2].map((k) => (topo.pos[f * 9 + k] + topo.pos[f * 9 + 3 + k] + topo.pos[f * 9 + 6 + k]) / 3 + off[k]);
  return { f, line: [-2, 0, 2].map((d) => [c[0] + d, c[1], c[2] - 0.2]) };
}

Deno.test('one short wall under a big triangle shades only what the engine holds', () => {
  const topo = table(), res = analyze(topo, 45, I);
  const { f, line } = shortWall(topo, res);
  const got = coverageShade(topo, res, I, line, 6);
  const b = bareArea(topo, res, I, { coverage: 0.5 }, { fins: [{ kind: 'wall', line }] });
  const held = b.total - b.area;
  assert(held > 100 && held < 250, `engine holds ${held}`);
  assert(!got.mask[f], 'a mostly bare triangle is marked wholly covered');
  assertClose(shaded(topo, got), held, 0.01, 'shaded area');
  assertClose(got.held, held, 1e-6, 'held');
  // the skin stays on the ceiling and near the wall
  for (let i = 0; i < got.tris.length; i += 3) {
    assert(Math.abs(got.tris[i + 2] + res.offset.z - (line[0][2] + 0.2)) < 1e-3, 'off the ceiling');
    assert(Math.hypot(got.tris[i] + res.offset.x - line[1][0], got.tris[i + 1] + res.offset.y - line[1][1]) < 10, 'far from the wall');
  }
});

Deno.test('a real build: the shade agrees with the engine’s held area', () => {
  const topo = table(), res = analyze(topo, 45, I);
  const built = fins.buildFins(topo, res, I, { mode: 'auto', bedPad: true, coverage: 0.5 });
  const tops = built.fins.filter((w) => w.kind !== 'sway').flatMap((w) => w.line ?? []);
  const got = coverageShade(topo, res, I, tops, fins.fillReach(0.5),
    (f) => built.smallHoleMask?.[f] || built.leftBare?.mask?.[f]);
  const held = built.bare.total - built.bare.area;
  assertClose(shaded(topo, got), held, 0.001 * built.bare.total, 'shaded area');
});

Deno.test('a triangle held all over is marked whole, with no skin', () => {
  const topo = table(), res = analyze(topo, 45, I);
  const got = coverageShade(topo, res, I, shortWall(topo, res).line, 500);
  assert(got.tris.length === 0, `${got.tris.length / 9} skin triangles`);
  assert([...got.mask].some(Boolean), 'nothing covered');
});

Deno.test('excluded faces are never shaded', () => {
  const topo = table(), res = analyze(topo, 45, I);
  const got = coverageShade(topo, res, I, shortWall(topo, res).line, 500, () => true);
  assert(!got.tris.length && !got.mask.some(Boolean) && got.held === 0, 'shaded an excluded face');
});

// The skin is cut where the part is cut: Section fills scene.js's one `clip` array
// in place, so the skin's material has to hold that array, not a copy of it.
const THREE = await import(`${WEB}vendor/three/three.module.js`);

Deno.test('the covered skin follows the section cut, turned on before or after it was built', async () => {
  const { skinMaterial } = await import(`${WEB}coverageshade.js`);
  const clip = [], part = new THREE.MeshStandardMaterial({ clippingPlanes: clip });
  part.onBeforeCompile = (sh) => sh;
  const before = skinMaterial(part);
  clip.push(new THREE.Plane(new THREE.Vector3(1, 0, 0), 0));    // Section on afterwards
  assert(before.clippingPlanes === clip && before.clippingPlanes.length === 1, 'not cut');
  assert(skinMaterial(part).clippingPlanes === clip, 'not cut when built during a cut');
  clip.length = 0;                                               // Section off
  assert(before.clippingPlanes.length === 0, 'still cut');
  assert(before.onBeforeCompile === part.onBeforeCompile && before.polygonOffset, 'lost the slate or the offset');
});
