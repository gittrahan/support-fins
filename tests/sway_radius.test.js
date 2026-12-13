// Sway braces on curved walls and protruding fillets (GH #115):
// - Auto braces on vertical cylinders keep `gap` clearance on both rib and foot;
// - Draw braces on concave cylindrical arcs succeed and keep `gap` on rib and foot;
// - A small chamfered step outside the patch keeps rib clearance in Auto and Draw;
// - A wide base flange spreading out under the face still refuses by name.
import { buildTopology, analyze, isClosed, assert, block } from './_util.js';
import { buildSwayBraces, swayAtFace } from '../web/sway.js';
import { solidClearance } from '../web/inside.js';

const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const GAP = 0.2;

function makeTopo(tris) {
  const arr = new Float32Array(tris.length * 3);
  tris.forEach((v, i) => { arr[i * 3] = v[0]; arr[i * 3 + 1] = v[1]; arr[i * 3 + 2] = v[2]; });
  return buildTopology({ getAttribute: (k) => (k === 'position' ? { array: arr } : null) });
}

function cylinderTopo(R, h, n = 48) {
  const tris = [];
  for (let i = 0; i < n; i++) {
    const a0 = (2 * Math.PI * i) / n, a1 = (2 * Math.PI * (i + 1)) / n;
    const x0 = R * Math.cos(a0), y0 = R * Math.sin(a0), x1 = R * Math.cos(a1), y1 = R * Math.sin(a1);
    tris.push([x0, y0, 0], [x1, y1, 0], [x1, y1, h], [x0, y0, 0], [x1, y1, h], [x0, y0, h]);
    tris.push([0, 0, 0], [x1, y1, 0], [x0, y0, 0]);
    tris.push([0, 0, h], [x0, y0, h], [x1, y1, h]);
  }
  return makeTopo(tris);
}

function concaveArcWall(R, thick, h, n = 48) {
  const tris = [];
  const quad = (a, b, c, d) => tris.push(a, b, c, a, c, d);
  for (let i = 0; i < n; i++) {
    const a0 = -Math.PI / 4 + (Math.PI / 2) * (i / n);
    const a1 = -Math.PI / 4 + (Math.PI / 2) * ((i + 1) / n);
    const ix0 = R * Math.cos(a0), iy0 = R * Math.sin(a0);
    const ix1 = R * Math.cos(a1), iy1 = R * Math.sin(a1);
    const ox0 = (R + thick) * Math.cos(a0), oy0 = (R + thick) * Math.sin(a0);
    const ox1 = (R + thick) * Math.cos(a1), oy1 = (R + thick) * Math.sin(a1);
    quad([ix1, iy1, 0], [ix0, iy0, 0], [ix0, iy0, h], [ix1, iy1, h]);
    quad([ox0, oy0, 0], [ox1, oy1, 0], [ox1, oy1, h], [ox0, oy0, h]);
    quad([ix0, iy0, 0], [ix1, iy1, 0], [ox1, oy1, 0], [ox0, oy0, 0]);
    quad([ox0, oy0, h], [ox1, oy1, h], [ix1, iy1, h], [ix0, iy0, h]);
  }
  for (const [a, flip] of [[-Math.PI / 4, false], [Math.PI / 4, true]]) {
    const ix = R * Math.cos(a), iy = R * Math.sin(a);
    const ox = (R + thick) * Math.cos(a), oy = (R + thick) * Math.sin(a);
    if (!flip) quad([ox, oy, 0], [ix, iy, 0], [ix, iy, h], [ox, oy, h]);
    else quad([ix, iy, 0], [ox, oy, 0], [ox, oy, h], [ix, iy, h]);
  }
  return makeTopo(tris);
}

function chamferStepWall(wx, wy, h, step = 0.14) {
  const zs = [[wx / 2, 0], [wx / 2, 50], [wx / 2 + step, 50 + step], [wx / 2 + step, 60 - step], [wx / 2, 60], [wx / 2, h]];
  const xl = -wx / 2, y0 = -wy / 2, y1 = wy / 2;
  const tris = [];
  const quad = (a, b, c, d) => tris.push(a, b, c, a, c, d);
  for (let i = 0; i < zs.length - 1; i++) {
    const [x0, z0] = zs[i], [x1, z1] = zs[i + 1];
    quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z1], [x1, y0, z1]);
    quad([xl, y1, z0], [xl, y0, z0], [xl, y0, z1], [xl, y1, z1]);
    quad([xl, y0, z0], [x0, y0, z0], [x1, y0, z1], [xl, y0, z1]);
    quad([x0, y1, z0], [xl, y1, z0], [xl, y1, z1], [x1, y1, z1]);
  }
  quad([xl, y1, 0], [zs[0][0], y1, 0], [zs[0][0], y0, 0], [xl, y0, 0]);
  quad([xl, y0, h], [zs[zs.length - 1][0], y0, h], [zs[zs.length - 1][0], y1, h], [xl, y1, h]);
  return makeTopo(tris);
}

function splitRibAndFoot(tris) {
  const rib = [], foot = [];
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i], b = tris[i + 1], c = tris[i + 2];
    if (a[2] <= 0.61 && b[2] <= 0.61 && c[2] <= 0.61) foot.push(a, b, c);
    else rib.push(a, b, c);
  }
  return { rib, foot };
}

