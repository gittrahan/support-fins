// The bed pad must read as a clean OVAL, not the boxy grid of rectangles it was
// before (Matthew's report). It also still has to conform -- dip under a tilted
// part's flank -- and stay watertight. These pin all three so a revert to the grid
// (or a broken mesh) fails loudly.

import { loadModel, analyze, fins, isClosed, isOriented, rotX, assert, block, buildTopology, WEB } from './_util.js';
const { buildPad, clusterContacts } = await import(`${WEB}fins/pad.js`);

// Build with a pad style set for this call only (PAD.style is module state).
function withStyle(style, fn) {
  const s0 = fins.PAD.style;
  fins.PAD.style = style;
  try { return fn(); } finally { fins.PAD.style = s0; }
}

// These first tests pin the 'sure' pad (the conforming radial oval).
function padOf(name, rot) {
  const topo = loadModel(name);
  const res = analyze(topo, 45, rot);
  const built = withStyle('sure', () => fins.buildFins(topo, res, rot, { mode: 'auto', bedPad: true, tines: true }));
  assert(built.padTriangles.length > 0, `expected a bed pad on ${name}`);
  return built;
}

// A cube on its edge (X45) touches the bed on ~nothing, so it gets a pad AND its
// flank hangs over the footprint -- the exact case that used to force the ugly grid.
const CUBE = padOf('cube', rotX(45));

Deno.test('pad: the footprint is a smooth oval, not axis-aligned rectangles', () => {
  // A grid of axis-aligned boxes puts (almost) every edge along one of two
  // perpendicular directions, so folded mod 90deg they pile into a single bin. The
  // radial oval mesh spreads its edges across all directions. Bin every pad edge's
  // XY heading mod 90deg and assert no single direction dominates.
  const tris = CUBE.padTriangles;
  const BINS = 18;                        // 5deg each over [0,90)
  const hist = new Array(BINS).fill(0);
  let total = 0;
  for (let i = 0; i < tris.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const p = tris[i + e], q = tris[i + (e + 1) % 3];
      const dx = q[0] - p[0], dy = q[1] - p[1];
      if (Math.hypot(dx, dy) < 1e-6) continue;   // a vertical (side-wall) edge: no XY heading
      let a = Math.atan2(dy, dx);                // [-pi, pi]
      a = ((a % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);  // fold to [0, pi/2)
      hist[Math.min(BINS - 1, Math.floor((a / (Math.PI / 2)) * BINS))]++;
      total++;
    }
  }
  const maxFrac = Math.max(...hist) / total;
  // Grid pads land ~1.0 here (one dominant direction); the oval mesh spreads well
  // under. 0.35 is a wide margin that still trips the moment boxes come back.
  assert(maxFrac < 0.35,
    `pad edges cluster on one direction (max bin ${(maxFrac * 100).toFixed(0)}%) -- looks boxy, not oval`);
});

Deno.test('pad: still conforms to the part (top dips under the flank, not a flat slab)', () => {
  let minTop = Infinity, maxTop = -Infinity;
  for (const v of CUBE.padTriangles) { if (v[2] < minTop) minTop = v[2]; if (v[2] > maxTop) maxTop = v[2]; }
  // A flat slab would have a single top height; a conforming pad ducks lower under
  // the part than it stands outboard.
  assert(maxTop - minTop > 0.1, `pad top is flat (${minTop.toFixed(2)}..${maxTop.toFixed(2)}) -- not conforming`);
});

Deno.test('pad: watertight, and flagged as the oval mesh', () => {
  assert(isClosed(CUBE.padTriangles), 'pad geometry is not closed');
  assert(CUBE.pad && CUBE.pad.oval === true, 'pad is not the oval mesh (pad.oval !== true)');
});

