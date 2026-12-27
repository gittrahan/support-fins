/**
 * SWAY BRACES -- buttress ribs that keep a TALL part from drifting, sagging and
 * wobbling as it grows.
 *
 * The rest of the engine answers "what holds this overhang up?" A tall, slender
 * part has a different problem: nothing overhangs, but the higher it gets the
 * more the nozzle's drag and each layer's shrink as it cools push the top around.
 * The part flexes, and every flex is a visible layer line. The cure is the one a
 * builder uses on a tall wall: a buttress standing out from the side, tied to it
 * at intervals all the way up.
 *
 * So a sway brace is:
 *   1. the RIB, a vertical plate standing PERPENDICULAR to an upright face (edge-on
 *      to it, which is its stiff direction -- a plate lying flat against the face,
 *      the old Brace, bends the easy way exactly when the part leans into it). Its
 *      inner edge follows the face at the breakaway gap, and it TAPERS: deep at the
 *      bed, narrow at the top, so it stays stiffer than the part it holds;
 *   2. the FOOT, a thin flange on the plate so the rib stays down;
 *   3. the TINES, one-layer horizontal bridges from the rib's inner edge into the
 *      part, spaced EVENLY up the whole height. The Brace spaced its tines densely
 *      at the base and spread them 1.6x per row, which suits a part that might tip
 *      over early but leaves the top of a tall part, where the sway is, nearly
 *      untied. Here the spacing stays even, and the user can start the grip higher.
 *
 * Same rules as everything else here (docs/FIN-SPEC.md): the rib never leans, the
 * tines are horizontal and exactly one layer tall, the geometry is plain closed
 * solids unioned by the slicer, and a rib that can't be built says why.
 *
 * The gap arrives in `opts` rather than being read from FIN/PROP, so this
 * module depends on neither: the caller passes the material's numbers, whether it
 * runs in the Worker (after fins.js applyTunables) or on the page (Draw).
 */
import { findWallPatches, patchProbe, patchPoint, tAtZ, zAt, MAX_LEAN_DEG } from './planes.js';
import { insidePart } from './inside.js';
import { kissEnds } from './kiss.js';
import { braceCrossRib, BRACE } from './prop/brace.js';
import { PROP } from './prop/config.js';
import { levelCell, levelsOn, withLevels } from './prop/levels.js';
import { trisInAreas } from './fins/keepout.js';
import { because, refused } from './refused.js';
import { clip, lowestHit, maxSInBox } from './swayhit.js';
import { cropForRib } from './swaycrop.js';
import { columnPatch, partSlab } from './swaycolumn.js';
import { loftExtrude, ribbon, roundedPolygon } from './solids.js';
import { CUT, cutWall } from './cutout.js';
import { markSupportRole, recordSupportSolid, separateSupportRoles } from './support-roles.js';

export const SWAY = {
  cutouts: false,   // cut the ribs with the walls' cutout pattern: off until a cut brace has been test printed
  // which faces take a brace
  maxLeanDeg: 30,     // a face leaning further than this is an overhang or a roof, not a side
  // ...unless it faces UP: the back of a leaning arm (GH #351). A brace placed by hand
  // may anchor that, its inner edge leaning with the face as an overhang of its own,
  // so up to the most a wall leans and still prints (planes.js MAX_LEAN_DEG, 45).
  // Auto keeps to maxLeanDeg both ways.
  maxBackLeanDeg: MAX_LEAN_DEG,
  minFaceH: 30,       // mm of face height before auto-placement bothers bracing it
  minTopFrac: 0.4,    // ...and it must reach this far up the part, or it braces the easy half
  minPartH: 30,       // mm; a shorter part doesn't sway enough to need this

  // the rib
  thMin: 1.2,         // wall thickness at the minimum height (the fins' own wall)
  thPerMm: 0.004,     // grows with height: 1.2mm at 0, 2.2mm at 250mm
  thMax: 2.4,
  reach: 0.15,        // DEFAULT base depth as a fraction of rib height (UI: "Brace depth")
  topDepth: 4,        // mm at the top: a flat edge, not a point (a point is a retraction)
  minDepth: 8,
  maxDepth: 60,
  topClear: 1.0,      // the rib stops this far below the top of the face it braces
  minRibH: 20,        // a shorter rib isn't bracing anything
  // mm per band up a hand-placed brace's inner edge (swaycolumn.js). Each band's edge
  // clears the most the surface reaches in it, so on a strip leaning off its mean
  // plane a band stands off by up to its height times that lean: 8 mm bands left
  // tines bridging 3-4 mm on a bent arm, 1 mm leaves well under tineSpanMax.
  profileBand: 1,
  steepRun: 4,        // mm of edge over which a hand-placed brace's lean is judged

  // the foot
  footH: 0.6,
  footHalf: 3.0,      // flange past the rib on each side
  footPad: 3.0,       // ...and past its outer end

  // the tines (the standoff comes from the material profile, via opts)
  gap: 0.2,
  // How far in from the face a tine looks for the part: placed only if the part is
  // there at half this, and its end stops on the surface (kissEnds, searching up to
  // 2x). Was the material's tine bite (PLA 0.3, PETG 0.15), when tines ran that far
  // INTO the part; with the end on the surface the reach only gates placement, and
  // the slicer merges part and brace either way (local issue 027).
  tineReach: 0.3,
  tineW: 0.5,         // one nozzle bead, as elsewhere
  tineOverlap: 0.3,   // how far the tine sinks back into the rib, so they union
  tineSpanMax: 1.5,   // past this much open air a tine is a bridge (probe_tines2.py)
  tineSpacing: 6,     // DEFAULT mm between tines up the rib (UI: "Tine spacing")
  minTines: 3,
  minGripShare: 0.3,  // ...and at least this share of the rows up the rib must find the face
  // ...and it may not climb this far before its FIRST tine. Below its lowest grip a
  // brace is a lone wall: it prints for hours holding nothing, and nothing holds it
  // either, so it is free to wobble exactly while the part beside it is at its most
  // delicate. A part tilted up onto a corner puts every face high off the plate and
  // is the case this catches (raised by Matthew on #29, with a 50-degree post).
  // Both bounds: the fraction keeps a short rib from being mostly stilt, the
  // absolute stops a very tall one from growing an unreasonable one.
  stiltMax: 40,
  stiltMaxFrac: 0.4,

  // auto-placement
  pitch: 100,         // mm of face width per rib
  maxPerFace: 4,
  endInset: 10,       // keep ribs near the ends of a face (FIN-SPEC: edges hide marks)
  maxFaces: 4,
  minBearingSep: 60,  // faces this far apart in bearing, so opposite + adjacent sides both count
  nudges: [0, 3, -3, 6, -6, 10, -10],
  clearance: 1.0,     // mm of air two braces must keep between them
  levelStep: 10,      // mm between the heights a clash check compares
  // Half-width to assume for a prop wall or wedge the braces must stay clear of.
  // Their own records carry a centreline, not a footprint, so this is the widest
  // foot either builds (PROP/PERP footHalf 3.0 + half a 1.2mm wall) rounded up.
  wallHalf: 3.6,

  // ANCHOR FINS (GH #351), placed by hand only, may also be SHORT: a doorstop at the
  // foot of a side, so a part on a small footprint can't tip over as it grows (after
  // BorisKozo's Stabilizer, #426). A brace's 20 mm floor would refuse exactly that fin.
  anchor: {
    minH: 5,            // mm; a tipping part only needs its base held
    // Its depth at the bed keeps a brace's floor (minDepth, 8 mm), but no more than the
    // anchor is tall: under 8 mm the floor is a 45-degree triangle, not a slab
    maxReach: 2,        // "Brace depth" up to 200% of the height (a brace stops at 50%)
  },
};

const leanCut = () => Math.sin((SWAY.maxLeanDeg * Math.PI) / 180);
// the same, for a face whose normal points up (+z); the slack is planes.js's, so a
// face it keeps at exactly 45 degrees isn't refused here by round-off
const backCut = () => Math.sin((SWAY.maxBackLeanDeg * Math.PI) / 180) + 1e-6;
/** Can a face with this normal z (in print space) take a brace placed by hand? */
const takesBrace = (nz) => nz >= -leanCut() && nz <= backCut();

