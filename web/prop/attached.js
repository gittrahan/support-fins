/**
 * Part-attached walls: an overhang above another part of the part stands its
 * wall on that floor (mold.js's `floorLine`) instead of stilting to the plate through it,
 * and refuses a buried column (`buriedColumn`) or one a side wall cuts through
 * (`clearBetween`). A wall inside a bore is built and flagged `inBore`.
 * `buildPartAttached` is the verdict the auto-placer acts on.
 *
 * The floor under a wall (`floorLine`) lives in mold.js.
 *
 * Split out of prop.js, which re-exports the public names.
 */
import { insidePart, nearestPart } from '../inside.js';
import { longestRun, welds } from './clearance.js';
import { PROP } from './config.js';
import { contourTop, lowerSag, settleTop } from './contact.js';
import { floorLine, moldLine } from './mold.js';
import { seatPartWall } from './foot-seat.js';

// How far below the clicked/probed overhang a settle pass may still pull the top
// down when looking for a part-attached support. Comfortably covers an overhang's
// own slope over a wall's length, and stays well under the smallest floor-to-
// overhang gap worth supporting -- so the top settles on the overhang, never its
// floor. Shared with draw.js so the two paths measure a part-attached wall alike.
export const PART_BAND = 3.0;

const BORE = {
  radius: 10,      // mm; a cavity narrower than ~2x this reads as a bore/slot
  dirs: 8,         // compass rays cast outward from the support column
  walledMin: 6,    // ...this many hitting part within `radius` = enclosed
  step: 0.5,       // mm along each ray
};

const zMidAt = (top, floor, k) => (floor[k][2] + (top[k][2] - PROP.gap)) / 2;

/** A column whose own centreline is inside the part is buried, not standable. */
function buriedColumn(top, floor, k, topo, rot, offset) {
  return insidePart(topo, rot, offset, top[k][0], top[k][1], zMidAt(top, floor, k));
}

/**
 * Is the support column at station `k` enclosed by part walls -- standing inside
 * a bore or narrow slot? Cast `dirs` horizontal rays out from the column's
 * centreline at mid-height and count how many strike part within `radius`: an
 * open ledge-over-base has air on some sides, a bore is walled nearly all round.
 *
 * This USED to refuse the wall. Matthew's print tests (2026-09-27) reversed that:
 * a bore gets supported, and the wall runs along the bore (the contact line under
 * a bore's ceiling follows its axis) so it pulls out an open end. Now it only
 * labels the wall `inBore`, which Suggest orientation weighs as a mild preference
 * for poses that point the holes up.
 */
function enclosedColumn(top, floor, k, topo, rot, offset) {
  const p = top[k], zMid = zMidAt(top, floor, k);
  let walled = 0;
  for (let d = 0; d < BORE.dirs; d++) {
    const ang = (d / BORE.dirs) * 2 * Math.PI;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    for (let r = BORE.step; r <= BORE.radius; r += BORE.step) {
      if (insidePart(topo, rot, offset, p[0] + dx * r, p[1] + dy * r, zMid)) {
        walled++;
        break;
      }
    }
  }
  return walled >= BORE.walledMin;
}

/** Is a part-attached wall in a bore: most of its stations walled all round
 * (enclosedColumn)? `top` its contact line, `floorZ(i)` its floor's z at station i.
 * Auto flags its own walls so as they are built; Auto's traced fins (fins/traced.js)
 * ask this of each part-attached wall Draw's builder returns. */
export function inBoreWall(top, floorZ, topo, rot, offset) {
  const floor = top.map((p, i) => [p[0], p[1], floorZ(i)]);
  let walled = 0;
  for (let k = 0; k < top.length; k++) if (enclosedColumn(top, floor, k, topo, rot, offset)) walled++;
  return walled * 2 > top.length;
}