// PETG welds to a support far harder than PLA, so the PETG material profile makes
// the pad THINNER (padH 0.5->0.3) and turns the tack into a GAP (grab +0.05->-0.1):
// the pad stands below the part and snaps off instead of fusing. This pins that a
// negative grab still yields a valid, watertight, thinner-and-lower pad -- so the
// floor in `conform` (which keeps every column positive) can't be dropped and the
// gap path can't silently revert to a bite.
Deno.test('pad: a negative grab (PETG) gives a thinner GAP pad, still watertight', () => {
  const topo = loadModel('cube');
  const res = analyze(topo, 45, rotX(45));
  const build = () => withStyle('sure', () => fins.buildFins(topo, res, rotX(45), { mode: 'auto', bedPad: true, tines: true }));

  // Highest point of the pad = its outboard rim (open-bed columns rise to padH).
  // The flat bottom sits at z=0, so isClosed carries the "every column positive"
  // guarantee; the rim height is what thins with padH and drops with a gap grab.
  const maxTop = (b) => { let m = -Infinity; for (const v of b.padTriangles) if (v[2] > m) m = v[2]; return m; };

  const g0 = fins.PAD.grab, h0 = fins.FIN.padH;
  try {
    const pla = build();                    // today's PLA defaults (grab +0.05, padH 0.5)
    fins.PAD.grab = -0.10; fins.FIN.padH = 0.30;   // the PETG profile
    const petg = build();

    assert(isClosed(petg.padTriangles), 'PETG (gap) pad is not watertight');
    assert(maxTop(petg) <= 0.30 + 1e-6, `PETG pad is not thinner (rim ${maxTop(petg).toFixed(3)} > padH 0.30)`);
    assert(maxTop(petg) < maxTop(pla) - 1e-6,
      `PETG pad rim (${maxTop(petg).toFixed(3)}) is not below the PLA pad rim (${maxTop(pla).toFixed(3)}) -- the thinner gap pad didn't take`);
  } finally {
    fins.PAD.grab = g0; fins.FIN.padH = h0;   // leave defaults untouched for later tests
  }
});

// The LIGHT pad (PAD.style 'light', the default): brim-style. The default pad is 2-3 layers and
// merges with the part on the first layers -- a weld. The brim-style pad is ONE
// layer and stands brimGap off the part's first-layer outline (the cube's long
// side AND its vertical end faces), like a slicer brim. These pin the thickness,
// the gap, that it still reaches in close enough to hold, and a closed mesh.
function brimCube(layerHeight) {
  const topo = loadModel('cube');
  const rot = rotX(45);
  const res = analyze(topo, 45, rot);
  return withStyle('light', () => fins.buildFins(topo, res, rot, { mode: 'prop', bedPad: true, layerHeight }));
}

Deno.test('pad: Auto is the default style', () => {
  assert(fins.PAD.style === 'auto', `default pad style is ${fins.PAD.style}`);
});

// Custom runs the brim-style mesh on the user's numbers. Its thickness, grip and
// spread must all reach the geometry -- a field the math ignores is a lie.
Deno.test('pad (custom): thickness, spread and grip all reach the pad', () => {
  const topo = loadModel('cube');
  const rot = rotX(45);
  const res = analyze(topo, 45, rot);
  const c0 = { ...fins.PAD.custom };
  const build = (c) => {
    Object.assign(fins.PAD.custom, c);
    try { return withStyle('custom', () => fins.buildFins(topo, res, rot, { mode: 'prop', bedPad: true })); }
    finally { Object.assign(fins.PAD.custom, c0); }
  };
  const top = (b) => { let m = 0; for (const v of b.padTriangles) m = Math.max(m, v[2]); return m; };
  // Highest pad point within 0.3mm of the edge line (the cube's underside z = |y|).
  const nearTop = (b) => { let m = 0; for (const v of b.padTriangles) if (Math.abs(v[0]) < 19 && Math.abs(v[1]) < 0.3) m = Math.max(m, v[2]); return m; };
  const base = { h: 0.5, gap: 0, grip: 0.05, margin: 4 };
  const a = build(base), thick = build({ ...base, h: 0.8 }), wide = build({ ...base, margin: 8 });
  const bite = build({ ...base, grip: 0.2 });
  assert(isClosed(a.padTriangles), 'custom pad is not closed');
  assert(Math.abs(top(a) - 0.5) < 1e-6 && Math.abs(top(thick) - 0.8) < 1e-6, `thickness ignored (${top(a)}, ${top(thick)})`);
  assert(wide.pad.r2 - a.pad.r2 > 3.9, `spread ignored (r2 ${a.pad.r2} -> ${wide.pad.r2})`);
  assert(nearTop(bite) > nearTop(a) + 0.1, `grip ignored (${nearTop(a).toFixed(2)} -> ${nearTop(bite).toFixed(2)})`);
});

