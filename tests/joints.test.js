// The locking clip and its slot (web/joints.js). A closed mesh is not a working
// joint, so most of these move the clip: bent arms slide in without touching
// anything, straight ones are stopped by the step, and once home the hooks, collar, rails
// and ridge leave it nowhere to rattle. The rest pin what a user pays for when it changes:
// arms that stretch no further than the limit, and a slot that stays put when the fit changes.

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

/** The clip's outline with its arms bent in by `d` where the hook rides, as a loaded cantilever. */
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
    const v = Math.abs(p.v);
    if (v < s.hookAt - 1e-9 || v >= s.rootAt || Math.abs(p.u) < armIn - 1e-9) return p;
    const x = (s.rootAt - v) / s.reach;
    return { ...p, u: p.u - Math.sign(p.u) * d * (x < 1 ? (3 * x * x - x ** 3) / 2 : 1 + 1.5 * (x - 1)) };
  });
}

// --- the numbers -------------------------------------------------------------

Deno.test('clip: the arms are long enough to stay under the stretch limit', () => {
  for (const over of [{}, { arm: 1.6, width: 12 }, { grip: 0.9 }, { maxStrain: 0.015, width: 9 }]) {
    const s = J.clipSpec(over);
    const { strain } = J.clipEstimates(s);
    assert(strain <= s.maxStrain, `${JSON.stringify(over)}: ${strain}`);
    assert(strain > s.maxStrain * 0.9, `${JSON.stringify(over)}: arms longer than they need to be (${strain})`);
  }
});

Deno.test('clip: numbers that cannot make a working clip are refused, by name', () => {
  for (const [over, word] of [[{ width: 6 }, 'width'], [{ fit: 0.17 }, 'fit'], [{ fit: -0.2 }, 'fit'], [{ press: 0.4 }, 'press'], [{ ridge: 0.3 }, 'ridge'], [{ lip: 2 }, 'lip']]) {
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
  assertClose(box.max[2], spec.thick + spec.ridge, 1e-6, 'flat, its ridge on top');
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

/** The clip without the parts that squash, its arms where they rest against the step. */
const resting = (w, own, s, d = s.press + 0.02) => J.clipBody(w, own, s, bent(s, d));

Deno.test('assembled: only the parts meant to squash touch, in both halves', () => J.withSolids((w, own) => {
  const body = resting(w, own, spec), up = half(w, own, spec);
  for (const h of [up, own(up.rotate([180, 0, 0]))]) assert(overlap(own, body, h) === 0, 'clip and part overlap');
}));

Deno.test('no play lengthwise: the hooks rest on the step before the arms are straight', () => J.withSolids((w, own) => {
  const h = half(w, own, spec);
  const caught = own(resting(w, own, spec, spec.press - 0.05).intersect(h));
  assert(caught.decompose().map(own).length === 2, 'a hook stops short of its step');
}));

Deno.test('collar: stops the clip `seat` past home, and the second half still clicks', () => J.withSolids((w, own) => {
  // Pushing the second half on drives the clip deeper into the first until the collar
  // lands, so its other end sits that much short. The hook's point has to be past by then.
  const body = resting(w, own, spec), h = half(w, own, spec);
  assert(overlap(own, own(body.translate([0, 0, spec.seat - 0.01])), h) === 0, 'stopped early');
  assert(overlap(own, own(body.translate([0, 0, spec.seat + 0.02])), h) > 0, 'the collar never lands');
  const spare = spec.hookTip - spec.seat - spec.lip;
  assert(spare > 0.15, `the hook's point clears the step by ${spare.toFixed(3)} mm; a nozzle rounds off 0.1`);
}));

Deno.test('no play sideways or through: rails and ridge squash, a little, near the cut', () => J.withSolids((w, own) => {
  const h = half(w, own, spec), body = resting(w, own, spec), clip = J.clipSolid(w, own, spec, bent(spec, spec.press + 0.02));
  const caught = own(clip.intersect(h));
  const bits = caught.decompose().map(own).map((m) => m.boundingBox());
  assert(bits.length === 3, `${bits.length} places squash, not two rails and a ridge`);
  for (const b of bits) assert(b.min[2] >= spec.mouthFace - 1e-6 && b.max[2] <= spec.midAt, `squashes at ${b.min[2].toFixed(2)}..${b.max[2].toFixed(2)}`);
  assert(bits.some((b) => b.min[0] > 4) && bits.some((b) => b.max[0] < -4), 'no rail on one side');
  // a thumb has to do this: no more than a sliver of plastic, and only at the very end
  assert(caught.volume() < 0.25, `squashes ${caught.volume().toFixed(3)} mm3`);
  const early = own(J.clipSolid(w, own, spec, bent(spec, spec.bend)).intersect(own(h.translate([0, 0, spec.midAt]))));
  assert(early.volume() < 1e-6 && body.volume() > 0, 'the rails drag before the last push');
}));

Deno.test('locked: pulling a half off runs both hooks into the step', () => J.withSolids((w, own) => {
  const h = half(w, own, spec);
  const caught = own(J.clipBody(w, own, spec).intersect(own(h.translate([0, 0, 0.3]))));
  assert(caught.decompose().map(own).length === 2, 'both hooks should catch');
  const box = caught.boundingBox();
  assertClose(box.max[0] - spec.width / 2 - spec.gap, spec.grip, 1e-6, 'how far behind the step a hook reaches');
}));

Deno.test('locked: the arms point back at the cut, so a pull swings the hooks out', () => {
  // Version 1 had them the other way round. Every other test here passed, it clicked,
  // and it came out by hand. The pull lands on the hook's back, outside the arm's middle.
  // It swings the hook away from the core only if the arm's root is past the hook.
  const pts = J.clipOutline(spec).filter((p) => p.v > 0);
  const back = Math.min(...pts.filter((p) => p.v > spec.collar && p.u > spec.width / 2 - 1e-6 && !p.inner && p.v > spec.midAt + 1e-6).map((p) => p.v));
  const root = Math.max(...pts.filter((p) => p.inner).map((p) => p.v));
  assert(back > spec.hookAt - 1e-9 && back < spec.lip + spec.grip, `the hook's back is at ${back}`);
  assert(root > back + spec.reach / 2, 'a pull swings the hooks in, off the step');
});

Deno.test('going in: bent arms clear the slot at every step, and their own core', () => J.withSolids((w, own) => {
  const outline = bent(spec, spec.bend);
  const clip = J.clipBody(w, own, spec, outline), h = half(w, own, spec);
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