/** Resolve the caller's options against the defaults, clamped to what prints. */
function settings(opts = {}) {
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  return {
    tines: opts.tines !== false,
    layerH: Math.max(0.04, num(opts.layerHeight, 0.2)),
    gap: num(opts.gap, SWAY.gap),
    tineContactOffset: Math.max(-0.2, Math.min(0.2, num(opts.tineContactOffset, -0.01))),
    gripFrom: Math.max(0, num(opts.gripFrom, 0)),
    spacing: Math.max(1, num(opts.tineSpacing, SWAY.tineSpacing)),
    // an anchor may stand out further than it is tall; a brace stops at half
    reach: Math.max(0.05, Math.min(opts.anchor === true ? SWAY.anchor.maxReach : 0.5, num(opts.reach, SWAY.reach))),
    anchor: opts.anchor === true,
    uncappedDepth: opts.uncappedDepth === true,
    roundFeet: opts.roundFeet === true && PROP.tineDir !== 'vertical',
    // Auto refuses a brace that would stand a long way up before its first tine;
    // a brace placed BY HAND is built anyway and reports the stilt instead. The
    // tool suggests, the person decides -- the same split as the rest of the app.
    allowStilt: opts.allowStilt === true,
  };
}

/** The part's triangles in print space, as a flat array. */
function printTriangles(topo, rot, offset) {
  const { pos, nFaces } = topo;
  const a = new Float64Array(nFaces * 9);
  for (let i = 0; i < a.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    a[i] = rot[0] * x + rot[3] * y + rot[6] * z + offset.x;
    a[i + 1] = rot[1] * x + rot[4] * y + rot[7] * z + offset.y;
    a[i + 2] = rot[2] * x + rot[5] * y + rot[8] * z + offset.z;
  }
  return a;
}

/** Push a closed solid, flipping the winding outward if its signed volume is negative. */
function pushSolid(local, out) {
  recordSupportSolid(local);
  let V = 0;
  for (let i = 0; i < local.length; i += 3) {
    const a = local[i], b = local[i + 1], c = local[i + 2];
    V += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2])
       + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  if (V < 0) for (let i = 0; i < local.length; i += 3) out.push(local[i], local[i + 2], local[i + 1]);
  else for (const v of local) out.push(v);
}

/** A convex polygon `poly` ([[a, b], ...]) extruded from c = lo to c = hi, mapped by P(a, b, c). */
function prism(poly, lo, hi, P, out) {
  const n = poly.length;
  const L = poly.map(([a, b]) => P(a, b, lo));
  const H = poly.map(([a, b]) => P(a, b, hi));
  const local = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    local.push(L[i], L[j], H[j], L[i], H[j], H[i]);
  }
  for (let i = 1; i < n - 1; i++) local.push(H[0], H[i], H[i + 1], L[0], L[i + 1], L[i]);
  pushSolid(local, out);
}

/**
 * The rib's frame on a patch: `s` is horizontal distance out of the face (along
 * the face normal's horizontal part), `uu` is across the face (the patch's own
 * u, so patchProbe reads it directly), z is z. A world point is s*nh + uu*u.
 */
function frameOf(p) {
  const nh = { x: p.n.x / p.h, y: p.n.y / p.h };
  const toWorld = (s, uu, z) => [nh.x * s + p.u.x * uu, nh.y * s + p.u.y * uu, z];
  const sOf = (q) => q[0] * nh.x + q[1] * nh.y;
  return { nh, toWorld, sOf };
}

// Solid margins kept around cutout windows in a sway brace rib (mm):
// inner chord holds the tines, outer chord carries cross ribs and stiffness,
// top/bottom rails frame the rib above the foot and below the top edge.
const SWAY_CUT = {
  innerChord: 2.2,
  outerChord: 2.2,
  topRail: 2.0,
  botRail: 2.0,
};

/**
 * Route a sway rib body through cutout.js cutWall (SWAY.cutouts, with a pattern set).
 * Converts the rib's (s, z) outline into vertical stations along s (inner edge
 * toward outer edge) with [zBot(s), zTop(s)] and shifted hole-zone bounds that
 * preserve >= 2.2 mm inner/outer chords and >= 2.0 mm top/bottom rails.
 * Returns true if cutWall emitted the cut rib, false to fall back to solid.
 */