Deno.test('pad (brim): one layer thick, whatever the layer height', () => {
  for (const lh of [0.2, 0.28]) {
    const b = brimCube(lh);
    let top = 0; for (const v of b.padTriangles) top = Math.max(top, v[2]);
    assert(Math.abs(top - lh) < 1e-6, `brim pad is ${top.toFixed(3)}mm tall at ${lh}mm layers`);
    assert(isClosed(b.padTriangles), 'brim pad is not closed');
  }
});

// Every pad style is one consistently wound outward solid. The Light/Custom top grid
// once ran the other way to its tip fans, side wall and bottom: closed, but with
// the top inside-out against the rest. Bambu misread it and refused the
// separate-object 3MF ("G-code path conflicts" with the part); PrusaSlicer warned.
Deno.test('pad: every style is wound consistently outward, at any tilt', () => {
  for (const style of ['light', 'sure', 'custom']) for (const deg of [20, 45, 60]) {
    const topo = loadModel('cube'), rot = rotX(deg);
    const b = withStyle(style, () => fins.buildFins(topo, analyze(topo, 45, rot), rot, { mode: 'auto', bedPad: true, tines: true }));
    assert(b.padTriangles.length > 0, `${style} X${deg}: no pad`);
    assert(isOriented(b.padTriangles), `${style} X${deg}: pad has faces wound against their neighbours`);
  }
});

// What the SLICER sees: the pad's and the part's sections at the first layer's
// mid-height. PrusaSlicer / Orca / Bambu merge any gap under 2 x 0.049mm, so the
// sliced gap must clear 0.098 -- at every tilt, not just 45deg: 0.1mm through a
// min-of-underside field came out at exactly 45deg and welded shut at 40deg.
function sectionSegs(tris, z) {
  const segs = [];
  for (let i = 0; i < tris.length; i += 3) {
    const pts = [];
    for (let a = 0; a < 3; a++) {
      const p = tris[i + a], q = tris[i + (a + 1) % 3];
      const za = p[2] - z, zb = q[2] - z;
      if ((za < 0) === (zb < 0)) continue;
      const t = za / (za - zb);
      pts.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
    if (pts.length === 2) segs.push(pts);
  }
  return segs;
}
function segDist([a, b], [c, d]) {
  const pt = (p, [u, v]) => {
    const dx = v[0] - u[0], dy = v[1] - u[1], l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - u[0]) * dx + (p[1] - u[1]) * dy) / l2)) : 0;
    return Math.hypot(u[0] + t * dx - p[0], u[1] + t * dy - p[1]);
  };
  return Math.min(pt(a, [c, d]), pt(b, [c, d]), pt(c, [a, b]), pt(d, [a, b]));
}

for (const deg of [45, 40, 30]) {
  Deno.test(`pad (light): the sliced first-layer gap clears the slicer's closing at X${deg}`, () => {
    const topo = loadModel('cube');
    const rot = rotX(deg);
    const res = analyze(topo, 45, rot);
    const b = withStyle('light', () => fins.buildFins(topo, res, rot, { mode: 'prop', bedPad: true, layerHeight: 0.2 }));
    const part = [];
    const o = res.offset;
    for (let f = 0; f < topo.nFaces * 3; f++) {
      const x = topo.pos[f * 3], y = topo.pos[f * 3 + 1], z = topo.pos[f * 3 + 2];
      part.push([rot[0] * x + rot[3] * y + rot[6] * z + o.x, rot[1] * x + rot[4] * y + rot[7] * z + o.y,
                 rot[2] * x + rot[5] * y + rot[8] * z + o.z]);
    }
    const ps = sectionSegs(part, 0.1), pad = sectionSegs(b.padTriangles, 0.1);
    let min = Infinity;
    for (const s of pad) for (const q of ps) min = Math.min(min, segDist(s, q));
    assert(min > 0.1, `sliced pad-part gap at X${deg} is ${min.toFixed(3)}mm -- a slicer closes that`);
    // ...and it is a brim, not a moat: the pad comes back within ~a bead of the part.
    assert(min < fins.PAD.brimGap + 0.05, `pad stands ${min.toFixed(3)}mm off at X${deg} -- too far to hold`);
  });
}

