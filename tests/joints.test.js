// The locking clip and its slot (web/joints.js). A closed mesh is not a working
// joint, so most of these move the clip: bent arms slide in without touching
// anything, straight ones are stopped by the step, and an assembled clip has its gap
// on every side. The rest pin what a user pays for when it changes: arms that stretch
// no further than the limit, and a slot that stays put when the fit changes.

import { WEB, assert, assertClose, isOriented } from './_util.js';

const J = await import(`${WEB}joints.js`);
const spec = J.clipSpec();

/** A block above the cut with the slot cut out of it. */
function half(w, own, s, wide = 20, deep = 20) {
  const b = own(own(w.Manifold.cube([wide, wide, deep])).translate([-wide / 2, -wide / 2, 0]));
  return own(b.subtract(J.slotSolid(w, own, s)));
}
/** Edges a slicer would call broken: not walked exactly once each way, at the file's
 *  own precision. isClosed passes an edge four faces share; PrusaSlicer does not. */
function badEdges(tris) {
  const at = (p) => p.map(Math.fround).join(), edges = new Map();
  for (let i = 0; i < tris.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const k = `${at(tris[i + e])}|${at(tris[i + (e + 1) % 3])}`;
      edges.set(k, (edges.get(k) ?? 0) + 1);
    }
  }
  return [...edges].filter(([k, n]) => n !== 1 || edges.get(k.split('|').reverse().join('|')) !== 1).map(([k]) => k);
}
const overlap = (own, a, b) => own(a.intersect(b)).volume();

/** The clip's outline with its top arms bent in by `d` where the hook rides, as a loaded cantilever. */
function bent(s, d) {
  const pts = [];
  const out = J.clipOutline(s);
  out.forEach((p, i) => {                       // long edges need points to bend at
    const q = out[(i + 1) % out.length];
    const n = Math.max(1, Math.ceil(Math.hypot(q.u - p.u, q.v - p.v) / 0.25));
    for (let k = 0; k < n; k++) pts.push({ ...p, u: p.u + (q.u - p.u) * k / n, v: p.v + (q.v - p.v) * k / n });
  });
  const armIn = s.width / 2 - s.arm;
  return pts.map((p) => {                       // loaded `reach` from the root, straight beyond
    if (p.v < s.hookAt - 1e-9 || p.v >= s.rootAt || Math.abs(p.u) < armIn - 1e-9) return p;
    const x = (s.rootAt - p.v) / s.reach;
    return { ...p, u: p.u - Math.sign(p.u) * d * (x < 1 ? (3 * x * x - x ** 3) / 2 : 1 + 1.5 * (x - 1)) };
  });
}

// --- the numbers -------------------------------------------------------------

Deno.test('clip: the arms are long enough to stay under the stretch limit', () => {
  for (const over of [{}, { arm: 1.6, width: 12 }, { grip: 0.3 }, { maxStrain: 0.015, width: 9 }]) {
    const s = J.clipSpec(over);
    const { strain } = J.clipEstimates(s);
    assert(strain <= s.maxStrain, `${JSON.stringify(over)}: ${strain}`);
    assert(strain > s.maxStrain * 0.9, `${JSON.stringify(over)}: arms longer than they need to be (${strain})`);
  }
});

Deno.test('clip: numbers that cannot make a working clip are refused, by name', () => {
  for (const [over, word] of [[{ width: 6 }, 'width'], [{ fit: 0.17 }, 'fit'], [{ fit: -0.2 }, 'fit'], [{ slack: 0.1 }, 'slack'], [{ lip: 1 }, 'lip']]) {
    let said = '';
    try { J.clipSpec(over); } catch (e) { said = e.message; }
    assert(said.includes(word), `${JSON.stringify(over)} said "${said}"`);
  }
});

Deno.test('clip: the same either way round, so it cannot go in wrong', () => {
  const pts = J.clipOutline(spec);
  const has = new Set(pts.map((p) => `${p.u.toFixed(6)},${p.v.toFixed(6)}`));
  for (const p of pts) {
    for (const [u, v] of [[-p.u, p.v], [p.u, -p.v]]) {
      assert(has.has(`${u.toFixed(6)},${v.toFixed(6)}`), `no mirror of ${p.u}, ${p.v}`);
    }
  }
});

Deno.test('clip: the chamfer and the fit move the outside, never the relief slots', () => {
  const pts = J.clipOutline(spec), small = J.insetOutline(pts, 0.3);
  assert(small.length === pts.length, 'point count changed');
  const reach = (list) => Math.max(...list.map((p) => p.u));
  assertClose(reach(pts) - reach(small), 0.3, 1e-9, 'hook');
  const root = (list) => Math.max(...list.filter((p) => p.inner).map((p) => p.v));
  assertClose(root(pts), root(small), 1e-9, 'relief slot root');
});

// --- the solids --------------------------------------------------------------

Deno.test('clip and slot: closed solids, one body each, wound outward', () => J.withSolids((w, own) => {
  for (const [name, m] of [['clip', J.clipSolid(w, own, spec)], ['slot', J.slotSolid(w, own, spec)], ['half', half(w, own, spec)]]) {
    const tris = J.trianglesOf(m);
    assert(isOriented(tris), `${name} is not a closed, outward mesh`);
    const bad = badEdges(tris);
    assert(!bad.length, `${name}: ${bad.length} edges a slicer would refuse, the first at ${bad[0]}`);
    assert(m.decompose().map(own).length === 1, `${name} is in pieces`);
  }
}));

