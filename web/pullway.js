/**
 * Which way a support comes off: the direction its removal arrow points
 * (ui/removal.js). Pure: the caller says what blocks a path.
 *
 * A wall is snapped sideways, so its two flat sides are tried first, the one facing
 * away from the part's middle ahead of the other; a wall between two sides of the
 * part (a slot, a bore) can only slide out past one of its ends. A support with no
 * clear way gets no arrow: one pointing into the part would be wrong.
 */
export const PULL = {
  reach: 12,      // mm of clear path that counts as a way off (about an arrow's length)
  under: 0.4,    // mm below the wall's top edge that its paths stay: the part is just above
  start: 0.9,     // mm off the wall's middle, or past its end, where the arrow is drawn from
};

/** The point `d` mm along a polyline in plan, z included. */
function along(line, d) {
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], s = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (s >= d && s > 1e-6) return a.map((v, k) => v + (b[k] - v) * d / s);
    d -= s;
  }
  return line.at(-1);
}

/**
 * @param line     the support's top edge, or its foot, [[x, y, z], ...]
 * @param zLo,zHi  the heights it spans
 * @param centre   the part's middle in plan, [x, y]
 * @param blocked  (from [x,y,z], dir [x,y], mm) => does the part's surface cross that path.
 *                 Asked from inside the wall itself: a path begun inside the part would cross
 *                 its far face and look blocked, or none of it and look clear.
 * @returns { from: [x, y, z], dir: [x, y], side } or null; side false = out past an end
 */
export function pullWay(line, zLo, zHi, centre, blocked) {
  let len = 0;
  for (let i = 1; i < line.length; i++) len += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  if (!(len > 1e-3) || !(zHi > zLo)) return null;
  const mid = along(line, len / 2);
  // Up the wall where it stands at `p`: under a slope one end is far lower than the other,
  // and a height taken from the whole wall is inside the part there. (A foot says nothing
  // of the top.)
  const heights = (p) => {
    const top = p[2] - PULL.under > zLo ? Math.min(p[2] - PULL.under, zHi) : zHi;
    return [0.25, 0.5, 0.75].map((f) => zLo + (top - zLo) * f);
  };
  const at = (p, d) => [p[0] + d[0] * PULL.start, p[1] + d[1] * PULL.start];
  const way = (points, dir, side) => {
    return points.some((p) => heights(p).some((z) => blocked([p[0], p[1], z], dir, PULL.start + PULL.reach))) ? null
      : { from: [...at(side ? mid : points[0], dir), heights(side ? mid : points[0])[1]], dir, side };
  };
  // the wall's own direction at its middle (a curved wall's ends don't give it)
  const p = along(line, len * 0.4), q = along(line, len * 0.6), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  const t = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
  let n = [-t[1], t[0]];
  if ((mid[0] - centre[0]) * n[0] + (mid[1] - centre[1]) * n[1] < 0) n = [-n[0], -n[1]];
  const face = [along(line, len * 0.15), mid, along(line, len * 0.85)];
  const ends = [[line.at(-1), t], [line[0], [-t[0], -t[1]]]];
  const out = (p0) => Math.hypot(p0[0] - centre[0], p0[1] - centre[1]);
  ends.sort((a, b) => out(b[0]) - out(a[0]));
  return way(face, n, true) ?? way(face, [-n[0], -n[1]], true)
    ?? way([ends[0][0]], ends[0][1], false) ?? way([ends[1][0]], ends[1][1], false);
}