// A wedge's foot flange used to reach footHalf past the wedge's LOW end too --
// on the cube stood on its edge that ran the 0.6mm foot straight across the
// edge and under the far flank, so the slicer printed foot and cube as one
// solid region for three layers. The flange now stops where the part hangs
// lower than footH + gap over it. The cube's underside is z = |y| for |x| <= 20.
Deno.test('wedge foot: stays out from under the part it braces', () => {
  const topo = loadModel('cube');
  const rot = rotX(45);
  const res = analyze(topo, 45, rot);
  const b = fins.buildFins(topo, res, rot, { mode: 'auto', bedPad: false, tines: true });
  assert(b.fins.some((f) => f.kind === 'wedge'), 'expected a wedge on the cube on its edge');
  const FOOT_H = 0.6, NEED = 0.8;   // PERP.footH, footH + gap
  // Judge each triangle of the foot's top cap by the band it covers: its corners
  // can all sit on open bed while the cap itself runs across the edge.
  const t = b.triangles;
  let tops = 0;
  for (let i = 0; i < t.length; i += 3) {
    const tri = [t[i], t[i + 1], t[i + 2]];
    if (tri.some((v) => Math.abs(v[2] - FOOT_H) > 1e-9)) continue;
    tops++;
    const x0 = Math.min(...tri.map((v) => v[0])), x1 = Math.max(...tri.map((v) => v[0]));
    const y0 = Math.min(...tri.map((v) => v[1])), y1 = Math.max(...tri.map((v) => v[1]));
    if (x1 < -20.2 || x0 > 20.2) continue;        // past the cube's end: open bed
    assert(y0 >= NEED - 1e-6 || y1 <= -NEED + 1e-6,
      `foot top spans y ${y0.toFixed(2)}..${y1.toFixed(2)}, under the cube's edge (needs |y| >= ${NEED})`);
  }
  assert(tops > 0, 'found no foot top cap');
});

// Light grips by first-layer squish along the part's first-layer outline. On a
// point or a small round foot there are only a few mm of it, so Auto builds Sure
// hold there (pad.autoSure) -- a cube's 80mm edge gets Light. An explicit Light or
// Custom is the user's choice and is never swapped.
Deno.test('pad: Auto is Sure hold on a small foot and Light elsewhere; explicit styles never swap', () => {
  const build = (name, rot, style) => {
    const topo = loadModel(name);
    const res = analyze(topo, 45, rot);
    return withStyle(style, () => fins.buildFins(topo, res, rot, { mode: 'prop', bedPad: true, layerHeight: 0.2 })).pad;
  };
  for (const [name, rot] of [['cone', rotX(180)], ['sphere', rotX(0)], ['cylinder', rotX(45)]]) {
    const p = build(name, rot, 'auto');
    assert(p && p.style === 'sure' && p.autoSure && p.smallFoot,
      `${name}: expected Auto -> Sure hold on a small foot, got ${JSON.stringify(p && { style: p.style, outline: p.outline })}`);
    const lit = build(name, rot, 'light');
    assert(lit.style === 'light' && !lit.autoSure && lit.smallFoot, `${name}: an explicit Light was swapped`);
  }
  const edge = build('cube', rotX(45), 'auto');
  assert(edge.style === 'light' && !edge.autoSure && edge.outline > 40, `cube edge: Auto did not pick Light (${edge.style}, ${edge.outline})`);
  const custom = build('cone', rotX(180), 'custom');
  assert(custom.style === 'custom' && !custom.autoSure && custom.smallFoot, 'Custom was swapped on a small foot');
});

