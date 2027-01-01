/**
 * DRAW MODE -- the user hands the tool one contact line and it sweeps ONE
 * breakaway wall along it.
 *
 * This is exactly how tools/support/breakaway.py works in the video repo: a
 * human places one wall per feature, so the wall's contact line is GIVEN, never
 * guessed. That is the whole reason breakaway.py's output was always cleaner than
 * the auto-placer's -- the sweep was never the fragile part, GUESSING a contact
 * line for a 2D overhang region was. On a square face the auto-placer fit a PCA
 * axis to a near-isotropic footprint and the eigenvector snapped to ~45deg, so
 * the walls ran diagonally across the face and self-intersected. A line the user
 * draws is straight in XY by construction; there is nothing left to snap.
 *
 * Geometry only. The interaction (picking the two endpoints, live preview, undo)
 * lives in ui/walls.js; this module turns two surface points plus the part's triangles
 * into a watertight wall, reusing prop/sweep.js's proven `sweep` and its three
 * line-settling passes verbatim.
 */
import { bodyCut } from './prop/bodycut.js';
import { seatPartWall } from './prop/foot-seat.js';
import { arcStations, arcThrough, DRAW_MIN_RADIUS } from './drawarc.js';
import { waveWall } from './prop/wave.js';
import { PROP, PART_BAND, footFor, surfaceZsAt as gridZsAt, surfaceHitsAt as gridHitsAt, sweep, sweepSquat, braceWall, floorLine, moldLine, contourTop, lowerSag, settleTop, emitTines, tineStepFor, crestOn, crestPart, trimmedEnds } from './prop.js';
import { withLevels } from './prop/levels.js';
import { refused } from './refused.js';

/**
 * A hand-drawn wall may be much shorter than an auto wall (PROP.minSpan, 7 mm): the user
 * is pointing at one small overhang -- a cleat, a fingertip, a chin -- that no auto
 * wall reaches. 2 mm still gives the three stations a sweep needs (local issue 011).
 */
export const DRAW_MIN_LEN = 2;

/**
 * Every surface height directly above (x, y), as a list.
 *
 * `surfaceZAt` in prop/surface.js returns only the LOWEST, which is what an auto-placer
 * wants (the underside a wall props to). A hand-drawn wall instead wants the
 * surface the user actually clicked, so this keeps them all and the caller picks
 * the one nearest the line the user drew -- otherwise a wall under a shallow
 * overhang would jump down to whatever plate-resting geometry shares its (x, y).
 */
function surfaceZsAt(tris, x, y) {
  return surfaceHits(tris, x, y).map((h) => h[0]);
}

/** ...and with each, its normal's z (unit): [z, nz]. The full-wall checks (local issue
 * 033) ask about surfaces, not parity: a mesh built from bodies touching face to face
 * (bridge.stl's deck on its piers) carries coincident inner faces, and an inside/outside
 * count through them reads air as solid. Through prop/surface.js's XY grid: a linear
 * scan here was 70% of a Full build on a 1.56M-face mini (fill.js checks every try
 * through these). A grid cell lists its triangles in index order, so the hits come
 * back in the same order the scan gave and onThePart's nearest-hit tie-break holds. */
const surfaceHits = gridHitsAt;

/**
 * Is (x, y, z) inside the part? Odd number of surfaces below it in that column. The
 * squat fallback has no clearance probe of its own (Auto's stationIsClear needs the
 * topology), and at 0.6 mm of headroom a line on an UPWARD face reads that face as its
 * floor -- so it checks the solid directly.
 */
function solidAt(tris, x, y, z) {
  // a column through a shared edge hits both triangles: one surface, counted once
  const zs = surfaceZsAt(tris, x, y).filter((zz) => zz < z).sort((p, q) => p - q);
  let n = 0;
  for (let i = 0; i < zs.length; i++) if (i === 0 || zs[i] - zs[i - 1] > 1e-5) n++;
  return n % 2 === 1;
}

