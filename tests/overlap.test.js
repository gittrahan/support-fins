import { assert, block, buildTopology, analyze, fins, insidePart } from './_util.js';
import { IDENTITY3 } from '../web/overhangs.js';

// A part of several overlapping solids: parity over the whole mesh counts an even
// number inside two of them, read "outside", and Auto built fins buried in them.

const ZERO = { x: 0, y: 0, z: 0 };
const topoOf = (...shells) => {
  const pos = new Float32Array(shells.flatMap((s) => Array.from(s)));
  return buildTopology({ getAttribute: () => ({ array: pos }) });
};
const at = (topo, x, y, z) => insidePart(topo, IDENTITY3, ZERO, x, y, z);
/** The same shell wound the other way: its normals point in. */
const flip = (tris) => {
  const out = Float32Array.from(tris);
  for (let t = 0; t < out.length; t += 9) {
    for (let k = 0; k < 3; k++) {
      out[t + 3 + k] = tris[t + 6 + k];
      out[t + 6 + k] = tris[t + 3 + k];
    }
  }
  return out;
};

// [x0, x1, y0, y1, z0, z1]
const PLATE = [-30, 30, -30, 30, 0, 9.8];

/** Fin vertices strictly inside any of the solids, after an Auto build. */
function buried(boxes) {
  const topo = topoOf(...boxes.map((b) => block(...b)));
  const result = analyze(topo, 45, IDENTITY3);
  const built = fins.buildFins(topo, result, IDENTITY3, { mode: 'auto', bedPad: true });
  const o = result.offset, E = 0.01;
  const shift = [o.x, o.y, o.z];
  return built.triangles.filter((v) => boxes.some((b) =>
    [0, 1, 2].every((k) => v[k] - shift[k] > b[2 * k] + E && v[k] - shift[k] < b[2 * k + 1] - E))).length;
}

Deno.test('overlap: a box sunk into a bigger one, an overhang just above, no fin in either', () => {
  // the sunk box stops 0.2 above the plate and carries the arm that overhangs it
  const n = buried([PLATE, [-10, 10, -10, 10, 3.8, 10], [-5, 25, -6, 6, 10, 22]]);
  assert(n === 0, `${n} fin vertices inside the solids`);
});

Deno.test('overlap: a cut peg half -- body and peg sunk into a plate build no buried walls', () => {
  const n = buried([PLATE, [-15, 5, -10, 10, 3.8, 30], [0, 25, -6, 6, 10, 22]]);
  assert(n === 0, `${n} fin vertices inside the solids`);
});

const A = block(0, 10, 0, 10, 0, 10);
const B = block(5, 15, 2, 8, 2, 8);

Deno.test('overlap: a point two solids both hold is inside, however either is wound', () => {
  for (const [name, a, b] of [['as modelled', A, B], ['one inside out', A, flip(B)], ['both', flip(A), flip(B)]]) {
    const t = topoOf(a, b);
    assert(at(t, 7, 4.3, 5.1), `${name}: in both`);
    assert(at(t, 2, 4.3, 5.1), `${name}: in the first alone`);
    assert(at(t, 12, 4.3, 5.1), `${name}: in the second alone`);
    assert(!at(t, 12, 9, 5.1), `${name}: beside both`);
    assert(!at(t, -2, 4.3, 5.1), `${name}: in front of both`);
  }
});

Deno.test('overlap: a ray along shared diagonals still reads the overlap', () => {
  const t = topoOf(block(0, 10, -5, 5, -5, 5), block(5, 15, -5, 5, -5, 5));
  assert(at(t, 7, 0, 0), 'in both, through both end diagonals');
});

const OUTER = block(0, 20, 0, 20, 0, 20);
const VOID = block(5, 15, 5, 15, 5, 15);

Deno.test('overlap: a hollow part stays hollow, whichever way its cavity is wound', () => {
  for (const [name, o, v] of [['reversed cavity', OUTER, flip(VOID)], ['cavity wound outward', OUTER, VOID],
    ['whole part inside out', flip(OUTER), VOID]]) {
    const t = topoOf(o, v);
    assert(!at(t, 10, 10.3, 10.1), `${name}: the cavity is outside`);
    assert(at(t, 2, 10.3, 10.1), `${name}: the wall is inside`);
  }
});

Deno.test('overlap: a void that reaches the skin is still a void', () => {
  const t = topoOf(OUTER, flip(block(5, 20, 5, 15, 5, 15)));
  assert(!at(t, 10, 10.3, 10.1), 'the void');
  assert(at(t, 2, 10.3, 10.1), 'the wall');
});

Deno.test('overlap: a hollow part with a solid pushed into its wall', () => {
  const t = topoOf(OUTER, flip(VOID), block(-5, 3, 8, 12, 8, 12));
  assert(at(t, 1, 10.3, 10.1), 'in the wall and the solid');
  assert(!at(t, 10, 10.3, 10.1), 'the cavity');
});

Deno.test('overlap: a cavity two overlapping solids share is inside neither twice', () => {
  // two hollow boxes pushed together, their voids overlapping: void in both is outside
  const t = topoOf(OUTER, flip(VOID), block(2, 22, 0.5, 19.5, 0.5, 19.5), flip(block(7, 17, 5.5, 14.5, 5.5, 14.5)));
  assert(!at(t, 11, 10.3, 10.1), 'in both voids');
  assert(at(t, 3, 2.3, 10.1), 'in both walls');
});

// What the rule leaves as it was: shells it cannot call separate solids.
Deno.test('overlap: nested, coincident and open shells read as parity always did', () => {
  const nested = topoOf(OUTER, VOID);
  assert(!at(nested, 10, 10.3, 10.1), 'a solid wholly inside another reads as a cavity');
  assert(!at(topoOf(A, A), 2, 4.3, 5.1), 'two coincident shells cancel');
  // the outer box with its top missing: the void inside it must not turn solid
  const open = topoOf(OUTER.filter((_, i) => i < 18 || i >= 36), flip(VOID));
  assert(!at(open, 10, 10.3, 10.1), 'the cavity of an open shell');
});
