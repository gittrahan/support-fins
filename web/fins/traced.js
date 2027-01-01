/**
 * Traced fins: a few long fins laid out per surface, the
 * way a person draws them by hand -- parallel fins running downhill across each
 * ceiling at one spacing, a few straight cross fins tying the tall ones together, and
 * arcs only along the stretch of a narrow ring that is red. Auto's region-by-region
 * walls scatter short stubs at random angles under a big curved ceiling; this lays
 * one set of lines per surface instead.
 *
 * Built with Draw's wall builder (draw.js drawnWall), the one Full's fill pass uses,
 * so tines, cut checks, squat walls and the bed come for free. Reached from Auto with
 * Auto's layout (fins.js) unless `opts.traced === false`, which builds the region-by-region walls before it.
 *
 *  1. Surfaces. The red faces (the analysis at the user's angle, small holes out)
 *     sampled onto a 1 mm plan grid, grown into height-field sheets from the lowest
 *     point: one height per cell per sheet, so a tube's inside and outside are two.
 *  2. Kind. A sheet under TRACED.tinyArea is left to the fill; one no wider than
 *     TRACED.bandHalf and long is a band (a ring, a lip); the rest are areas.
 *  3. Direction. An area's fins run its area-weighted downhill heading; a cone's
 *     ceiling, whose headings cancel, takes its long axis. A level one is bridged by
 *     the slicer, so its fins cross the predicted bridge lines (prop/bridge.js), and
 *     run into the walls round it up to the side clearance. Areas that overlap in
 *     plan share one heading and one line grid, so stacked surfaces' fins line up
 *     instead of cross-hatching -- level ones only with level ones turned the same
 *     way. A surface falling away from one axis all round (a funnel) gets radial spokes.
 *  4. Cross fins. An area whose fins pass BRACE.tallH gets straight fins across them a
 *     third in from each end, in place of per-wall ribs.
 *  5. Bands get arc fins along their centreline, never a closed loop.
 *  6. Full coverage only (opts.rims): fins along the free edges those leave hanging
 *     (rimfins.js).
 *  In-between fins go half a step between two fins only where they run more than
 *  TRACED.infillDeg off downhill (a tilted cone's sides). The Coverage slider sets the
 *  spacing (spacingSparse .. spacing .. spacingDense).
 *
 * FALLBACKS (tracedBuild, at the normal wall width): Auto's angled wedges on a broad
 * leaning face the walls don't hold, then the fill pass (fill.js) under a region they
 * left mostly bare -- a lattice's struts, a surface no line fitted. A gap the lines
 * missed by a little is not filled: that scatters stubs, the look this replaces.
 * FULL COVERAGE (mode 'full') is this build with step 6's rim fins and, in place of
 * that fallback, the whole fill pass: every red face gets something there.
 *
 * THICKNESS. Traced fins are one line: TRACED.thFrac of the wall width (0.6 of the
 * 1.0 mm two-line wall at a 0.4 nozzle, which the slicer lays as one 0.6 line). On a
 * turned part with a 150 mm cone ceiling, sliced at 35 deg, that was 35 g of support
 * against PrusaSlicer's own 71 g. It scales with the nozzle and Wall lines like every
 * width. Not print-tested yet.
 */
import { BRACE, PROP } from '../prop.js';
import { findWallPatches } from '../planes.js';
import { FIN } from './config.js';
import { seatedPartTris } from './seating.js';
import { heldDrawnWall, restoreTines } from './heldtines.js';
import { clearBetween, inBoreWall } from '../prop/attached.js';
import { reachOf } from './coverage.js';
import { footReach, trisInAreas } from './keepout.js';
import { bareByRegion, bareMeasure, FILL, fillReach, nearKeepOut } from './fill.js';
import { bareAfterWedges, buildPerpFins, PERP, propServesPatch } from './wedges.js';
import { buildSwayBraces } from '../sway.js';
import { amongFins, withSwayRoom } from './swayroom.js';
import { insidePart } from '../inside.js';
import { clearedFoot, footLine } from './footclear.js';
import { rimRuns } from './rimfins.js';
import { acrossBridge } from './levelhead.js';
import { sameWay, splitLevelPatches } from './levelpatch.js';

export const TRACED = {
  spacing: 9,        // mm between parallel fins at the default Coverage
  spacingSparse: 12, // ...at Coverage 0 (PROP.maxUnsupportedSpan: the 6 mm reach either side)
  spacingDense: 6,   // ...at Coverage 1 (fillReach(1) is 4 mm: 3 mm either side holds it)
  thFrac: 0.6,       // fin width as a share of PROP.th (0.6 x 1.0 = one 0.6 mm line)
  cell: 1,           // plan grid (mm) the red is sampled onto
  levelMerge: 1.2,   // samples in a cell within this height are one level
  tinyArea: 12,      // mm2: a sheet smaller than this is left to the fill pass
  bandHalf: 5,       // mm: a sheet no wider than 2x this, and long, is a band
  minPiece: 6,       // mm: a stretch shorter than this is not built
  minSpoke: 10,      // mm: a radial spoke shorter than this is not laid
  edgeInset: 1,      // mm: a surface's outer fins this far in from its edges
  shifts: [2, -2, 4, -4], // mm across itself a line refused beside the part is tried again
  jump: 2.5,         // mm: a height step along a line that breaks it
  maxArc: 30,        // mm: the longest single arc piece along a band
  overrun: 3,        // mm past the red at each end of a fin
  level: 0.05,       // mean slope (tan) under which a surface is level: fins along its long axis
  coherent: 0.3,     // below this the downhill headings cancel (a cone): long axis or spokes
  radial: 0.9,       // radial score above which a fanning surface gets spokes
  groupOverlap: 0.15, // share of the smaller sheet's plan two areas must overlap to share a grid
  // fins.js: the fill pass runs under a region the traced fins left at least this share
  // of bare (and at least fillMin mm2) -- a lattice's struts, a surface no line fitted
  infillDeg: 60,     // deg off downhill past which in-between fins go in (null: none); a tilted
                     // cone's sides, where the fill would otherwise scatter stubs
  wedgeHeld: 0.5,    // fins.js: Auto's wedge goes on a leaning patch the walls near it hold less of than this
  fillShare: 0.5,
  fillMin: 10,
  minFinger: 15,
  bandHeld: 0.5,     // a band whose arcs hold this share keeps its gaps red (no fill stubs along it)
  maxRing: 0.75,
  // mm over the bed: with no traced wall below this, the wedges reaching down here are built anyway (grip)
  gripZ: 5,
};

// a wall's kind (`traced`) -> its count in stats (a cross fin's is `cross`)
const KIND = { fin: 'parallel', arc: 'arcs', spoke: 'spokes', infill: 'infill', finger: 'fingers', rim: 'rims' };
const gk = (i, j) => i * 100003 + j;
const mn = (a) => a.reduce((p, q) => (q < p ? q : p), Infinity);
const mx = (a) => a.reduce((p, q) => (q > p ? q : p), -Infinity);

/**
 * The traced walls for the red in `result`. Returns { triangles, props, tines, stats }:
 * props carry line/triRanges/height/span like the fill pass's, tagged `traced`.
 */
export function tracedWalls(topo, result, rot, opts = {}) {
  // the Coverage slider sets the spacing: sparse (0) spacingSparse, the default (0.5)
  // `spacing`, dense (1) spacingDense, linear between
  const cov = Math.max(0, Math.min(1, opts.coverage ?? FIN.coverDefault));
  const spacing = opts.tracedSpacing ?? (cov <= 0.5
    ? TRACED.spacingSparse + (TRACED.spacing - TRACED.spacingSparse) * cov / 0.5
    : TRACED.spacing + (TRACED.spacingDense - TRACED.spacing) * (cov - 0.5) / 0.5);
  const th0 = PROP.th, tip0 = PROP.tip;
  PROP.th = th0 * TRACED.thFrac;
  PROP.tip = Math.min(tip0, PROP.th);
  // the outer fins' inset from a surface's edge grows with the nozzle: a wide nozzle's tip
  // and tines must still land under the part, not hang past its side
  const edge = Math.max(TRACED.edgeInset, Math.max(tip0, PROP.tineW) / 2 + 0.25);
  try { return layout(topo, result, rot, opts, spacing, edge); } finally { PROP.th = th0; PROP.tip = tip0; }
}