// The swap has to change what HOLDS, not just the label. PETG's Sure hold stands
// a gap under the part (grab -0.1) to snap off clean; on a sphere that left the
// pad ~0.7mm off the first-layer dot -- two unconnected pieces on layer 1, a pad
// that holds nothing (Matthew, PETG sphere). A swapped pad must meet the part.
Deno.test('pad: the small-foot Sure hold meets the part even on PETG numbers', () => {
  const topo = loadModel('sphere');
  const rot = rotX(0);
  const res = analyze(topo, 45, rot);
  const g0 = fins.PAD.grab, h0 = fins.FIN.padH;
  let b;
  try {
    fins.PAD.grab = -0.10; fins.FIN.padH = 0.30;          // the PETG profile
    b = withStyle('auto', () => fins.buildFins(topo, res, rot, { mode: 'prop', bedPad: true, layerHeight: 0.2 }));
  } finally { fins.PAD.grab = g0; fins.FIN.padH = h0; }
  assert(b.pad.autoSure, 'sphere did not swap to Sure hold');
  const o = res.offset, part = [];
  for (let f = 0; f < topo.nFaces * 3; f++) {
    const x = topo.pos[f * 3], y = topo.pos[f * 3 + 1], z = topo.pos[f * 3 + 2];
    part.push([rot[0] * x + rot[3] * y + rot[6] * z + o.x, rot[1] * x + rot[4] * y + rot[7] * z + o.y,
               rot[2] * x + rot[5] * y + rot[8] * z + o.z]);
  }
  const ps = sectionSegs(part, 0.1), pad = sectionSegs(b.padTriangles, 0.1);
  let min = Infinity;
  for (const s of pad) for (const q of ps) min = Math.min(min, segDist(s, q));
  assert(min < 0.05, `swapped pad stands ${min.toFixed(3)}mm off the sphere's first layer -- it holds nothing`);
});

// The Light/Custom pad meshes 0.1mm only where the part comes near it. Its rows
// used to be shared by every column, so one dip near the rim made the whole oval
// fine: 2M cells under a 128mm figure in Suggest, and a RangeError at 4x. Here a
// 6mm post stands near the rim of a 108 x 78mm pad.
Deno.test('pad (light): a big pad is fine only near the part, and keeps its gap there', () => {
  const part = block(-3, 3, 30, 36, 0, 10);
  const contact = [[-50, -35], [50, -35], [50, 35], [-50, 35]];
  const out = [];
  const p = withStyle('light', () => buildPad(contact, part, out, 0.2));
  assert(p.r1 > 50 && p.r2 > 35, `pad is ${p.r1} x ${p.r2}, not the big oval`);
  assert(p.cells < 30000, `${p.cells} cells -- the whole oval went fine`);
  assert(isClosed(out) && isOriented(out), 'big pad is not one closed, outward solid');
  const tris = [];
  for (let i = 0; i < part.length; i += 3) tris.push([part[i], part[i + 1], part[i + 2]]);
  const ps = sectionSegs(tris, 0.1), pad = sectionSegs(out, 0.1);
  let min = Infinity;
  for (const s of pad) for (const q of ps) min = Math.min(min, segDist(s, q));
  assert(min > 0.1 && min < fins.PAD.brimGap + 0.05, `sliced gap round the post is ${min.toFixed(3)}mm`);
});