Deno.test('clip: lies flat to print, its first layer pulled in from the edge', () => J.withSolids((w, own) => {
  const c = J.clipForPrint(own, J.clipSolid(w, own, spec));
  const box = c.boundingBox();
  assertClose(box.min[2], 0, 1e-6, 'on the bed');
  assertClose(box.max[2], spec.thick, 1e-6, 'flat');
  const wide = (z) => { const b = own(c.slice(z)).bounds(); return b.max[0] - b.min[0]; };
  assertClose(wide(spec.thick / 2) - wide(0.001), 2 * spec.bedChamfer, 0.01, 'chamfer');
}));

Deno.test('fit: changes the clip and leaves the slot exactly as it was', () => J.withSolids((w, own) => {
  const at = (fit) => J.clipSpec({ fit });
  const soup = (s) => JSON.stringify(J.trianglesOf(J.slotSolid(w, own, s)));
  assert(soup(at(0.05)) === soup(spec) && soup(at(-0.05)) === soup(spec), 'the slot moved');
  const size = (s) => J.clipSolid(w, own, s).boundingBox().max;
  size(at(0.05)).forEach((v, k) => assertClose(v - size(spec)[k], 0.05, 1e-6, `side ${'xyz'[k]}`));
}));

Deno.test('slot: leaves its walls standing in a block of slotRoom', () => J.withSolids((w, own) => {
  const r = J.slotRoom(spec);                   // the flared mouth counts: it is the thinnest spot
  const above = own(J.slotSolid(w, own, spec).trimByPlane([0, 0, 1], 0)).boundingBox();
  assertClose(r.u / 2 - above.max[0], spec.wall, 1e-6, 'side');
  assertClose(r.thick / 2 - above.max[1], spec.wall, 1e-6, 'face');
  assertClose(r.depth - above.max[2], spec.wall, 1e-6, 'end');
}));

// --- the mechanism -----------------------------------------------------------

Deno.test('assembled: the clip touches nothing and has its gap all round, in both halves', () => J.withSolids((w, own) => {
  const clip = J.clipSolid(w, own, spec), up = half(w, own, spec);
  for (const h of [up, own(up.rotate([180, 0, 0]))]) {
    assert(overlap(own, clip, h) === 0, 'clip and part overlap');
    assertClose(clip.minGap(h, 2), spec.gap, 0.002, 'gap');
  }
}));

Deno.test('second half: still clicks with the clip pushed all the way into the first', () => J.withSolids((w, own) => {
  // Pushing the second half on drives the clip to the end of its first slot.
  const clip = J.clipSolid(w, own, spec), h = half(w, own, spec);
  const driven = own(clip.translate([0, 0, -spec.gap]));
  assert(overlap(own, driven, h) === 0, 'the clip does not fit where it gets pushed');
  // how much further the hooks could still be off before they rest on the step
  const nudged = own(driven.translate([0, 0, -0.02]));
  assert(overlap(own, nudged, h) === 0, 'the hooks clear the step by less than 0.02 mm');
}));

Deno.test('locked: pulling a half off runs both hooks into the step', () => J.withSolids((w, own) => {
  const clip = J.clipSolid(w, own, spec), h = half(w, own, spec);
  const free = spec.slack;
  assert(overlap(own, clip, own(h.translate([0, 0, free - 0.01]))) === 0, 'stopped early');
  const caught = own(clip.intersect(own(h.translate([0, 0, free + 0.1]))));
  assert(caught.decompose().map(own).length === 2, 'both hooks should catch');
  // two hooks, each `grip` deep, across the clip's thickness (less its chamfers)
  const area = caught.volume() / 0.1, full = 2 * spec.grip * spec.thick;
  assert(area > full * 0.85 && area <= full + 1e-6, `catches ${area.toFixed(2)} of ${full} mm2`);
}));

Deno.test('locked: the arms point back at the cut, so a pull swings the hooks out', () => {
  // Version 1 had them the other way round. Every other test here passed, it clicked,
  // and it came out by hand. The pull lands on the hook's back, outside the arm's middle.
  // It swings the hook away from the core only if the arm's root is past the hook.
  const pts = J.clipOutline(spec).filter((p) => p.v > 0);
  const back = Math.min(...pts.filter((p) => p.u > spec.width / 2 + 1e-6).map((p) => p.v));
  const root = Math.max(...pts.filter((p) => p.inner).map((p) => p.v));
  assertClose(back, spec.hookAt, 1e-9, 'the hook\'s square back');
  assert(root > back + spec.reach / 2, 'a pull swings the hooks in, off the step');
});

Deno.test('going in: bent arms clear the slot at every step, and their own core', () => J.withSolids((w, own) => {
  const outline = bent(spec, spec.bend);
  const clip = J.clipSolid(w, own, spec, outline), h = half(w, own, spec);
  for (let d = 0; d <= spec.half + 1; d += 0.2) {
    const v = overlap(own, clip, own(h.translate([0, 0, d])));
    assert(v < 1e-6, `rubs ${v.toFixed(4)} mm3 with ${d.toFixed(1)} mm to go`);
  }
  const armIn = outline.filter((p) => p.v >= spec.hookAt - 1e-9 && p.v < spec.rootAt - spec.relief && p.u > spec.core / 2 + 1e-6).map((p) => p.u);
  const room = Math.min(...armIn) - spec.core / 2;
  assert(room > 0.05, `arm ends ${room.toFixed(3)} mm from the core`);
}));

Deno.test('going in: straight arms do not fit, so the click is real', () => J.withSolids((w, own) => {
  const clip = J.clipSolid(w, own, spec), h = half(w, own, spec);
  assert(overlap(own, clip, own(h.translate([0, 0, spec.lip / 2]))) > 0.5, 'slid in without bending');
}));
