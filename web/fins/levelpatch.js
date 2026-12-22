/**
 * Level patches inside a sloped traced sheet (fins/traced.js).
 *
 * A sheet grows across any gentle step, so a level ceiling in the middle of a sloped
 * surface joins it, and one mean slope then gives the whole sheet a downhill heading:
 * the ceiling's fins can run along its bridge lines. A level part of such a sheet that
 * is an area in its own right (the sheets' own kind test) is its own surface, and is
 * laid as one: across its bridge (fins/levelhead.js). Only where that is another
 * direction: a sheet already running the patch's way stays whole.
 *
 * The patch and the rest of the sheet are CUT MATES: a fin of one stops at the border
 * and keeps the side clearance from the other's fins (traced.js pastCut). A patch is
 * not cut out where that would leave a connected piece of the rest too short along the
 * sheet's fins for one to stand on (a riser between two treads).
 */
const gk = (i, j) => i * 100003 + j;
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// (two headings this close run one way: the test sheets share a line grid by)
export const sameWay = (a, b) => Math.abs(a[0] * b[0] + a[1] * b[1]) > 0.999;

const slopeSum = (list) => {
  let sm = 0, a = 0;
  for (const m of list) { sm += Math.hypot(m.n[0], m.n[1]) / (Math.abs(m.n[2]) || 1e-9) * m.a; a += m.a; }
  return sm / a;
};

// the cells of a sheet ({ key -> cell }) in connected parts
const parts = (own) => {
  const out = [], seen = new Set();
  for (const [k0, m0] of own) {
    if (seen.has(k0)) continue;
    const q = [m0]; seen.add(k0);
    for (let qi = 0; qi < q.length; qi++) {
      for (const [di, dj] of N4) {
        const k = gk(q[qi].i + di, q[qi].j + dj), m = own.get(k);
        if (m && !seen.has(k)) { seen.add(k); q.push(m); }
      }
    }
    out.push(q);
  }
  return out;
};

// the run (cells) a piece gives a fin along `u`: the middle one of its grid lines' runs,
// so a turned strip's ragged corners don't make it look longer than it is
const runAlong = (q, [ux, uy]) => {
  const lines = new Map();
  for (const m of q) {
    const t = m.i * ux + m.j * uy, k = Math.round(m.j * ux - m.i * uy), l = lines.get(k);
    if (l) { l[0] = Math.min(l[0], t); l[1] = Math.max(l[1], t); } else lines.set(k, [t, t]);
  }
  const R = [...lines.values()].map(([a, b]) => b - a).sort((a, b) => a - b);
  return R[R.length >> 1];
};

/**
 * Takes the level areas out of every sloped sheet, adding each to `sheets` as its own.
 * `shape(S)` sets S.area / halfWidth / kind, as for any sheet; `level` is the mean
 * slope (tan) under which a surface is level; `headingOf(cells)` is a sheet's heading
 * ({ u, ... }) and `acrossOf(cells)` a level one's run direction. A patch no wider
 * than a band (`bandHalf`) stays with its sheet: a small blob would only get a stub
 * of its own. A cut pair share `mates`; what is left of the sheet after a
 * cut is marked `cutRest`. `minRun` is the run (mm, on the `cell` grid) a fin of the rest
 * needs; `tiny` the area (mm2) under which a piece of it is only left over.
 */
export function splitLevelPatches(sheets, shape, { level, bandHalf, headingOf, acrossOf, cell, minRun, tiny }) {
  for (const S of [...sheets]) {
    // (a sheet level as a whole is laid across its bridge already)
    if (S.kind !== 'area' || slopeSum([...S.own.values()]) < level) continue;
    const whole = headingOf([...S.own.values()]);
    const flat = new Map([...S.own].filter(([, m]) => slopeSum([m]) < level));
    let cut = [];
    for (const q of parts(flat)) {
      const patch = shape({ id: sheets.length + cut.length, own: new Map(q.map((m) => [gk(m.i, m.j), m])) });
      // (on the patch's own shape: the sheet's kind test calls a wide ring round a hole a
      // band, and a band stays with its sheet)
      if (patch.kind !== 'area' || patch.halfWidth <= bandHalf || sameWay(whole.u, acrossOf(q))) continue;
      cut.push(patch);
    }
    // a piece of the rest with no run for a fin of its own: the patches beside it stay in
    // the sheet, and its fins go on across them
    const run = (q) => runAlong(q, whole.u) * cell;
    for (let before = -1; cut.length && cut.length !== before;) {
      before = cut.length;
      const taken = new Set(cut.flatMap((p) => [...p.own.keys()]));
      const short = new Set(parts(new Map([...S.own].filter(([k]) => !taken.has(k))))
        .filter((q) => q.reduce((a, m) => a + m.a, 0) >= tiny && run(q) < minRun)
        .flatMap((q) => q.map((m) => gk(m.i, m.j))));
      cut = cut.filter((p) => ![...p.own.values()].some((m) => N4.some(([di, dj]) => short.has(gk(m.i + di, m.j + dj)))));
    }
    if (!cut.length) continue;
    const mates = new Set([S, ...cut]);
    for (const patch of cut) {
      for (const k of patch.own.keys()) S.own.delete(k);
      patch.mates = mates;
      sheets.push(patch);
    }
    // (still the area it was, not measured again: a border left round a patch is no
    // ring to lay arcs on)
    // (the rest is never empty: the sheet is sloped, so not all of its cells are level)
    Object.assign(S, { mates, cutRest: true, area: [...S.own.values()].reduce((p, m) => p + m.a, 0) });
  }
}