/**
 * Can a PART-ATTACHED wall at station `k` stand between its floor and the overhang
 * without piercing a side wall? Mirror of stationIsClear, but bounded to the
 * (floor, top) span the wall actually occupies -- it probes STRICTLY between the
 * ends, since the bottom is meant to weld to the floor and the top to break away
 * under the overhang, and probing those would read the intended contacts as welds.
 *
 * Parity alone missed a side wall the station sits ON: in a recessed box (#119)
 * the run's last station landed exactly on the box's end wall, outside the part,
 * so the wall's end cap was built flush against it and welded. So the outline is
 * also measured, the way stationCertified measures a plate wall's (`welds`).
 */
export function clearBetween(top, floor, k, topo, rot, offset) {
  const p = top[k];
  const a = top[Math.max(0, k - 1)];
  const b = top[Math.min(top.length - 1, k + 1)];
  const rx = b[0] - a[0], ry = b[1] - a[1];
  const rn = Math.hypot(rx, ry);
  if (rn < 1e-9) return true;
  const sx = ry / rn, sy = -rx / rn;
  const zTop = p[2] - PROP.gap, zBot = floor[k][2];
  const nP = Math.max(3, Math.ceil((zTop - zBot) / 1.5));
  for (let i = 1; i < nP; i++) {                 // strictly interior heights
    const z = zBot + ((zTop - zBot) * i) / nP;
    for (const m of [Math.min(0.12, PROP.sideClear), Math.min(0.24, PROP.sideClear), PROP.sideClear]) {
      const w = PROP.th / 2 + m;
      if (insidePart(topo, rot, offset, p[0] + sx * w, p[1] + sy * w, z)) return false;
      if (insidePart(topo, rot, offset, p[0] - sx * w, p[1] - sy * w, z)) return false;
    }
    for (const o of [0, PROP.th / 2, -PROP.th / 2]) {
      const hit = nearestPart(topo, rot, offset, p[0] + sx * o, p[1] + sy * o, z);
      if (hit && welds(hit)) return false;
    }
  }
  return true;
}

/**
 * A hand-drawn part wall's ends, trimmed the way Auto's are (#119 follow-up): stations
 * are dropped from each end while clearBetween refuses them, so the cap is never built
 * flush against a side wall. Only the ENDS -- a line the user drew past a flank in the
 * middle stays as drawn. Returns [from, to) into `top`, or null when too little is left.
 */
export function trimmedEnds(top, floor, topo, rot, offset) {
  let a = 0, b = top.length;
  while (a < b && !clearBetween(top, floor, a, topo, rot, offset)) a++;
  while (b > a && !clearBetween(top, floor, b - 1, topo, rot, offset)) b--;
  return b - a >= PROP.minStations ? [a, b] : null;
}

/**
 * Try to stand a PART-ATTACHED wall under `line` (the overhang contact polyline,
 * seated). Returns one of three verdicts:
 *   { ok: true, prop }   -- a part-attached wall was built into `out`.
 *   { floored: why }     -- there IS a floor here (an over-the-part overhang) but
 *                           no safe wall fits; the caller must NOT then stilt to
 *                           the plate through the part -- it counts this under
 *                           `why` (the plate path's own skip names: 'buried',
 *                           'blocked' = side walls in the way, 'stub' = too short
 *                           or too low, 'degenerate') and moves on.
 *   { }                  -- no floor beneath the overhang; an ordinary bed
 *                           overhang. The caller falls through to the plate path
 *                           UNCHANGED, so the flagship parts don't change.
 *
 * This is the auto-placer's version of what draw.js does by hand: settle a BANDED
 * top so the overhang isn't dragged onto its own floor, read the floor with
 * floorLine, and bridge the two with sweepBetween. It only claims a line when a
 * real floor sits under MOST of it, refuses a buried column (buriedColumn), and
 * refuses to pierce side walls (clearBetween). A wall inside a bore is built and
 * flagged `inBore` (enclosedColumn).
 */
