/**
 * Squat walls: the near-bed band of an overhang, too low for the full T-wall,
 * gets a thin wall on a wide two-layer brim (`sweepSquat`), built over the low
 * stations the tall run leaves behind (`buildSquatBed`).
 *
 * Split out of prop.js, which re-exports the public names.
 */
import { solidClearance } from '../inside.js';
import { ribbon, roundedFlange } from '../solids.js';
import { longestRun, stationCertified, stationIsClear, welds } from './clearance.js';
import { PROP } from './config.js';
import { settleTop } from './contact.js';
import { stemHalf } from './sweep.js';
import { atPlainGap, crestCut, crestGap, crestKinds, crestTop, dropCollapsed, emitCrest } from './crest.js';
import { windowedFlange } from './resinfoot.js';

/**
 * Sweep a SQUAT breakaway wall: a thin wall necking to the breakaway tip, on a
 * flat brim. The full T-flange (`sweep`) can't fit here -- baseH 1.0 alone is most
 * of the wall -- but a squat wall still has to hold to the plate, so it gets a
 * thin WIDE brim instead: two layers tall (snaps off, leaves no part mark since it
 * sits on the plate), wide enough to grip. Two overlapping solids the slicer
 * unions, exactly like `sweep`'s wall + flange.
 *
 * `inset` (optional, mm per station) narrows the stem, its tip and the brim on each
 * side there: a stretch that runs inside a full wall's stem (draw.js's mixed run), or
 * past another squat run's, would otherwise have the same section and meet it face
 * on face, flush instead of overlapping.
 */
export function sweepSquat(line, zBed, out, inset = null) {
  const wall = [], brim = [], crest = [], feet = [];
  const kinds = crestKinds(line);          // the interface crest's plan, null when off
  const brimTop = zBed + PROP.squatBrimH;
  for (let i = 0; i < line.length; i++) {
    const p = line[i];
    const a = line[Math.max(0, i - 1)];
    const b = line[Math.min(line.length - 1, i + 1)];
    let rx = b[0] - a[0], ry = b[1] - a[1];
    const rn = Math.hypot(rx, ry);
    if (rn < 1e-9) return false;
    rx /= rn; ry /= rn;
    const sx = ry, sy = -rx;                 // horizontal, across the wall

    const top = crestTop(p, kinds?.[i]);
    // at the plain gap: a crest's own gap must not change which walls exist
    if (p[2] - PROP.gap - zBed < PROP.minHeightSquat) return false;
    // neck to the tip over whatever height is left above the brim
    const ztip = Math.max(top - PROP.tipH, brimTop + 0.05);
    const P = (o, z) => [p[0] + sx * o, p[1] + sy * o, z];
    // where the interface crest runs, the stem stops at the crest's cut
    const inn = inset?.[i] ?? 0;
    const sh = stemHalf(top - ztip) - inn;   // no wider than its neck can climb from (044)
    const c = crestCut(top, ztip, brimTop, kinds?.[i], 2 * sh, PROP.tip - 2 * inn);
    crest.push(c?.ring(P) ?? null);
    const [zt, zTop, wTop] = c ? [c.zt, c.cut, c.wc] : [ztip, top, PROP.tip / 2 - inn];

    // the stem: bed to breakaway tip, th-wide then necking to the contact tip
    wall.push([
      P(+sh, zBed), P(+sh, zt), P(+wTop, zTop),
      P(-wTop, zTop), P(-sh, zt), P(-sh, zBed),
    ]);
    // the brim: a thin flat slab overlapping the wall's base, for plate grip
    const bw = PROP.squatBrimW - inn;
    brim.push([P(+bw, zBed), P(+bw, brimTop), P(-bw, brimTop), P(-bw, zBed)]);
    feet.push({ p, sx, sy, foot: bw, sh, zBed, baseTop: brimTop });
  }
  const from = out.length;
  ribbon(wall, out);
  // resin pins (#309): a windowed brim, so it flexes off a resin plate (not on an
  // inset run, whose brim is narrowed to stay off its neighbour's; Draw passes an
  // all-zero inset on an all-squat line)
  if (PROP.roundFeet && PROP.tineDir !== 'vertical') roundedFlange(brim, out);
  else if (PROP.tineDir !== 'vertical' || inset?.some((v) => v > 0) || !windowedFlange(feet, out)) ribbon(brim, out);
  if (kinds) { dropCollapsed(out, from); emitCrest(crest, out); }
  return true;
}

