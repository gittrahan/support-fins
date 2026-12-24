// A slicer's painted support blocker leaves bare only what was painted
// (web/fins/blockers.js): Leave bare takes a whole overhang, so a dab on one must
// not be carried over.
import { WEB, assert, assertClose, analyze, buildTopology, fins } from './_util.js';

const { blockerMarks, BLOCKER } = await import(`${WEB}fins/blockers.js`);
const { bareMask, maskArea, validMarks } = await import(`${WEB}fins/leavebare.js`);
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** A 60 x 40 slab on a 10 mm post, its underside in 5 mm cells: one 2300 mm2 overhang. */
function table() {
  const t = [], q = (a, b, c, d) => t.push(a, b, c, a, c, d);
  const X = [...Array(13)].map((_, i) => i * 5 - 30), Y = [...Array(9)].map((_, i) => i * 5 - 20);
  for (let i = 0; i < 12; i++) for (let j = 0; j < 8; j++) {
    const z = i >= 5 && i < 7 && j >= 3 && j < 5 ? 0 : 20;
    q([X[i], Y[j], z], [X[i], Y[j + 1], z], [X[i + 1], Y[j + 1], z], [X[i + 1], Y[j], z]);
    q([X[i], Y[j], 24], [X[i + 1], Y[j], 24], [X[i + 1], Y[j + 1], 24], [X[i], Y[j + 1], 24]);
  }
  const side = (a, b, z0, z1) => q([...a, z0], [...b, z0], [...b, z1], [...a, z1]);
  for (let i = 0; i < 12; i++) { side([X[i], -20], [X[i + 1], -20], 20, 24); side([X[i + 1], 20], [X[i], 20], 20, 24); }
  for (let j = 0; j < 8; j++) { side([-30, Y[j + 1]], [-30, Y[j]], 20, 24); side([30, Y[j]], [30, Y[j + 1]], 20, 24); }
  for (let i = 5; i < 7; i++) { side([X[i], -5], [X[i + 1], -5], 0, 20); side([X[i + 1], 5], [X[i], 5], 0, 20); }
  for (let j = 3; j < 5; j++) { side([-5, Y[j + 1]], [-5, Y[j]], 0, 20); side([5, Y[j]], [5, Y[j + 1]], 0, 20); }
  const pos = new Float32Array(t.flat());
  return buildTopology({ getAttribute: () => ({ array: pos }) });
}
/** Painted all over: every overhang face (`share` of each). */
const paint = (topo, res, share = 1) => Float32Array.from(res.over, (o) => (o ? share : 0));

Deno.test('painted blocker on one triangle: not carried, nothing goes bare, and it is counted', () => {
  const topo = table(), res = analyze(topo, 45, I);
  const painted = new Float32Array(topo.nFaces);
  painted[res.over.indexOf(1)] = 1;
  const got = blockerMarks(topo, res, painted);
  assert(got.marks.length === 0 && got.skipped === 1, JSON.stringify(got));
  const opts = { mode: 'auto', bedPad: true };
  const b = fins.buildFins(topo, res, I, { ...opts, leaveBare: got.marks });
  assert(b.fins.length === fins.buildFins(topo, analyze(topo, 45, I), I, opts).fins.length && b.fins.length > 0, 'fins lost');
});

Deno.test('painted blocker over a whole overhang: carried as one mark that leaves it bare', () => {
  const topo = table(), res = analyze(topo, 45, I);
  const got = blockerMarks(topo, res, paint(topo, res));
  assert(got.marks.length === 1 && got.skipped === 0 && validMarks(got.marks), JSON.stringify(got));
  assertClose(maskArea(topo, bareMask(topo, res, got.marks)), 2300, 0.5, 'bare area');
});

Deno.test('painted blocker: faces only partly painted don’t count as painted', () => {
  const topo = table(), res = analyze(topo, 45, I);
  const got = blockerMarks(topo, res, paint(topo, res, 0.5));
  assert(got.marks.length === 0 && got.skipped === 1, JSON.stringify(got));
});

Deno.test('painted blocker: the mark holds through a turn on the plate, not through a tip', () => {
  const topo = table(), res = analyze(topo, 45, I);
  const { marks } = blockerMarks(topo, res, paint(topo, res));
  const spun = [0, 1, 0, -1, 0, 0, 0, 0, 1];
  assert(bareMask(topo, analyze(topo, 45, spun), marks), 'lost on a turn about Z');
  const c = Math.cos(0.3), s = Math.sin(0.3), tipped = [1, 0, 0, 0, c, s, 0, -s, c];
  assert(bareMask(topo, analyze(topo, 45, tipped), marks) === null, 'still bare tipped over');
});

Deno.test('painted blocker: the mark lets go when its overhang grows past what was painted', () => {
  const topo = table(), res = analyze(topo, 45, I);
  const { marks } = blockerMarks(topo, res, paint(topo, res));
  marks[0][6] = 1000;    // as if only 1000 mm2 had been this overhang when painted
  assert(bareMask(topo, res, marks) === null, 'a bigger overhang was left bare');
});

Deno.test('painted blockers past the limit: counted as over it, not as painted in part', () => {
  const t = [], q = (a, b, c, d) => t.push(a, b, c, a, c, d);
  for (let i = 0; i < BLOCKER.most + 6; i++) {          // separate 2 x 2 ceilings
    const x = i * 5;
    q([x, 0, 10], [x, 2, 10], [x + 2, 2, 10], [x + 2, 0, 10]);
  }
  q([0, 5, 0], [0, 7, 0], [2, 7, 0], [2, 5, 0]);        // something on the plate
  const pos = new Float32Array(t.flat());
  const topo = buildTopology({ getAttribute: () => ({ array: pos }) }), res = analyze(topo, 45, I);
  const got = blockerMarks(topo, res, paint(topo, res));
  assert(got.marks.length === BLOCKER.most && got.over === 6 && got.skipped === 0,
    `${got.marks.length} ${got.over} ${got.skipped}`);
});
