/**
 * The Side clearance at a plate fin's foot. The traced fins (fins/traced.js) and the fill
 * pass (fins/stepsplit.js) build through Draw's builder, which refuses a foot it finds
 * cutting into the part and asks no more: a hand-drawn line is kept as drawn. A foot it
 * passed could stand 0.03 mm off a wall beside it (#526), a gap a slicer closes, so the
 * fin fused to the part along its foot. Auto's older walls keep PROP.sideClear there
 * (prop/clearance.js stationIsClear); this measures the same for a built fin, and says
 * which way to move it.
 */
import { solidClearance } from '../inside.js';
import { PROP } from '../prop.js';

export const TOO_CLOSE = 'too close to the part beside its foot';
const SLACK = 0.02;    // mm moved past the clearance, so the moved fin measures clear

/**
 * Null when the foot of `r` (a drawnWall result standing on the plate) keeps the Side
 * clearance from the part, else { x, y, short }: where on the foot it is closest and how
 * far it has to move. The part ABOVE a foot is the overhang it holds, a gap away on
 * purpose; that isn't this check's.
 */
export function footTooClose(r, topo, rot, offset) {
  if (r.partAttached) return null;
  // the foot's own triangles: not a low tine's, which is meant to touch, nor a squat
  // wall's top, a gap under the part and as low as a full wall's foot is high
  const foot = [], high = (r.squat ? PROP.squatBrimH : PROP.baseH) + 1e-6;
  for (let i = 0; i < (r.bodyEnd ?? r.tris.length); i += 3) {
    const t = r.tris.slice(i, i + 3);
    if (t.every((v) => v[2] <= high)) foot.push(...t);
  }
  const near = (tris) => {
    const hit = tris.length ? solidClearance(topo, rot, offset, tris, PROP.sideClear, true) : null;
    return hit && hit.cosUp <= 0.7 ? { x: hit.x, y: hit.y, short: PROP.sideClear - hit.d + SLACK } : { above: !!hit };
  };
  const n = near(foot);
  // what is above the foot can be closer still and hide what is beside it: ask at the plate
  const side = n.above ? near(foot.map((v) => [v[0], v[1], Math.min(v[2], 0.05)])) : n;
  return side.short ? side : null;
}

/**
 * The moves that could clear a foot `close` (footTooClose) to the part, on a fin along
 * `line` (its plan points in order), smallest loss first: { foot } shifts the foot alone,
 * mm along the fin's left normal, under a wall that stays where it holds (`shifted`: how
 * far it is already); { side: [x, y] } the whole fin; { trim0 } / { trim1 } take mm off an
 * end. Which side is close is read off the line there, so on an arc too. At an end's
 * corner any of them may do.
 */
export function footMoves(close, line, shifted = 0) {
  let best = Infinity, along = 0, across = 0, nx = 0, ny = 0, L = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1], l = Math.hypot(line[i][0] - ax, line[i][1] - ay);
    if (l < 1e-9) continue;
    const ux = (line[i][0] - ax) / l, uy = (line[i][1] - ay) / l;
    const dx = close.x - ax, dy = close.y - ay, t = Math.max(0, Math.min(l, dx * ux + dy * uy));
    const d = Math.hypot(dx - t * ux, dy - t * uy);
    if (d < best) { best = d; along = L + t; across = dy * ux - dx * uy; nx = -uy; ny = ux; }
    L += l;
  }
  const out = [];
  if (Math.abs(across) > PROP.th / 2) {
    const off = -Math.sign(across) * close.short;
    // (the wall stands on the foot, well inside its edge; a resin foot's strip is under the wall)
    if (PROP.tineDir !== 'vertical' && Math.abs(shifted + off) <= PROP.footMin - PROP.th / 2 - 0.2) out.push({ foot: off });
    out.push({ side: [nx * off, ny * off] });
  }
  if (along < 1) out.push({ trim0: close.short + along });
  if (along > L - 1) out.push({ trim1: close.short + (L - along) });
  return out;
}

const TRIES = 12;      // extra builds spent on one fin, at most
const IDLE_TRIMS = 3;  // ...and trims of it that brought the foot no nearer to clear

/** The line down the middle of a fin's foot: its top's, or beside it when the foot is shifted. */
export function footLine(r) {
  const top = r.top ?? [], d = r.footShift ?? 0;
  if (!d) return top;
  return top.map((p, i) => {
    const a = top[i - 1] ?? p, b = top[i + 1] ?? p, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [p[0] - (b[1] - a[1]) / l * d, p[1] + (b[0] - a[0]) / l * d, p[2]];
  });
}

/**
 * A fin with its foot clear of the part: `r`, the fin as built, when it is; else the first
 * moved one that is, whole; else a refusal saying where. { r, tries }: the extra builds it
 * took. `build(move)` builds the fin moved by { foot, side: [x, y], trim0, trim1 } from
 * where `r` stands, and refuses a move it can't take. Moves are tried in footMoves' order,
 * each going on from the last; a foot deep in the part takes a few.
 */
export function clearedFoot(build, r, topo, rot, offset) {
  const first = footTooClose(r, topo, rot, offset);
  if (!first) return { r, tries: 0 };
  let tries = 0, idle = 0;
  const from = (fin, at, close, footOnly) => {
    for (const m of footMoves(close, fin.top, at.foot)) {
      if (footOnly !== !!m.foot || tries >= TRIES) continue;
      // (never back: it moved just clear of what is on that side, so the gap is too narrow)
      if (m.foot * at.foot < 0 || (m.side && m.side[0] * at.side[0] + m.side[1] * at.side[1] < 0)) continue;
      const to = { foot: at.foot + (m.foot ?? 0), side: [at.side[0] + (m.side?.[0] ?? 0), at.side[1] + (m.side?.[1] ?? 0)],
                   trim0: at.trim0 + (m.trim0 ?? 0), trim1: at.trim1 + (m.trim1 ?? 0) };
      const moved = build(to);
      tries++;
      if (!moved.ok) continue;
      moved.footShift = to.foot;
      const still = footTooClose(moved, topo, rot, offset);
      if (!still) return moved;
      // no nearer to clear. A shifted foot: what is close is past an end, not beside it (a
      // foot in the part is as short wherever it is in there, and goes on). A trimmed end:
      // it may still be in the part, or never was what is close, so only a few more
      if (still.short >= close.short - 1e-3 && ((m.foot && still.short < PROP.sideClear) || (!m.foot && !m.side && ++idle > IDLE_TRIMS))) continue;
      const got = from(moved, to, still, footOnly);
      if (got) return got;
    }
    return null;
  };
  // the foot alone first, all the way, then the fin with its foot where it was
  const none = { foot: 0, side: [0, 0], trim0: 0, trim1: 0 };
  const got = from(r, none, first, true) ?? from(r, none, first, false);
  return { r: got ?? { ok: false, reason: TOO_CLOSE, blockedAt: [first.x, first.y] }, tries };
}
