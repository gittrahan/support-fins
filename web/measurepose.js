/**
 * The figures on a Suggest row: what clicking that row would build. Pure (no DOM,
 * no three.js), so web/suggestworker.js runs it and tests can.
 *
 * The page sends the request an ordinary build would (ui/suggestfigures.js): the
 * placement mode, every setting, and the fins removed by hand. A pose whose build
 * can't be reproduced here gets no figure rather than a near one.
 */
import { analyze } from './overhangs.js';
import { buildFins } from './fins.js';
import { findCounterbores } from './counterbore.js';
import { assignKeys, matchRemoved, keptTriangles } from './ui/finkeys.js';

/** Signed volume of a closed triangle soup, mm^3. Fins and pad are closed solids. */
export function meshVolumeMM3(tris) {
  let v = 0;
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i], b = tris[i + 1], c = tris[i + 2];
    v += a[0] * (b[1] * c[2] - b[2] * c[1])
       - a[1] * (b[0] * c[2] - b[2] * c[0])
       + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return Math.abs(v) / 6;
}

/** `rot` as the page holds it after turning the part that way: through a quaternion
 *  and back (three.js setFromRotationMatrix, makeRotationFromQuaternion), so the
 *  last bits, which decide a face at exactly the threshold, are the click's. */
export function landedRot(rot) {
  const [m11, m21, m31, m12, m22, m32, m13, m23, m33] = rot;
  const trace = m11 + m22 + m33;
  let x, y, z, w, s;
  if (trace > 0) {
    s = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / s; x = (m32 - m23) * s; y = (m13 - m31) * s; z = (m21 - m12) * s;
  } else if (m11 > m22 && m11 > m33) {
    s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    w = (m32 - m23) / s; x = 0.25 * s; y = (m12 + m21) / s; z = (m13 + m31) / s;
  } else if (m22 > m33) {
    s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    w = (m13 - m31) / s; x = (m12 + m21) / s; y = 0.25 * s; z = (m23 + m32) / s;
  } else {
    s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    w = (m21 - m12) / s; x = (m13 + m31) / s; y = (m23 + m32) / s; z = 0.25 * s;
  }
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [1 - (yy + zz), xy + wz, xz - wy,
          xy - wz, 1 - (xx + zz), yz + wx,
          xz + wy, yz - wx, 1 - (xx + yy)];
}

/**
 * The fins and grams of `topo` posed `rot` under `figures` = { opts, removed,
 * stepBores }: `{ walls, volume, bare }` (volume: fins and bed pad, mm^3, what the
 * receipt counts; bare: mm² of overhang the build leaves unheld, null when it doesn't
 * say), or null when this pose's build can't be known here -- the page
 * cuts counterbore steps into it first (ui/counterbores.js).
 */
export function measurePose(topo, rot, { threshold = 45, figures }) {
  const { opts, removed = [], stepBores = false } = figures;
  const posed = landedRot(rot);
  const result = analyze(topo, threshold, posed);
  if (stepBores && findCounterbores(topo, result, posed,
    { levels: opts.levels, layerHeight: opts.layerHeight }).length) return null;
  const built = buildFins(topo, result, posed, { ...opts, diagnostics: null });
  // Draw places no walls of its own: a click there adds only the pad, and how many
  // the pose needs isn't known (null: the row shows no count)
  let walls = null, tris = [];
  if (opts.mode !== 'draw') {
    const records = assignKeys((built.fins ?? []).map((f) => ({ ...f })));
    const gone = new Set(matchRemoved(records, new Set(removed)).keys());
    walls = records.length - gone.size;
    tris = keptTriangles(built.triangles, records, gone).tris;
  }
  return { walls, volume: meshVolumeMM3([...tris, ...(built.padTriangles ?? [])]), bare: built.bare?.area ?? null };
}

/** Whether measurePoses builds this pose. */
export const measurable = (c) => c.walls !== null && c.seating !== 'point';

/**
 * measurePose for each of `candidates`: `onMeasured(i, { walls, volume })`, one at
 * a time, best first. Apart from the ranking because these builds take several
 * times as long as the plain ones that rank, so the page lists the poses first and
 * fills these in. A pose ranked without builds (orient.js RANK_CHEAP_FACES) or
 * balanced on a point is skipped.
 */
export function measurePoses(topo, candidates, { threshold = 45, figures, onMeasured }) {
  candidates.forEach((c, i) => {
    if (!measurable(c)) return;
    const m = measurePose(topo, c.rot, { threshold, figures });
    onMeasured(i, m);
  });
}