function layout(topo, result, rot, opts, spacing, edgeInset) {
  const tris = seatedPartTris(topo, rot, result.offset);
  const nF = topo.nFaces;
  const V = (f, k) => [tris[f * 9 + k * 3], tris[f * 9 + k * 3 + 1], tris[f * 9 + k * 3 + 2]];

  // ---- every crossing of the part at a plan point, with its normal z
  const CELL = 4, tgrid = new Map();
  for (let f = 0; f < nF; f++) {
    const o = f * 9, x0 = Math.min(tris[o], tris[o + 3], tris[o + 6]), x1 = Math.max(tris[o], tris[o + 3], tris[o + 6]);
    const y0 = Math.min(tris[o + 1], tris[o + 4], tris[o + 7]), y1 = Math.max(tris[o + 1], tris[o + 4], tris[o + 7]);
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
      for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) {
        const k = gk(i, j); let l = tgrid.get(k); if (!l) tgrid.set(k, (l = [])); l.push(f);
      }
    }
  }
  const hits = (x, y) => {
    const H = [];
    for (const f of tgrid.get(gk(Math.floor(x / CELL), Math.floor(y / CELL))) ?? []) {
      // (no arrays per triangle: this runs a few times per mm of every fin)
      const o = f * 9, px = tris[o], py = tris[o + 1], pz = tris[o + 2], qx = tris[o + 3], qy = tris[o + 4], qz = tris[o + 5];
      const rx = tris[o + 6], ry = tris[o + 7], rz = tris[o + 8];
      const d = (qy - ry) * (px - rx) + (rx - qx) * (py - ry); if (Math.abs(d) < 1e-9) continue;
      const u = ((qy - ry) * (x - rx) + (rx - qx) * (y - ry)) / d, v = ((ry - py) * (x - rx) + (px - rx) * (y - ry)) / d;
      if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
      const ax = qx - px, ay = qy - py, az = qz - pz, bx = rx - px, by = ry - py, bz = rz - pz;
      const nz = ax * by - ay * bx, L = Math.hypot(ay * bz - az * by, az * bx - ax * bz, nz);
      H.push({ z: u * pz + v * qz + (1 - u - v) * rz, nz: nz / L });
    }
    return H;
  };

  // ---- 1. surfaces: the red sampled onto the plan grid, one height per (cell, level)
  const red = new Uint8Array(nF);
  // every red face, not just the regions over MIN_REGION_AREA: a ring at the angle is many
  // slivers, each too small alone, that one band joins up
  for (let f = 0; f < nF; f++) red[f] = result.over[f];
  if (result.excludedSupportFaces) for (let f = 0; f < nF; f++) if (result.excludedSupportFaces[f]) red[f] = 0;
  const cells = new Map();
  let cutNz = -1;
  for (let f = 0; f < nF; f++) {
    if (!red[f]) continue;
    const p = V(f, 0), q = V(f, 1), r = V(f, 2);
    const a = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], b = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const nn = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], L = Math.hypot(...nn);
    if (L < 1e-12) continue;
    if (nn[2] / L > cutNz) cutNz = nn[2] / L;
    const k = Math.max(1, Math.ceil(Math.max(Math.hypot(...a), Math.hypot(...b), Math.hypot(r[0] - q[0], r[1] - q[1], r[2] - q[2])) / (TRACED.cell / 2)));
    const w = L / 2 / ((k + 1) * (k + 2) / 2);
    for (let i = 0; i <= k; i++) {
      for (let j = 0; j <= k - i; j++) {
        const x = p[0] + (a[0] * i + b[0] * j) / k, y = p[1] + (a[1] * i + b[1] * j) / k, z = p[2] + (a[2] * i + b[2] * j) / k;
        const ci = Math.round(x / TRACED.cell), cj = Math.round(y / TRACED.cell), key = gk(ci, cj);
        let lv = cells.get(key); if (!lv) cells.set(key, (lv = []));
        let m = lv.find((l) => Math.abs(l.z - z) < TRACED.levelMerge);
        if (!m) {
          // red lying flush on an up-facing face is inside the solid, not over air (a deck
          // modelled across the tops of its legs as overlapping boxes): no surface to hold
          const flush = hits(ci * TRACED.cell, cj * TRACED.cell).some((h) => h.nz > 0.5 && Math.abs(h.z - z) < 0.05);
          lv.push((m = { z, f, zs: 0, ws: 0, xs: 0, ys: 0, n: [0, 0, 0], a: 0, i: ci, j: cj, flush }));
        }
        if (m.flush) continue;
        m.zs += z * w; m.ws += w; m.z = m.zs / m.ws; m.xs += x * w; m.ys += y * w;
        m.n[0] += nn[0] / L * w; m.n[1] += nn[1] / L * w; m.n[2] += nn[2] / L * w; m.a += w;
      }
    }
  }
  // grow sheets breadth-first from the lowest node; a cell joins one sheet once (a height
  // field), neighbours within 2 cells, a height step within a slope allowance (bridges
  // the slivers between facets just steeper than the angle)
  const nodes = []; for (const lv of cells.values()) for (const m of lv) if (!m.flush) nodes.push(m);
  nodes.sort((p, q) => p.z - q.z);
  const sheets = [];
  for (const s of nodes) {
    if (s.sheet !== undefined) continue;
    const id = sheets.length, own = new Map(), queue = [s]; s.sheet = id; own.set(gk(s.i, s.j), s);
    for (let qi = 0; qi < queue.length; qi++) {
      const c = queue[qi];
      for (let di = -2; di <= 2; di++) {
        for (let dj = -2; dj <= 2; dj++) {
          if (!di && !dj) continue;
          const key = gk(c.i + di, c.j + dj); if (own.has(key)) continue;
          const d = Math.hypot(di, dj); if (d > 2.3) continue;
          for (const m of cells.get(key) ?? []) {
            if (m.flush || m.sheet !== undefined || Math.abs(m.z - c.z) > 0.6 + 1.2 * d) continue;
            m.sheet = id; own.set(key, m); queue.push(m); break;
          }
        }
      }
    }
    sheets.push({ id, own });
  }
  // ---- 2. kind, by the widest inscribed distance (cells to the sheet's edge)
  const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  // does a sheet enclose a hole (empty cells its bounding box's edge can't reach)?
  const holed = (S) => {
    const L = [...S.own.values()], i0 = mn(L.map((m) => m.i)) - 1, i1 = mx(L.map((m) => m.i)) + 1;
    const j0 = mn(L.map((m) => m.j)) - 1, j1 = mx(L.map((m) => m.j)) + 1;
    const seen = new Set([gk(i0, j0)]), q = [[i0, j0]];
    for (let qi = 0; qi < q.length; qi++) {
      const [i, j] = q[qi];
      for (const [di, dj] of N4) {
        const a = i + di, b = j + dj, k = gk(a, b);
        if (a < i0 || a > i1 || b < j0 || b > j1 || seen.has(k) || S.own.has(k)) continue;
        seen.add(k); q.push([a, b]);
      }
    }
    // (more than a few stray cells: the hole is a real one)
    return (i1 - i0 + 1) * (j1 - j0 + 1) - S.own.size - seen.size > 4 * TRACED.bandHalf;
  };
  const shape = (S) => {
    S.area = [...S.own.values()].reduce((p, m) => p + m.a, 0);
    const dist = new Map(), q = [];
    for (const [k, m] of S.own) if (N4.some(([di, dj]) => !S.own.has(gk(m.i + di, m.j + dj)))) { dist.set(k, 1); q.push(m); }
    for (let qi = 0; qi < q.length; qi++) {
      const m = q[qi], d = dist.get(gk(m.i, m.j));
      for (const [di, dj] of N4) { const k = gk(m.i + di, m.j + dj); if (S.own.has(k) && !dist.has(k)) { dist.set(k, d + 1); q.push(S.own.get(k)); } }
    }
    S.halfWidth = mx([...dist.values()]);
    S.kind = S.area < TRACED.tinyArea ? 'tiny'
      : S.halfWidth <= TRACED.bandHalf && S.own.size > 12 * S.halfWidth ? 'band'
      // a ring round a hole (a fillet round a part's foot) up to twice a band's width is a
      // band too: parallel fins across it leave the ends and the fill stubs them
      : S.halfWidth <= 2 * TRACED.bandHalf && S.own.size > 12 * S.halfWidth && holed(S) ? ((S.ring = true), 'band') : 'area';
    return S;
  };
  for (const S of sheets) {
    shape(S);
  }

  // ---- walls: Draw's builder along a path, split where it finds a cut or a step
  const wallOpts = { tines: opts.tines ?? true, tineDensity: opts.tineDensity, layerHeight: opts.layerHeight,
                     plateOnly: opts.plateOnly === true, topo, rot, offset: result.offset,
                     keepClear: result.excludedSupportVolumes,
                     ...(opts.areas ? { braceClear: (t) => !trisInAreas(t, opts.areas) } : {}) };
  const triangles = [], props = [];
  const stats = { walls: 0, parallel: 0, infill: 0, cross: 0, arcs: 0, spokes: 0, fingers: 0, rims: 0, ringsCapped: 0, bandsAsArea: 0, refused: {}, sheets: { area: 0, band: 0, tiny: 0, finger: 0 } };
  let tines = 0, TARGET = null, CUR = null;
  // the sheet the next lines are laid for: their height, and its cut mates
  const aim = (S) => { TARGET = sheetZ(S); CUR = S; };
  // a cut is a border both sides keep to (fins/levelpatch.js): no fin of one piece runs
  // over a mate's cells, or within the side clearance of a mate's fin
  const pastCut = (x, y) => {
    if (!CUR?.mates) return false;
    const key = gk(Math.round(x / TRACED.cell), Math.round(y / TRACED.cell));
    if (!CUR.own.has(key)) for (const T of CUR.mates) if (T !== CUR.of && T.own.has(key)) return true;
    return nearMateFin(x, y, PROP.th + PROP.sideClear);
  };
  // (centre lines `gap` apart: PROP.th is the two half widths)
  const nearMateFin = (x, y, gap) => props.some((q) => q.mates === CUR.mates && q.sheet !== (CUR.of ?? CUR)
    && q.line.some((b, i) => {
      const a = q.line[i - 1] ?? b, dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L)) : 0;
      return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) < gap;
    }));
  const ringLeft = [];
  // below this the first layers self-support (draw.js squatWall: a squat wall needs minHeightSquat under the gap)
  const LOW = PROP.minHeightSquat + PROP.gap + 0.05;
  // the overrun past the red stays on faces within 10 deg of the angle (not up a steep neighbour)
  // (the angle isn't in the analysis; the shallowest red face is at it)
  const angle = Math.acos(Math.min(1, -cutNz)) * 180 / Math.PI;
  const OVER_NZ = -Math.cos(Math.min(80, angle + 10) * Math.PI / 180);
  const surfAt = (x, y) => {
    const zt = TARGET(x, y); if (!Number.isFinite(zt)) return NaN;
    let best = NaN, bd = 2.5;
    for (const h of hits(x, y)) if (h.nz < OVER_NZ && Math.abs(h.z - zt) < bd) { bd = Math.abs(h.z - zt); best = h.z; }
    return best;
  };
  // With Sway on, the brace feet (found before the fins, tracedBuild) are kept clear: a
  // fin stops short of one rather than take the column a brace stands in
  // ...and so are the user's Keep out areas (keepout.js), by the foot the wall has there
  const keepOut = [...(opts.swayKeepOut ?? []), ...(opts.areas ? [{ areas: opts.areas, need: (q) => footReach(q[2]) }] : [])];
  const inKeepOut = (q) => nearKeepOut(q, keepOut);
  const refuse = (why) => {
    stats.refused[why] = (stats.refused[why] ?? 0) + 1;
    // (Plate only: a wall dropped because part sits under it, counted as Auto counts it)
    if (/Plate only/.test(why)) onPart++;
  };
  let onPart = 0;
  const piece = (kind, at, len, t0, t1, extra, depth = 0) => {
    let lenMm = (t1 - t0) * len;
    if (lenMm < (extra.minLen ?? TRACED.minPiece)) { if (lenMm > 1) refuse('short'); return; }
    const P = (t) => { const q = at(t); return [q[0], q[1], surfAt(q[0], q[1])]; };
    // a level ceiling's fin runs into the walls round it: end it the side clearance from
    // the part there. Left to the builder, an end against a wall either refuses the whole
    // line or drops a full station, leaving a strip of bridge lines unheld along the edge.
    if (extra.toWalls) {
      const p0 = at(t0), p1 = at(t1), L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
      const ux = (p1[0] - p0[0]) / L, uy = (p1[1] - p0[1]) / L, keep = PROP.sideClear + 0.05, half = PROP.th / 2;
      const blocked = (t, dir) => {
        const q = P(t);
        return [-half, 0, half].some((w) => insidePart(topo, rot, result.offset,
          q[0] + ux * dir * keep - uy * w, q[1] + uy * dir * keep + ux * w, q[2] - PROP.gap - 0.5));
      };
      const step = 0.1 / len;
      let u0 = t0, u1 = t1;
      while (u0 < u1 && blocked(u0, -1)) u0 += step;
      while (u1 > u0 && blocked(u1, 1)) u1 -= step;
      // (nothing long enough left -- a line running along a wall: the builder decides,
      // with its own refusals and shifts)
      if ((u1 - u0) * len >= TRACED.minPiece) { t0 = u0; t1 = u1; lenMm = (t1 - t0) * len; }
    }
    const A = P(t0), B = P(t1), M = P((t0 + t1) / 2);
    if (![A, B, M].every((p) => Number.isFinite(p[2]))) { refuse('no surface at an end'); return; }
    const build = (A, B, M, lenMm, footShift = 0) => {
      let r = heldDrawnWall(A, B, tris, 0, { ...wallOpts, ...extra, through: M, footShift });
      // (a line shifted sideways, or an arc's bulge, into a Keep out area the run stopped short of)
      if (r.ok && opts.areas && trisInAreas(r.tris, opts.areas)) r = { ok: false, reason: 'in a Keep out area' };
      // a short wall stays stocky (Auto's last-resort rule, PROP.maxShortAspect): under
      // minSpan, no taller than maxShortAspect x its actual height above plate or part floor
      if (r.ok && lenMm < PROP.minSpan) {
        const wallH = r.partAttached && Number.isFinite(r.height) ? r.height : Math.max(A[2], B[2], M[2]) - PROP.gap;
        if (wallH > PROP.maxShortAspect * lenMm) r = { ok: false, reason: 'toothpick' };
      }
      // a wall standing on the part keeps the Side clearance from the part beside it at every
      // station, as Auto's do (prop/attached.js clearBetween); Draw's builder checks only its
      // ends, a hand-drawn line being kept as drawn
      // ...and never stands inside it: a line shifted onto a face between two overlapping
      // boxes (a ceiling block's underside over a side block) finds a surface there
      if (r.ok && r.top.some((q, i) => {
        const lo = r.floors?.[i] ?? 0, hi = q[2] - PROP.gap;
        return hi - lo > 1 && insidePart(topo, rot, result.offset, q[0], q[1], (lo + hi) / 2);
      })) r = { ok: false, reason: 'inside the part' };
      if (r.ok && r.partAttached && r.floors) {
        const floor = r.top.map((q, i) => [q[0], q[1], r.floors[i]]);
        const badK = r.top.findIndex((_, k) => !clearBetween(r.top, floor, k, topo, rot, result.offset));
        if (badK >= 0) {
          r = { ok: false, reason: 'too close to the part beside it', blockedAt: r.top[badK] };
        }
      }
      return r;
    };
    let r = build(A, B, M, lenMm);
    // ...and so does the foot of one standing on the plate: the foot shifted off what is
    // beside it, else the fin, or an end taken back, by what is missing (fins/footclear.js)
    if (r.ok) {
      r = clearedFoot((m) => {
        const u0 = t0 + m.trim0 / len, u1 = t1 - m.trim1 / len, left = (u1 - u0) * len;
        if (left < (extra.minLen ?? TRACED.minPiece)) return { ok: false };
        const on = (t) => { const q = at(t), x = q[0] + m.side[0], y = q[1] + m.side[1]; return [x, y, surfAt(x, y)]; };
        // (a fin moved sideways keeps off what its line was laid to stop short of)
        if (m.side[0] || m.side[1]) for (let t = u0; t <= u1; t += 0.5 / len) { const q = on(t); if (inKeepOut(q) || pastCut(q[0], q[1])) return { ok: false }; }
        const [a, b, c] = [on(u0), on(u1), on((u0 + u1) / 2)];
        if (![a, b, c].every((q) => Number.isFinite(q[2]))) return { ok: false };
        const w = build(a, b, c, left, m.foot);
        return m.foot && w.ok && footLine({ top: w.top, footShift: m.foot }).some(inKeepOut) ? { ok: false } : w;
      }, r, topo, rot, result.offset).r;
    }
    if (r.ok && r.seatingSkipped > 0 && !extra.shifted) {
      const p0 = at(t0), p1 = at(t1), L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
      const nx = -(p1[1] - p0[1]) / L, ny = (p1[0] - p0[0]) / L;
      for (const d of TRACED.shifts) {
        const n0 = props.length, m0 = triangles.length, c0 = tines, k0 = globalThis.__TINECAP?.length;
        const was = JSON.stringify(stats.refused), wasOn = onPart;
        piece(kind, (t) => { const q = at(t); return [q[0] + nx * d, q[1] + ny * d]; }, len, t0, t1, { ...extra, shifted: true }, depth);
        const added = props.slice(n0);
        const got = added.reduce((sum, q) => sum + (q.span ?? 0), 0);
        if (got >= 0.5 * lenMm && added.every((q) => !(q.seatingSkipped > 0))) return;
        if (props.length > n0) {
          if (globalThis.__TINECAP) globalThis.__TINECAP.length = k0;
          stats.walls -= props.length - n0;
          for (const q of added) stats[KIND[q.traced] ?? 'cross']--;
          props.length = n0; triangles.length = m0; tines = c0;
        }
        stats.refused = JSON.parse(was); onPart = wasOn;
      }
    }
    if (r.ok) {
      const lo = triangles.length;
      for (const t of r.tris) triangles.push(t);
      restoreTines(r);
      // (the wall's top, a gap under the surface, as Auto's props carry it: fill.js and
      // the wedge veto read it that way)
      props.push({ line: r.top.map((q) => [q[0], q[1], q[2] - PROP.gap]), triRanges: [[lo, triangles.length]], height: r.height ?? 0, span: r.length ?? lenMm,
                   tines: r.tines ?? 0, seatingSkipped: r.seatingSkipped ?? 0, anchorsSkipped: r.anchorsSkipped ?? 0,
                   partAttached: !!r.partAttached, squat: !!r.squat, traced: kind,
                   ...(CUR?.mates ? { mates: CUR.mates, sheet: CUR.of ?? CUR } : {}),
                   // (in a bore: Suggest orientation weighs these, as it does Auto's)
                   ...(r.partAttached && r.floors && inBoreWall(r.top, (i) => r.floors[i], topo, rot, result.offset) ? { inBore: true } : {}) });
      tines += r.tines ?? 0; stats.walls++; stats[KIND[kind] ?? 'cross']++;
      return;
    }
    // a low level ceiling beside a post: the squat wall's brim lands in the post and is
    // refused as at the plate. Move the line off it before cutting it up.
    if (extra.toWalls && !extra.shifted && !extra.endTrim && /sits at the plate/.test(r.reason ?? '')) {
      const p0 = at(t0), p1 = at(t1), L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
      const nx = -(p1[1] - p0[1]) / L, ny = (p1[0] - p0[0]) / L;
      for (const d of TRACED.shifts) {
        const n0 = props.length, was = JSON.stringify(stats.refused), wasOn = onPart;
        piece(kind, (t) => { const q = at(t); return [q[0] + nx * d, q[1] + ny * d]; }, len, t0, t1, { ...extra, shifted: true }, depth + 1);
        if (props.length > n0) return;
        stats.refused = JSON.parse(was); onPart = wasOn;
      }
    }
    // an end run down too near the plate for a full wall (the overrun past a sheet that
    // reaches the plate): the builder refuses the whole line, so that end is trimmed
    // back to where a wall fits and the rest is tried again. Not left to which way a
    // cell at the edge happened to fall (tests/stability.test.js, a ledge at X40).
    const floorZ = PROP.minHeight + PROP.gap + 0.1;
    if (!r.cutAt && !extra.trimmed && (A[2] < floorZ || B[2] < floorZ)) {
      const zAt = (t) => P(t)[2], fine = 0.25 / len;
      let u0 = t0, u1 = t1;
      while (u0 < u1 && !(zAt(u0) >= floorZ)) u0 += fine;
      while (u1 > u0 && !(zAt(u1) >= floorZ)) u1 -= fine;
      // (a surface low all along -- a ledge 1 mm up -- trims to nothing: its refusal stands)
      if ((u0 > t0 || u1 < t1) && (u1 - u0) * len >= (extra.minLen ?? TRACED.minPiece)) {
        piece(kind, at, len, u0, u1, { ...extra, trimmed: true }, depth + 1); return;
      }
    }
    if (r.cutAt && depth < 10) {
      let bt = t0, bd = Infinity;
      for (let t = t0; t <= t1; t += 0.5 / len) { const q = at(t), d = Math.hypot(q[0] - r.cutAt[0], q[1] - r.cutAt[1]); if (d < bd) { bd = d; bt = t; } }
      const g = 2 / len;
      piece(kind, at, len, t0, bt - g, extra, depth + 1); piece(kind, at, len, bt + g, t1, extra, depth + 1); return;
    }
    // an end station against the part (a line run up to a raised body): the same piece a
    // little shorter at both ends first -- halving keeps that end, and its half fails again
    if (!extra.endTrim && lenMm > TRACED.minPiece + 3 && /nothing to hold/.test(r.reason ?? '')) {
      const n0 = props.length, e = 1.5 / len, was = JSON.stringify(stats.refused), wasOn = onPart;
      piece(kind, at, len, t0 + e, t1 - e, { ...extra, endTrim: true }, depth + 1);
      if (props.length > n0) return;
      // (the retry's own refusals aren't counted: this piece goes on and is counted once)
      stats.refused = JSON.parse(was); onPart = wasOn;
    }
    if (depth < 6 && lenMm > 2 * TRACED.minPiece && /curve|tight|side wall|nothing to hold|another part/.test(r.reason ?? '')) {
      const m = (t0 + t1) / 2, g = 1 / len;
      piece(kind, at, len, t0, m - g, extra, depth + 1); piece(kind, at, len, m + g, t1, extra, depth + 1); return;
    }
    // too close to the part beside it (a boss, a wall): the same line moved off it a little,
    // as the fill pass's shifts do
    if (!extra.shifted && /too close/.test(r.reason ?? '')) {
      const p0 = at(t0), p1 = at(t1), L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
      const nx = -(p1[1] - p0[1]) / L, ny = (p1[0] - p0[0]) / L;
      for (const d of TRACED.shifts) {
        const n0 = props.length, m0 = triangles.length, c0 = tines, k0 = globalThis.__TINECAP?.length;
        piece(kind, (t) => { const q = at(t); return [q[0] + nx * d, q[1] + ny * d]; }, len, t0, t1, { ...extra, shifted: true }, depth);
        const got = props.slice(n0).reduce((sum, q) => sum + (q.span ?? 0), 0);
        if (got >= 0.5 * lenMm) return;
        // too little of it built: take it back and try the next shift (tines out of the capture too)
        if (props.length > n0) {
          if (globalThis.__TINECAP) globalThis.__TINECAP.length = k0;
          stats.walls -= props.length - n0;
          for (const q of props.slice(n0)) stats[KIND[q.traced] ?? 'cross']--;
          props.length = n0; triangles.length = m0; tines = c0;
        }
      }
      // A ledge under a short crossing can block every shift. When there's no room
      // to split, turn only the middle row by 30 degrees. It keeps most of its reach
      // across the bridge and goes through the same surface and clearance checks.
      if (extra.midspan && depth === 0 && r.blockedAt && lenMm <= 2 * TRACED.minPiece) {
        const n = props.length, cos = Math.cos(Math.PI / 6);
        const dx = (p1[0] - p0[0]) * cos + (p1[1] - p0[1]) / 2;
        const dy = (p1[1] - p0[1]) * cos - (p1[0] - p0[0]) / 2;
        run(kind, (t) => [M[0] + dx * (t - 0.5), M[1] + dy * (t - 0.5)], L,
          { ...extra, shifted: true, clearStep: true });
        if (props.length > n) return;
      }
    }
    if (!extra.shifted && r.blockedAt && depth < 6 && lenMm > 2 * TRACED.minPiece) {
      let bt = t0, bd = Infinity;
      for (let t = t0; t <= t1; t += 0.5 / len) {
        const q = at(t), d = Math.hypot(q[0] - r.blockedAt[0], q[1] - r.blockedAt[1]);
        if (d < bd) { bd = d; bt = t; }
      }
      const g = 2 / len;
      let tried = false;
      if (bt - g > t0 + 1e-6) { piece(kind, at, len, t0, bt - g, extra, depth + 1); tried = true; }
      if (bt + g < t1 - 1e-6) { piece(kind, at, len, bt + g, t1, extra, depth + 1); tried = true; }
      if (tried) return;
    }
    refuse((r.reason ?? 'refused').split(' — ')[0]);
  };
  // walk a path in 0.5 mm steps and build the runs that stay on the sheet
  const run = (kind, at, len, extra = {}, maxArc = Infinity) => {
    const N = Math.ceil(len * 2), z = [];
    for (let i = 0; i <= N; i++) { const q = at(i / N); z.push(surfAt(q[0], q[1])); }
    const ok = z.map((v, i) => Number.isFinite(v) && v > LOW && !inKeepOut([...at(i / N).slice(0, 2), v]) && !pastCut(...at(i / N)));
    const emit = (a, b) => {
      const k = Math.max(1, Math.ceil((b - a) / N * len / maxArc));
      for (let j = 0; j < k; j++) piece(kind, at, len, (a + (b - a) * j / k) / N, (a + (b - a) * (j + 1) / k) / N, extra);
    };
    // Full: a run that ends at the floor runs down to it, not to the last half-mm station
    // (on a steep face that station stops a strip short, past the 1.5 mm a wall top holds)
    const toFloor = (i, out) => {
      if (!opts.rims || !(z[out] <= LOW)) return i;
      let good = i, bad = out;
      for (let k = 0; k < 6; k++) {
        const m = (good + bad) / 2, q = at(m / N);
        if (surfAt(q[0], q[1]) > LOW && !inKeepOut([q[0], q[1], surfAt(q[0], q[1])])) good = m; else bad = m;
      }
      return good;
    };
    const span = (a, b) => emit(toFloor(a, a - 1), toFloor(b, b + 1));
    let start = null;
    for (let i = 0; i <= N; i++) {
      const brk = !ok[i] || (i > 0 && ok[i - 1] && Math.abs(z[i] - z[i - 1]) > TRACED.jump);
      if (start !== null && brk) { span(start, i - 1); start = null; }
      if (ok[i] && start === null) start = i;
    }
    if (start !== null) span(start, N);
  };
  // the sheet's height near (x,y): its own cell, else the nearest within 2 cells (the overrun)
  const sheetZ = (S, reach = 2) => (x, y) => {
    const i = Math.round(x / TRACED.cell), j = Math.round(y / TRACED.cell); let best = NaN, bd = Infinity;
    for (let di = -reach; di <= reach; di++) {
      for (let dj = -reach; dj <= reach; dj++) {
        const m = S.own.get(gk(i + di, j + dj)); if (!m) continue;
        const d = di * di + dj * dj; if (d < bd) { bd = d; best = m.z; }
      }
    }
    return best;
  };

  // ---- 3-4. areas: one heading, parallel fins, cross fins in place of tall ribs
  const heading = (list) => {
    let sx = 0, sy = 0, sm = 0, a = 0;
    for (const m of list) {
      const nz = Math.abs(m.n[2]) || 1e-9;
      sx += -m.n[0] / nz * m.a; sy += -m.n[1] / nz * m.a; sm += Math.hypot(m.n[0], m.n[1]) / nz * m.a; a += m.a;
    }
    const g = Math.hypot(sx, sy);
    if (sm / a < TRACED.level || g / sm < TRACED.coherent) {   // level, or headings that cancel: the long axis
      let cx = 0, cy = 0; for (const m of list) { cx += m.i; cy += m.j; } cx /= list.length; cy /= list.length;
      let xx = 0, xy = 0, yy = 0; for (const m of list) { const dx = m.i - cx, dy = m.j - cy; xx += dx * dx; xy += dx * dy; yy += dy * dy; }
      const t = 0.5 * Math.atan2(2 * xy, xx - yy);
      return { u: [Math.cos(t), Math.sin(t)], coherence: sm / a < TRACED.level ? 1 : g / sm, slope: sm / a };
    }
    return { u: [sx / g, sy / g], coherence: g / sm, slope: sm / a };
  };
  const c = TRACED.cell, O = TRACED.overrun;
  const layArea = (S, list, shared) => {
    const h = shared?.h ?? S.h ?? heading(list), [ux, uy] = h.u, vx = -uy, vy = ux;
    aim(S);
    const A = list.map((m) => (m.i * ux + m.j * uy) * c), C = list.map((m) => (m.i * vx + m.j * vy) * c);
    let c0 = mn(C), c1 = mx(C);
    let k, first;
    if (shared) {
      const n0 = Math.ceil((c0 - shared.origin) / spacing - 0.5), n1 = Math.floor((c1 - shared.origin) / spacing + 0.5);
      k = Math.max(0, n1 - n0); first = shared.origin + n0 * spacing;
    }
    // alone: the outer lines TRACED.edgeInset in from each edge (a line on the very edge
    // stands on the chamfer or the plate), the rest spread evenly, no wider than spacing
    let step = spacing;
    if (!shared) {
      const e = Math.min(spacing / 2, edgeInset), w = c1 - c0 - 2 * e;
      // (a surface no wider than the spacing: one fin in its middle holds it -- a bore's
      // ceiling gets one wall down its axis, not two against its sides)
      // (centred on where the red really is, not on the cell centres, up to half a cell off:
      // a pocket or a bore has a side either way)
      if (w <= spacing) {
        const R = list.map((m) => (m.xs * vx + m.ys * vy) / m.ws);
        k = 0; first = (mn(R) + mx(R)) / 2; c0 = Math.min(c0, first); c1 = Math.max(c1, first);
      } else { k = Math.ceil(w / spacing); step = w / k; first = c0 + e; }
    }
    const before = props.length;
    for (let i = 0; i <= k; i++) {
      const off = Math.min(c1 - 0.5, Math.max(c0 + 0.5, first + i * step));
      const on = A.filter((_, idx) => Math.abs(C[idx] - off) < 1.5);
      if (!on.length) continue;
      const a0 = mn(on) - O, a1 = mx(on) + O;
      const midspan = k >= 2 && i === Math.floor(k / 2);
      run('fin', (t) => { const s = a0 + (a1 - a0) * t; return [s * ux + off * vx, s * uy + off * vy]; }, a1 - a0, { toWalls: !!S.h?.level, midspan });
    }
    // in-between fins: half a step between two fins, only along stretches where they run
    // more than infillDeg off downhill -- across a slope the gap along its level line is
    // spacing / cos(off), past what the reach holds
    const infillDeg = opts.tracedInfill ?? TRACED.infillDeg;
    if (infillDeg !== null) {
      const ic = Math.cos(infillDeg * Math.PI / 180);
      const cosOff = (x, y) => {
        const m = S.own.get(gk(Math.round(x / c), Math.round(y / c))); if (!m) return 1;
        const nz = Math.abs(m.n[2]) || 1e-9, hx = -m.n[0] / nz, hy = -m.n[1] / nz, g = Math.hypot(hx, hy);
        return g < 0.1 ? 1 : Math.abs((hx * ux + hy * uy) / g);
      };
      for (let i = 0; i < k; i++) {
        const off = first + (i + 0.5) * step;
        const on = A.filter((_, idx) => Math.abs(C[idx] - off) < 1.5);
        if (!on.length) continue;
        const a0 = mn(on) - O, a1 = mx(on) + O, at = (t) => { const s2 = a0 + (a1 - a0) * t; return [s2 * ux + off * vx, s2 * uy + off * vy]; };
        const N = Math.ceil((a1 - a0) * 2); let st = null;
        const flush = (e) => {
          if (st !== null && (e - st) / 2 >= 8) { const t0 = st / N, t1 = e / N; run('infill', (t) => at(t0 + (t1 - t0) * t), (a1 - a0) * (t1 - t0)); }
          st = null;
        };
        for (let q = 0; q <= N; q++) { const p2 = at(q / N), across = cosOff(p2[0], p2[1]) < ic; if (across && st === null) st = q; if (!across) flush(q); }
        flush(N);
      }
    }
    // (the Brace tall walls box unticked, opts.tallRibs false: plain fins, no cross fins)
    if (opts.tallRibs !== false && props.slice(before).some((q) => q.height > BRACE.tallH)) {
      const a0 = mn(A), a1 = mx(A), at = a1 - a0 > 40 ? [a0 + (a1 - a0) / 3, a0 + 2 * (a1 - a0) / 3] : [(a0 + a1) / 2];
      for (const s of at) {
        const e0 = c0 - O, e1 = c1 + O;
        run('cross', (t) => { const q = e0 + (e1 - e0) * t; return [s * ux + q * vx, s * uy + q * vy]; }, e1 - e0);
      }
    }
  };
  // a surface falling toward or away from one axis all round (a funnel): radial spokes. The
  // centre is the point nearest every cell's downhill line; extra spokes start further out
  // where the gap between their neighbours opens past the spacing (umbrella ribs).
  const radial = (list) => {
    let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
    const H = list.map((m) => { const nz = Math.abs(m.n[2]) || 1e-9, hx = -m.n[0] / nz, hy = -m.n[1] / nz, g = Math.hypot(hx, hy); return g > 1e-6 ? [hx / g, hy / g] : null; });
    list.forEach((m, k) => {
      const h = H[k]; if (!h) return;
      const w = m.a, px = -h[1], py = h[0], d = px * m.i + py * m.j;
      a11 += w * px * px; a12 += w * px * py; a22 += w * py * py; b1 += w * px * d; b2 += w * py * d;
    });
    const det = a11 * a22 - a12 * a12; if (Math.abs(det) < 1e-9) return null;
    const cx = (b1 * a22 - b2 * a12) / det, cy = (a11 * b2 - a12 * b1) / det;
    let sc = 0, sw = 0;
    list.forEach((m, k) => {
      const h = H[k]; if (!h) return;
      const rx = m.i - cx, ry = m.j - cy, r = Math.hypot(rx, ry) || 1;
      sc += m.a * Math.abs((h[0] * rx + h[1] * ry) / r); sw += m.a;
    });
    return { cx: cx * c, cy: cy * c, score: sc / sw };
  };
  const laySpokes = (S, list, ctr) => {
    aim(S);
    const R = list.map((m) => Math.hypot(m.i * c - ctr.cx, m.j * c - ctr.cy)), r0 = mn(R), r1 = mx(R) + O;
    const N = Math.max(4, Math.round(2 * Math.PI * mx(R) / spacing));
    if (N > 720) return;   // (a centre fitted far off: no fan to lay, and never a hang)
    const tz = (k) => { let t = 0; while (k && !(k & 1) && t < 6) { k >>= 1; t++; } return k === 0 ? 6 : t; };
    const rFull = 0.6 * spacing * N / (2 * Math.PI);   // where all N spokes are 0.6 x spacing apart
    for (let k = 0; k < N; k++) {
      const start = Math.max(r0 - O, rFull / 2 ** tz(k)), t = 2 * Math.PI * k / N, ux = Math.cos(t), uy = Math.sin(t);
      if (start >= r1 - TRACED.minSpoke) continue;   // an umbrella rib this short is a stub
      run('spoke', (s) => { const r = start + (r1 - start) * s; return [ctr.cx + r * ux, ctr.cy + r * uy]; }, r1 - start,
        // spokes get no cross fins: they rib themselves as arcs do (#530)
        { minLen: TRACED.minSpoke, braceTall: opts.tallRibs !== false, braceOnPart: true });
    }
  };
  // ---- 5. bands: the centreline (geodesic distance bins from one end), arcs along it, a loop broken
  // a build state to return to: the walls laid since `mark()` are taken back (tines out
  // of the capture too) and can be put back as they were
  const mark = () => ({ p: props.length, t: triangles.length, tines, onPart, cap: globalThis.__TINECAP?.length, stats: JSON.stringify(stats) });
  const takeBack = (m) => {
    const kept = { props: props.slice(m.p), tris: triangles.slice(m.t), cap: globalThis.__TINECAP ? globalThis.__TINECAP.slice(m.cap) : null };
    props.length = m.p; triangles.length = m.t; tines = m.tines; onPart = m.onPart;
    if (globalThis.__TINECAP) globalThis.__TINECAP.length = m.cap;
    Object.assign(stats, JSON.parse(m.stats));
    return kept;
  };
  const putBack = (kept, after) => {
    for (const q of kept.props) props.push(q);
    for (const t of kept.tris) triangles.push(t);
    if (globalThis.__TINECAP && kept.cap) globalThis.__TINECAP.push(...kept.cap);
    tines = after.tines; onPart = after.onPart; Object.assign(stats, JSON.parse(after.stats));
  };
  const bfsBand = (map, seeds, skip) => {
    const d = new Map(), parent = new Map(), q = [...seeds];
    for (const s of seeds) d.set(gk(s.i, s.j), 0);
    for (let qi = 0; qi < q.length; qi++) {
      const m = q[qi], mk = gk(m.i, m.j), dm = d.get(mk);
      for (let di = -2; di <= 2; di++) {
        for (let dj = -2; dj <= 2; dj++) {
          const k = gk(m.i + di, m.j + dj), cc = map.get(k);
          if (!cc || d.has(k) || skip?.has(k)) continue;
          const st = Math.hypot(di, dj); if (st > 2.3) continue;
          d.set(k, dm + st); parent.set(k, mk); q.push(cc);
        }
      }
    }
    return { d, parent };
  };
  const farCell = (map, d) => { let best = null, bd = -1; for (const [k, v] of d) if (v > bd) { bd = v; best = map.get(k); } return best; };
  const hasSplitBins = (map, d1, halfW) => {
    const bins = new Map(), tol = 2 * halfW + 4;
    for (const [k, v] of d1) {
      const b = Math.floor(v * c / 2), m = map.get(k);
      let arr = bins.get(b); if (!arr) bins.set(b, (arr = []));
      for (const q of arr) if (Math.hypot(m.i - q.i, m.j - q.j) * c > tol) return true;
      arr.push(m);
    }
    return false;
  };
  const bandDistances = (S, gapR = 2) => {
    const list = [...S.own.values()];
    const e0 = farCell(S.own, bfsBand(S.own, [list[0]]).d);
    const gap = new Set(list.filter((m) => Math.hypot(m.i - e0.i, m.j - e0.j) * c <= gapR).map((m) => gk(m.i, m.j)));
    const rest = list.filter((m) => !gap.has(gk(m.i, m.j)));
    if (!rest.length) return null;
    const near = rest.reduce((p, m) => (Math.hypot(m.i - e0.i, m.j - e0.j) < Math.hypot(p.i - e0.i, p.j - e0.j) ? m : p));
    let d1 = bfsBand(S.own, [farCell(S.own, bfsBand(S.own, [near], gap).d)], gap).d;
    const tail = farCell(S.own, d1);
    if (gapR <= 2 && Math.hypot(tail.i - e0.i, tail.j - e0.j) * c > 6) d1 = bfsBand(S.own, [e0]).d;
    return d1;
  };
  const traceBandBranch = (S, map, list, d1, kind, minLen, allowRingCap = true) => {
    const bins = new Map();
    for (const [k, v] of d1) {
      const b = Math.floor(v * c / 2), m = map.get(k), s = bins.get(b) ?? [0, 0, 0, 0];
      s[0] += m.xs / m.ws; s[1] += m.ys / m.ws; s[2]++; s[3] += -m.n[2] / (Math.hypot(...m.n) || 1); bins.set(b, s);
    }
    const sorted = [...bins.entries()].sort((p, q) => p[0] - q[0]);
    let pts = sorted.map(([, s]) => [s[0] / s[2], s[1] / s[2]]), steep = sorted.map(([, s]) => s[3] / s[2]);
    if (pts.length < 3) return false;
    const along = (P) => { const a = [0]; for (let i = 1; i < P.length; i++) a.push(a[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); return a; };
    // a band that runs straight (every point within 0.6 mm of its best-fit line, the end
    // cells in a corner aside) is one straight line, not the cell centroids' zigzag: a
    // wall on the part needs a straight top for its foot to seat and its line anchors to fit
    {
      // (fitted through every cell's red, area-weighted: the end bins lean toward the
      // corner the trace starts from, which tilted a pocket's wall toward one side)
      let mx0 = 0, my0 = 0, wa = 0;
      for (const m of list) { mx0 += m.xs / m.ws * m.a; my0 += m.ys / m.ws * m.a; wa += m.a; }
      mx0 /= wa; my0 /= wa;
      let xx = 0, xy = 0, yy = 0;
      for (const m of list) { const dx = m.xs / m.ws - mx0, dy = m.ys / m.ws - my0; xx += dx * dx * m.a; xy += dx * dy * m.a; yy += dy * dy * m.a; }
      const th = 0.5 * Math.atan2(2 * xy, xx - yy), ux = Math.cos(th), uy = Math.sin(th);
      const tOf = (q) => (q[0] - mx0) * ux + (q[1] - my0) * uy, off = (q) => Math.abs(-(q[0] - mx0) * uy + (q[1] - my0) * ux);
      const a = [mx0 + ux * tOf(pts[0]), my0 + uy * tOf(pts[0])], b = [mx0 + ux * tOf(pts.at(-1)), my0 + uy * tOf(pts.at(-1))];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > 6 && pts.slice(1, -1).every((q) => off(q) <= 0.6)) {
        const n = Math.max(2, Math.ceil(L / 2) + 1);
        pts = Array.from({ length: n }, (_, k) => [a[0] + (b[0] - a[0]) * k / (n - 1), a[1] + (b[1] - a[1]) * k / (n - 1)]);
        steep = Array.from({ length: n }, (_, k) => steep[Math.round(k / (n - 1) * (steep.length - 1))]);
      }
    }
    let cum = along(pts);
    // a CLOSED ring (its two ends meet) gets arcs round at most maxRing of it (a full
    // circle of fins is more than a ring needs). The quarter left out is the one
    // closest to the angle, the least overhanging; it shows red, it isn't hidden.
    const loop = cum.at(-1) + Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]);
    if (allowRingCap && kind === 'arc' && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) <= 6 && loop > 30) {
      const n = pts.length, drop = Math.max(1, Math.round(n * (1 - TRACED.maxRing)));
      let bi = 0, best = Infinity;
      for (let i = 0; i < n; i++) { let sum = 0; for (let k = 0; k < drop; k++) sum += steep[(i + k) % n]; if (sum < best) { best = sum; bi = i; } }
      // keep the rest, starting just after the dropped window, in loop order
      const keep = []; for (let k = drop; k < n; k++) keep.push((bi + k) % n);
      pts = keep.map((i) => pts[i]); steep = keep.map((i) => steep[i]);
      if (pts.length < 3) return false;
      cum = along(pts);
      stats.ringsCapped++;
    }
    if (cum[cum.length - 1] < minLen) return false;   // (along its middle: a finger's length)
    const len = cum[cum.length - 1] + 4;   // 2 mm past each end
    const ext = (p, q, e) => { const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [q[0] + (q[0] - p[0]) / L * e, q[1] + (q[1] - p[1]) / L * e]; };
    const at = (t) => {
      const s = t * len - 2;
      if (s <= 0) return ext(pts[1], pts[0], -s);
      let i = cum.findIndex((v) => v >= s);
      if (i < 0) return ext(pts[pts.length - 2], pts[pts.length - 1], s - cum[cum.length - 1]);
      i = Math.max(1, i);
      const f = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f];
    };
    aim(S);
    const n0 = props.length;
    // arcs rib themselves, on the part too (#530: a tube's inner lip)
    run(kind, at, len, { braceTall: opts.tallRibs !== false, braceOnPart: true }, TRACED.maxArc);
    return props.length > n0;
  };
  const layBand = (S, kind = 'arc', minLen = 0) => {
    const d1 = bandDistances(S, 2);
    if (!d1) return;
    const split = hasSplitBins(S.own, d1, S.halfWidth);
    const built = traceBandBranch(S, S.own, [...S.own.values()], d1, kind, minLen, true);
    return { built, split };
  };
  const isBranchingBand = (S) => {
    const gapR = Math.max(2, (S.halfWidth ?? TRACED.bandHalf) + 2.5);
    const d1 = bandDistances(S, gapR);
    return !d1 || hasSplitBins(S.own, d1, S.halfWidth ?? TRACED.bandHalf);
  };
  const laySplitBand = (S, kind = 'arc', minLen = 0) => {
    const gapR = Math.max(2, (S.halfWidth ?? TRACED.bandHalf) + 2.5);
    const d1 = bandDistances(S, gapR);
    if (d1 && !hasSplitBins(S.own, d1, S.halfWidth ?? TRACED.bandHalf)) {
      traceBandBranch(S, S.own, [...S.own.values()], d1, kind, minLen, true);
      return;
    }
    const remaining = new Map(S.own);
    const tubeR = (S.halfWidth ?? TRACED.bandHalf) + 2;
    for (let iter = 0; iter < 64 && remaining.size; iter++) {
      const seen = new Set(), comps = [];
      for (const [k0, m0] of remaining) {
        if (seen.has(k0)) continue;
        const comp = new Map([[k0, m0]]), q = [m0]; seen.add(k0);
        let area = m0.a;
        for (let qi = 0; qi < q.length; qi++) {
          const m = q[qi];
          for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) {
            const k = gk(m.i + di, m.j + dj), cc = remaining.get(k);
            if (!cc || seen.has(k) || Math.hypot(di, dj) > 2.3) continue;
            seen.add(k); comp.set(k, cc); q.push(cc); area += cc.a;
          }
        }
        if (area >= TRACED.tinyArea) comps.push({ comp, area });
      }
      if (!comps.length) break;
      comps.sort((a, b) => b.area - a.area);
      const { comp } = comps[0];
      const first = comp.values().next().value;
      const e0 = farCell(comp, bfsBand(comp, [first]).d);
      const b1 = bfsBand(comp, [e0]);
      const e1 = farCell(comp, b1.d);
      const path = [];
      for (let k = gk(e1.i, e1.j); k !== undefined; k = b1.parent.get(k)) path.push(comp.get(k));
      path.reverse();
      const pathDist = [0];
      for (let i = 1; i < path.length; i++) pathDist.push(pathDist[i - 1] + Math.hypot(path[i].i - path[i - 1].i, path[i].j - path[i - 1].j));
      const sub = new Map(), branchD1 = new Map();
      for (const [k, m] of comp) {
        let bestI = -1, bestD2 = tubeR * tubeR;
        for (let i = 0; i < path.length; i++) {
          const dx = (m.i - path[i].i) * c, dy = (m.j - path[i].j) * c, d2 = dx * dx + dy * dy;
          if (d2 <= bestD2) { bestD2 = d2; bestI = i; }
        }
        if (bestI >= 0) { sub.set(k, m); branchD1.set(k, pathDist[bestI]); }
      }
      if (!sub.size) break;
      for (const k of sub.keys()) remaining.delete(k);
      if (sub.size >= 3) traceBandBranch(S, sub, [...sub.values()], branchD1, kind, minLen, false);
    }
  };

  // ---- lay every sheet, biggest first; areas overlapping in plan share a heading and grid
  splitLevelPatches(sheets, shape, {
    level: TRACED.level, bandHalf: TRACED.bandHalf, headingOf: heading,
    cell: c, minRun: TRACED.minPiece + PROP.sideClear, tiny: TRACED.tinyArea,
    acrossOf: (l) => acrossBridge(l, c, { topo, rot, offset: result.offset }),
  });
  sheets.sort((p, q) => q.area - p.area);
  const areas = sheets.filter((S) => S.kind === 'area'), par = areas.map((_, i) => i);
  const find = (i) => (par[i] === i ? i : (par[i] = find(par[i])));
  // shared cells per pair of areas, from each cell's owners (not every pair x every cell)
  const owners = new Map(), both = new Map();
  areas.forEach((S, i) => { for (const k of S.own.keys()) { let l = owners.get(k); if (!l) owners.set(k, (l = [])); l.push(i); } });
  for (const l of owners.values()) {
    for (let x = 0; x < l.length; x++) for (let y = x + 1; y < l.length; y++) { const key = l[x] * 100003 + l[y]; both.set(key, (both.get(key) ?? 0) + 1); }
  }
  for (const [key, n] of both) {
    const a = Math.floor(key / 100003), b = key % 100003;
    if (n >= TRACED.groupOverlap * Math.min(areas[a].own.size, areas[b].own.size)) par[find(b)] = find(a);
  }
  const groups = new Map();
  areas.forEach((S, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(S); });
  // a level sheet runs across its own bridge lines, whatever it is grouped with. The
  // rest of a group keeps the heading it had with the level sheets counted in
  for (const S of areas) {
    const list = [...S.own.values()], h = heading(list);
    S.h = h.slope < TRACED.level ? { ...h, u: acrossBridge(list, c, { topo, rot, offset: result.offset }), level: true } : h;
  }
  const parallel = (a, b) => sameWay(a.u, b.u);
  const share = (g, h) => {
    const C = g.flatMap((S) => [...S.own.values()]).map((m) => (m.j * h.u[0] - m.i * h.u[1]) * c);
    const shared = { h, origin: (mn(C) + mx(C)) / 2 };
    for (const S of g) S.shared = shared;
  };
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const h = heading(g.flatMap((S) => [...S.own.values()]));
    share(g.filter((S) => !S.h.level || parallel(S.h, h)), h);
    // level sheets turned off the group's heading line up among themselves
    let off = g.filter((S) => S.h.level && !parallel(S.h, h));
    while (off.length > 1) {
      const same = off.filter((S) => parallel(S.h, off[0].h));
      if (same.length > 1) share(same, off[0].h);
      off = off.filter((S) => !same.includes(S));
    }
  }
  for (const S of sheets) {
    stats.sheets[S.kind]++;
    if (S.kind === 'tiny') continue;
    // (a wide ring that fans out from one centre, a dome's ceiling round its top, is the
    // surface spokes are for)
    if (S.ring) {
      const L = [...S.own.values()], rad = radial(L);
      // (its centre in the hole: a surface sloping all one way -- a tilted tube's
      // underside -- fits a centre kilometres off, every heading "radial")
      const inside = rad && rad.cx > mn(L.map((m) => m.i)) * c && rad.cx < mx(L.map((m) => m.i)) * c
        && rad.cy > mn(L.map((m) => m.j)) * c && rad.cy < mx(L.map((m) => m.j)) * c;
      if (inside && rad.score > TRACED.radial) { stats.sheets.band--; stats.sheets.area++; laySpokes(S, [...S.own.values()], rad); continue; }
    }
    if (S.kind === 'band') {
      // a band its arcs went along keeps its gaps (a capped ring's quarter, a stretch the
      // builder refused) red: the fill would only scatter stubs along a ring
      // (only when they hold most of it: an arch whose arcs the builder mostly refused
      // still wants the fill)
      const n0 = props.length, cellsOf = [...S.own.values()];
      const heldBy = (from) => {
        const by = reachOf(props.slice(from).flatMap((q) => q.line), fillReach(Math.max(0, Math.min(1, opts.coverage ?? FIN.coverDefault))));
        return cellsOf.filter((m) => by(m.i * c, m.j * c, m.z)).length / cellsOf.length;
      };
      const m0 = mark();
      const bandRes = layBand(S);
      let share = heldBy(n0);
      // arcs that hold little of a band on one coherent slope (a tilted frame, the arcs
      // round its corners refused): straight fins down it instead, if they hold more
      if (share < TRACED.bandHeld) {
        const h = heading(cellsOf);
        if (h.coherence >= TRACED.coherent && (h.slope ?? 0) >= TRACED.level) {
          const arcs = mark(); const kept = takeBack(m0);
          layArea(S, cellsOf, null);
          const share2 = heldBy(n0);
          if (share2 > share) { share = share2; stats.bandsAsArea++; } else { takeBack(m0); putBack(kept, arcs); }
        }
      }
      if (share < TRACED.bandHeld && bandRes?.split && (S.halfWidth <= 3 || isBranchingBand(S))) {
        const beforeSplit = mark(); const kept = takeBack(m0);
        laySplitBand(S);
        const shareSplit = heldBy(n0);
        if (shareSplit > share) share = shareSplit;
        else { takeBack(m0); putBack(kept, beforeSplit); }
      }
      if (props.length > n0 && share >= TRACED.bandHeld) for (const m of cellsOf) ringLeft.push([m.i * c, m.j * c, m.z - PROP.gap]);
      continue;
    }
    const list = [...S.own.values()], h = S.h ?? heading(list);
    const rad = !S.shared && h.coherence < TRACED.coherent ? radial(list) : null;
    if (rad && rad.score > TRACED.radial) laySpokes(S, list, rad);
    else layArea(S, list, S.shared);
  }
  // ---- 5. fingers: a long strip of an area the straight fins missed (a spike tapering off
  // the sheet, a lip past the last fin) gets one fin along its middle, as a band does.
  // Only long strips: a short gap between two fins stays a gap (the stubs this replaces).
  const reach = fillReach(Math.max(0, Math.min(1, opts.coverage ?? FIN.coverDefault)));
  const held = reachOf(props.flatMap((q) => q.line), reach);
  for (const S of sheets) {
    if (S.kind !== 'area') continue;
    const left = new Map();
    for (const [k, m] of S.own) if (!held(m.i * c, m.j * c, m.z)) left.set(k, m);
    const seen = new Set();
    for (const [k0, m0] of left) {
      if (seen.has(k0)) continue;
      const own = new Map([[k0, m0]]), q = [m0]; seen.add(k0);
      for (let qi = 0; qi < q.length; qi++) {
        const m = q[qi];
        for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
          const k = gk(m.i + di, m.j + dj), n = left.get(k);
          if (n && !seen.has(k)) { seen.add(k); own.set(k, n); q.push(n); }
        }
      }
      const F = shape({ own, mates: S.mates, of: S });
      if (F.kind !== 'band') continue;
      if (layBand(F, 'finger', TRACED.minFinger)) stats.sheets.finger++;
    }
  }
  // ---- 6. rims (Full coverage): a fin along each stretch of a level region's free edge
  // the fins above leave hanging (fins/rimfins.js)
  if (opts.rims) {
    for (const r of rimRuns(topo, result, rot, tris, props.map((q) => q.line))) {
      TARGET = r.z; CUR = null;   // (a rim belongs to no cut)
      run('rim', r.at, r.len, { braceTall: opts.tallRibs !== false, braceOnPart: true });   // already in pieces
    }
  }
  for (const q of props) { delete q.mates; delete q.sheet; }
  // what a cut left of each sheet, for the fill to judge on its own (tracedBuild)
  const cutRest = sheets.filter((S) => S.cutRest).map((S) => [...S.own.values()].map((m) => [m.i * c, m.j * c, m.z, m.f]));
  return { triangles, props, tines, stats, ringLeft, onPart, cutRest };
}