Deno.test('sway radius: auto braces on vertical cylinders keep gap on rib and foot', () => {
  for (const R of [15, 20]) {
    const topo = cylinderTopo(R, 120);
    const res = analyze(topo, 45, ID);
    const s = buildSwayBraces(topo, res, ID, { tines: false, layerHeight: 0.2, gap: GAP });
    assert(s.count >= 2, `cylinder R=${R}: expected braces, got ${s.count} (${s.reason})`);
    assert(isClosed(s.triangles), `cylinder R=${R}: not closed`);
    const { rib, foot } = splitRibAndFoot(s.triangles);
    const cRib = solidClearance(topo, ID, res.offset, rib);
    const cFoot = solidClearance(topo, ID, res.offset, foot);
    assert(cRib.d >= GAP - 0.005, `cylinder R=${R} rib clearance ${cRib.d.toFixed(4)} < ${GAP}`);
    assert(cFoot.d >= GAP - 0.005, `cylinder R=${R} foot clearance ${cFoot.d.toFixed(4)} < ${GAP}`);
  }
});

Deno.test('sway radius: draw braces on concave arcs succeed and keep gap on rib and foot', () => {
  for (const R of [30, 50, 80]) {
    const topo = concaveArcWall(R, 10, 120);
    const res = analyze(topo, 45, ID);
    let face = -1;
    for (let f = 0; f < topo.nFaces; f++) {
      if (topo.nrm[f * 3] < -0.99) { face = f; break; }
    }
    const p = [R + res.offset.x, res.offset.y, 60 + res.offset.z];
    const r = swayAtFace(topo, res, ID, face, p, { tines: false, layerHeight: 0.2, gap: GAP });
    assert(r.ok, `concave R=${R}: ${r.reason}`);
    assert(isClosed(r.tris), `concave R=${R}: not closed`);
    const { rib, foot } = splitRibAndFoot(r.tris);
    const cRib = solidClearance(topo, ID, res.offset, rib);
    const cFoot = solidClearance(topo, ID, res.offset, foot);
    assert(cRib.d >= GAP - 0.005, `concave R=${R} rib clearance ${cRib.d.toFixed(4)} < ${GAP}`);
    assert(cFoot.d >= GAP - 0.005, `concave R=${R} foot clearance ${cFoot.d.toFixed(4)} < ${GAP}`);
  }
});

Deno.test('sway radius: protruding 45 deg chamfer step keeps rib clearance in Auto and Draw', () => {
  const topo = chamferStepWall(40, 30, 120, 0.14);
  const res = analyze(topo, 45, ID);
  const auto = buildSwayBraces(topo, res, ID, { tines: false, layerHeight: 0.2, gap: GAP });
  assert(auto.count >= 1, `auto refused: ${auto.reason}`);
  const { rib: autoRib } = splitRibAndFoot(auto.triangles);
  const cAuto = solidClearance(topo, ID, res.offset, autoRib);
  assert(cAuto.d >= GAP - 0.02, `auto chamfer rib clearance ${cAuto.d.toFixed(4)} < ${GAP - 0.02}`);

  let face = -1;
  for (let f = 0; f < topo.nFaces; f++) {
    if (topo.nrm[f * 3] > 0.99) { face = f; break; }
  }
  const draw = swayAtFace(topo, res, ID, face, [20 + res.offset.x, res.offset.y, 30 + res.offset.z],
    { tines: false, layerHeight: 0.2, gap: GAP });
  assert(draw.ok, `draw refused: ${draw.reason}`);
  const { rib: drawRib } = splitRibAndFoot(draw.tris);
  const cDraw = solidClearance(topo, ID, res.offset, drawRib);
  assert(cDraw.d >= GAP - 0.02, `draw chamfer rib clearance ${cDraw.d.toFixed(4)} < ${GAP - 0.02}`);
});

Deno.test('sway radius: wide base flange spreading under the face still refuses by name', () => {
  // Tall post at x[-20, 20] with wide side lugs at z=0..0.5, x[20, 45], flanking the rib
  const b1 = block(-20, 20, -15, 15, 0, 120);
  const b2 = block(20, 45, 2, 15, 0, 0.5);
  const b3 = block(20, 45, -15, -2, 0, 0.5);
  const arr = new Float32Array(b1.length + b2.length + b3.length);
  arr.set(b1, 0); arr.set(b2, b1.length); arr.set(b3, b1.length + b2.length);
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: arr } : null) });
  const res = analyze(topo, 45, ID);
  let face = -1;
  for (let f = 0; f < topo.nFaces; f++) {
    if (topo.nrm[f * 3] > 0.99 && topo.area[f] > 1000) { face = f; break; }
  }
  const draw = swayAtFace(topo, res, ID, face, [20 + res.offset.x, res.offset.y, 60 + res.offset.z],
    { tines: false, layerHeight: 0.2, gap: GAP });
  assert(!draw.ok && draw.reason.includes('base spreads out'), `expected base-spreads refusal, got: ${draw.reason}`);
});
