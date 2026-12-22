/**
 * The heading of a traced fin sheet under a LEVEL ceiling (fins/traced.js). It has no
 * downhill: its first layer is the slicer's bridge lines, and the fins cross them
 * (prop/bridge.js, local issue 038 -- a fin along a bridge line holds that line only,
 * and the rest sag).
 *
 * prop/bridge.js flatRunAxis answers in the x or y of its frame, so a ceiling turned
 * about z got diagonal fins, mostly refused. It is asked in the sheet's own frame: the
 * turn of the smallest rectangle round the sheet, and the plate's axes unless that
 * turn is clearly smaller (a round or near-square sheet has no turn of its own).
 */
import { PROP } from '../prop.js';
import { flatRunAxis } from '../prop/bridge.js';

export const LEVEL = {
  clearTurn: 0.05,   // share of area a turned rectangle must save to beat the plate's axes
};

/** Degrees in (-45, 45] the smallest rectangle round `cells` ({i, j}) is turned; 0
 *  unless it saves LEVEL.clearTurn of the axis rectangle's area. */
export function sheetTurn(cells) {
  // the hull's corners are among each row's end cells
  const rows = new Map();
  for (const m of cells) {
    const r = rows.get(m.j);
    if (!r) rows.set(m.j, [m.i, m.i]);
    else { if (m.i < r[0]) r[0] = m.i; if (m.i > r[1]) r[1] = m.i; }
  }
  const ends = [];
  for (const [j, [a, b]] of rows) ends.push([a, j], [b, j]);
  const areaAt = (deg) => {
    const C = Math.cos(deg * Math.PI / 180), S = Math.sin(deg * Math.PI / 180);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [i, j] of ends) {
      const x = i * C + j * S, y = j * C - i * S;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const cell = Math.abs(C) + Math.abs(S);   // a cell's own width in the turned frame
    return (x1 - x0 + cell) * (y1 - y0 + cell);
  };
  const square = areaAt(0);
  let best = square, turn = 0;
  // smallest turn first, so a tie keeps the smaller one
  for (let d = 1; d <= 45; d++) {
    for (const deg of d < 45 ? [d, -d] : [d]) {
      const a = areaAt(deg);
      if (a < best * (1 - 1e-9)) { best = a; turn = deg; }
    }
  }
  return best < square * (1 - LEVEL.clearTurn) ? turn : 0;
}

/** [ux, uy], the fins' run direction under the level sheet `cells` ({i, j, z} on a
 *  `cell` mm grid). `support` = { topo, rot, offset }. */
export function acrossBridge(cells, cell, support) {
  const turn = sheetTurn(cells) * Math.PI / 180, C = Math.cos(turn), S = Math.sin(turn), h = cell / 2;
  const patch = [], pts = [];
  for (const m of cells) {
    const x = m.i * cell, y = m.j * cell;
    // the cell, in the sheet's frame
    const q = [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]]
      .map(([a, b]) => [a * C + b * S, b * C - a * S, m.z]);
    for (const k of [0, 1, 2, 0, 2, 3]) patch.push(...q[k]);
    pts.push(...q);
  }
  const [ux, uy] = flatRunAxis(pts, patch, PROP.stationStep, { ...support, turn });
  return [ux * C - uy * S, ux * S + uy * C];
}