function cutSwayRib(out, fr, uc, th, H, sIn, sOut, heights, insets) {
  if (CUT.pattern === 'none' || H <= SWAY.footH + SWAY_CUT.botRail + SWAY_CUT.topRail) return false;
  const zs = insets.length ? heights : [0, H];
  const sIns = zs.map((z) => sIn(z));
  // Require sIn(z) to be quasiconvex (never bulging into +s then dipping back) so
  // every vertical line s = const intersects the rib in a single [zBot, zTop] span.
  let rising = false;
  for (let i = 1; i < sIns.length; i++) {
    if (sIns[i] > sIns[i - 1] + 1e-6) rising = true;
    else if (rising && sIns[i] < sIns[i - 1] - 1e-6) return false;
  }
  const minPlateau = (arr) => {
    let best = Infinity, kLo = 0, kHi = 0;
    for (let i = 0; i < arr.length; i++) {
      if (arr[i] < best - 1e-9) { best = arr[i]; kLo = kHi = i; }
      else if (arr[i] <= best + 1e-9) kHi = i;
    }
    return { best, kLo, kHi };
  };
  const { best: sMin, kLo, kHi } = minPlateau(sIns);
  const sOut0 = sOut(0), sOutH = sOut(H), slopeOut = (sOutH - sOut0) / H;
  const sMax = Math.max(sOut0, sOutH);
  if (sMax - sMin <= 2 * CUT.post + CUT.pitch) return false;

  const evalInner = (curve, cLo, cHi, s, lo, hi) => {
    if (s < curve[cLo] - 1e-9) return null;
    for (let i = 0; i < cLo; i++) {
      const sa = curve[i], sb = curve[i + 1];
      if (s <= sa + 1e-9) {
        if (s >= sb - 1e-9 && sa > sb + 1e-9) {
          const t = Math.max(0, Math.min(1, (sa - s) / (sa - sb)));
          lo = Math.max(lo, zs[i] + (zs[i + 1] - zs[i]) * t);
        } else if (s < sb - 1e-9) {
          lo = Math.max(lo, zs[i + 1]);
        }
      }
    }
    for (let i = cHi; i < curve.length - 1; i++) {
      const sa = curve[i], sb = curve[i + 1];
      if (s <= sb + 1e-9) {
        if (s >= sa - 1e-9 && sb > sa + 1e-9) {
          const t = Math.max(0, Math.min(1, (s - sa) / (sb - sa)));
          hi = Math.min(hi, zs[i] + (zs[i + 1] - zs[i]) * t);
        } else if (s < sa - 1e-9) {
          hi = Math.min(hi, zs[i]);
        }
      }
    }
    return hi > lo + 1e-9 ? [lo, hi] : null;
  };

  const zSpan = (s) => {
    let lo = 0, hi = H;
    if (slopeOut < -1e-9) hi = Math.min(hi, (s - sOut0) / slopeOut);
    else if (slopeOut > 1e-9) lo = Math.max(lo, (s - sOut0) / slopeOut);
    else if (s > sOut0 + 1e-9) return null;
    return evalInner(sIns, kLo, kHi, s, lo, hi);
  };

  // Shifted inner and outer curves that guarantee >= 2.2 mm perpendicular chords.
  const segSlope = (j) => (sIns[j + 1] - sIns[j]) / Math.max(1e-9, zs[j + 1] - zs[j]);
  const sInHole = sIns.map((v, i) => {
    const g0 = i > 0 ? Math.hypot(1, segSlope(i - 1)) : 1;
    const g1 = i + 1 < sIns.length ? Math.hypot(1, segSlope(i)) : 1;
    return v + SWAY_CUT.innerChord * Math.max(g0, g1);
  });
  let holeRising = false;
  for (let i = 1; i < sInHole.length; i++) {
    if (sInHole[i] > sInHole[i - 1] + 1e-6) holeRising = true;
    else if (holeRising && sInHole[i] < sInHole[i - 1] - 1e-6) return false;
  }
  const { kLo: hKLo, kHi: hKHi } = minPlateau(sInHole);
  const sOutHole0 = sOut0 - SWAY_CUT.outerChord * Math.hypot(1, slopeOut);

  const holeSpan = (s) => {
    let lo = SWAY.footH + SWAY_CUT.botRail, hi = H - SWAY_CUT.topRail;
    if (slopeOut < -1e-9) hi = Math.min(hi, (s - sOutHole0) / slopeOut);
    else if (slopeOut > 1e-9) lo = Math.max(lo, (s - sOutHole0) / slopeOut);
    else if (s > sOutHole0 - 1e-9) return null;
    return evalInner(sInHole, hKLo, hKHi, s, lo, hi);
  };

  // Trim razor tips where zTop - zBot drops to zero so every station is a clean
  // non-degenerate cross-section. At the outer toe on the bed (z = 0), stopping at
  // zTop = min(footH, 0.5) keeps the trimmed sliver strictly inside the foot.
  let sLo = sMin, sHi = sMax;
  const hiEnd = zSpan(sHi);
  if (!hiEnd || hiEnd[1] - hiEnd[0] < 0.5) {
    if (slopeOut < -1e-9) sHi = sOut0 + slopeOut * Math.min(SWAY.footH, 0.5);
    else if (slopeOut > 1e-9) sHi = sOut0 + slopeOut * (H - 0.05);
  }
  const loEnd = zSpan(sLo);
  if (!loEnd || loEnd[1] - loEnd[0] < 0.05) {
    let a = sLo, b = Math.min(sHi, sLo + 0.5);
    for (let k = 0; k < 20; k++) {
      const m = (a + b) / 2, sp = zSpan(m);
      if (sp && sp[1] - sp[0] >= 0.05) b = m;
      else a = m;
    }
    sLo = b;
  }
  if (sHi - sLo <= 2 * CUT.post + CUT.pitch) return false;

  // Build station coordinates along s. For a vertical inner edge, leave no station
  // strictly inside (sLo, sLo + innerChord) so cutWall's snap(CUT.post) lands on
  // sLo + innerChord, preserving the full 2.2 mm solid inner chord for tines.
  const vertInner = !insets.length && Math.abs(sIns[sIns.length - 1] - sIns[0]) < 1e-6;
  const sPostL = sLo + SWAY_CUT.innerChord;
  const raw = [sLo, sHi];
  if (sPostL < sHi - 0.5) raw.push(sPostL);
  const kinks = [sOut0, sOutH, ...sIns];
  if (Math.abs(slopeOut) > 1e-9) {
    kinks.push(sOutHole0 + slopeOut * (H - SWAY_CUT.topRail));
    kinks.push(sOutHole0 + slopeOut * (SWAY.footH + SWAY_CUT.botRail));
  }
  for (const x of kinks) {
    if (x > (vertInner ? sPostL : sLo) + 1e-4 && x < sHi - 1e-4) raw.push(x);
  }
  const start = vertInner && sPostL < sHi - 0.5 ? sPostL : sLo;
  const steps = Math.max(4, Math.ceil((sHi - start) / 1.0));
  for (let i = 1; i < steps; i++) raw.push(start + (sHi - start) * i / steps);
  raw.sort((a, b) => a - b);
  const sList = [];
  for (const x of raw) if (!sList.length || x - sList[sList.length - 1] > 1e-4) sList.push(x);

  const sx = fr.nh.y, sy = -fr.nh.x;
  const hw = th / 2;
  const st = [], full = [];
  for (const sVal of sList) {
    const span = zSpan(sVal);
    if (!span || span[1] - span[0] < 0.04) return false;
    const [bot, top] = span;
    const h = top - bot;
    const ztip = top - Math.min(0.1, h * 0.2);
    const minBotTip = bot + Math.min(0.1, h * 0.2);
    const hole = holeSpan(sVal);
    let botTip, holeTop;
    if (hole) {
      botTip = Math.max(minBotTip, Math.min(ztip - 0.02, hole[0] - CUT.rail));
      holeTop = hole[1] + CUT.rail;
    } else {
      botTip = minBotTip;
      const lo = botTip + CUT.rail;
      holeTop = lo <= ztip - 0.05 ? lo + CUT.rail : ztip;
    }
    const p = [fr.nh.x * sVal + fr.uDir.x * uc, fr.nh.y * sVal + fr.uDir.y * uc];
    const P = (o, z) => [p[0] + sx * o, p[1] + sy * o, z];
    // Inset the 0.1 mm top lip by 0.01 mm so cutWall's 6-vertex top-band cap is
    // strictly convex (no collinear zero-area fan triangle on the end caps).
    const tipHalf = Math.max(0.05, hw - 0.01);
    full.push([P(+hw, bot), P(+hw, top), P(-hw, top), P(-hw, bot)]);
    st.push({ p, sx, sy, top, ztip, holeTop, tipHalf, sh: hw, bot, botTip, taperBot: false });
  }
  return cutWall(st, full, out, { th, tip: Math.max(0.1, th - 0.02), minStations: 3 });
}

/**
 * Build one sway brace against patch `p`, centred across the face at `uc`.
 * Returns { ok: true, tris, tines, height, depth, th, foot } or { ok: false, reason }
 * (with `why` and `params` when the reason carries numbers: refused.js).
 */
