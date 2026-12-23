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

Deno.test('overlap: a point two solids both hold is inside', () => {
  const t = topoOf(A, B);
  assert(at(t, 7, 4.3, 5.1), 'in both');
  assert(at(t, 2, 4.3, 5.1), 'in the first alone');
  assert(at(t, 12, 4.3, 5.1), 'in the second alone');
  assert(!at(t, 12, 9, 5.1), 'beside both');
  assert(!at(t, -2, 4.3, 5.1), 'in front of both');
});

Deno.test('overlap: an inside-out shell is no solid, so its overlap reads as parity did', () => {
  for (const [name, a, b] of [['one inside out', A, flip(B)], ['both', flip(A), flip(B)]]) {
    const t = topoOf(a, b);
    assert(!at(t, 7, 4.3, 5.1), `${name}: in both`);
    assert(at(t, 2, 4.3, 5.1), `${name}: in the first alone`);
    assert(at(t, 12, 4.3, 5.1), `${name}: in the second alone`);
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

Deno.test('overlap: a void that reaches the skin is still a void, however it is wound', () => {
  const VOIDED = block(5, 20, 5, 15, 5, 15);
  for (const [name, v] of [['reversed', flip(VOIDED)], ['wound outward', VOIDED]]) {
    const t = topoOf(OUTER, v);
    assert(!at(t, 10, 10.3, 10.1), `${name}: the void`);
    assert(at(t, 2, 10.3, 10.1), `${name}: the wall`);
  }
});

// A void wound outward, 0.005 proud of the skin, is still on it. The third cube sets
// the grid to 1 mm cells, so the skin at y = 10 and the vertex at 9.995 sit in two.
Deno.test('overlap: a surface is found from the grid cell next to it', () => {
  const t = topoOf(block(0, 20, 10, 20, 0, 20), block(5, 15, 9.995, 15, 5, 15), block(40, 41, 0, 64, 0, 1));
  assert(!at(t, 10, 12.3, 10.1), 'the void');
});

Deno.test('overlap: a void poking through the skin is not a second solid', () => {
  for (const d of [0.02, 0.5]) {
    const t = topoOf(OUTER, flip(block(5, 20 + d, 5, 15, 5, 15)));
    assert(!at(t, 10, 10.3, 10.1), `proud by ${d}: the void`);
    assert(at(t, 2, 10.3, 10.1), `proud by ${d}: the wall`);
  }
});

Deno.test('overlap: a through-hole modelled as a negative shell stays open', () => {
  const t = topoOf(block(...PLATE), flip(block(-5, 5, -5, 5, -1, 11)));
  assert(!at(t, 1.3, 0.7, 5.1), 'in the hole');
  assert(at(t, 12, 0.7, 5.1), 'in the plate');
});

// A sphere's box holds this cube; the sphere holds only its near corner.
Deno.test('overlap: a solid inside another\'s bounds but poking out of it is a second solid', () => {
  const R = 10, N = 24, M = 16;
  const P = (i, j) => {
    const th = (Math.PI * j) / M, ph = (2 * Math.PI * (i % N)) / N;
    const s = j === 0 || j === M ? 0 : Math.sin(th);
    return [R * s * Math.cos(ph), R * s * Math.sin(ph), j === 0 ? R : j === M ? -R : R * Math.cos(th)];
  };
  const sphere = [];
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < M; j++) {
      if (j > 0) sphere.push(...P(i, j), ...P(i, j + 1), ...P(i + 1, j));
      if (j < M - 1) sphere.push(...P(i + 1, j), ...P(i, j + 1), ...P(i + 1, j + 1));
    }
  }
  const t = topoOf(sphere, block(5, 9.5, 5, 9.5, 5, 9.5));
  assert(at(t, 5.3, 5.4, 5.2), 'in both');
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
  // A with its +y side missing, pushed into B: an open shell takes no part (the third
  // cube makes a second closed shell, so the rule is in play at all)
  const open = topoOf(A.filter((_, i) => i < 54 || i >= 72), B, block(30, 32, 0, 2, 0, 2));
  assert(!at(open, 7, 4.3, 5.1), 'in an open shell and a solid');
});

Deno.test('overlap: two voids inside an outer shell with a hole stay voids', () => {
  const holed = OUTER.filter((_, i) => i < 8 * 9 || i >= 9 * 9);      // one +x triangle gone
  const t = topoOf(holed, flip(block(4, 12, 5, 15, 5, 15)), flip(block(8, 16, 5, 15, 5, 15)));
  assert(!at(t, 10, 11.3, 8.1), 'in both voids, the ray leaving through the hole');
});

Deno.test('overlap: a void across two solids takes no part in cancelling the other', () => {
  const t = topoOf(OUTER, block(4, 24, 1, 19, 1, 19), flip(block(6, 14, 5, 15, 5, 15)), flip(block(8, 30, 6, 14, 6, 14)));
  assert(!at(t, 10, 11.3, 9.1), 'in both voids');
});