/** |signed volume| of a vertex-list soup ([x, y, z] per vertex, three per triangle), mm3. */
function meshVolume(tris) {
  let v = 0;
  for (let i = 0; i + 2 < tris.length; i += 3) {
    const a = tris[i], b = tris[i + 1], c = tris[i + 2];
    v += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return Math.abs(v) / 6;
}

/** Auto with `opts.traced` (fins.js): `base` the seating and bed pad as Draw builds them, the traced walls, the fill pass under the regions they
 *  left mostly bare (a lattice's struts, a surface no line fitted), then Auto's angled
 *  wedges on the broad leaning faces no wall serves -- the two fallbacks at the normal
 *  wall width. Parallel and cross fins carry no face ribs (the cross fins tie them); arcs
 *  and spokes rib themselves (drawnWall braceTall, on the part too) and fill walls get tall.js's ribs as in Full.
 *  `pitch` is Auto's wedge row pitch for the Coverage; `withFill(opts, built)` fins.js's
 *  fill pass merged onto `built`. `opts.mode` 'full' is Full coverage (the header). */
export function tracedBuild(topo, result, rot, opts, { base, pitch, withFill }) {
  if (base.seating?.kind === 'point' && !base.pad) return { ...base, mode: opts.mode === 'full' ? 'full' : 'auto' };
  const build = (swayKeepOut) => tracedOnce(topo, result, rot, opts, { base, pitch, withFill, swayKeepOut });
  if (!opts.sway?.on) return build();
  // Sway on: where the braces will stand, before any fin takes their columns (they are
  // built last, in fins.js, against the walls placed here)
  const braces = (avoid) => buildSwayBraces(topo, result, rot, { roundFeet: FIN.roundFeet, ...opts.sway, tines: opts.tines,
    layerHeight: opts.layerHeight, areas: opts.areas, avoid });
  return withSwayRoom(topo, result, rot, opts, braces({ walls: [] }).ribs, build, (built) => braces(amongFins(built)).count);
}

function tracedOnce(topo, result, rot, opts, { base, pitch, withFill, swayKeepOut }) {
  const withTines = opts.tines ?? true;
  const coverage = Math.max(0, Math.min(1, opts.coverage ?? FIN.coverDefault));
  const full = opts.mode === 'full', mode = full ? 'full' : 'auto';
  const t = tracedWalls(topo, result, rot, { ...opts, tines: withTines, swayKeepOut,
    rims: full && opts.rimWalls !== false && opts.raster !== false });
  const fin = (q, id, extra) => ({
    seatingSkipped: q.seatingSkipped ?? 0, anchorsSkipped: q.anchorsSkipped ?? 0, height: q.height, length: q.span,
    tines: q.tines ?? 0, rows: 0, stilt: 0, lean: 0, bearing: 0, site: null,
    id, kind: 'prop', triRanges: q.triRanges, line: q.line, span: q.span, ...extra,
  });
  // (`braces`: tall.js leaves a fin that has them alone. Arcs, spokes, fingers and rims
  // ribbed themselves as they were built, cross fins tie the parallel ones)
  let built = {
    ...base, mode,
    triangles: t.triangles, props: t.props,
    fins: t.props.map((q, i) => fin(q, i, { traced: q.traced, braces: [] })),
    tines: t.tines, servedRegions: [],
  };
  // fallback 1, Auto's wedges: a broad leaning face a vertical wall can't reach. Before
  // the fill, as in Auto, so a fill wall that holds little doesn't veto the wedge.
  const wedgeOpts = { tines: withTines, pitch, tineDensity: opts.tineDensity, layerHeight: opts.layerHeight, areas: opts.areas };
  const wedgeTris = [];
  let wedgeTines = 0;
  // a patch is served when the walls already there hold TRACED.wedgeHeld of its red (the fill's
  // reach rule), not merely stand near it (Auto's propServesPatch): a squat wall beside a
  // leaning face holds little of it
  const near = reachOf(built.props.flatMap((q) => q.line ?? []), fillReach(Math.max(coverage, FIN.coverDefault)));
  const seatedTris = seatedPartTris(topo, rot, result.offset);
  // over the patch's RED faces: Auto's patches reach down-facing faces steeper than the
  // angle, which the user never asked to have held
  const heldShare = (p) => {
    let held = 0, all = 0;
    for (const f of p.faces) {
      if (!result.over[f]) continue;
      const o = f * 9, a = topo.area[f];
      all += a;
      if (near((seatedTris[o] + seatedTris[o + 3] + seatedTris[o + 6]) / 3, (seatedTris[o + 1] + seatedTris[o + 4] + seatedTris[o + 7]) / 3,
               (seatedTris[o + 2] + seatedTris[o + 5] + seatedTris[o + 8]) / 3)) held += a;
    }
    return all >= PERP.minArea ? held / all : null;   // null: no red worth a wedge
  };
  const patches = findWallPatches(topo, rot, result.offset, null, result.excludedSupportFaces)
    .filter((p) => p.n.z < -0.05 && p.area >= PERP.minArea && (p.u1 - p.u0) >= PERP.minWidth);
  // GRIP: with no traced wall down by the bed (a ring's arcs high on a tilted plate),
  // nothing holds the part's foot against tipping, so the wedges on the leaning faces
  // that reach down there are built even where the fins hold the red
  // (a wall without tines doesn't grip: a shallow underside takes none)
  // (tines off: no wall has any, so a wall's low end is what counts)
  const gripLow = built.props.every((q) => (withTines && !(q.tines > 0)) || (q.line ?? []).every((v) => v[2] > TRACED.gripZ));
  const patchLow = (p) => { let z = Infinity; for (const f of p.faces) for (let k = 2; k < 9; k += 3) z = Math.min(z, seatedTris[f * 9 + k]); return z; };
  const gripWalls = built.props.filter((q) => !q.squat && (!withTines || q.tines > 0));
  for (const p of patches) {
    // a patch with red: wedged unless held. Without (a leaning face Auto grips against
    // tipping): Auto's rule, wedged unless a wall stands under it
    const share = heldShare(p);
    // (a red-less patch is a grip face: a squat or tineless wall near it -- a short arc
    // beside a long tilted plate, inside the patch's loose box -- doesn't grip it)
    const served = share === null ? propServesPatch(p, gripWalls) : share >= TRACED.wedgeHeld;
    if (served && !(gripLow && patchLow(p) <= TRACED.gripZ)) continue;
    const w = buildPerpFins(p, topo, rot, result.offset, wedgeOpts);
    if (!w.count) continue;
    const at = built.triangles.length + wedgeTris.length;
    for (const v of w.triangles) wedgeTris.push(v);
    for (const wd of w.wedges) {
      built.fins.push({ height: wd.height, length: wd.span, tines: wd.tines ?? 0, rows: 0, stilt: 0, lean: 0, bearing: 0, site: null,
        id: built.fins.length, kind: 'wedge', triRanges: [[wd.triRange[0] + at, wd.triRange[1] + at]], line: wd.line, span: wd.span });
    }
    wedgeTines += w.tines;
  }
  if (wedgeTris.length) built = { ...built, triangles: [...built.triangles, ...wedgeTris], tines: built.tines + wedgeTines };
  // fallback 2 (Auto), the fill: only where the traced fins left a region mostly bare (a gap they
  // missed by a little stays a gap -- filling it scatters stubs, the look this replaces).
  // At least the default density: a sparse slider must not starve a region they skipped.
  const fillCov = Math.max(coverage, FIN.coverDefault);
  // (a band its arcs mostly hold counts as held here: its gaps -- a capped ring's quarter,
  // a stretch the builder refused -- would only get stubs back from the fill)
  const left = full ? [] : bareByRegion(topo, result, rot, { coverage: fillCov },
    t.ringLeft.length ? { ...built, fins: [...built.fins, { kind: 'prop', line: t.ringLeft }] } : built);
  const leftRaw = !full && t.ringLeft.length ? bareByRegion(topo, result, rot, { coverage: fillCov }, built) : left;
  const fillRegions = new Set(left.flatMap((r, ri) => (
    (r.bare >= TRACED.fillShare * r.total && r.bare >= TRACED.fillMin)
    || (leftRaw[ri].total >= TRACED.fillMin && leftRaw[ri].bare >= leftRaw[ri].total - 1e-6)
      ? [ri] : []
  )));
  // a sheet cut round a level patch is two surfaces: the patch's fins don't speak for
  // the rest, so the rest is put to the same share test by itself
  if (t.cutRest.length) {
    const held = reachOf(built.fins.flatMap((q) => q.line ?? []), fillReach(fillCov));
    for (const rest of t.cutRest) {
      const bare = rest.filter((p) => !held(p[0], p[1], p[2]));
      if (bare.length < TRACED.fillShare * rest.length || bare.length < TRACED.fillMin) continue;
      const faces = new Set(bare.map((p) => p[3]));
      result.regions.forEach((g, ri) => { if (g.faces.some((f) => faces.has(f))) fillRegions.add(ri); });
    }
  }
  let fillWalls = 0;
  if (!full && fillRegions.size) {
    const f = withFill({ ...opts, tines: withTines, coverage: fillCov, longWalls: false, fillRegions, stocky: true, swayKeepOut }, built);
    fillWalls = f.fill.walls;
    built = { ...f, fill: undefined };
  }
  // Full coverage: the whole fill pass (fill.js) under whatever red is left, rows and
  // island starts included -- so no fallback of its own first
  if (full) {
    opts.progress?.auto(built.triangles);   // a live build (progress.js): the fins are in
    built = withFill({ ...opts, tines: withTines, coverage, swayKeepOut }, built);
  }
  const fins = built.fins;
  const bare = bareAfterWedges(topo, rot, result, [], wedgeTris);
  // one pass over the red for both the unserved count (a bare region the fins take
  // FILL.minGain of red off, or all of it, is held, as heldRegions has it) and the
  // readout's bare area (fins.js takes it while no wall was added since)
  const m = bareMeasure(topo, result, rot, { coverage }, built);
  const held = bare.filter((ri) => {
    const left = m.regionTotal[ri], right = m.regionBare[ri];
    return left > 0 && left - right >= Math.min(FILL.minGain, left);
  });
  return {
    ...built,
    braceCount: withTines ? fins.length : fins.filter((f) => f.kind === 'wedge').length,
    propCount: withTines ? 0 : fins.filter((f) => f.kind !== 'wedge').length,
    unserved: bare.length - held.length,
    bareMeasured: { area: m.area, total: m.total, tops: m.tops },
    // the supports' plastic, mm3 (the pad aside, as Auto's): Suggest orientation weighs it
    // and its readout shows it in grams
    volume: meshVolume(built.triangles),
    traced: { ...t.stats, fillWalls, wedges: fins.filter((f) => f.kind === 'wedge').length },
    skipped: { ...(built.skipped ?? {}), ...(t.onPart ? { onPart: (built.skipped?.onPart ?? 0) + t.onPart } : {}) },
  };
}
