// #157: part-attached fins standing over nearly-vertical walls must reroute or shift
// onto a real landing rather than starting mid-air beside the wall.
import { buildTopology, analyze, fins, assert, isClosed, isOriented } from './_util.js';
import { MATERIAL } from '../web/materials.js';
import { nominalContext } from '../web/fins/printability.js';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const topoOf = (pos) => buildTopology({ getAttribute: () => ({ array: pos }) });

function transform(raw, angle, mirror) {
  const ca = Math.cos((angle * Math.PI) / 180), sa = Math.sin((angle * Math.PI) / 180);
  for (let i = 0; i < raw.length; i += 3) {
    const x = raw[i] * (mirror ? -1 : 1), y = raw[i + 1];
    raw[i] = ca * x - sa * y;
    raw[i + 1] = sa * x + ca * y;
  }
  if (mirror) {
    for (let i = 0; i < raw.length; i += 9) {
      for (let k = 0; k < 3; k++) [raw[i + 3 + k], raw[i + 6 + k]] = [raw[i + 6 + k], raw[i + 3 + k]];
    }
  }
  return Float32Array.from(raw);
}

// Closed cavity with an overhanging roof at z=26 above a steep inner wall (wallDeg = 80..85)
// rising from the flat floor at z=4.
function steepCavity(wallDeg = 82, { rise = 18, angle = 0, mirror = false } = {}) {
  const dx = rise / Math.tan((wallDeg * Math.PI) / 180);
  const poly = [[0, 0], [24, 0], [24, 32], [0, 32], [0, 26], [16, 26], [16, 4 + rise], [16 - dx, 4], [0, 4]];
  const y0 = -15, y1 = 15, n = poly.length, raw = [];
  for (let i = 0; i < n; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % n];
    raw.push(ax, y1, az, bx, y1, bz, bx, y0, bz, ax, y1, az, bx, y0, bz, ax, y0, az);
  }
  const ear = (pts, flip) => {
    const idx = pts.map((_, i) => i), out = [];
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    while (idx.length > 3) {
      let cut = false;
      for (let i = 0; i < idx.length; i++) {
        const a = pts[idx[(i + idx.length - 1) % idx.length]], b = pts[idx[i]], c = pts[idx[(i + 1) % idx.length]];
        if (cross(a, b, c) <= 0) continue;
        let inside = false;
        for (let j = 0; j < idx.length; j++) {
          if (j === i || j === (i + idx.length - 1) % idx.length || j === (i + 1) % idx.length) continue;
          const p = pts[idx[j]];
          if (cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0) { inside = true; break; }
        }
        if (!inside) { out.push(flip ? [a, c, b] : [a, b, c]); idx.splice(i, 1); cut = true; break; }
      }
      if (!cut) break;
    }
    if (idx.length === 3) out.push(flip ? [pts[idx[0]], pts[idx[2]], pts[idx[1]]] : [pts[idx[0]], pts[idx[1]], pts[idx[2]]]);
    return out;
  };
  for (const [a, b, c] of ear(poly, true)) raw.push(a[0], y1, a[1], b[0], y1, b[1], c[0], y1, c[1]);
  for (const [a, b, c] of ear(poly, false)) raw.push(a[0], y0, a[1], b[0], y0, b[1], c[0], y0, c[1]);
  return transform(raw, angle, mirror);
}

function hollowTube(R1 = 18, R2 = 22, L = 50, segs = 48) {
  const tris = [];
  const q = (a, b, c, d) => tris.push(...a, ...b, ...c, ...a, ...c, ...d);
  const pt = (x, R, k) => {
    const a = (2 * Math.PI * k) / segs;
    return [x, R * Math.cos(a), R2 + R * Math.sin(a)];
  };
  for (let k = 0; k < segs; k++) {
    const k1 = (k + 1) % segs;
    q(pt(-L / 2, R2, k1), pt(L / 2, R2, k1), pt(L / 2, R2, k), pt(-L / 2, R2, k));
    q(pt(-L / 2, R1, k), pt(L / 2, R1, k), pt(L / 2, R1, k1), pt(-L / 2, R1, k1));
    q(pt(-L / 2, R2, k), pt(-L / 2, R1, k), pt(-L / 2, R1, k1), pt(-L / 2, R2, k1));
    q(pt(L / 2, R1, k), pt(L / 2, R2, k), pt(L / 2, R2, k1), pt(L / 2, R1, k1));
  }
  return Float32Array.from(tris);
}

