/**
 * RIM FINS -- Full coverage's traced fins under a free edge (fins/traced.js, `opts.rims`).
 *
 * The traced fins run across a surface at one spacing, the fill pass then asks only
 * "is a wall top within reach?" (fins/coverage.js). Neither sees a FREE edge: a
 * level ledge narrower than the spacing gets one fin down its middle, parallel to
 * the edge, and the edge hangs past it with nothing to bridge to -- every point
 * within reach, and the lip still curls (the judge, prop/judge.js, calls it a
 * cantilever). The same happens along the side of a slope, where the fins run
 * beside the edge and the line grid stops short of it. So the outline decides:
 * prop/rim.js traces a region's free edges, level or sloped (sharp ones), in pieces that can be
 * pulled out, and a fin goes along each stretch of one
 * that no fin laid so far holds. A rim on a free edge takes precedence; no layout
 * is raced against it.
 */
import { rimTracks } from '../prop/rim.js';
import { partAnchors, scorer } from '../prop/judge.js';
import { surfaceZAt } from '../prop/surface.js';

export const RIMFIN = {
  minRun: 10,     // mm of edge left hanging before it is worth a fin: no stubs
  joinGap: 6,     // mm: held stations this short don't part one rim fin into two
  arcTol: 0.6,    // mm: how far a piece may stray from the arc (or line) it is built as
};

const dist = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);

/** The most any of `pts` strays from the straight line or arc through its ends and middle. */
function stray(pts) {
  const a = pts[0], b = pts.at(-1), m = pts[pts.length >> 1];
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  const L = dist(a, b) || 1;
  let worst = 0;
  if (Math.abs(d) < 1e-6 * L) {
    for (const p of pts) worst = Math.max(worst, Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / L);
    return worst;
  }
  const s = (p) => p[0] * p[0] + p[1] * p[1];
  const cx = (s(a) * (m[1] - b[1]) + s(m) * (b[1] - a[1]) + s(b) * (a[1] - m[1])) / d;
  const cy = (s(a) * (b[0] - m[0]) + s(m) * (a[0] - b[0]) + s(b) * (m[0] - a[0])) / d;
  const r = Math.hypot(a[0] - cx, a[1] - cy);
  for (const p of pts) worst = Math.max(worst, Math.abs(Math.hypot(p[0] - cx, p[1] - cy) - r));
  return worst;
}

/** `pts` cut at its corners into runs one line or arc follows within RIMFIN.arcTol. */
function smooth(pts) {
  if (pts.length < 4 || stray(pts) <= RIMFIN.arcTol) return [pts];
  // cut at the point furthest from the chord: a corner
  const a = pts[0], b = pts.at(-1);
  let at = pts.length >> 1, far = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((b[0] - a[0]) * (pts[i][1] - a[1]) - (b[1] - a[1]) * (pts[i][0] - a[0]));
    if (d > far) { far = d; at = i; }
  }
  return [...smooth(pts.slice(0, at + 1)), ...smooth(pts.slice(at))];
}

/**
 * The stretches of free edge `walls` (wall-top lines) leave hanging, as
 * [{ at(t) -> [x, y], len, z(x, y) }]: a path to lay a fin along and the surface it
 * holds. `join` false (Separate walls) never carries one across a wall that holds
 * the edge for a stretch.
 */
export function rimRuns(topo, result, rot, tris, walls, { join = true } = {}) {
  const held = scorer(walls, partAnchors(topo, result, rot));
  const out = [];
  for (const region of result.regions) {
    const regionTris = [];
    for (const f of region.faces) for (let k = 0; k < 9; k++) regionTris.push(tris[f * 9 + k]);
    for (const track of rimTracks(topo, result, rot, region.faces, regionTris, undefined, { anySlope: true })) {
      const hangs = track.map(([x, y, z]) => { const c = held(x, y, z); return c === 'cant' || c === 'bare'; });
      // runs of hanging stations, held gaps under joinGap bridged
      let from = null, to = null, hung = 0;
      const close = () => {
        if (from !== null && hung >= RIMFIN.minRun) {
          for (const pts of smooth(track.slice(from, to + 1))) {
            const cum = [0];
            for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
            const len = cum.at(-1);
            if (len < RIMFIN.minRun) continue;
            out.push({
              len,
              at(t) {
                const s = Math.max(0, Math.min(1, t)) * len;
                let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
                const u = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
                return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * u, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * u];
              },
              z: (x, y) => surfaceZAt(regionTris, x, y) ?? NaN,
            });
          }
        }
        from = to = null; hung = 0;
      };
      for (let i = 0; i < track.length; i++) {
        if (!hangs[i]) {
          if (from !== null && (!join || dist(track[to], track[i]) > RIMFIN.joinGap)) close();
          continue;
        }
        if (from === null) from = i; else hung += dist(track[to], track[i]);
        to = i;
      }
      close();
    }
  }
  return out;
}