export function buildSwayRib(p, uc, partTris, topo, rot, offset, opts = {}) {
  const S = settings(opts);
  if (!takesBrace(p.n.z)) {
    return { ok: false, reason: 'that face leans too far to stand a brace against — pick an upright side' };
  }
  const fr = { ...frameOf(p), uDir: { x: p.u.x, y: p.u.y } };
  // A hand-placed brace stands on its own strip of the part, which may curve
  // (swaycolumn.js), so its inner edge always follows the surface in bands.
  const banded = Number.isFinite(opts.maxHeight) || !!opts.profile;
  // Where the surface is at height z: on a curved strip it sits well behind the
  // plane, and the plane's own t for z is off by the lean times that depth, so
  // step to the surface a few times. A flat patch (1.2 mm at most) needs none.
  // Every probe is at u = uc, so a strip (which on a dense scan holds 100k+ faces)
  // only needs the triangles that span uc: patchProbe scans its list end to end.
  let line = p;
  if (opts.profile) {
    const keep = [];
    for (let i = 0; i < p.tris.length; i += 9) {
      const a = p.tris[i], b = p.tris[i + 3], c = p.tris[i + 6];
      if (Math.min(a, b, c) <= uc + 1e-6 && Math.max(a, b, c) >= uc - 1e-6) for (let k = 0; k < 9; k++) keep.push(p.tris[i + k]);
    }
    line = { ...p, tris: Float64Array.from(keep) };
  }
  const probeAt = (z) => {
    let dev = patchProbe(line, uc, tAtZ(p, 0, z));
    for (let k = 0; dev !== null && k < (opts.profile ? 4 : 1); k++) {
      const next = patchProbe(line, uc, tAtZ(p, dev, z));
      if (next === null) break;
      dev = next;
    }
    return dev;
  };

  // How much of the face this column actually crosses, 1mm at a time.
  let fz0 = Infinity, fz1 = -Infinity;
  for (let z = Math.max(0, p.z0); z <= p.z1 + 1e-6; z += 1) {
    if ((opts.profile ? probeAt(z) : patchProbe(p, uc, tAtZ(p, 0, z))) !== null) {
      if (z < fz0) fz0 = z;
      if (z > fz1) fz1 = z;
    }
  }
  if (fz1 === -Infinity) return { ok: false, reason: 'there is no face under that spot to brace' };

  const minH = S.anchor ? SWAY.anchor.minH : SWAY.minRibH;
  let H = fz1 - SWAY.topClear;
  if (H < minH) {
    return refused('that face only reaches {mm}mm up — too short to need a brace', { mm: fz1.toFixed(0) });
  }
  if (Number.isFinite(opts.maxHeight)) {
    H = Math.min(H, opts.maxHeight);
    if (H < minH) return { ok: false, reason: 'that’s too low for a brace — move up the side' };
  }
  const thFor = (h) => Math.min(SWAY.thMax, SWAY.thMin + SWAY.thPerMm * h);
  let th = thFor(H);

  // Seat the rib's inner edge on the outermost point of the face INSIDE its own
  // slab, as the old fins.js leaning fin did per window: the patch plane touches
  // the patch's global high point, which may be elsewhere on the face, and the gap
  // has to be a floor here, not somewhere else on the same side.
  // A hand-placed strip is banded every mm (below), so its triangles are bucketed
  // by height once: a band then clips only the few that reach it.
  let buckets = null;
  if (opts.profile) {
    buckets = [];
    for (let i = 0; i < p.tris.length; i += 9) {
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < 9; k += 3) {
        const z = zAt(p, p.tris[i + k + 2], p.tris[i + k + 1]);
        if (z < lo) lo = z;
        if (z > hi) hi = z;
      }
      for (let b = Math.max(0, Math.floor(lo)); b <= Math.max(0, Math.floor(hi)); b++) (buckets[b] ??= []).push(i);
    }
  }
  const strip = (zLo, zHi) => {
    if (!buckets || zHi - zLo > 16) return null;
    const out = new Set();
    for (let b = Math.max(0, Math.floor(zLo)); b <= Math.floor(zHi); b++) for (const i of buckets[b] ?? []) out.add(i);
    return out;
  };
  const shiftIn = (half, zLo = 0, zHi = H) => {
    let m = -Infinity;
    const only = strip(zLo, zHi);
    for (let i = 0; i < p.tris.length; i += 9) {
      if (only && !only.has(i)) continue;
      let poly = [
        [p.tris[i], p.tris[i + 1], p.tris[i + 2]],
        [p.tris[i + 3], p.tris[i + 4], p.tris[i + 5]],
        [p.tris[i + 6], p.tris[i + 7], p.tris[i + 8]],
      ];
      poly = clip(poly, (q) => q[0] - (uc - half));
      poly = clip(poly, (q) => (uc + half) - q[0]);
      if (banded) {
        poly = clip(poly, (q) => zAt(p, q[2], q[1]) - zLo);
        poly = clip(poly, (q) => zHi - zAt(p, q[2], q[1]));
      }
      for (const q of poly) if (q[2] > m) m = q[2];
    }
    // a hand-placed strip (opts.profile) says when a band holds none of it, so the
    // band can follow the part there instead (shape, below)
    return m === -Infinity ? (opts.profile ? null : 0) : m;
  };

  // The outline in (s, z). The inner edge follows the (possibly leaning) face
  // plane at the gap; the outer edge tapers from `D0` at the bed to topDepth.
  let wIn = 0, sIn0 = 0, sInSlope = 0, D0 = 0;
  let oBase = 0, oSlope = 0;   // a hand-placed brace's outer edge (shape, below)
  let insets = [], heights = [0, H], rawInsets = [];
  let slab = null;   // the part in the brace's slab (swaycolumn.js), gathered on first use
  const shape = () => {
    th = thFor(H);
    const half = th / 2 + SWAY.tineW;
    insets = [];
    heights = [0, H];
    let bands = null;
    if (banded) {
      const n = Math.ceil(H / (opts.profile ? SWAY.profileBand : 8) - 1e-6);   // a top on a band edge (16 mm) gives 2 bands, not 3 from a round-trip's 1e-15
      heights = Array.from({ length: n + 1 }, (_, i) => H * i / n);
      bands = heights.slice(1).map((z, i) => shiftIn(half, heights[i], z));
      if (opts.profile) {
        // a band the strip leaves empty follows the part in the slab there, and past
        // the part the nearest band that has something: the edge holds plumb
        slab ??= partSlab(partTris, p, uc, SWAY.thMax / 2 + SWAY.tineW, H);
        bands = bands.map((w, i) => {
          const sw = slab.band(half, heights[i], heights[i + 1]);
          if (w === null) return sw;
          // a gentle protruding chamfer/fillet just outside the strip pushes the band
          // out to keep S.gap; real overhangs beyond S.gap fall through to lowestHit
          return sw !== null && sw > w && sw <= w + S.gap ? sw : w;
        });
        bands = bands.map((w, i) => {
          for (let d = 1; w === null && d < n; d++) w = bands[i - d] ?? bands[i + d] ?? null;
          return w ?? 0;
        });
      }
      bands = bands.map((w) => w + S.gap);
    }
    wIn = opts.profile ? Math.max(...bands) : shiftIn(half) + S.gap;
    const a = fr.sOf(patchPoint(p, wIn, uc, tAtZ(p, wIn, 0)));
    const b = fr.sOf(patchPoint(p, wIn, uc, tAtZ(p, wIn, 1)));
    sIn0 = a; sInSlope = b - a;
    D0 = Math.max(S.anchor ? Math.min(SWAY.minDepth, H) : SWAY.minDepth,
                  S.uncappedDepth ? S.reach * H : Math.min(SWAY.maxDepth, S.reach * H));
    if (banded) {
      const n = bands.length;
      // Both ends of each segment stay outside that entire band's surface.
      insets = heights.map((_, i) =>
        (Math.max(bands[Math.max(0, i - 1)], bands[Math.min(n - 1, i)]) - wIn) / p.h);
      if (opts.profile) {
        // the band seams jog the edge (each band clears its own highest point), and a
        // jog dropping faster than 45 degrees is a sliver of overhang: lift the knot
        // above it, out from the part, so none does. steepAt judges the raw edge, so a
        // real rollover still stops the brace rather than being smoothed into one.
        rawInsets = insets.slice();
        for (let i = 1; i < heights.length; i++) {
          const dz = heights[i] - heights[i - 1];
          const floor = insets[i - 1] - dz - sInSlope * dz;   // sIn may fall at most dz
          if (insets[i] < floor) insets[i] = floor;
        }
        // The outer edge, straight (the cross ribs shear along it) from the inner
        // edge's own foot + D0 to its own top + topDepth -- not off the supporting
        // plane, which on a recessed strip made the brace 8-18 mm deeper than set --
        // then moved out just enough to keep topDepth clear of the inner edge all the
        // way up, and leaning out no more than 45 degrees.
        const at = (i) => sIn0 + sInSlope * heights[i] + insets[i];
        const last = heights.length - 1;
        oSlope = Math.min(1, (at(last) + SWAY.topDepth - at(0) - D0) / H);
        oBase = at(0) + D0;
        for (let i = 0; i <= last; i++) oBase = Math.max(oBase, at(i) + SWAY.topDepth - oSlope * heights[i]);
      }
    }
  };
  const sIn = (z) => {
    const base = sIn0 + sInSlope * z;
    if (!insets.length) return base;
    const t = Math.max(0, Math.min(1, z / H)) * (insets.length - 1);
    const i = Math.min(insets.length - 2, Math.floor(t));
    return base + insets[i] + (insets[i + 1] - insets[i]) * (t - i);
  };
  const depthAt = (z) => D0 + (SWAY.topDepth - D0) * Math.min(1, Math.max(0, z / H));
  const sOut = (z) => (opts.profile ? oBase + oSlope * z : sIn0 + sInSlope * z + depthAt(z));

  // Shrink the rib until nothing on the part crosses it: a feature sticking out
  // above the face (a ledge, a shoulder) caps it below that feature.
  // A strip that rolls over (a convex back curving toward level) leans the inner
  // edge past 45 degrees somewhere up it, and that stretch would print as an
  // overhang of the brace's own. The brace stops at the foot of that band.
  const steepAt = () => {
    if (!opts.profile) return -1;
    // over a few mm, not band to band: each 1 mm band clears its own highest point,
    // which jogs the edge a fraction of a mm at the band seams -- a jog that prints
    // fine and would read as 48 degrees on its own
    const run = SWAY.steepRun;
    for (let i = 0; i < heights.length - 1; i++) {
      const j = Math.min(heights.length - 1, i + Math.max(1, Math.round(run / SWAY.profileBand)));
      if (heights[j] - heights[i] < Math.min(run, H) - 1e-6) break;
      const raw = (k) => sIn0 + sInSlope * heights[k] + rawInsets[k];
      if ((raw(j) - raw(i)) / (heights[j] - heights[i]) < -1 - 1e-6) return i;
    }
    return -1;
  };
  let hit = Infinity, steep = -1;
  for (let iter = 0; iter < (opts.profile ? 12 : 6); iter++) {   // a profiled brace may also step down past a rollover
    shape();
    steep = steepAt();
    if (steep >= 0) {
      H = heights[steep];
      if (H < minH) break;
      continue;
    }
    hit = Infinity;
    // Auto stands on flat patches (every patch face sits >= S.gap back), so guard to
    // S.gap - 0.02 to catch protruding fillets/chamfers outside p; profiled strips
    // already clear gentle protrusions via slab.band above and keep 0.05 on steep curves.
    const ribGuard = opts.profile ? 0.05 : Math.max(0.05, S.gap - 0.02);
    for (let i = 0; i < heights.length - 1; i++) {
      const lo = heights[i], hi = heights[i + 1];
      const a = sIn(lo), slope = (sIn(hi) - a) / (hi - lo);
      const outline = [
        (q) => q[2] - (i === 0 ? -0.1 : lo),
        (q) => (i === heights.length - 2 ? H + 0.3 : hi) - q[2],
        (q) => q[0] - (a + slope * (q[2] - lo) - ribGuard),
        (q) => (sOut(q[2]) + 0.1) - q[0],
      ];
      // s bounds of this band's outline: its inner edge is a straight line, its outer edge
      // piecewise linear between the band heights, so the ends and knots are enough.
      const zA = i === 0 ? -0.1 : lo, zB = i === heights.length - 2 ? H + 0.3 : hi;
      const inner = (z) => a + slope * (z - lo) - ribGuard;
      let sHi = Math.max(sOut(zA), sOut(zB));
      for (const z of heights) if (z > zA && z < zB) sHi = Math.max(sHi, sOut(z));
      hit = Math.min(hit, lowestHit(partTris, fr, uc - th / 2 - 0.3, uc + th / 2 + 0.3, outline,
                                    Math.min(inner(zA), inner(zB)), sHi + 0.1, zA, zB));
    }
    if (hit === Infinity) break;
    H = hit - 1.0;
    if (H < minH) break;
  }
  if (steep >= 0) {
    return { ok: false, reason: 'the face curves over past 45° near the plate there, so a brace can’t follow it up — try a steeper part of the side' };
  }
  if (hit !== Infinity) {
    return { ok: false, reason: 'the part sticks out over that spot, so a brace standing on the plate can’t reach up the face' };
  }

  // The foot has its own, wider footprint on the plate: a concave radius or corner
  // flare can enter the foot's outer flanks inside S.gap without touching the rib,
  // so pull the foot's inner edge back to clear it (or refuse if too little remains).
  const sFootOut = sOut(0) + SWAY.footPad;
  const footHalfW = th / 2 + SWAY.footHalf;
  const footPartS = maxSInBox(partTris, fr, uc - footHalfW - 0.2, uc + footHalfW + 0.2,
                              sIn(0) - S.gap + 1e-4, sFootOut + 0.1, -0.1, SWAY.footH + 0.2);
  const sFootIn = footPartS === -Infinity ? sIn(0) : Math.max(sIn(0), footPartS + S.gap);
  if (sFootIn > sOut(0) - Math.min(SWAY.topDepth, D0 * 0.5) || sFootIn > sIn(0) + D0 * 0.5) {
    return { ok: false, reason: 'the part’s base spreads out under this face, so there is no room on the plate for the brace’s foot' };
  }

  const out = [];
  const P = (s, z, uu) => fr.toWorld(s, uu, z);
  if (!SWAY.cutouts || CUT.pattern === 'none' || !cutSwayRib(out, fr, uc, th, H, sIn, sOut, heights, insets)) {
    if (insets.length) {
      const local = [];
      ribbon(heights.map((z) => [P(sIn(z), z, uc - th / 2), P(sOut(z), z, uc - th / 2),
                                P(sOut(z), z, uc + th / 2), P(sIn(z), z, uc + th / 2)]), local);
      pushSolid(local, out);
    } else {
      prism([[sIn(0), 0], [sOut(0), 0], [sOut(H), H], [sIn(H), H]],
            uc - th / 2, uc + th / 2, P, out);
    }
  }
  const footPoly = [[sFootIn, uc - footHalfW], [sFootOut, uc - footHalfW], [sFootOut, uc + footHalfW], [sFootIn, uc + footHalfW]];
  prism(S.roundFeet ? roundedPolygon(footPoly, footHalfW) : footPoly,
        0, SWAY.footH, (s, uu, z) => fr.toWorld(s, uu, z), out);

  // Tines: evenly spaced up the face, each snapped into exactly one layer cell.
  let tines = 0, firstGrip = Infinity, stilt = 0;
  if (S.tines) {
    const zStart = Math.max(fz0 + 0.5, S.gripFrom, SWAY.footH + 0.5);
    const zEnd = Math.min(fz1, H) - 0.5;
    // "Brace grip from" at or over a short anchor's top leaves it nothing to grip
    // with: say so, rather than blame the face (#426)
    if (S.anchor && S.gripFrom > 0 && S.gripFrom >= zEnd) {
      return { ok: false, reason: 'Brace grip from is above this anchor’s top — lower it, or click higher up' };
    }
    // A short anchor squeezes its spacing so its minimum tines still fit: at the 6 mm
    // default a 10 mm one would get two and be refused. A taller one (or any brace)
    // keeps the spacing it was given.
    const spacing = S.anchor && zEnd > zStart
      ? Math.max(2 * S.layerH, Math.min(S.spacing, (zEnd - zStart) / (SWAY.minTines - 1)))
      : S.spacing;
    for (let z = zStart; z <= zEnd + 1e-6; z += spacing) {
      // with the print's own boundaries (prop/levels.js), the layer whose bottom is
      // nearest z, as the grid's round does
      const cell = levelsOn() ? levelCell(z) : null;
      const bot = cell ? cell.bot : Math.round(z / S.layerH) * S.layerH;
      const top = cell ? cell.top : bot + S.layerH;
      if (top > H) break;
      const zMid = cell ? (bot + top) / 2 : bot + S.layerH / 2;
      const dev = probeAt(zMid);
      if (dev === null) continue;
      const sPart = fr.sOf(patchPoint(p, dev, uc, tAtZ(p, dev, zMid)));
      const sWall = insets.length
        ? Math.max(sIn(bot), sIn(top), ...heights.filter((h) => h > bot && h < top).map(sIn))
        : sIn(zMid);
      if (sWall - sPart > SWAY.tineSpanMax) continue;      // a bridge, not a tine
      const bx = fr.toWorld(sPart - SWAY.tineReach / 2, uc, zMid);
      if (!insidePart(topo, rot, offset, bx[0], bx[1], bx[2])) continue;  // grips nothing
      // the tine runs from inside the rib to where it meets the part, its end
      // following the face between bottom and top at the contact offset (kissEnds).
      // Frame: along = into the part (-s) from the face point, across = z x along.
      const o = fr.toWorld(sPart, uc, 0), ax = -fr.nh.x, ay = -fr.nh.y;
      const half = SWAY.tineW / 2;
      // measured from the face point, not the tine's back: `back` only bounds how far
      // out of the face the end may pull back (0.25 mm), well short of the rib (ov)
      const e = kissEnds(topo, rot, offset, o[0], o[1], ax, ay, bot, top,
                         { half, back: SWAY.tineOverlap, reach: SWAY.tineReach, contactOffset: S.tineContactOffset });
      const ov = -(sWall + SWAY.tineOverlap - sPart);
      const PT = (a, b, z) => [o[0] + ax * a - ay * b, o[1] + ay * a + ax * b, z];
      const outline = (h) => [[ov, -half], [e[h][0], -half], [e[h][1], half], [ov, half]];
      const local = [];
      loftExtrude(outline('bot'), outline('top'), bot, top, PT, local);
      if (separateSupportRoles()) markSupportRole(local, 0, 'tine', { direction: [ax, ay, 0], footprint: [
        PT(e.bot[0], -half, bot), PT(e.bot[1], half, bot),
        PT(e.top[1], half, top), PT(e.top[0], -half, top),
      ] });
      // with Interface material on everywhere, a tine prints in the interface
      // filament, tagged the way prop/crest.js tags the walls' (a 4th vertex
      // component, v[3] = 1); not under 'flat', which leaves sideways grip alone
      if (opts.iface === 'all') for (const v of local) v[3] = 1;
      pushSolid(local, out);
      tines++;
      if (bot < firstGrip) firstGrip = bot;
    }
    // A tall rib tied on at a handful of points still lets the part wave about
    // between them, so the grip has to cover a real share of the height too.
    const wanted = Math.max(SWAY.minTines, Math.floor(SWAY.minGripShare * (zEnd - zStart) / spacing));
    if (tines < wanted) {
      return { ok: false, reason: 'too little of this face lines up with the brace for its tines to grip — try a flatter part of the side' };
    }
    // Everything below the lowest tine is a lone wall holding nothing, and held by
    // nothing. Past this much of it the brace is its own liability, so refuse rather
    // than print a stilt: "Brace grip from" raises this deliberately, and a face that
    // starts high off the plate (a part tilted onto a corner) reaches it by itself.
    // Measured from the plate, or from "Brace grip from" when that is higher: a user
    // who asks to grip only above 80mm has chosen that stilt, and this is not the
    // place to overrule them. What it catches is the stilt the GEOMETRY imposes.
    stilt = Math.max(0, firstGrip - Math.max(SWAY.footH, S.gripFrom));
    const maxStilt = Math.min(SWAY.stiltMax, SWAY.stiltMaxFrac * H);
    if (!S.allowStilt && stilt > maxStilt) {
      return refused('this side only starts {mm}mm up, so the brace would stand {bare}mm holding nothing before it grips '
        + '(max {max}mm) — rotate so this side reaches the plate',
        { mm: firstGrip.toFixed(0), bare: stilt.toFixed(0), max: maxStilt.toFixed(0) });
    }
  }

  const foot = [fr.toWorld(sFootIn, uc, 0), fr.toWorld(sFootOut, uc, 0)];
  // The rib's footprint at a ladder of heights, so a clash check can compare two
  // ribs at the SAME z: two ribs on facing walls of a channel reach toward each
  // other, and whether they meet depends on both depths at that height.
  const levelHeights = new Set(insets.length ? heights : []);
  for (let z = 0; ; z = Math.min(H, z + SWAY.levelStep)) {
    levelHeights.add(z);
    if (z >= H) break;
  }
  const levels = [...levelHeights].sort((a, b) => a - b)
    .map((z) => ({ z, a: fr.toWorld(sIn(z), uc, z), b: fr.toWorld(sOut(z), uc, z) }));
  // CROSS RIBS ("Brace tall walls"): over the start height the brace is a tall,
  // thin plate again -- deep toward the face, barely a bead across it -- so it
  // gets the plate ribs the prop walls get, one each way ALONG the side
  // (prop/brace.js). They stand on the brace's outer edge, clear of the part by
  // the brace's whole depth, and taper out to the plate.
  let cross = 0;
  const arms = [];
  if (Number.isFinite(opts.crossAbove) && H > opts.crossAbove) {
    const inset = th / 2 + 0.1;
    const o = fr.toWorld(sOut(0) - inset, uc, 0);
    const slope = opts.profile ? oSlope : sInSlope + (SWAY.topDepth - D0) / H;
    const lean = [fr.nh.x * slope, fr.nh.y * slope];
    // ...sheared to follow the outer edge, which leans by the face's lean AND the
    // taper: a thin plate past 45 degrees sags. An anchor on a steep back (#351) or a
    // deep brace gets none rather than one that overhangs; skipped, not clamped, since
    // a rib leaning less than the edge would part from it toward the top.
    const crossOk = Math.abs(slope) <= 1 + 1e-6;
    const clearArm = (t) => (opts.crossClear ? opts.crossClear(t) : true);
    // Only the part near the foot matters to the arms; the square covers the longest reach
    // plus the clearances and the flange width (see swaycrop.js).
    const near = crossOk ? cropForRib(partTris, o, Math.max(BRACE.minReach, D0) + 2 * PROP.sideClear + PROP.footMin + th + 1, lean, 0, H + PROP.sideClear) : partTris;
    for (const sgn of crossOk ? [1, -1] : []) {
      const d = [p.u.x * sgn, p.u.y * sgn], start = out.length;
      const c = braceCrossRib(out, near, o, d, 0, H, D0, lean, clearArm, opts.crossRise, th);
      if (!c) continue;
      cross++;
      arms.push({ a: o, b: [o[0] + d[0] * c.reach, o[1] + d[1] * c.reach, 0], th: c.th,
                  plan: planHull(out.slice(start)) });
    }
  }
  // `stilt`: how far it stands holding nothing before its first tine. Auto keeps this
  // small by refusing; a hand-placed brace reports it so the readout can say so.
  return { ok: true, tris: out, tines, height: H, depth: D0, th, stilt, foot, halfW: footHalfW, levels,
           cross, arms, ...(insets.length ? { profiled: true } : {}) };
}