/**
 * Build brimmed squat breakaway walls on the sub-minHeight bed stations of a
 * contoured overhang line -- the near-bed overhangs a full T-wall can't reach.
 *
 * A flanged wall needs ~minHeight of headroom to exist at all, so `sweep` and its
 * trim discard every station lower than that; on an organic part whose underside
 * ramps down to the plate, that abandons the whole low band and it prints into
 * air. Here the low band is built directly: the stations with minHeightSquat <=
 * height < minHeight (DISJOINT from the tall run the caller builds, so the two
 * never compete) are walked into maximal runs, and each is swept via `sweepSquat`
 * -- a thin wall on a thin WIDE brim. The full T-foot can't fit under a 1mm wall
 * (footMin 1.6 would splay into a sheet), but the wall still has to HOLD to the
 * plate, so the brim gives it the adhesion area a bare 0.6mm-wide tip never could.
 * Same weld guard as the plate path: a squat wall that would fuse is dropped,
 * never shipped ("no prop" is fixable, a fused prop is a ruined print).
 *
 * Operates on a private deep copy of the line so `settleTop` never mutates the
 * points the caller's tall path still reads. Appends triangles to `out` and
 * returns the placed prop descriptors (marked `squat: true`).
 *
 * `claimed` (optional, per station) marks stations a tall wall already covers
 * with its low TAIL (withLowTails); those are skipped so the two never stack.
 * Only stations the built wall really spans are claimed -- a low band next to a
 * BLOCKED tall station still gets its squat wall.
 */
export function buildSquatBed(line, regionTris, topo, rot, offset, out, claimed = null) {
  const zBed = 0;
  const placed = [];
  const heightOf = (p) => (p[2] - PROP.gap) - zBed;
  const usable = line.map((p, k) => {
    const h = heightOf(p);
    return h >= PROP.minHeightSquat && h < PROP.minHeight && !(claimed && claimed[k])
        && stationIsClear(line, k, topo, rot, offset);
  });

  let k = 0;
  while (k < usable.length) {
    if (!usable[k]) { k++; continue; }
    let j = k;
    while (j < usable.length && usable[j]) j++;
    const raw = line.slice(k, j).map((p) => [p[0], p[1], p[2]]);  // deep copy
    k = j;
    if (raw.length < PROP.minStations) continue;
    const spanRaw = Math.hypot(raw[raw.length - 1][0] - raw[0][0],
                               raw[raw.length - 1][1] - raw[0][1]);
    if (spanRaw < PROP.minSpanSquat) continue;

    // Put the closest approach on spec, then re-trim: settling can lift a station
    // into the tall band or drop one below the squat floor, exactly as it can for
    // a full wall. Keep only what is still squat-height and measurably clear.
    settleTop(raw, regionTris);
    const avail = raw.map((p, i) => {
      const h = heightOf(p);
      return h >= PROP.minHeightSquat && h < PROP.minHeight
          && stationCertified(raw, i, topo, rot, offset);
    });
    const run = longestRun(avail);
    if (!run || run[1] - run[0] < PROP.minStations) continue;
    const settled = raw.slice(run[0], run[1]);
    const span = Math.hypot(settled[settled.length - 1][0] - settled[0][0],
                            settled[settled.length - 1][1] - settled[0][1]);
    if (span < PROP.minSpanSquat) continue;

    const before = out.length;
    if (!sweepSquat(settled, zBed, out)) {
      out.length = before;
      continue;
    }

    // Same acceptance as the plate path: an approach from above is the breakaway
    // interface (must clear the gap), anything else is a flank weld.
    // A crest that touches the part on purpose is measured at the plain gap.
    let built = out.slice(before);
    if (crestGap() !== null) atPlainGap(() => sweepSquat(settled, zBed, built = []));
    const hit = solidClearance(topo, rot, offset, built, 0.25);
    if (hit && welds(hit)) {
      out.length = before;
      continue;
    }

    const top = Math.max(...settled.map((p) => p[2])) - PROP.gap;
    let vol = 0;
    for (let i = before; i < out.length; i += 3) {
      const a = out[i], b = out[i + 1], c = out[i + 2];
      vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2])
            + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    placed.push({
      span, height: top - zBed, stations: settled.length, volume: Math.abs(vol),
      squat: true,
      line: settled.map((p) => [p[0], p[1], p[2] - PROP.gap]),
      // Triangle range of THIS wall in the caller's `out`. The caller emits the
      // tines separately (after every squat wall), so a fin's full geometry is
      // [this wall range] + [its tines range] -- two non-contiguous segments,
      // tracked as `triRanges` at the push site.
      triRange: [before, out.length],
    });
  }
  return placed;
}
