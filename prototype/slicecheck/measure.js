/**
 * What a sliced print puts over air. Pure functions on G-code text: no slicer, no
 * engine, so tests/slicecheck.test.js pins them on hand-written G-code.
 *
 * Reads OrcaSlicer G-code (relative E, arc fitting off) with object labels:
 * "; printing object NAME id:N" says whose extrusion a move is, "; Z_HEIGHT:" the
 * layer, "; FEATURE:" and "; LINE_WIDTH:" what kind of line and how wide.
 *
 * The rule. Every PART line is walked in samples. A sample is HELD when
 *   - it is on the first layer, or so near the plate that the plate is its support: no
 *     further up than the support gap (a tilted part touches down on an edge, and its
 *     first printed line is the second layer, 0.2 mm over the bed), or
 *   - part extrusion one layer down overlaps its bead by at least `minOverlap` of
 *     the width: the ordinary stair of a self-supporting wall. At 0.2 mm layers and
 *     0.42 mm lines a 45 degree wall steps 0.2 mm and keeps about half its bead on
 *     the layer below; 0.25 also passes a wall leaning 55 degrees from vertical; or
 *   - support or fin extrusion lies within `supportReach` of it in plan, one layer
 *     down, or `gapLayers` further down (the support gap: one empty layer). The reach
 *     is half the pitch of the slicer's own support interface lines (0.92 mm with the
 *     A1 profile): a line that runs between two of them rests on the sheet they make,
 *     and the same allowance is given to fins.
 *   - it is a PERIMETER line, and a line held from below by one of the rules above
 *     runs beside it on the same layer (within 1.1 widths): the outermost wall of a
 *     chamfer or a fillet hangs out, bonded to the wall inside it. One line's width
 *     only; it does not pass on to the next, and it never applies to infill or bridge
 *     lines, so parallel roof lines between two fins still count.
 * Nothing else holds: not a tine at its own height.
 *
 * A RUN is a stretch of consecutive unheld samples along one continuous path. An end
 * of a run is anchored when the path goes on into a held sample, or the end touches a
 * held line already printed on this layer. Two anchored ends: a `bridge`. One: a
 * `cantilever`. None: `air` (drawn in mid-air). A run anchored at both ends whose
 * ends are much closer together than it is long (under `loopChord` of its length) is
 * not a bridge but a `loop`: it goes out over air and comes back, as the walls of an
 * unsupported ledge do.
 *
 * A run follows the bead, so zigzag bridge infill over one patch of air adds up to
 * hundreds of mm. `straight` is the longest dead-straight stretch inside a run: the
 * span a single line has to cross.
 *
 * THE HEADLINE is two numbers. Length alone overstates (a line running beside a fin
 * is one long unheld line), distance alone understates (lines parallel to two walls
 * 9 mm apart are junk, lines crossing the same walls are fine: the orient coupon).
 *
 * BAD GAP needs both: a dead-straight stretch of unheld samples, each further than
 * `gapWidth` in plan from any support or fin line under it, at least `badSpan` long.
 * Part below holds only by the bead-overlap rule above: a bare slope stepping more
 * than that per layer is over air however near the last line is.
 *   gapWidth 1.0 mm: two bead widths and a bit. A line 1 mm from the nearest support
 *     under it has at least one more bare line between itself and that thing, so the
 *     bare patch is wider than the two lines a fin's flank or end leaves.
 *   badSpan 12 mm: above the longest bridge the fins are laid out to leave (walls 9 mm
 *     apart, 12 at Coverage 0, less the wall and 2 x gapWidth: under 10 mm), so lines
 *     crossing a proper 12 mm pitch do not count.
 * Because gapWidth is no smaller than the reach, `supportReach` cannot change the bad
 * gaps at all up to 1.0 mm; gapWidth and badSpan are the settings that can.
 *
 * VOID ignores the shape of the line, which bad gaps do not (rings, zigzags and short
 * pieces in mid-air have no long straight stretch): all unheld line further than
 * `voidReach` in plan from anything under it, part included. 6 mm is half the 12 mm
 * maximum fin pitch, so lines bridging between fins laid out properly do not count.
 * (`farMm`, further than gapWidth from any support, counts those good bridges too.)
 *
 * NOT SEEN: these are toolpath positions, not physics. Sag, curl, bonding, a part
 * coming loose, what removal leaves behind, and a bare patch narrower than the limits
 * above (within voidReach of a held line and with no straight badSpan) do not show.
 * No number here has been checked against a print.
 */

