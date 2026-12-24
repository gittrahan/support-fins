/**
 * Which overhang to shade as covered (ui/part.js): the red the engine counts as
 * held, sample for sample (fins/fill.js eachRedSample, the sum behind the
 * readout's "still bare"). A face held all over is marked whole; one held in part
 * gives back just its held sub-triangles, so a 4 mm wall under a plate-sized
 * triangle shades what it reaches and no more. Pure: no DOM, no three.js.
 */
import { eachRedSample } from './fins/fill.js';
import { reachOf, MUST, LOW_Z } from './fins/coverage.js';

/**
 * @param res      analyze()'s result for the pose `rot`
 * @param tops     wall-top points of the supports on screen, print space
 * @param R        their reach (fins/fill.js fillReach)
 * @param excluded (f) => true for a face the engine doesn't count: a small hole's
 *                 ceiling, or one marked Leave bare
 * @returns { mask: per face, 1 when held all over;
 *            tris: the held sub-triangles of the other faces, part frame, 9 per triangle;
 *            held: the area both shade, mm2 }
 */
export function coverageShade(topo, res, rot, tops, R, excluded = () => false) {
  const near = reachOf(tops, R);
  const { pos, nFaces } = topo, off = res.offset;
  const mask = new Uint8Array(nFaces), cls = new Uint8Array(nFaces).fill(MUST);
  const tris = [], face = [0], at = [];
  let held = 0, samples = 0, n = 1;
  const take = (x, y, z, a, f, u, v, rows) => {
    samples++; n = rows;
    if (!near(x, y, z)) return;
    held += a;
    at.push(u, v);
  };
  // corner (i, j) of face f's n x n subdivision, in the part's frame
  const corner = (o, i, j) => {
    const u = i / n, v = j / n, w = 1 - u - v;
    for (let k = 0; k < 3; k++) tris.push(w * pos[o + k] + u * pos[o + 3 + k] + v * pos[o + 6 + k]);
  };
  for (let f = 0; f < nFaces; f++) {
    if (!res.kept[f] || excluded(f)) continue;
    const o = f * 9;
    let z = 0;
    for (let k = 0; k < 9; k += 3) z += rot[2] * pos[o + k] + rot[5] * pos[o + k + 1] + rot[8] * pos[o + k + 2];
    if (z / 3 + off.z < LOW_Z) continue;     // the near-plate strip, counted apart
    face[0] = f; at.length = 0; samples = 0;
    eachRedSample(topo, res, rot, cls, face, take);
    if (!at.length) continue;
    // (a sample under the plate height isn't visited, so count against the grid)
    if (at.length === 2 * samples && samples === n * n) {
      mask[f] = 1;
      continue;
    }
    for (let s = 0; s < at.length; s += 2) {
      const i = Math.floor(at[s]), j = Math.floor(at[s + 1]);
      if (at[s] - i < 0.5) { corner(o, i, j); corner(o, i + 1, j); corner(o, i, j + 1); }
      else { corner(o, i + 1, j); corner(o, i + 1, j + 1); corner(o, i, j + 1); }
    }
  }
  return { mask, tris: Float32Array.from(tris), held };
}

/** The skin's material: the part's (`material`, a three.js material, cloned), drawn
 *  just in front of it. */
export function skinMaterial(material) {
  const m = material.clone();
  m.onBeforeCompile = material.onBeforeCompile;   // clone() leaves it out: the cut's slate
  // clone() copies the planes: Section fills the one array in place, so share it
  m.clippingPlanes = material.clippingPlanes;
  m.polygonOffset = true;
  m.polygonOffsetFactor = m.polygonOffsetUnits = -2;
  return m;
}