// Near the oval's tips a coarse block's fan could fold back over its neighbours:
// reversed facets lying on the top, which isClosed and isOriented both pass (the
// pad that Bambu refused was broken in this way). Every top facet must face up.
Deno.test('pad (light): no top facet folds over, even at the oval\'s tips', () => {
  // 10.4 by steps, + margin 4: r1 = 14.400000000000006, which leaves a 1-column
  // block at the tip
  let E = 10;
  for (let k = 0; k < 8; k++) E += 0.05;
  for (const [contact, part] of [
    [[[-E, -5], [E, -5], [E, 5], [-E, 5]], block(-3, 3, -3, 3, 0, 10)],
    [[[-50, -35], [50, -35], [50, 35], [-50, 35]], block(-3, 3, 30, 36, 0, 10)],
  ]) {
    const out = [];
    withStyle('light', () => buildPad(contact, part, out, 0.2));
    let up = 0, down = 0;
    for (let i = 0; i < out.length; i += 3) {
      const [p, q, r] = [out[i], out[i + 1], out[i + 2]];
      if (Math.min(p[2], q[2], r[2]) <= 0) continue;          // side wall, bottom
      const nz = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      if (nz > 1e-10) up++; else if (nz < -1e-10) down++;
    }
    assert(up > 0 && down === 0, `${down} top facets face down (contact x +-${E})`);
  }
});

// --- Per-cluster bed pads for multi-foot parts ----------------------------

function concatBlocks(...blocks) {
  const total = blocks.reduce((s, b) => s + b.length, 0);
  const arr = new Float32Array(total);
  let off = 0;
  for (const b of blocks) { arr.set(b, off); off += b.length; }
  return arr;
}

function meshVolume(tris) {
  let vol = 0;
  for (let i = 0; i < tris.length; i += 3) {
    const [p, q, r] = [tris[i], tris[i + 1], tris[i + 2]];
    vol += p[0] * (q[1] * r[2] - q[2] * r[1])
         - p[1] * (q[0] * r[2] - q[2] * r[0])
         + p[2] * (q[0] * r[1] - q[1] * r[0]);
  }
  return vol / 6;
}

function assertNoDownwardTopFacets(tris, label) {
  let up = 0, down = 0;
  for (let i = 0; i < tris.length; i += 3) {
    const [p, q, r] = [tris[i], tris[i + 1], tris[i + 2]];
    if (Math.min(p[2], q[2], r[2]) <= 0) continue;
    const nz = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    if (nz > 1e-10) up++; else if (nz < -1e-10) down++;
  }
  assert(up > 0 && down === 0, `${label}: ${down} top facets face down`);
}

// Two 6x6 mm feet spaced 60 mm apart (x = -30 and x = +30), bridged overhead
// at z = 15..20 so only the two feet touch the build plate.
function twoFootPart(halfFoot = 3, spacing = 60) {
  const cx = spacing / 2;
  const left = block(-cx - halfFoot, -cx + halfFoot, -halfFoot, halfFoot, 0, 15);
  const right = block(cx - halfFoot, cx + halfFoot, -halfFoot, halfFoot, 0, 15);
  const bridge = block(-cx - halfFoot, cx + halfFoot, -halfFoot, halfFoot, 15, 20);
  const part = concatBlocks(left, right, bridge);
  const contact = [
    [-cx - halfFoot, -halfFoot], [-cx + halfFoot, -halfFoot],
    [-cx + halfFoot, halfFoot],  [-cx - halfFoot, halfFoot],
    [cx - halfFoot, -halfFoot],  [cx + halfFoot, -halfFoot],
    [cx + halfFoot, halfFoot],   [cx - halfFoot, halfFoot],
  ];
  const globalCorners = [
    [-cx - halfFoot, -halfFoot], [cx + halfFoot, -halfFoot],
    [cx + halfFoot, halfFoot],   [-cx - halfFoot, halfFoot],
  ];
  return { part, contact, globalCorners };
}

Deno.test('pad (multi-foot): clusterContacts splits separated feet and merges close feet', () => {
  const { contact } = twoFootPart(3, 60);
  const sep = clusterContacts(contact, 12);
  assert(sep.length === 2 && sep[0].length === 4 && sep[1].length === 4,
    `expected 2 clusters of 4, got ${JSON.stringify(sep.map((c) => c.length))}`);
  const close = twoFootPart(3, 14).contact; // inner edge gap = 8 mm <= 12 mm
  const merged = clusterContacts(close, 12);
  assert(merged.length === 1 && merged[0].length === 8,
    `expected 1 merged cluster of 8, got ${merged.length}`);
});

