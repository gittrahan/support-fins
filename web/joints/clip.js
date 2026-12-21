/**
 * The locking clip and its slot, as numbers and flat outlines. No 3D library, no
 * DOM: everything here runs and tests in a millisecond.
 *
 * One clip goes halfway into each half of a cut part. A stiff core runs its whole
 * length. At each end two springy arms hang off the TIP and point back at the cut,
 * like the barbs of a fish hook, and the hook on each arm's free end snaps behind a
 * step in the slot. The clip is the same end for end and face for face, so there is
 * no wrong way to put it in.
 *
 * WHY THE ARMS POINT BACK. A pull lands on the outside of the hook, off to one side of
 * the arm. On an arm rooted at the tip that swings the hook OUT, further behind the
 * step. Version 1 rooted them at the cut, where the same pull swings the hook IN: it
 * clicked, then came out by hand (first print, 2026-12-20). prototype/joints/pull.py
 * shows both. Do not turn them round to save depth.
 *
 * AXES. u runs across the clip (the way the arms bend), v along it (the way it is
 * pushed in), and the cut is at v = 0. The third axis is the clip's thickness. It
 * prints flat, thickness up, so the arms bend along the layers, not across them.
 *
 * THE SLOT NEVER DEPENDS ON THE FIT. The slot is printed in the big part; the clip
 * is a two-minute reprint. So a tighter or looser `fit` changes the clip alone.
 */

/** The numbers someone chose. Everything else is derived from them in clipSpec. */
export const CLIP = {
  width: 8,          // across both arms, hooks not counted
  thick: 4,
  arm: 1.2,          // arm thickness: three 0.4 mm lines
  gap: 0.17,         // air on every side in the slot (measured on the Luxo ball)
  lip: 2,            // plastic between the cut and the step: what the hooks pull on.
                     // Whole layers, so the slicer does not move the step
  slack: 0.2,        // room between the step and the hook. Pushing the second half on
                     // drives the clip `gap` deeper into the first, and it still has
                     // to click, so slack > gap. The closed seam can open 2 * slack
  grip: 0.7,         // how far a hook reaches behind the step. Deep enough to catch
                     // on both sides in a slot printed 0.1 mm oversize (pull.py)
  maxStrain: 0.03,   // most an arm may stretch going in, with the clip shoved hard to one
                     // side. A start for PLA: the test blocks decide it, not this file
  slit: 0.5,         // air between an arm's free end and the middle of the clip
  root: 1.5,         // solid tip the arms hang from
  land: 0.8,         // flat top of the hook: two 0.4 mm lines
  rampDeg: 35,       // the hook's slope on the way in
  tip: 0.3,          // taper at the end, so it finds the slot (tools/MODELING.md)
  bedChamfer: 0.3,   // off the clip's long edges: a squashed first layer still fits
  mouth: 0.4,        // the same for the slot's opening, which sits on the bed
  mouthFace: 0.5,    // and on its flat faces; must differ from mouth (solids.js, slotSolid)
  wall: 1,           // least plastic around a slot (tools/MODELING.md)
};

const MIN_CORE = 2;       // mm; thinner than this the core no longer lines anything up
const SLOT_ARC = 8;       // segments in the round end of an arm's relief slot
const upTenth = (x) => Math.ceil(x * 10 - 1e-9) / 10;

/**
 * Work out a clip from the chosen numbers, or refuse and say which one to change.
 * @param over any of CLIP's numbers, plus `fit`: mm added to every side of the CLIP
 *   (+ tighter, - looser); the slot stays as it was
 */
export function clipSpec({ fit = 0, ...over } = {}) {
  const c = { ...CLIP, ...over };
  const hook = c.grip + c.gap;                 // how far the hook stands off the arm
  // Pushed hard to one side, one arm has to bend by its whole hook, not just the grip.
  const bend = hook;
  // Going in, the arm tilts and rides on the far edge of its hook's flat top. So that is
  // where the load sits: `reach` from the root. A springy arm stretches
  // 1.5 * thickness * bend / reach^2: solve for it.
  const reach = upTenth(Math.sqrt(1.5 * c.arm * bend / c.maxStrain));
  const armLen = reach + c.land;
  const ramp = hook / Math.tan(c.rampDeg * Math.PI / 180);
  // Past the load the arm carries on in a straight line, so its free end moves further.
  const relief = upTenth(bend * (1 + 1.5 * c.land / reach) + 0.1);     // room for that beside the core
  const core = c.width - 2 * (c.arm + relief);
  if (core < MIN_CORE) {
    throw new RangeError(`clip: width ${c.width} leaves a ${core.toFixed(2)} mm core (needs ${MIN_CORE}); raise width, or lower arm or grip`);
  }
  if (Math.abs(fit) >= c.gap) {
    throw new RangeError(`clip: fit ${fit} uses up the whole ${c.gap} mm gap; keep it smaller`);
  }
  if (c.slack < c.gap) {
    throw new RangeError(`clip: slack ${c.slack} is less than the ${c.gap} mm gap, so the second half may not click; raise slack`);
  }
  const hookAt = c.lip + c.slack;              // v of the hook's square back, the arm's free end
  if (hookAt - c.slit < 1) {
    throw new RangeError(`clip: lip ${c.lip} leaves under 1 mm of solid middle; raise lip, or lower slit`);
  }
  const rootAt = hookAt + armLen;              // v where the arm joins the tip
  return { ...c, fit, hook, bend, reach, armLen, ramp, relief, core, hookAt, rootAt, half: rootAt + c.root };
}