/** Each station sits under a DOWN-facing surface: air just below it and part within
 * half a mm above (the settle passes leave a top a little under the underside). */
function underAnOverhang(line, tris) {
  return line.every((p) => !solidAt(tris, p[0], p[1], p[2] - 0.02)
    && [0.02, 0.1, 0.25, 0.5].some((d) => solidAt(tris, p[0], p[1], p[2] + d)));
}

/** Does an interior station lie ON the part -- the surface it touches facing up? A line
 * drawn on an upward face does; one under an overhang touches a face looking down. Not
 * the end stations: Auto and the user put those on the overhang's edge. */
function onThePart(line, tris) {
  return line.some((p, i) => {
    if (i === 0 || i === line.length - 1) return false;
    let best = null;
    for (const h of surfaceHits(tris, p[0], p[1])) {
      if (Math.abs(h[0] - p[2]) < 0.5 && (!best || Math.abs(h[0] - p[2]) < Math.abs(best[0] - p[2]))) best = h;
    }
    return best !== null && best[1] > 0;
  });
}

/** Does part surface cross z0..z1(i) anywhere under the wall, w(i) either side of its
 * centre line? A body resting on the plate beside a plate wall's flange puts its bottom
 * face in the flange's band; one standing in its stem, a side face. Sampled every
 * BAND_STEP along and across -- at the stations alone, a pin 0.5 mm thick slipped
 * between them -- through prop.js's gridded surfaceZsAt (a mini has ~1M faces). */
const BAND_STEP = 0.25;
// mm a mixed run's squat stem is narrowed on each side where it runs inside the full
// wall's stem: clear of its faces, far under what a slicer resolves
const SQUAT_INSET = 0.01;
function bandHitsPart(line, tris, w, z0, z1) {
  for (let i = 0; i + 1 < line.length; i++) {
    const p = line[i], q = line[i + 1];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len < 1e-9) continue;
    const rx = (q[0] - p[0]) / len, ry = (q[1] - p[1]) / len;
    const wi = Math.max(w(i), w(i + 1)), top = Math.max(z1(i), z1(i + 1));
    const na = Math.ceil(len / BAND_STEP), nc = Math.ceil(2 * wi / BAND_STEP);
    for (let s = 0; s <= na; s++) for (let k = 0; k <= nc; k++) {
      const t = len * s / na, o = -wi + 2 * wi * k / nc;
      for (const z of gridZsAt(tris, p[0] + rx * t + ry * o, p[1] + ry * t - rx * o)) {
        if (z >= z0 && z <= top) return true;
      }
    }
  }
  return false;
}

/** Points across a wall at each station, `w` either side of its centre line, at height z(i). */
function acrossClear(line, tris, w, z) {
  for (let i = 0; i < line.length; i++) {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
    let rx = b[0] - a[0], ry = b[1] - a[1];
    const rn = Math.hypot(rx, ry);
    if (rn < 1e-9) return false;
    rx /= rn; ry /= rn;
    for (const o of [-w, -w / 2, 0, w / 2, w]) {
      if (solidAt(tris, line[i][0] + ry * o, line[i][1] - rx * o, z(i))) return false;
    }
  }
  return true;
}

/**
 * The contact polyline for a wall drawn from `a` to `b` (both surface points in
 * PRINT space, [x, y, z]). Straight in XY by construction. Each station's height
 * is the part surface nearest the line the user drew -- not the global lowest,
 * which would jump to another feature -- and then the three prop/contact.js passes pull
 * the top to a clean `gap` below the part exactly as the auto-placer does. `under`
 * limits the pick to down-facing surfaces (the fill pass; see below), and then a line
 * with no down-facing surface over any station is null (#475).
 */