/** Closest distance between two 2D segments. */
function segDist(a, b, c, d) {
  const pt = (p, q, r) => {
    const dx = r[0] - q[0], dy = r[1] - q[1];
    const L = dx * dx + dy * dy;
    const t = L > 0 ? Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / L)) : 0;
    return Math.hypot(p[0] - q[0] - dx * t, p[1] - q[1] - dy * t);
  };
  const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
  if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) return 0;
  return Math.min(pt(a, c, d), pt(b, c, d), pt(c, a, b), pt(d, a, b));
}

function planHull(points) {
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const sorted = points.map((p) => [p[0], p[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const pts = sorted.filter((p, i) => !i || p[0] !== sorted[i - 1][0] || p[1] !== sorted[i - 1][1]);
  if (pts.length < 3) return pts;
  const half = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(pts), ...half(pts.slice().reverse())];
}

function planDist(a, b) {
  const inside = (p, poly) => poly.length > 2 && poly.every((v, i) => {
    const w = poly[(i + 1) % poly.length];
    return (w[0] - v[0]) * (p[1] - v[1]) - (w[1] - v[1]) * (p[0] - v[0]) >= -1e-9;
  });
  if (inside(a[0], b) || inside(b[0], a)) return 0;
  let dist = Infinity;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
    dist = Math.min(dist, segDist(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length]));
  }
  return dist;
}