const optsFor = (mat = 'petg') => {
  const m = MATERIAL[mat];
  return {
    mode: 'auto', bedPad: true, tines: true, coverage: 0.5, layerHeight: 0.2,
    tunables: { padH: m.padH, padGrab: m.padGrab, propGap: m.propGap, padStyle: 'auto', cutout: 'none' },
    diagnostics: nominalContext(0.2, 0.4, 0.2),
  };
};

Deno.test('#157: steep-wall cavity fins reroute onto a seated landing across rotations, mirroring, and materials', () => {
  for (const wallDeg of [82, 85]) for (const mat of ['pla', 'petg']) {
    for (const angle of [0, 37, 90]) for (const mirror of [false, true]) {
      const pos = steepCavity(wallDeg, { angle, mirror });
      const topo = topoOf(pos), res = analyze(topo, 45, I);
      const built = fins.buildFins(topo, res, I, optsFor(mat));
      assert(built.fins.length >= 2 && built.unserved === 0,
        `steepCavity(${wallDeg}, ${mat}) left unserved=${built.unserved} at angle=${angle} mirror=${mirror}`);
      assert(built.seatingSkipped === 0,
        `steepCavity(${wallDeg}, ${mat}) seatingSkipped=${built.seatingSkipped} at angle=${angle} mirror=${mirror}`);
      const unres = (built.printability?.starts ?? []).filter((s) => s.root === 'unresolved');
      assert(unres.length === 0,
        `steepCavity(${wallDeg}, ${mat}) has floating starts: ${JSON.stringify(unres)}`);
      assert(isClosed(built.triangles) && isOriented(built.triangles), 'invalid support mesh');
    }
  }
});

Deno.test('#157: wide steep wall shifts traced fin laterally onto the flat floor when foot bend alone cannot reach', () => {
  const pos = steepCavity(80, { rise: 20 });
  const topo = topoOf(pos), res = analyze(topo, 45, I);
  const built = fins.buildFins(topo, res, I, optsFor('petg'));
  assert(built.fins.length >= 2 && built.unserved === 0, `wide steep wall unserved=${built.unserved}`);
  assert(built.seatingSkipped === 0, `wide steep wall seatingSkipped=${built.seatingSkipped}`);
  const unres = (built.printability?.starts ?? []).filter((s) => s.root === 'unresolved');
  assert(unres.length === 0, `wide steep wall floating starts: ${JSON.stringify(unres)}`);
  assert(isClosed(built.triangles) && isOriented(built.triangles), 'invalid support mesh');
});

Deno.test('#157: horizontal hollow tube builds closed, oriented supports with zero unserved regions in PETG', () => {
  const pos = hollowTube(18, 22, 50);
  const topo = topoOf(pos), res = analyze(topo, 45, I);
  const built = fins.buildFins(topo, res, I, optsFor('petg'));
  assert(built.fins.length > 0 && built.unserved === 0, `hollowTube unserved=${built.unserved}`);
  assert(built.seatingSkipped === 0, `hollowTube seatingSkipped=${built.seatingSkipped}`);
  const unres = (built.printability?.starts ?? []).filter((s) => s.root === 'unresolved');
  assert(unres.length === 0, `hollowTube floating starts: ${JSON.stringify(unres)}`);
  assert(isClosed(built.triangles) && isOriented(built.triangles), 'invalid support mesh');
});