export const DEFAULTS = Object.freeze({
  minOverlap: 0.25, supportReach: 0.5, gapLayers: 1, step: 0.25,
  thresholds: [5, 10, 20], worst: 8, loopChord: 0.75,
  gapWidth: 1.0, badSpan: 12, voidReach: 6,
});

const num = (line, key) => {
  const i = line.indexOf(` ${key}`);
  if (i < 0) return null;
  const v = parseFloat(line.slice(i + 2));
  return Number.isFinite(v) ? v : null;
};

/**
 * G-code text -> { layers: [{ z, h, segs }], e: {name: {feature: mm}}, time }.
 * A segment is { x0, y0, x1, y1, w, feat, obj, path, e }; `path` changes whenever the
 * nozzle travels, so equal numbers mean one continuous bead. Moves outside a
 * labelled object (start/end G-code, skirt) are left out.
 */
export function parseGcode(text) {
  const layers = [], e = {};
  let layer = null, obj = null, feat = '', w = 0.42, x = 0, y = 0, path = 0, joined = false, time = null;
  for (const line of text.split('\n')) {
    if (line[0] === ';') {
      if (line.startsWith('; FEATURE:')) feat = line.slice(10).trim();
      else if (line.startsWith('; LINE_WIDTH:')) w = +line.slice(13);
      else if (line.startsWith('; Z_HEIGHT:')) { layer = { z: +line.slice(11), h: null, segs: [] }; layers.push(layer); joined = false; }
      else if (line.startsWith('; LAYER_HEIGHT:')) { if (layer && layer.h === null) layer.h = +line.slice(15); }
      else if (line.startsWith('; printing object ')) { obj = line.slice(18).replace(/ id:\d+ copy \d+\s*$/, ''); joined = false; }
      else if (line.startsWith('; stop printing object ')) { obj = null; joined = false; }
      else if (time === null && line.startsWith('; model printing time:')) time = duration(line.slice(22).split(';')[0]);
      continue;
    }
    if (line.startsWith('M82')) throw new Error('absolute extrusion (M82): this reads relative E only');
    if (line[0] !== 'G') continue;
    const code = line.slice(0, 3);
    const arc = code === 'G2 ' || code === 'G3 ';
    if (!arc && code !== 'G1 ' && code !== 'G0 ') continue;
    const body = line.split(';')[0];
    const nx = num(body, 'X') ?? x, ny = num(body, 'Y') ?? y, de = num(body, 'E');
    const moved = nx !== x || ny !== y;
    // the spiral z-hop is an arc with no extrusion; a printed arc would be measured as its chord
    if (arc && de !== null && de > 0 && obj !== null) throw new Error('printed arc in G-code: slice with arc fitting off');
    if (moved && de !== null && de > 0 && layer && obj !== null) {
      if (!joined) path++;
      layer.segs.push({ x0: x, y0: y, x1: nx, y1: ny, w, feat, obj, path, e: de });
      joined = true;
      ((e[obj] ??= {})[feat] ??= 0);
      e[obj][feat] += de;
    } else if (moved) joined = false;
    x = nx; y = ny;
  }
  return { layers, e, time };
}

function duration(s) {
  let t = 0;
  for (const [, v, u] of s.matchAll(/(\d+)\s*([dhms])/g)) t += +v * { d: 86400, h: 3600, m: 60, s: 1 }[u];
  return t || null;
}

export const isSupportFeature = (f) => f.startsWith('Support');
const PART = 0, SUPPORT = 1, IGNORE = -1;

/** Default roles: an object named "... supports" (the separate 3MF) and every
 *  Support* feature are support; skirt and brim are neither measured nor counted on.
 *  `inFins` marks a piece of the part object's extrusion that lies inside our fins. */
export function roleOf(seg) {
  if (seg.feat === 'Skirt' || seg.feat === 'Brim' || seg.feat === 'Custom') return IGNORE;
  return seg.inFins || / supports$/.test(seg.obj) || isSupportFeature(seg.feat) ? SUPPORT : PART;
}

const CELL = 1;
const key = (i, j) => (i + 4096) * 8192 + (j + 4096);