/** The rectangular footprint of a rib section, without rounded end caps. */
function stripPlan(a, b, half) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const dx = -(b[1] - a[1]) / len, dy = (b[0] - a[0]) / len;
  return planHull([a, b].flatMap((p) => [[p[0] + dx * half, p[1] + dy * half],
                                       [p[0] - dx * half, p[1] - dy * half]]));
}

function bodyPlan(rib) {
  return planHull([...stripPlan(...rib.foot, rib.halfW),
    ...rib.levels.flatMap((L) => stripPlan(L.a, L.b, rib.th / 2))]);
}

/**
 * Would `rib` run into any of `ribs`? Two tests: the FEET on the plate (the widest
 * part, flange included), and the RIBS themselves compared level by level up to
 * the shorter one's top -- ribs on opposite walls of a channel point at each other
 * and would fuse into one bar across it, which neither snaps off nor breaks away.
 * Needs SWAY.clearance of air between them, so the slicer keeps them apart.
 */
export function swayClashes(rib, ribs) {
  for (const r of ribs) {
    if (!r?.foot) continue;
    // Segment distance plus half-width treats each end as a semicircle. The
    // actual feet end square: opposite braces can be clear across a thin part.
    if (planDist(stripPlan(...rib.foot, rib.halfW), stripPlan(...r.foot, r.halfW)) < SWAY.clearance) return true;
    const top = Math.min(rib.height, r.height);
    const zs = new Set([...rib.levels, ...r.levels].filter((L) => L.z <= top).map((L) => L.z));
    zs.add(top);
    for (const z of zs) {
      const L = levelAt(rib.levels, z), M = levelAt(r.levels, z);
      if (planDist(stripPlan(L.a, L.b, rib.th / 2), stripPlan(M.a, M.b, r.th / 2)) < SWAY.clearance) return true;
    }
    for (const arm of rib.arms ?? []) {
      if (planDist(arm.plan, bodyPlan(r)) < SWAY.clearance) return true;
      for (const other of r.arms ?? []) {
        if (planDist(arm.plan, other.plan) < SWAY.clearance) return true;
      }
    }
    for (const arm of r.arms ?? []) {
      if (planDist(bodyPlan(rib), arm.plan) < SWAY.clearance) return true;
    }
  }
  return false;
}

