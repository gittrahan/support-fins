// Leave bare (local issue 084, GitHub #531): an overhang the user marked prints
// unsupported -- Auto and Full place nothing under it, the rest still builds, and
// the readout's numbers leave it out of what is "still bare".
import { assert, assertEquals } from 'jsr:@std/assert';
import { buildTopology, analyze, IDENTITY3 } from '../web/overhangs.js';
import { buildFins } from '../web/fins.js';
import { classify, BARE, MUST } from '../web/fins/coverage.js';
import { bareMask, nearestFace, maskArea } from '../web/fins/leavebare.js';
import { ledgeFixture } from './_ledge.js';

const topology = (pos) => buildTopology({ getAttribute: () => ({ array: pos }) });

// Two ledges side by side, the second 40 mm along X: each a roof at z 20 over
// x -3..8 (+40 for the second) and a short step under it at z 5.
function twoLedges() {
  const a = ledgeFixture(), b = ledgeFixture().map((v, i) => (i % 3 === 0 ? v + 40 : v));
  const pos = new Float64Array(a.length + b.length);
  pos.set(a); pos.set(b, a.length);
  return pos;
}
const ROOF_B = [42, 0, 20];        // a point on the second ledge's roof
// (fin lines are seated: the part's own x plus the analysis offset)
const under = (lo, hi) => (res) => (p) => p[0] - res.offset.x > lo && p[0] - res.offset.x < hi && p[2] > 15;
const underRoofA = under(-3.5, 8.5), underRoofB = under(36.5, 48.5);
const tops = (built) => built.fins.filter((f) => f.kind !== 'sway').flatMap((f) => f.line ?? []);

Deno.test('leave bare: a mark names the whole overhang it sits on, in this pose', () => {
  const topo = topology(twoLedges());
  const res = analyze(topo, 45, IDENTITY3);
  const mask = bareMask(topo, res, [ROOF_B]);
  assert(mask, 'the roof is overhang: the mark names it');
  const area = maskArea(topo, mask);
  assert(Math.abs(area - 11 * 50) < 1, `the whole 11 x 50 roof, got ${area}`);
  // the other roof, and the step under each, are untouched
  for (let f = 0; f < topo.nFaces; f++) if (mask[f]) assert(topo.pos[f * 9] > 30, 'only the second part');
  // a mark on a face that isn't overhang this way up marks nothing
  assertEquals(bareMask(topo, res, [[42, 0, 23]]), null, 'the top face');
  assertEquals(bareMask(topo, res, []), null);
  assertEquals(bareMask(topo, res, undefined), null);
});

Deno.test('leave bare: a mark holds when the faces are renumbered (a counterbore re-cut)', () => {
  const pos = twoLedges(), n = pos.length / 9;
  // reverse the triangle order: every face index changes, the part does not
  const rev = new Float64Array(pos.length);
  for (let f = 0; f < n; f++) rev.set(pos.subarray(f * 9, f * 9 + 9), (n - 1 - f) * 9);
  const a = topology(pos), b = topology(rev);
  const ma = bareMask(a, analyze(a, 45, IDENTITY3), [ROOF_B]).slice();
  const mb = bareMask(b, analyze(b, 45, IDENTITY3), [ROOF_B]);
  assertEquals(maskArea(a, ma), maskArea(b, mb));
  for (let f = 0; f < n; f++) assertEquals(mb[n - 1 - f], ma[f]);
  assertEquals(nearestFace(b, ROOF_B), n - 1 - nearestFace(a, ROOF_B));
});

Deno.test('leave bare: Auto and Full place nothing under the marked roof, and still hold the other', () => {
  const topo = topology(twoLedges());
  const res = analyze(topo, 45, IDENTITY3);
  const over = res.over.slice(), regions = res.regions;
  for (const mode of ['auto', 'full']) {
    const plain = buildFins(topo, res, IDENTITY3, { mode, bedPad: true });
    assert(tops(plain).some(underRoofB(res)), `${mode}: unmarked, the roof gets walls`);
    assertEquals(plain.leftBare, null);
    const marked = buildFins(topo, res, IDENTITY3, { mode, bedPad: true, leaveBare: [ROOF_B] });
    assert(!tops(marked).some(underRoofB(res)), `${mode}: a wall top under the marked roof`);
    assert(tops(marked).some(underRoofA(res)), `${mode}: the other roof lost its walls`);
    assertEquals(marked.leftBare.regions, 1);
    assert(Math.abs(marked.leftBare.area - 550) < 1);
    assertEquals(marked.smallHoleRegions, 0, 'a mark is not a small hole');
    assert(!marked.smallHoleMask.some(Boolean), 'nor painted as one');
    // what is still bare leaves the marked roof out: the user chose it
    assert(marked.bare.total < plain.bare.total - 500, `${mode}: ${marked.bare.total} vs ${plain.bare.total}`);
    assertEquals(res.over, over, "the caller's analysis is untouched");
    assert(res.regions === regions);
  }
});

Deno.test('leave bare: every overhang marked builds nothing and is not a failure', () => {
  const topo = topology(ledgeFixture());
  const res = analyze(topo, 45, IDENTITY3);
  const marks = res.regions.map((r) => {
    const o = r.faces[0] * 9, p = topo.pos;
    return [0, 1, 2].map((k) => (p[o + k] + p[o + 3 + k] + p[o + 6 + k]) / 3);
  });
  const built = buildFins(topo, res, IDENTITY3, { mode: 'auto', bedPad: true, leaveBare: marks });
  assertEquals(built.leftBare.regions, res.regions.length);
  assert(tops(buildFins(topo, res, IDENTITY3, { mode: 'auto', bedPad: true })).length, 'unmarked, it gets walls');
  assertEquals(tops(built).length, 0);
  assertEquals(built.unserved, 0);
});

Deno.test('leave bare: classify gives marked faces BARE; Draw ignores marks', () => {
  const topo = topology(twoLedges());
  const res = analyze(topo, 45, IDENTITY3);
  const leaveBare = bareMask(topo, res, [ROOF_B]);
  const cls = classify(topo, { ...res, leaveBare }, IDENTITY3);
  for (let f = 0; f < topo.nFaces; f++) {
    if (leaveBare[f]) assertEquals(cls[f], BARE);
    else if (res.over[f] && topo.pos[f * 9 + 2] > 15) assertEquals(cls[f], MUST);
  }
  const drawn = buildFins(topo, res, IDENTITY3, { mode: 'draw', bedPad: true, leaveBare: [ROOF_B] });
  assertEquals(drawn.leftBare, null);
});

Deno.test('leave bare: the support diagnostics leave the marked roof out of the red', async () => {
  const { inspectFins } = await import('../web/fins.js');
  const { nominalContext } = await import('../web/fins/printability.js');
  const topo = topology(twoLedges());
  const res = analyze(topo, 45, IDENTITY3);
  const opts = { mode: 'auto', bedPad: true, diagnostics: nominalContext(0.2, 0.4, 0.2) };
  const plain = inspectFins(topo, res, IDENTITY3, buildFins(topo, res, IDENTITY3, opts), opts).coverage;
  const marked = { ...opts, leaveBare: [ROOF_B] };
  const cov = inspectFins(topo, res, IDENTITY3, buildFins(topo, res, IDENTITY3, marked), marked).coverage;
  assert(cov.total < plain.total - 500, `${cov.total} vs ${plain.total}`);
  assert(cov.area <= plain.area, 'the marked roof counted as unserved');
});