export function drawnLine(a, b, tris, step = PROP.stationStep, band = Infinity, under = false, through = null) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;
  // `through`: a curved wall's third click -- the stations run round the arc from a
  // to b through it (drawarc.js); in line with a and b it is the straight wall
  const arc = through ? arcStations(a, b, through, step, PROP.minStations) : null;
  const n = arc ? arc.length - 1 : Math.max(PROP.minStations - 1, Math.ceil(len / step));
  const line = [];
  let hits = 0;
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const x = arc ? arc[k][0] : a[0] + dx * t, y = arc ? arc[k][1] : a[1] + dy * t;
    // the height the drawn line implies here
    const hint = arc ? arc[k][2] : a[2] + (b[2] - a[2]) * t;
    let z = hint, best = Infinity;
    // `under`: only surfaces facing DOWN. A column through a leaning figure meets its
    // back (the underside, red) and its front; on a curved back the straight-line
    // hint lands nearer the front, so a long wall the fill pass laid down a spine
    // read "faces up" at every station. A hand-drawn line keeps the nearest of all.
    // (Through prop's grid: the fill pass runs this per candidate line, and a linear
    // scan per station was minutes on a 1M-face mini.)
    const zs = under ? gridHitsAt(tris, x, y).filter((h) => h[1] < 0).map((h) => h[0]) : surfaceZsAt(tris, x, y);
    for (const zz of zs) {
      const d = Math.abs(zz - hint);
      if (d < best) { best = d; z = zz; }
    }
    if (zs.length) hits++;
    line.push([x, y, z]);
  }
  // `under` (the fill pass and Full's rows): a line with no down-facing surface over
  // any station holds nothing -- every station would keep its hint and stand a wall in
  // open air beside the part (GitHub #475). A hand-drawn line keeps its hint.
  if (under && !hits) return null;
  // `band` bounds every settle pass to surfaces within `band` of the clicked
  // overhang, so an over-the-part overhang isn't dragged down onto its own floor
  // (the collapse that made part-attached supports impossible). Infinity keeps
  // the bed-attached behaviour exactly.
  contourTop(line, tris, band);
  lowerSag(line, tris, band);
  settleTop(line, tris, 0.25, band);
  return line;
}

/**
 * Build one drawn breakaway wall. Returns `{ ok: true, tris, length, height, top }`
 * (`top`: the wall's contact line, the surface-z stations its top follows; on a plate
 * wall `bodyEnd`: the points of `tris` that are the wall itself, before its ribs and tines).
 * `opts.under`: follow only down-facing surfaces (drawnLine) -- the fill pass's walls;
 *   a line with none over any station is refused, "no surface found" (#475).
 * `opts.plateOnly`: never stand on the part; a line with part under it is refused (#218).
 * `opts.footShift`: a plate wall's foot (a squat one's brim) this far left of its line (prop/sweep.js).
 * `opts.wavy`: bend the body into a wave below the tip (prop/wave.js; `wavy` says it took).
 * `opts.brace`: a wall that stands on the plate over BRACE.aspect x its length gets
 *   ribs at the plate (prop/brace.js; `braces` counts them). `opts.braceTall`: one
 *   over BRACE.tallH, or over BRACE.slimH and aspect x its length, gets face ribs
 *   along it (the Brace tall walls box; `opts.braceOnPart` lets a station standing on
 *   the part take them too, #530), each kept
 *   clear of other supports by `opts.braceClear(tris)` when given. `floors`: each station's
 *   bottom z, for a caller that braces later (the fill pass, once every wall is in).
 * or `{ ok: false, reason }` with a message the UI can show -- a hand-drawn wall
 * that can't be built should say WHY (too short, at the plate) rather than
 * silently doing nothing, the failure mode M5's scoreboard was built on.
 */
export function drawnWall(a, b, tris, zBed = 0, opts = {}) {
  // `opts.levels`: the print's layer boundaries (prop/levels.js), as buildFins takes
  // them -- the site's First layer field. Left out, whatever is set now (the grid).
  return opts.levels === undefined ? drawnWallOn(a, b, tris, zBed, opts)
    : withLevels(opts.levels, () => drawnWallOn(a, b, tris, zBed, opts));
}