Deno.test('pad (multi-foot): two 6x6mm feet 60mm apart emit 2 closed outward pads, >=45% smaller, empty center gap', () => {
  const { part, contact, globalCorners } = twoFootPart(3, 60);
  for (const style of ['light', 'sure']) {
    const out = [];
    const pad = withStyle(style, () => buildPad(contact, part, out, 0.2));
    assert(pad && pad.clusters === 2, `${style}: expected pad.clusters === 2, got ${pad?.clusters}`);
    assert(pad.style === style, `${style}: expected pad.style === ${style}, got ${pad.style}`);
    assert(isClosed(out) && isOriented(out), `${style}: multi-foot pad is not closed and outward-oriented`);
    assertNoDownwardTopFacets(out, `${style} multi-foot`);

    // No pad triangle may enter the empty center gap (|x| < 18 mm).
    for (let i = 0; i < out.length; i += 3) {
      const xs = [out[i][0], out[i + 1][0], out[i + 2][0]];
      const minAbsX = Math.min(...xs.map(Math.abs));
      assert(minAbsX >= 18, `${style}: pad triangle intrudes into center gap (x = ${xs.map((v) => v.toFixed(2)).join(', ')})`);
    }

    // Per-cluster pad volume must be >= 45% smaller than one global oval spanning the gap.
    const globalOut = [];
    withStyle(style, () => buildPad(globalCorners, part, globalOut, 0.2));
    const clusterVol = meshVolume(out);
    const globalVol = meshVolume(globalOut);
    const saved = 1 - clusterVol / globalVol;
    assert(saved >= 0.45,
      `${style}: expected >=45% volume savings over global oval, got ${(saved * 100).toFixed(1)}% (${clusterVol.toFixed(1)} vs ${globalVol.toFixed(1)} mm3)`);
  }
});

Deno.test('pad (multi-foot): Auto evaluates smallFoot per foot and buildFins emits 2 clusters end-to-end', () => {
  // Two tiny 3x3mm feet: each has 12mm outline (< 20mm minGripOutline), though
  // combined outline is 24mm (>= 20mm). Auto must swap each foot to Sure hold.
  const tiny = twoFootPart(1.5, 60);
  const tinyOut = [];
  const tinyPad = withStyle('auto', () => buildPad(tiny.contact, tiny.part, tinyOut, 0.2));
  assert(tinyPad && tinyPad.clusters === 2, `tiny feet: expected 2 clusters, got ${tinyPad?.clusters}`);
  assert(tinyPad.style === 'sure' && tinyPad.autoSure && tinyPad.smallFoot,
    `tiny feet: expected per-foot Auto->Sure hold, got ${JSON.stringify({ style: tinyPad.style, autoSure: tinyPad.autoSure, smallFoot: tinyPad.smallFoot })}`);
  assert(tinyPad.outline > 11 && tinyPad.outline < 13, `the readout should quote one foot's outline, 12 mm, not both: ${tinyPad.outline}`);
  assert(isClosed(tinyOut) && isOriented(tinyOut), 'tiny multi-foot pad is not closed and outward-oriented');

  // End-to-end buildFins on a bridged two-foot part under FIN.padMinArea (60 mm^2):
  // two 5.2x5.2mm feet -> 54.08 mm^2 total bed contact, each 20.8mm outline (>= 20mm).
  const { part } = twoFootPart(2.6, 60);
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: part } : null) });
  const rot = rotX(0);
  const res = analyze(topo, 45, rot);
  const built = withStyle('auto', () => fins.buildFins(topo, res, rot, { mode: 'draw', bedPad: true, layerHeight: 0.2 }));
  assert(built.pad && built.pad.clusters === 2, `buildFins multi-foot: expected 2 clusters, got ${built.pad?.clusters}`);
  assert(built.pad.style === 'light', `buildFins multi-foot: expected light style, got ${built.pad.style}`);
  assert(isClosed(built.padTriangles) && isOriented(built.padTriangles), 'buildFins multi-foot pad not closed/oriented');
  for (const v of built.padTriangles) {
    assert(Math.abs(v[0]) >= 18, `buildFins multi-foot pad vertex in center gap: x=${v[0].toFixed(2)}`);
  }
});