/** Spatial hash of segments, each entered in every cell within `pad` of it. */
function hashSegs(segs, pad) {
  const map = new Map();
  for (const s of segs) {
    const len = Math.hypot(s.x1 - s.x0, s.y1 - s.y0), n = Math.max(1, Math.ceil(len / CELL));
    let last = new Set();
    for (let k = 0; k < n; k++) {
      const ax = s.x0 + (s.x1 - s.x0) * k / n, ay = s.y0 + (s.y1 - s.y0) * k / n;
      const bx = s.x0 + (s.x1 - s.x0) * (k + 1) / n, by = s.y0 + (s.y1 - s.y0) * (k + 1) / n;
      const i0 = Math.floor((Math.min(ax, bx) - pad) / CELL), i1 = Math.floor((Math.max(ax, bx) + pad) / CELL);
      const j0 = Math.floor((Math.min(ay, by) - pad) / CELL), j1 = Math.floor((Math.max(ay, by) + pad) / CELL);
      const here = new Set();
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const c = key(i, j);
        here.add(c);
        if (last.has(c)) continue;
        let list = map.get(c);
        if (!list) map.set(c, list = []);
        list.push(s);
      }
      last = here;
    }
  }
  return map;
}

function dist(px, py, s) {
  const dx = s.x1 - s.x0, dy = s.y1 - s.y0, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - s.x0) * dx + (py - s.y0) * dy) / l2)) : 0;
  return Math.hypot(px - s.x0 - t * dx, py - s.y0 - t * dy);
}

/** Is any of these segments within `r` of the point? A coarse hash, searched outwards
 *  ring by ring: voidReach is too far to pad the fine one by. */
const COARSE = 2;
function nearHash(lists) {
  const map = new Map();
  for (const segs of lists) for (const s of segs) {
    const n = Math.max(1, Math.ceil(Math.hypot(s.x1 - s.x0, s.y1 - s.y0) / COARSE));
    for (let k = 0; k < n; k++) {
      const ax = s.x0 + (s.x1 - s.x0) * k / n, ay = s.y0 + (s.y1 - s.y0) * k / n;
      const bx = s.x0 + (s.x1 - s.x0) * (k + 1) / n, by = s.y0 + (s.y1 - s.y0) * (k + 1) / n;
      for (let i = Math.floor(Math.min(ax, bx) / COARSE); i <= Math.floor(Math.max(ax, bx) / COARSE); i++) {
        for (let j = Math.floor(Math.min(ay, by) / COARSE); j <= Math.floor(Math.max(ay, by) / COARSE); j++) {
          const c = key(i, j);
          let list = map.get(c);
          if (!list) map.set(c, list = []);
          if (list.at(-1) !== s) list.push(s);
        }
      }
    }
  }
  return (px, py, r) => {
    const i = Math.floor(px / COARSE), j = Math.floor(py / COARSE), rings = Math.ceil(r / COARSE);
    for (let d = 0; d <= rings; d++) {
      for (let a = -d; a <= d; a++) for (let b = -d; b <= d; b++) {
        if (Math.max(Math.abs(a), Math.abs(b)) !== d) continue;
        for (const s of map.get(key(i + a, j + b)) ?? []) if (dist(px, py, s) <= r) return true;
      }
    }
    return false;
  };
}

function touches(map, px, py, within) {
  const list = map.get(key(Math.floor(px / CELL), Math.floor(py / CELL)));
  if (list) for (const s of list) if (dist(px, py, s) <= within(s)) return true;
  return false;
}

/**
 * @param layers  parseGcode's (or the same shape)
 * @param options DEFAULTS overrides, plus `role(seg, layer)` -> 0 part, 1 support, -1 neither
 * @returns {{ badLongest, badCount, badMm, gaps, voidMm, farMm, partMm, unheldMm, longest, longestLoose, longestStraight, over: {T: {n, mm, bridge, loop, cantilever, air, straight}}, runs }}
 *   runs = the `worst` longest, { len, straight, kind, feat, z, from, mid, to }
 *   gaps = the `worst` longest bad gaps, { len, width, z, feat, from, to }; width = how
 *   far the middle of the gap is from anything under it; voidMm and farMm = all
 *   unheld line further than voidReach from anything, or gapWidth from any support
 */