function drawnWallOn(a, b, tris, zBed, opts) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const chord = Math.hypot(dx, dy);
  if (chord < DRAW_MIN_LEN) {
    return refused('wall too short — {mm}mm, needs {min}mm', { mm: chord.toFixed(1), min: DRAW_MIN_LEN });
  }
  // `opts.through`: a curved wall (drawarc.js), refused when it bends tighter than
  // its foot can follow. In line with the ends it is the straight wall.
  const bend = opts.through ? arcThrough(a, b, opts.through) : null;
  if (bend && bend.r < DRAW_MIN_RADIUS) {
    return refused('curve too tight — {mm}mm radius, needs {min}mm', { mm: bend.r.toFixed(1), min: DRAW_MIN_RADIUS });
  }
  const through = bend ? opts.through : null;
  const len = bend ? Math.abs(bend.sweep) * bend.r : chord;
  const out = [];
  if (crestOn()) crestPart(tris, opts.layerHeight);   // the interface crest's 'flat' test reads the underside here
  // A drawn wall grips the part with the same tine comb the auto fins use, when
  // Tines is on. emitTines needs the part in topology form (for bite direction), so
  // it only runs when the caller passes topo/rot/offset -- the live preview omits
  // them and stays a plain wall for speed. `topLine` is the wall's surface-z contact
  // line (emitTines subtracts the gap itself).
  // (`minTop`: a squat plate wall's base is its thin brim, so its tines start from
  // squatBrimH, as Auto's squat walls do -- the flange default would skip every one)
  const withTines = (line, minTop = undefined) => opts.tines && opts.topo
    ? emitTines(line, tris, opts.topo, opts.rot, opts.offset, out,
                tineStepFor(opts.tineDensity), minTop, opts.layerHeight ?? PROP.tineH)
    : 0;
  const withBraces = (line, floorZ) => opts.brace || opts.braceTall
    ? braceWall(line, floorZ, tris, zBed, out, opts.braceClear, { slim: !!opts.brace, tall: !!opts.braceTall, onPart: !!opts.braceOnPart, shift: wave && line.map((p) => wave.shift(p[0], p[1])) })
    : 0;
  // Wavy fins (prop/wave.js, `opts.wavy`): bends the wall standing in `out` from `from` on,
  // after its cut check and before its ribs, which stand on the bent body. Clear of the
  // part, and of other supports by `opts.waveClear(moved, flat, line)`; else it stays flat.
  let wave = null;
  const withWave = (line, floors, from) => {
    if (!opts.wavy) return;
    const flat = out.slice(from);
    wave = waveWall(flat, line, floors, opts.topo ? { topo: opts.topo, rot: opts.rot, offset: opts.offset } : null,
      (moved) => !opts.waveClear || opts.waveClear(moved, flat, line));
    if (!wave) return;
    out.length = from;
    for (const p of wave.tris) out.push(p);
  };
  // A built body that runs inside the part (prop/bodycut.js) is refused, saying where and
  // over which stations, so a caller that may build two walls can part it there
  // (fins/stepsplit.js). Needs the topology; the live preview omits it and stays as drawn,
  // and `unmeasured` skips it for a search whose results are built again before they're kept.
  const cutRefusal = (built, stations) => {
    const cutAt = opts.topo && !opts.unmeasured && bodyCut(opts.topo, opts.rot, opts.offset, built);
    return cutAt ? { ok: false, cutAt, top: stations, reason: 'the wall would cut into the part '
      + 'where its surface steps — draw two lines, one each side of the step' } : null;
  };
  // PART-ATTACHED first: if solid part sits below the overhang, the support
  // stands on THAT, not the plate. Probe with a BANDED top contour so the
  // overhang isn't settled down onto the very floor we're looking for; floorLine
  // then returns the nearest surface below each station (0 where the path to the
  // plate is open). A real floor anywhere along the line routes the whole wall
  // through sweepBetween, whose bottom is the per-station floor -- bed stations
  // degrade to z=0 on their own. This is what stops the "marched past the part
  // straight to the plate" bug: on the over-the-part case sweep-to-plate SUCCEEDS
  // and silently builds the tall stilt, so the fix must PREFER the floor.
  let topPA = drawnLine(a, b, tris, PROP.stationStep, PART_BAND, !!opts.under, through);
  // ...unless the line lies ON the part: drawn on an UPWARD face (the UI lets you
  // click one), it read the part's own underside as its floor and stood the wall
  // inside the part, floor to top (local issue 033: a sphere's top, 296-384
  // vertices in). That line falls through to the plate wall below.
  if (topPA && topPA.length >= PROP.minStations && !onThePart(topPA, tris)) {
    let floor = floorLine(topPA, tris);
    let floorMax = 0;
    for (const p of floor) if (p[2] > floorMax) floorMax = p[2];
    // Plate only (#218): part under the overhang refuses the wall outright -- the
    // plate wall below would stilt straight through that part.
    if (opts.plateOnly && floorMax > PROP.gap + 0.5) {
      return { ok: false, reason: 'part of the model sits under this overhang, and '
        + 'Plate only is on — a support can’t stand on the part here' };
    }
    // A wall standing on the part keeps its ends off the part's side walls, as Auto's do
    // (#119: a line drawn to a recessed box's end wall built flush against it and welded).
    // Needs the topology; the live preview omits it and stays as drawn.
    if (floorMax > PROP.gap + 0.5 && opts.topo) {
      const keep = trimmedEnds(topPA, floor, opts.topo, opts.rot, opts.offset);
      if (!keep) {
        return { ok: false, reason: 'too close to the part’s side wall — draw the line '
          + 'a little further from it' };
      }
      topPA = topPA.slice(keep[0], keep[1]);
      floor = floor.slice(keep[0], keep[1]);
    }
    const mold = floorMax > PROP.gap + 0.5 ? moldLine(topPA, tris, opts.clearStep) : null;
    const before = out.length;
    const seated = mold && seatPartWall(mold, tris, opts.layerHeight ?? PROP.tineH, PROP.minHeight, opts.keepClear);
    if (seated?.ok) {
      for (const p of seated.triangles) out.push(p);
      const cut = cutRefusal(out.slice(before, before + seated.bodyEnd), topPA);
      if (cut) return cut;
      let height = 0;
      for (let i = 0; i < topPA.length; i++) {
        height = Math.max(height, (topPA[i][2] - PROP.gap) - floor[i][2]);
      }
      if (seated.route) for (let i = 0; i < seated.top.length; i++) {
        height = Math.max(height, seated.top[i][2] - PROP.gap - seated.floor[i][2]);
      }
      // a station whose floor is open air runs down to the plate (floorLine's 0): with
      // no flange there, it is the one that most needs a brace (Isaac's hands)
      const braceTop = seated.route ? seated.top : topPA;
      const braceFloor = seated.route ? seated.floor : floor;
      if (!seated.route) withWave(topPA, floor.map((q) => q[2]), before);
      const braces = withBraces(braceTop, (i) => braceFloor[i][2]);
      const tines = withTines(topPA);
      return { ok: true, tris: out, length: len, height, partAttached: true, seatingSkipped: seated.seatingSkipped ?? 0, anchorsSkipped: seated.anchorsSkipped ?? 0, tines, braces, ...(wave ? { wavy: true } : {}), top: braceTop,
               floors: braceFloor.map((f) => f[2]) };
    }
  }

  const line = drawnLine(a, b, tris, PROP.stationStep, Infinity, !!opts.under, through);
  if (!line || line.length < PROP.minStations) {
    return { ok: false, reason: 'no surface found along that line' };
  }
  // The flange and the stem must clear the part beside the line (Auto's clearance
  // pass measures the same profile): drawn beside a body resting on the plate, the
  // flange reached 0.4-1.1 mm into it (local issue 033). Checked before sweep writes.
  const top = (i) => line[i][2] - PROP.gap - zBed;
  if (line.every((p, i) => top(i) >= PROP.minHeight)
      && (bandHitsPart(line, tris, (i) => footFor(top(i)), zBed - 0.01, () => zBed + PROP.baseH + PROP.gap)
       || bandHitsPart(line, tris, () => PROP.th / 2, zBed - 0.01, (i) => zBed + top(i) / 2))) {
    // (footCuts: a line a little further out may fit -- nudge.js tries)
    return { ok: false, footCuts: true, reason: 'too close to the part — the wall’s foot would cut '
      + 'into it; draw the line a little further out' };
  }
  // Reaching here means no real floor was found below the overhang, so this is a
  // plate-attached wall. `sweep` returns false when any station is shorter than
  // PROP.minHeight, and two situations produce that:
  //   - the drawn line genuinely sits near the plate (drawn by a resting edge);
  //   - the user pointed at a real overhang HIGH above the bed, but other part
  //     geometry sits directly under it, so contourTop/settleTop pull the wall
  //     top down to that lower surface and it collapses.
  // The over-the-part case (the L-bracket boss over its base) is now handled by
  // the part-attached branch above, which stands on that lower surface instead of
  // collapsing -- so a failure here that still LOOKS over-the-part means the floor
  // was out of reach (too thin a gap to seat a wall), not that we ignore it.
  // The clicked endpoints' heights are exactly "what the user pointed at", so a
  // high clickTop with a failed sweep is the unreachable case, not a low line.
  const plateAt = out.length;
  if (!sweep(line, zBed, out, PROP.minHeight, null, opts.footShift ?? 0)) {
    // Neither full-height wall fits. Before refusing, the two SQUAT walls a user
    // drawing by hand can still want (local issue 011) -- tried only now, so every
    // drawn wall that built before builds exactly the same:
    //   - on the part, with as little as minHeightSquat headroom (a hand just over a thigh);
    //   - on the plate, its low stations a brimmed squat stem, the tall ones the full wall.
    const squat = squatWall(topPA, line, tris, zBed, !!opts.plateOnly, opts.layerHeight ?? PROP.tineH, opts.keepClear, opts.footShift ?? 0);
    const squatCut = squat && cutRefusal(squat.tris.slice(0, squat.bodyEnd), squat.top);
    if (squatCut) return squatCut;
    if (squat) {
      out.push(...squat.tris);
      const bodyEnd = out.length;
      const tines = withTines(squat.top, squat.partAttached ? undefined : PROP.squatBrimH);
      return { ok: true, tris: out, length: len, height: squat.height, partAttached: squat.partAttached, seatingSkipped: squat.seatingSkipped ?? 0, anchorsSkipped: squat.anchorsSkipped ?? 0, squat: true, tines, bodyEnd, top: squat.top };
    }
    const clickTop = Math.min(a[2], b[2]) - zBed;
    if (clickTop >= PROP.minHeight + PROP.gap) {
      return { ok: false, reason: 'this overhang sits above another part of the '
        + 'model, so a wall standing on the plate can’t reach it — rotate so it '
        + 'faces the plate' };
    }
    return { ok: false, reason: 'nothing to hold up there — the line sits at the plate' };
  }
  const cut = cutRefusal(out.slice(plateAt), line);
  if (cut) return cut;
  let height = 0;
  for (const p of line) height = Math.max(height, p[2] - PROP.gap - zBed);
  withWave(line, line.map(() => zBed), plateAt);
  const bodyEnd = out.length;
  const braces = withBraces(line, () => zBed);
  const tines = withTines(line);
  return { ok: true, tris: out, length: len, height, tines, braces, bodyEnd, ...(wave ? { wavy: true } : {}), top: line, floors: line.map(() => zBed) };
}