/** A rib's footprint at height z, interpolated between its sampled levels. */
function levelAt(levels, z) {
  let k = 0;
  while (k < levels.length - 2 && levels[k + 1].z < z) k++;
  const A = levels[k], B = levels[Math.min(k + 1, levels.length - 1)];
  const f = B.z > A.z ? Math.max(0, Math.min(1, (z - A.z) / (B.z - A.z))) : 0;
  const mix = (p, q) => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
  return { a: mix(A.a, B.a), b: mix(A.b, B.b) };
}

/**
 * Would `rib` run into a support that is already there -- a prop wall or a wedge?
 *
 * Braces keep clear of the part and of each other, but the props and wedges Auto
 * places are neither: a rib standing beside a prop under a ledge on the same side
 * merges with it into one piece that no longer snaps off in two halves. Their
 * records carry a centreline (`line`, world points), so this compares the rib's
 * FOOT against that line in XY -- the bed is where both are widest, and a support
 * that clears there is clear the whole way up, since both taper inward with height.
 * Profiled ribs also check their full body projection: the inner edge can bend.
 *
 * @param walls  array of polylines ([[x, y, z], ...]), e.g. `built.fins[i].line`
 */
export function swayClashesWall(rib, walls) {
  if (!walls?.length) return false;
  const need = rib.halfW + SWAY.wallHalf + SWAY.clearance;
  const plan = rib.profiled ? bodyPlan(rib) : null;
  for (const line of walls) {
    if (!Array.isArray(line) || line.length < 1) continue;
    if (line.length === 1) {
      const p = line[0];
      if (plan && planDist(plan, [p]) < SWAY.wallHalf + SWAY.clearance) return true;
      if (segDist(rib.foot[0], rib.foot[1], p, p) < need) return true;
      continue;
    }
    for (let i = 1; i < line.length; i++) {
      if (plan && planDist(plan, [line[i - 1], line[i]]) < SWAY.wallHalf + SWAY.clearance) return true;
      if (segDist(rib.foot[0], rib.foot[1], line[i - 1], line[i]) < need) return true;
    }
  }
  return false;
}

/**
 * Everything a new brace has to avoid, from either shape of `avoid` argument: a
 * plain array of braces (what the first version took), or { braces, walls }.
 */
function avoidance(avoid) {
  if (!avoid) return { braces: [], walls: [] };
  if (Array.isArray(avoid)) return { braces: avoid, walls: [] };
  return { braces: avoid.braces ?? [], walls: avoid.walls ?? [] };
}

/**
 * A `crossClear` for braceCrossRib: a cross rib's plan footprint (its own
 * triangles, flange included) has to stay SWAY.clearance off the braces and prop
 * walls already standing. Convex projections include the leaning stem and flange.
 */
function armClear(braces, walls) {
  return (tris) => {
    const plan = planHull(tris);
    for (const r of braces) {
      if (!r?.foot) continue;
      if (planDist(plan, bodyPlan(r)) < SWAY.clearance) return false;
      for (const arm of r.arms ?? []) {
        if (planDist(plan, arm.plan) < SWAY.clearance) return false;
      }
    }
    for (const line of walls ?? []) {
      if (!Array.isArray(line) || !line.length) continue;
      const pts = line.length === 1 ? [line[0], line[0]] : line;
      for (let i = 1; i < pts.length; i++) {
        if (planDist(plan, [pts[i - 1], pts[i]]) < SWAY.wallHalf + SWAY.clearance) return false;
      }
    }
    return true;
  };
}

const clashes = swayClashes;

/** How high the face reaches at `u` -- the tallest rib a column there could carry. */
function columnTop(p, u) {
  let top = -Infinity;
  for (let z = Math.max(0, p.z0); z <= p.z1 + 1e-6; z += 2) {
    if (patchProbe(p, u, tAtZ(p, 0, z)) !== null) top = z;
  }
  return top;
}

/**
 * Where along a face to stand its ribs: at the TALLEST columns, kept apart.
 * A face's outline is rarely a rectangle -- a gable, a sloped top, a notch --
 * and the sway lives at the top, so a rib at the face's low end braces the half
 * of the part that was never moving. Evenly spaced columns put the fence-cap
 * sample's ribs 160mm up a 249mm side; picking the tall columns reaches 234mm.
 * Ties go to the ends (FIN-SPEC: edges hide the tine marks).
 */
function columnsFor(p) {
  const W = p.u1 - p.u0;
  const n = Math.max(1, Math.min(SWAY.maxPerFace, Math.round(W / SWAY.pitch)));
  const inset = Math.min(SWAY.endInset, W / 4);
  const a = p.u0 + inset, b = p.u1 - inset;
  const steps = Math.max(1, Math.min(24, Math.round((b - a) / 5)));
  const mid = (a + b) / 2;
  const samples = [];
  for (let k = 0; k <= steps; k++) {
    const u = a + ((b - a) * k) / steps;
    samples.push({ u, top: columnTop(p, u), edge: Math.abs(u - mid) });
  }
  samples.sort((x, y) => (y.top - x.top) || (y.edge - x.edge));
  const apart = Math.max(SWAY.pitch / 2, W / (n + 1));
  const cols = [];
  for (const s of samples) {
    if (cols.length >= n) break;
    if (s.top === -Infinity) break;
    if (cols.some((c) => Math.abs(c - s.u) < apart)) continue;
    cols.push(s.u);
  }
  return cols.length ? cols : [mid];
}

/**
 * AUTO: brace the tallest upright sides of the part, a few faces facing
 * different ways so it is held in both directions (FIN-SPEC's "two fins,
 * opposite sides", extended to both axes of a tall part).
 *
 * Returns { triangles, count, tines, skipped, ribs, reason } -- `reason` set when
 * nothing was placed, so the readout can say why. Each rib carries `triRange`,
 * its vertex range into `triangles`, so the UI can remove one brace by itself.
 */