export function measure(layers, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const role = o.role ?? roleOf;
  const sorted = [...layers].sort((a, b) => a.z - b.z);
  const roles = sorted.map((l) => {
    const by = [[], []];
    for (const s of l.segs) { const r = role(s, l); if (r >= 0) by[r].push(s); }
    return by;
  });
  const firstZ = sorted.find((l) => l.segs.length)?.z ?? 0;
  const at = (z) => sorted.findIndex((l) => Math.abs(l.z - z) < 0.05);
  const runs = [], gaps = [];
  let partMm = 0, unheldMm = 0, farMm = 0, voidMm = 0;
  sorted.forEach((layer, k) => {
    const segs = roles[k][PART];
    if (!segs.length) return;
    const h = layer.h || 0.2;
    const first = layer.z <= firstZ + 0.01 || layer.z <= (1 + o.gapLayers) * h + 0.01;
    const under = at(layer.z - h);
    const beneath = under < 0 ? [] : [...roles[under][PART]];
    const partBelow = hashSegs(beneath, 1);
    const supBelow = [], coarse = [under < 0 ? [] : roles[under][PART]];
    for (let g = 1; g <= 1 + o.gapLayers; g++) {
      const i = at(layer.z - g * h);
      if (i < 0) continue;
      supBelow.push(hashSegs(roles[i][SUPPORT], Math.max(o.supportReach, o.gapWidth)));
      for (const s of roles[i][SUPPORT]) beneath.push(s);
      coarse.push(roles[i][SUPPORT]);
    }
    const anyNear = nearHash(coarse);
    const paths = [];
    for (const s of segs) {
      if (paths.at(-1)?.[0].path !== s.path) paths.push([]);
      paths.at(-1).push(s);
    }
    const put = (map, p) => {
      const c = key(Math.floor(p.x / CELL), Math.floor(p.y / CELL));
      if (!map.has(c)) map.set(c, []);
      map.get(c).push(p);
    };
    // beads bond when their centres are about a width apart; `q.path` differs, so a
    // bead cannot lean on its own held end and creep out over air
    const beside = (map, p) => {
      const i = Math.floor(p.x / CELL), j = Math.floor(p.y / CELL);
      for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) {
        for (const q of map.get(key(a, b)) ?? []) if (q.path !== p.path && Math.hypot(p.x - q.x, p.y - q.y) <= (p.w + q.w) / 2 + 0.1) return true;
      }
      return false;
    };
    // first what is held from below, for every line of the layer: a perimeter may lean
    // on one of those whichever of the two is printed first
    const below = new Map();
    const sampled = paths.map((list) => {
      const pts = [];
      for (const s of list) {
        const len = Math.hypot(s.x1 - s.x0, s.y1 - s.y0), n = Math.max(1, Math.ceil(len / o.step));
        for (let i = 0; i < n; i++) {
          const t = (i + 0.5) / n, x = s.x0 + (s.x1 - s.x0) * t, y = s.y0 + (s.y1 - s.y0) * t;
          const held = first
            || touches(partBelow, x, y, (b) => (b.w + s.w * (1 - 2 * o.minOverlap)) / 2)
            || supBelow.some((m) => touches(m, x, y, () => o.supportReach));
          const p = { x, y, w: s.w, feat: s.feat, len: len / n, held, dir: Math.atan2(s.y1 - s.y0, s.x1 - s.x0), path: s.path };
          p.far = !held && !supBelow.some((m) => touches(m, x, y, () => o.gapWidth));
          pts.push(p);
          if (held) put(below, p);
        }
      }
      return pts;
    });
    for (const pts of sampled) {
      const lean = pts.filter((p) => !p.held && / wall$/.test(p.feat) && beside(below, p));
      for (const p of lean) p.held = true;
    }
    const done = new Map();     // held samples already printed on this layer, by cell
    const near = (p) => beside(done, p);
    for (const [index, list] of paths.entries()) {
      let pts = sampled[index];
      for (const p of pts) {
        partMm += p.len;
        if (p.held) continue;
        if (p.far) farMm += p.len;
        if (!anyNear(p.x, p.y, o.voidReach)) voidMm += p.len;
      }
      const a = list[0], b = list.at(-1);
      const loop = Math.hypot(a.x0 - b.x1, a.y0 - b.y1) < 0.5 && pts.length > 2;
      const start = loop ? pts.findIndex((p) => p.held) : -1;
      if (start > 0) pts = pts.slice(start).concat(pts.slice(0, start));
      for (let i = 0; i < pts.length;) {
        if (pts[i].held) { i++; continue; }
        let j = i;
        while (j < pts.length && !pts[j].held) j++;
        const piece = pts.slice(i, j);
        const len = piece.reduce((m, p) => m + p.len, 0);
        const closed = loop && start >= 0;       // rotated: index 0 is held, the end runs into it
        const before = i > 0 || near(piece[0]);
        const after = j < pts.length || closed || near(piece.at(-1));
        const xyz = (p) => [+p.x.toFixed(2), +p.y.toFixed(2), +layer.z.toFixed(2)];
        unheldMm += len;
        const p0 = piece[0], p1 = piece.at(-1);
        const chord = Math.hypot(p1.x - p0.x, p1.y - p0.y) + (p0.len + p1.len) / 2;
        const kind = before && after ? (len >= 2 && chord < o.loopChord * len ? 'loop' : 'bridge')
          : before || after ? 'cantilever' : 'air';
        let straight = 0, acc = 0, dir = null;
        for (const p of piece) {
          if (dir === null || Math.abs(Math.atan2(Math.sin(p.dir - dir), Math.cos(p.dir - dir))) > 0.03) { acc = 0; dir = p.dir; }
          acc += p.len;
          straight = Math.max(straight, acc);
        }
        runs.push({ len, straight, kind,
          feat: piece[piece.length >> 1].feat, z: layer.z,
          from: xyz(piece[0]), mid: xyz(piece[piece.length >> 1]), to: xyz(piece.at(-1)) });
        i = j;
      }
      for (let i = 0, from = 0, acc = 0, dir = null; i <= pts.length; i++) {
        const p = pts[i];
        const far = p && p.far && !p.held;
        const turned = far && dir !== null && Math.abs(Math.atan2(Math.sin(p.dir - dir), Math.cos(p.dir - dir))) > 0.03;
        if ((!far || turned) && dir !== null) {
          if (acc >= o.badSpan) gaps.push({ len: acc, z: layer.z, beneath, a: pts[from], b: pts[i - 1], m: pts[(from + i - 1) >> 1] });
          dir = null;
        }
        if (!far) continue;
        if (dir === null) { dir = p.dir; from = i; acc = 0; }
        acc += p.len;
      }
      for (const p of pts) if (p.held) put(done, p);
    }
  });
  runs.sort((a, b) => b.len - a.len);
  gaps.sort((a, b) => b.len - a.len);
  const at2 = (p, z) => [+p.x.toFixed(2), +p.y.toFixed(2), +z.toFixed(2)];
  const worstGaps = gaps.slice(0, o.worst).map((g) => ({ len: g.len, z: g.z, feat: g.m.feat,
    width: +g.beneath.reduce((d, s) => Math.min(d, dist(g.m.x, g.m.y, s)), 99).toFixed(2),
    from: at2(g.a, g.z), to: at2(g.b, g.z) }));
  const spans = runs.map((r) => r.straight);
  const over = {};
  for (const T of o.thresholds) {
    const t = over[T] = { n: 0, mm: 0, bridge: 0, loop: 0, cantilever: 0, air: 0, straight: spans.filter((v) => v >= T).length };
    for (const r of runs) if (r.len >= T) { t.n++; t.mm += r.len; t[r.kind]++; }
  }
  return { badLongest: gaps[0]?.len ?? 0, badCount: gaps.length, badMm: gaps.reduce((m, g) => m + g.len, 0),
    gaps: worstGaps, voidMm, farMm, partMm, unheldMm, longest: runs[0]?.len ?? 0, longestStraight: spans.reduce((a, b) => Math.max(a, b), 0), longestLoose: runs.find((r) => r.kind !== 'bridge')?.len ?? 0,
    over, runs: runs.slice(0, o.worst) };
}

/**
 * Is (x, y) inside the solid these triangles bound, at height z? Winding number, so
 * overlapping closed shells count as their union. `tris` = [x,y,z] points, 3 a face.
 * Returns a tester for one z.
 */
export function insideAt(tris, z) {
  const edges = [];
  for (let t = 0; t + 2 < tris.length; t += 3) {
    const v = [tris[t], tris[t + 1], tris[t + 2]];
    const cut = [];
    let dir = 0;
    for (let i = 0; i < 3; i++) {
      const a = v[i], b = v[(i + 1) % 3];
      if ((a[2] < z) === (b[2] < z)) continue;
      const f = (z - a[2]) / (b[2] - a[2]);
      const p = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      // the edge going up starts the section segment: outward faces then wind CCW
      if (a[2] < z) { cut.unshift(p); dir++; } else cut.push(p);
    }
    if (dir === 1 && cut.length === 2) edges.push(cut);
  }
  return (x, y) => {
    let w = 0;
    for (const [a, b] of edges) {
      if ((a[1] <= y) === (b[1] <= y)) continue;
      if (a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]) > x) w += b[1] > a[1] ? 1 : -1;
    }
    return w !== 0;
  };
}
