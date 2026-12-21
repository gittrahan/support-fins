/**
 * Joint outlines -> solids. The only file here that touches Manifold, the cutting
 * library cut.js already loads for negative parts.
 *
 * JOINT FRAME. A joint sits on a cut: x across the clip, y through its thickness,
 * z the way it is pushed in, the cut at z = 0. Every solid here is built in it, and
 * whoever places a joint moves it from there.
 */
import { manifold } from '../cut.js';
import { clipOutline, insetOutline, slotOutline } from './clip.js';

/**
 * Run fn(w, own). Manifold's solids live outside JavaScript's memory and are never
 * collected, so everything passed through own() is freed when fn ends or throws.
 */
export async function withSolids(fn) {
  const w = await manifold();
  const owned = new Set();
  const own = (s) => { owned.add(s); return s; };
  try { return await fn(w, own); } finally { for (const s of owned) s.delete(); }
}

/** Which outline point an extruded one came from: the nearest, not a rounded key,
 *  which misses when a coordinate sits on the rounding edge. */
function indexOf(outline, u, v) {
  let best = -1, d2 = 1e-6;                     // (0.001 mm)^2
  outline.forEach((p, i) => {
    const e = (p.u - u) ** 2 + (p.v - v) ** 2;
    if (e < d2) { d2 = e; best = i; }
  });
  if (best < 0) throw new Error('chamferedPrism: the extrusion moved a point of the outline');
  return best;
}

/**
 * An outline pushed up from z = 0 to `height`, its bottom and top edges chamfered.
 * The chamfer moves the outline's own points, so the solid stays closed by
 * construction: no cutter faces to land flush with the part's.
 */
export function chamferedPrism(w, own, outline, height, chamfer = 0) {
  const poly = [outline.map((p) => [p.u, p.v])];
  if (!chamfer) return own(w.Manifold.extrude(poly, height));
  const small = insetOutline(outline, chamfer);
  const blank = own(w.Manifold.extrude(poly, height, 2));       // levels at 0, 1/3, 2/3, 1
  return own(blank.warp((p) => {
    const level = Math.round(p[2] / height * 3);
    if (level === 0 || level === 3) {
      const q = small[indexOf(outline, p[0], p[1])];
      p[0] = q.u; p[1] = q.v;
    } else p[2] = level === 1 ? chamfer : height - chamfer;
  }));
}

/** Flat on the bed -> joint frame, centred on its thickness. */
const stand = (own, solid, thick) => own(own(solid.translate([0, 0, -thick / 2])).rotate([90, 0, 0]));

/** The clip in the joint frame, half of it each side of the cut. */
export function clipSolid(w, own, s, outline = clipOutline(s)) {
  const thick = s.thick + 2 * s.fit;
  const fitted = s.fit ? insetOutline(outline, -s.fit) : outline;
  return stand(own, chamferedPrism(w, own, fitted, thick, s.bedChamfer), thick);
}

/** A joint-frame clip laid flat on the bed, the way it has to print. */
export function clipForPrint(own, solid) {
  const flat = own(solid.rotate([-90, 0, 0]));
  return own(flat.translate([0, 0, -flat.boundingBox().min[2]]));
}

/** What to cut from the half above the cut (z > 0). Turn it over for the other half. */
export function slotSolid(w, own, s) {
  const thick = s.thick + 2 * s.gap;
  const slot = stand(own, chamferedPrism(w, own, slotOutline(s), thick), thick);
  // The mouth flares toward the bed. It must cross the throat's walls at an angle and
  // miss the throat's corner edges: ending flush, or running corner through corner,
  // left hairline double edges that a slicer refuses (tests/joints.test.js, badEdges).
  // So it runs on past the cut and the walls, and flares deeper on the flat faces.
  const ring = (z) => {
    const x = s.width / 2 + s.gap + s.mouth - z, y = thick / 2 + s.mouthFace - z;
    return [[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]];
  };
  const mouth = own(w.Manifold.hull([...ring(-0.5), ...ring(s.mouthFace + 0.5)]));
  return own(slot.add(mouth));
}

/** A solid -> the flat [x, y, z] list the STL and 3MF writers take. */
export function trianglesOf(solid) {
  const { vertProperties: p, triVerts, numProp } = solid.getMesh();
  return Array.from(triVerts, (i) => [p[i * numProp], p[i * numProp + 1], p[i * numProp + 2]]);
}