export function buildSwayBraces(topo, result, rot, opts = {}) {
  // `ribs` is always an array, even when nothing was placed: callers map over it
  // to build their own records, and an undefined here threw on the first part too
  // short to brace.
  const none = (why, params = {}) => ({ triangles: [], count: 0, tines: 0, skipped: 0, ribs: [], ...because(why, params) });
  const partTris = printTriangles(topo, rot, result.offset);
  let partTop = 0;
  for (let i = 2; i < partTris.length; i += 3) if (partTris[i] > partTop) partTop = partTris[i];
  if (partTop < SWAY.minPartH) return none('the part is only {mm}mm tall, too short to sway', { mm: partTop.toFixed(0) });

  const cut = leanCut();
  const cands = findWallPatches(topo, rot, result.offset)
    .filter((p) => Math.abs(p.n.z) <= cut
      && p.z1 - Math.max(0, p.z0) >= SWAY.minFaceH
      && p.z1 >= SWAY.minTopFrac * partTop)
    .map((p) => ({ p, score: (p.z1 - Math.max(0, p.z0)) * (p.u1 - p.u0), bearing: Math.atan2(p.n.y, p.n.x) }))
    .sort((a, b) => b.score - a.score);
  if (!cands.length) return none('no upright side is tall and flat enough to brace in this pose');

  const sep = (SWAY.minBearingSep * Math.PI) / 180;
  const angGap = (a, b) => { const d = Math.abs(a - b) % (2 * Math.PI); return Math.min(d, 2 * Math.PI - d); };
  const faces = [];
  for (const c of cands) {
    if (faces.length >= SWAY.maxFaces) break;
    if (faces.some((f) => angGap(f.bearing, c.bearing) < sep)) continue;
    faces.push(c);
  }

  // Auto has usually placed props and wedges before this runs, and a rib that
  // merges with one of them is a support that no longer breaks away in pieces.
  const { walls } = avoidance(opts.avoid);
  const areas = opts.areas ?? null;   // the user's Keep out areas (fins/keepout.js)
  let barred = false;                 // a brace that would have stood, but for one
  let crowded = false;                // ...or but for a support already standing
  const ribs = [];
  const out = [];
  let tines = 0, skipped = 0;
  for (const { p } of faces) {
    for (const u of columnsFor(p)) {
      let placed = null;
      for (const du of SWAY.nudges) {
        const uc = u + du;
        if (uc < p.u0 || uc > p.u1) continue;
        const r = buildSwayRib(p, uc, partTris, topo, rot, result.offset,
                              { ...opts, crossClear: areas ? ((ok) => (t) => ok(t) && !trisInAreas(t, areas))(armClear(ribs, walls)) : armClear(ribs, walls) });
        if (r.ok && areas && trisInAreas(r.tris, areas)) { barred = true; continue; }
        if (!r.ok || clashes(r, ribs)) continue;
        // `avoid.clear` measures the solids, where a caller has them. Centre lines alone let
        // a brace through a fin's cross rib or wide foot, and a fin on the far side of a
        // thin plate cost the near side its brace.
        if (opts.avoid?.clear ? !opts.avoid.clear(r.tris) : swayClashesWall(r, walls)) { crowded = true; continue; }
        placed = r;
        break;
      }
      if (!placed) { skipped++; continue; }
      ribs.push(placed);
      placed.triRange = [out.length, out.length + placed.tris.length];
      for (const v of placed.tris) out.push(v);
      tines += placed.tines;
    }
  }
  return {
    triangles: out, count: ribs.length, tines, skipped, ribs,
    reason: ribs.length ? null : barred ? 'your Keep out areas cover every spot a brace could stand'
      : crowded ? 'the supports under the overhangs take every spot a brace could stand' : 'the upright sides are blocked by other parts of the model in this pose',
  };
}

// Patches per pose, so a click in Draw doesn't re-run the face search.
const patchCache = new WeakMap();
function patchesFor(topo, rot, offset) {
  const key = `${Array.from(rot).join(',')}|${offset.x},${offset.y},${offset.z}`;
  const hit = patchCache.get(topo);
  if (hit && hit.key === key) return hit;
  const patches = findWallPatches(topo, rot, offset);
  const byFace = new Map();
  for (const p of patches) for (const f of p.faces) if (!byFace.has(f)) byFace.set(f, p);
  const partTris = printTriangles(topo, rot, offset);
  const entry = { key, patches, byFace, partTris, columns: new Map() };
  patchCache.set(topo, entry);
  return entry;
}

/**
 * The strip a hand-placed brace stands on (swaycolumn.js), not the flat patch Auto
 * uses: a patch stops where the side curves, the strip follows it. Kept per face and
 * mm across, since a hover builds the full brace and the capped one at the same spot.
 */
function columnAt(entry, topo, rot, offset, faceIndex, point) {
  const key = `${faceIndex}|${Math.round(point[0])}|${Math.round(point[1])}`;
  if (!entry.columns.has(key)) {
    entry.columns.set(key, columnPatch(topo, rot, offset, faceIndex, point, takesBrace));
    if (entry.columns.size > 64) entry.columns.delete(entry.columns.keys().next().value);
  }
  return entry.columns.get(key);
}

const faceNz = (topo, rot, faceIndex) => {
  const i = faceIndex * 3;
  return rot[2] * topo.nrm[i] + rot[5] * topo.nrm[i + 1] + rot[8] * topo.nrm[i + 2];
};
/** Is this face (by index) upright enough, in this pose, to take a sway brace --
 *  leaning no more than maxLeanDeg either way? Sway braces stand on sides. */
export function faceIsUpright(topo, rot, faceIndex) {
  return Math.abs(faceNz(topo, rot, faceIndex)) <= leanCut();
}
/** ...or an ANCHOR FIN (GH #351): any face a hand-placed brace stands against,
 *  the upright sides and a back that faces up, leaning up to maxBackLeanDeg. */
export function faceTakesAnchor(topo, rot, faceIndex) {
  return takesBrace(faceNz(topo, rot, faceIndex));
}

/**
 * DRAW: a sway brace on the face the user clicked, at the spot they clicked.
 * `point` is in print space; its z caps the brace's height, unless `opts.full`
 * (the brace runs up the whole face, as it always did before the cap). `avoid` is
 * the braces already standing (each a buildSwayRib result); the new one may shift a
 * few mm to clear them, and is refused -- with the reason at the spot clicked -- if
 * it can't. Returns buildSwayRib's result.
 */
export function swayAtFace(topo, result, rot, faceIndex, point, opts = {}, avoid = []) {
  // `opts.levels`: the print's layer boundaries (prop/levels.js), for a brace placed
  // by hand outside buildFins (the site's First layer field). Left out, whatever is
  // set now: inside buildFins, the build's own.
  return opts.levels === undefined ? swayAtFaceOn(topo, result, rot, faceIndex, point, opts, avoid)
    : withLevels(opts.levels, () => swayAtFaceOn(topo, result, rot, faceIndex, point, opts, avoid));
}

function swayAtFaceOn(topo, result, rot, faceIndex, point, opts, avoid) {
  // A brace you clicked is a brace you meant, so the stilt limit Auto obeys is
  // advisory here: it builds and reports `stilt` for the readout to mention.
  const cap = Number.isFinite(opts.maxHeight) ? opts.maxHeight : Infinity;
  opts = { allowStilt: true, ...opts, maxHeight: opts.full ? cap : Math.min(point[2], cap) };
  const entry = patchesFor(topo, rot, result.offset);
  const p = columnAt(entry, topo, rot, result.offset, faceIndex, point);
  if (!p) return { ok: false, reason: 'that face is too small or curved to stand a brace against' };
  opts = { ...opts, profile: true };
  const { partTris } = entry;
  const u = point[0] * p.u.x + point[1] * p.u.y;
  const { braces, walls } = avoidance(avoid);
  let last = null, hitBrace = false, hitWall = false;
  for (const du of [0, 2, -2, 4, -4]) {
    const uc = Math.max(p.u0, Math.min(p.u1, u + du));
    const r = buildSwayRib(p, uc, partTris, topo, rot, result.offset,
                          { ...opts, crossClear: armClear(braces, walls) });
    if (r.ok && swayClashes(r, braces)) { hitBrace = true; continue; }
    if (r.ok && swayClashesWall(r, walls)) { hitWall = true; continue; }
    if (r.ok) return r;
    last ??= r;   // the clicked spot's own reason, not the last nudge's
  }
  if (hitBrace) {
    return { ok: false, reason: 'it would run into another brace (on the facing wall, or right beside it) '
      + '— click a spot staggered from it' };
  }
  if (hitWall) {
    return { ok: false, reason: 'a support already stands there, and the two would fuse into one piece '
      + '— click a spot clear of it' };
  }
  return last;
}