/**
 * The clip's outline, counterclockwise, as { u, v, inner } points. `inner` marks an
 * edge (from that point to the next) inside a relief slot: those mate with nothing,
 * so neither the fit nor the bed chamfer moves them.
 */
export function clipOutline(s) {
  const arm = s.width / 2, armIn = arm - s.arm, core = s.core / 2;
  const r = s.relief / 2, mid = (armIn + core) / 2, end = s.half;
  const at = (u, v, inner = false) => ({ u, v, inner });
  // the right side of the top end: the middle, up the core, round into the arm, down
  // to its free end, and back up over the hook to the tip
  const quarter = [
    at(arm, s.hookAt - s.slit),
    at(core, s.hookAt - s.slit, true),
  ];
  // the relief slot's round end: a sharp one is where an arm would crack first
  for (let k = 0; k <= SLOT_ARC; k++) {
    const a = Math.PI - Math.PI * k / SLOT_ARC;
    quarter.push(at(mid + r * Math.cos(a), s.rootAt - r + r * Math.sin(a), true));
  }
  quarter.push(
    at(armIn, s.hookAt),
    at(arm + s.hook, s.hookAt),
    at(arm + s.hook, s.hookAt + s.land),
    at(arm, s.hookAt + s.land + s.ramp),
    at(arm, end - s.tip),
    at(arm - s.tip, end),
  );
  // An edge's flag sits on its first point, so walking a mirrored copy backwards
  // takes each flag from the point that used to come before.
  const mirror = (pts, fu, fv) => pts.map((p, i) =>
    at(p.u * fu, p.v * fv, i ? pts[i - 1].inner : false)).reverse();
  const top = [...quarter, ...mirror(quarter, -1, 1)];
  return [...top, ...top.map((p) => at(-p.u, -p.v, p.inner))];
}

/**
 * Half a slot's outline: the throat, with a notch either side for the hooks. The notch
 * closes at 45 degrees, so it prints without support when the cut face is on the bed.
 * It starts `over` below the cut so the cut face is never flush with the cutter's end.
 */
export function slotOutline(s, over = 1) {
  const throat = s.width / 2 + s.gap, room = throat + s.hook, end = s.half + s.gap;
  // the hook's own slope, driven `gap` deeper, still clears the one that closes the notch
  const shut = s.hookAt + s.land + s.gap + Math.max(0.1, s.ramp - s.hook) + 0.05;
  const right = [[throat, -over], [throat, s.lip], [room, s.lip], [room, shut], [throat, shut + s.hook], [throat, end]];
  const left = right.map(([u, v]) => [-u, v]).reverse();
  return [...right, ...left].map(([u, v]) => ({ u, v, inner: false }));
}

/**
 * The solid block one slot needs in each half: { u, thick, depth }. The wall is
 * measured from the slot's widest point, its flared mouth included.
 */
export function slotRoom(s) {
  return {
    u: s.width + 2 * (s.gap + Math.max(s.hook, s.mouth) + s.wall),
    thick: s.thick + 2 * (s.gap + s.mouthFace + s.wall),
    depth: s.half + s.gap + s.wall,
  };
}

/**
 * Move an outline's mating edges inward by d (outward when negative), corners kept
 * sharp and the point count unchanged, so the result pairs point for point.
 */
export function insetOutline(pts, d) {
  const n = pts.length;
  const line = (i) => {
    const a = pts[i], b = pts[(i + 1) % n];
    const len = Math.hypot(b.u - a.u, b.v - a.v);
    const nu = -(b.v - a.v) / len, nv = (b.u - a.u) / len;     // left of the walk: inward
    return { nu, nv, c: nu * a.u + nv * a.v + (a.inner ? 0 : d) };
  };
  return pts.map((p, i) => {
    const e = line((i + n - 1) % n), f = line(i);
    const det = e.nu * f.nv - e.nv * f.nu;
    if (Math.abs(det) < 1e-9) return { ...p, u: p.u + f.nu * (p.inner ? 0 : d), v: p.v + f.nv * (p.inner ? 0 : d) };
    return { ...p, u: (e.c * f.nv - f.c * e.nv) / det, v: (e.nu * f.c - f.nu * e.c) / det };
  });
}

/**
 * Rough numbers from beam formulas, for the build log and the test prints. They are
 * estimates to check against a scale: never show them to a user as a promise.
 * @param mpa   stress the plastic takes along its layers; E its stiffness (MPa)
 * They only cover the plastic. Whether the hooks stay hooked is geometry, and a formula
 * that skipped it called version 1 a 6 kg clip: check that with pull.py.
 * @returns { strain, pushN, holdN } one clip: arm stretch going in, force to push
 *   one end in, and the pull at which its two arms reach `mpa`
 */
export function clipEstimates(s, { mpa = 40, E = 3000, friction = 0.35 } = {}) {
  const strain = 1.5 * s.arm * s.bend / s.reach ** 2;
  const side = E * s.thick * s.arm ** 3 * s.grip / (4 * s.reach ** 3);
  const t = Math.tan(s.rampDeg * Math.PI / 180);
  const pushN = 2 * side * (friction + t) / (1 - friction * t);
  // The step pulls on the hook, off to one side of the arm, so it bends it as well.
  // By then the hook has swung out across the gap and bears over its whole reach.
  const off = s.arm / 2 + s.hook / 2;
  const holdN = 2 * mpa / (6 * off / (s.thick * s.arm ** 2) + 1 / (s.thick * s.arm));
  return { strain, pushN, holdN };
}