/**
 * The squat fallback for a drawn line no full-height wall fits: `{ tris, top, height,
 * partAttached }` or null. Part first (sweepBetween down to minHeightSquat of headroom --
 * in practice just over 1 mm of room, since floorLine skips surfaces within its 1 mm margin),
 * then the plate: stations from minHeightSquat to minHeight get a brimmed squat stem
 * (sweepSquat, what Auto builds near the bed), taller runs keep the flanged wall.
 * A station under minHeightSquat still refuses the whole line. `plateOnly`: the plate only.
 */
function squatWall(topPA, line, tris, zBed, plateOnly = false, layerHeight = PROP.tineH, keepClear = null, footShift = 0) {
  if (!plateOnly && topPA && topPA.length >= PROP.minStations && underAnOverhang(topPA, tris)) {
    const floor = floorLine(topPA, tris);
    // the wall's middle, between its floor and its top, is air (on an upward slope
    // the "floor" is the slope itself and this is solid)
    const midClear = acrossClear(topPA, tris, PROP.th / 2,
      (i) => (topPA[i][2] - PROP.gap + floor[i][2] + PROP.footGap) / 2);
    if (midClear && floor.some((p) => p[2] > PROP.gap + 0.5)) {
      const mold = moldLine(topPA, tris);
      const seated = mold && seatPartWall(mold, tris, layerHeight, PROP.minHeightSquat, keepClear);
      if (seated?.ok) {
        let height = 0;
        for (let i = 0; i < topPA.length; i++) height = Math.max(height, topPA[i][2] - PROP.gap - floor[i][2]);
        return { tris: seated.triangles, top: topPA, height, partAttached: true, seatingSkipped: seated.seatingSkipped ?? 0,
                 bodyEnd: seated.bodyEnd, anchorsSkipped: seated.anchorsSkipped ?? 0 };
      }
    }
  }
  const h = line.map((p) => p[2] - PROP.gap - zBed);
  if (h.some((v) => v < PROP.minHeightSquat)) return null;
  // a plate wall stands only where the way down is clear: part under a station (too
  // close for the squat wall on it above) would put this one straight through it
  if (floorLine(line, tris).some((p) => p[2] > PROP.gap + 0.5)) return null;
  // ...and only under a real overhang, with room for the whole brim (squatBrimW either
  // side, wider than the stem floorLine looked under) and the stem beside the line
  if (!underAnOverhang(line, tris)) return null;
  // (probed at the brim's TOP plus the gap: under an underside that dips beside the
  // line, mid-height passed while the brim's top corner sat in the part -- torus)
  if (!acrossClear(line, tris, PROP.squatBrimW, () => zBed + PROP.squatBrimH + PROP.gap)) return null;
  if (!acrossClear(line, tris, PROP.th / 2, (i) => zBed + (line[i][2] - PROP.gap - zBed) / 2)) return null;
  // runs of tall (full wall) and low (squat) stations; a tall run under two stations
  // can't sweep, so it goes squat with its neighbours
  const tall = h.map((v) => v >= PROP.minHeight);
  for (let i = 0; i < tall.length; i++) {
    if (tall[i] && !tall[i - 1] && !tall[i + 1]) tall[i] = false;
  }
  const t = [];
  let i = 0, squats = 0;
  while (i < line.length) {
    let j = i;
    while (j + 1 < line.length && tall[j + 1] === tall[i]) j++;
    if (tall[i]) {
      if (!sweep(line.slice(i, j + 1), zBed, t, PROP.minHeight, null, footShift)) return null;
    } else {
      // a squat run reaches TWO stations into each tall neighbour: the tall sweep ends at
      // its own first/last station, so one would only meet it face to face -- the pieces
      // must overlap, never sit flush (Fusion's weld). sweepSquat takes any h >= 0.6.
      // On those shared stations the squat stem has the full wall's section, so it is
      // inset a hair to run inside it rather than on its faces (local issue 057); every
      // other squat run twice as far, since across a tall run of 2-3 stations the squat
      // runs either side reach into each other too.
      const from = Math.max(0, i - 2);
      const seg = line.slice(from, Math.min(line.length, j + 3));
      const inn = SQUAT_INSET * (1 + squats++ % 2);
      const inset = seg.map((_, k) => (tall[from + k] ? inn : 0));
      if (seg.length < 2 || !sweepSquat(seg, zBed, t, inset, footShift)) return null;
    }
    i = j + 1;
  }
  return { tris: t, top: line, height: Math.max(...h), partAttached: false };
}