export function buildPartAttached(line, partTris, topo, rot, offset, out, captureWall = false, layerHeight = PROP.tineH, keepClear = null) {
  const top = line.map((p) => [p[0], p[1], p[2]]);
  contourTop(top, partTris, PART_BAND);
  lowerSag(top, partTris, PART_BAND);
  settleTop(top, partTris, 0.25, PART_BAND);
  const floor = floorLine(top, partTris);

  // A real floor under a majority of stations, or this is a bed overhang -- let
  // the plate path have it. floorLine returns ~0 with clear air to the plate, so
  // this declines on every ordinary overhang and the flagship parts don't change.
  let real = 0;
  for (const f of floor) if (f[2] > PROP.gap + 0.5) real++;
  if (real < Math.max(PROP.minStations, Math.ceil(floor.length * 0.5))) return {};

  // Why each station failed, so a refusal is counted under its real reason (the
  // one count used to be `bore` for all of them; most were short runs).
  const why = [];
  const ok = top.map((p, k) => {
    if (floor[k][2] <= PROP.gap + 0.5) return false;               // no real floor
    if ((p[2] - PROP.gap) - floor[k][2] < PROP.minHeight) { why.push('stub'); return false; }
    if (buriedColumn(top, floor, k, topo, rot, offset)) { why.push('buried'); return false; }
    if (clearBetween(top, floor, k, topo, rot, offset)) return true;
    why.push('blocked');
    return false;
  });
  const run = longestRun(ok);
  if (!run || run[1] - run[0] < PROP.minStations) {
    // Mostly-failing stations name the refusal; a clear run that is merely short is a stub.
    const n = {};
    for (const w of why) n[w] = (n[w] ?? 0) + 1;
    const worst = Object.keys(n).sort((a, b) => n[b] - n[a])[0];
    return { floored: why.length * 2 >= floor.length && worst ? worst : 'stub' };
  }

  const subTop = top.slice(run[0], run[1]);
  const subFloor = floor.slice(run[0], run[1]);
  const span = Math.hypot(subTop[subTop.length - 1][0] - subTop[0][0],
                          subTop[subTop.length - 1][1] - subTop[0][1]);
  if (span < PROP.minSpanPart) return { floored: 'stub' };

  const before = out.length;
  const mold = moldLine(subTop, partTris);
  const seated = seatPartWall(mold, partTris, layerHeight, PROP.minHeight, keepClear);
  if (!seated.ok) return { floored: 'degenerate' };
  for (const p of seated.triangles) out.push(p);

  // In a bore when most of the kept run is walled all round.
  let walled = 0;
  for (let k = run[0]; k < run[1]; k++) if (enclosedColumn(top, floor, k, topo, rot, offset)) walled++;
  const inBore = walled * 2 > run[1] - run[0];

  let height = 0, vol = 0;
  for (let i = 0; i < subTop.length; i++) {
    height = Math.max(height, (subTop[i][2] - PROP.gap) - subFloor[i][2]);
  }
  if (seated.route) for (let i = 0; i < seated.top.length; i++) {
    height = Math.max(height, seated.top[i][2] - PROP.gap - seated.floor[i][2]);
  }
  for (let i = before; i < out.length; i += 3) {
    const a = out[i], b = out[i + 1], c = out[i + 2];
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2])
          + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return {
    ok: true, bodyEnd: before + seated.bodyEnd,
    prop: {
      span, height, stations: subTop.length, volume: Math.abs(vol),
      partAttached: true, inBore, seatingSkipped: seated.seatingSkipped ?? 0, anchorsSkipped: seated.anchorsSkipped ?? 0,
      ...(captureWall ? { turnWall: { top: seated.top, floor: seated.floor, count: out.length - before,
        ...(seated.route ? { seating: seated.route } : {}) } } : {}),
      line: subTop.map((p) => [p[0], p[1], p[2] - PROP.gap]),
    },
  };
}
