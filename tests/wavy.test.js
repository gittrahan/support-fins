// WAVY FINS (web/prop/wave.js, web/fins/wavy.js): a finished wall bent into a wave below its
// tip. Pinned: off is the build without it; on moves nothing at the contact (same tops, same
// tines, same bare area), stays closed, keeps its thickness, clears the part and its
// neighbours, carries its ribs, and a wall it can't bend is left exactly as it was.
import { analyze, assert, assertClose, blockTopo, buildTopology, fins, insideCount, isClosed, isOriented, prop, rotY } from './_util.js';
import { bendWall, seatFrame, WAVE, waveFrame, waveWall } from '../web/prop/wave.js';
import { waveRoom } from '../web/fins/wavy.js';
import { planGrid } from '../web/fins/tall.js';
import { solidClearance } from '../web/inside.js';
const { PROP } = prop;
const { drawnWall } = await import('../web/draw.js');

const RY35 = rotY(35);
const plate = () => { const topo = blockTopo(-60, 60, -30, 30, 0, 6); return { topo, rot: RY35, res: analyze(topo, 45, RY35) }; };
const build = (s, o = {}) => fins.buildFins(s.topo, s.res, s.rot, { mode: 'auto', bedPad: true, tines: true, layerHeight: 0.2, ...o });
const soup = (b, f) => f.triRanges.flatMap(([x, y]) => b.triangles.slice(x, y));
const same = (a, b) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1] && p[2] === b[i][2]);

Deno.test('wavy: off unless asked for', () => {
  const s = plate(), a = build(s), b = build(s, { wavyFins: false });
  assert(same(a.triangles, b.triangles) && a.wavy === undefined, 'the pass ran unasked');
});

Deno.test('wavy: Auto keeps every fin, tine and contact, bent bodies closed and clear of the part', () => {
  const s = plate(), a = build(s), b = build(s, { wavyFins: true });
  assert(b.wavy.waved >= 4, `waved ${b.wavy.waved} of ${b.wavy.walls}`);
  assert(a.fins.length === b.fins.length && a.tines === b.tines, 'fins or tines changed');
  assertClose(a.bare.area, b.bare.area, 1e-9, 'bare area');
  const top = PROP.tipH + WAVE.tipClear;
  b.fins.forEach((f, i) => {
    const flat = soup(a, a.fins[i]), T = soup(b, f);
    if (!f.wave) { assert(same(flat, T), `fin ${i} isn't waved but moved`); return; }
    assert(isClosed(T), `fin ${i} open`);
    // the vertices at the contact are the flat fin's own
    const have = new Set(T.map((p) => p.slice(0, 3).join()));
    const line = f.line, zAt = (p) => line.reduce((m, q) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); return d < m[0] ? [d, q[2]] : m; }, [Infinity, 0])[1];
    for (const p of flat) if (zAt(p) - p[2] < top - 1.5) assert(have.has(p.slice(0, 3).join()), `fin ${i}: a contact vertex moved`);
    const hit = solidClearance(s.topo, s.rot, s.res.offset, T, 0.45), was = solidClearance(s.topo, s.rot, s.res.offset, flat, 0.45);
    if (hit) assert(hit.d >= Math.min(PROP.sideClear, was?.d ?? 1) - 0.011, `fin ${i} nearer the part: ${hit.d} vs ${was?.d}`);
  });
});

/** A plain wall along x (or turned), `len` long, `h` tall, as Draw builds it under a slab. */
function wall(len, h, o = {}) {
  const topo = blockTopo(-len, len, -10, 10, h, h + 4);
  const r = drawnWall([-len / 2, 0, h], [len / 2, 0, h], topo.pos, 0, { wavy: true, topo, rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], offset: { x: 0, y: 0, z: 0 }, ...o });
  assert(r.ok, r.reason);
  return { ...r, topo };
}

Deno.test('wavy: the body really swings 1.5 mm each way, straight at both ends and at the tip', () => {
  const r = wall(60, 60);
  assert(r.wavy, 'not waved');
  assert(isClosed(r.tris) && isOriented(r.tris), 'open or inside out');
  const at = (t) => r.tris.filter(t).map((p) => p[1]);
  const mid = at((p) => p[2] > 20 && p[2] < 55.0001), top = at((p) => p[2] > 60 - PROP.gap - PROP.tipH - 0.01);
  assert(Math.max(...mid) > 1.7 && Math.min(...mid) < -1.7, `body spans ${Math.min(...mid)}..${Math.max(...mid)}`);
  assert(Math.max(...top.map(Math.abs)) <= PROP.th / 2 + 1e-9, 'the tip moved');
  const ends = at((p) => Math.abs(Math.abs(p[0]) - 30) < 1e-9 && p[2] > PROP.baseH + 0.01);
  assert(ends.length && Math.max(...ends.map(Math.abs)) <= PROP.th / 2 + 1e-9, 'an end moved');
});

Deno.test('wavy: the section turns with the wave, so the wall keeps its thickness', () => {
  const flat = wall(60, 60, { wavy: false }), f = waveFrame(flat.top, flat.floors);
  seatFrame(f, flat.tris);
  const b = bendWall(flat.tris, f, 1.5);
  // the two faces at the plate, station by station, through the stem's own bottom edge
  const faces = (sign) => flat.tris.map((p, i) => [p, i]).filter(([p]) => Math.abs(p[1] - sign * PROP.th / 2) < 1e-9 && p[2] === 0);
  assert(faces(1).length && faces(-1).length, 'no stem edge at the plate');
  const done = new Map(b.tris.filter((p) => p[2] === 0).map((p) => [p.slice(0, 2).map((v) => v.toFixed(6)).join(), p]));
  assert(done.size > 100, 'no bent bottom');
  const area = (tris) => { let v = 0; for (let i = 0; i < tris.length; i += 3) { const [p, q, r] = [tris[i], tris[i + 1], tris[i + 2]]; v += p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0]); } return v / 6; };
  // the wave's line is ~5% longer than the chord: at constant thickness so is the volume
  const grew = area(b.tris) / area(flat.tris);
  assert(grew > 1.025 && grew < 1.06, `volume x${grew.toFixed(3)}`);
});

Deno.test('wavy: short, low and curved walls stay flat', () => {
  for (const [len, h] of [[WAVE.minLen - 2, 60], [60, WAVE.minH - 2]]) {
    const on = wall(len, h), off = wall(len, h, { wavy: false });
    assert(!on.wavy && same(on.tris, off.tris), `${len} x ${h} changed`);
  }
  const arc = Array.from({ length: 41 }, (_, i) => [i - 20, 0.01 * (i - 20) ** 2, 60]);
  assert(waveFrame(arc, arc.map(() => 0)) === null, 'a curved line waved');
});

Deno.test('wavy: beside the part it waves less or not at all, never into it', () => {
  const box = (x0, x1, y0, y1, z0, z1) => [...blockTopo(x0, x1, y0, y1, z0, z1).pos];
  for (const near of [2.1, 1.2]) {   // the upright's face, this far off the wall's line
    const pos = new Float32Array([...box(-40, 40, -10, near + 10, 60, 64), ...box(-40, 40, near, near + 10, 5, 61)]);
    const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
    const o = { topo, rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], offset: { x: 0, y: 0, z: 0 } };
    const off = drawnWall([-30, 0, 60], [30, 0, 60], topo.pos, 0, o), on = drawnWall([-30, 0, 60], [30, 0, 60], topo.pos, 0, { ...o, wavy: true });
    assert(off.ok && on.ok, off.reason ?? on.reason);
    assert(insideCount(topo, o.rot, o.offset, on.tris) === insideCount(topo, o.rot, o.offset, off.tris), `into the part at ${near}`);
    const face = Math.max(...on.tris.filter((p) => p[2] > 6 && p[2] < 55).map((p) => p[1]));
    assert(near - face >= PROP.sideClear - 0.011, `${(near - face).toFixed(2)} mm off the upright`);
  }
});

Deno.test('wavy: a support it would newly touch keeps it flat', () => {
  const r = wall(60, 60, { waveClear: () => false });
  assert(!r.wavy && same(r.tris, wall(60, 60, { wavy: false }).tris), 'waved into a neighbour');
});

Deno.test('wavy: tall ribs stand on the bent body', () => {
  const o = { braceTall: true }, on = wall(60, 120, o), off = wall(60, 120, { ...o, wavy: false });
  assert(on.wavy && on.braces === off.braces && on.braces >= 4, `ribs ${on.braces} / ${off.braces}`);
  const f = waveFrame(on.top, on.floors), plain = wall(60, 120, { wavy: false });
  const w = waveWall(plain.tris, plain.top, plain.floors);
  const n = w.tris.length, ribs = on.tris.slice(n);
  assert(f && ribs.length, 'no ribs after the body');
  // each rib's stem edge (its highest vertices) sits within the body's thickness of the wave
  for (let i = 0; i < ribs.length; i += 1) {
    const p = ribs[i];
    if (p[2] < 90) continue;
    const [, dy] = w.shift(p[0], p[1]);
    assert(Math.abs(p[1] - dy) <= PROP.th / 2 + 0.2, `a rib stands ${Math.abs(p[1] - dy).toFixed(2)} mm off the body`);
  }
});

Deno.test('wavy: a wall standing on the part keeps its seat', () => {
  const box = (x0, x1, y0, y1, z0, z1) => [...blockTopo(x0, x1, y0, y1, z0, z1).pos];
  const pos = new Float32Array([...box(-40, 40, -20, 20, 0, 10), ...box(-40, 40, -20, 20, 60, 64)]);
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
  const o = { topo, rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], offset: { x: 0, y: 0, z: 0 } };
  const off = drawnWall([-30, 0, 60], [30, 0, 60], topo.pos, 0, o), on = drawnWall([-30, 0, 60], [30, 0, 60], topo.pos, 0, { ...o, wavy: true });
  assert(on.wavy && on.partAttached, 'not a waved wall on the part');
  const low = (r) => r.tris.filter((p) => p[2] < 10 + PROP.footGap + 1).map((p) => p.slice(0, 3).map((v) => v.toFixed(9)).join());
  const flat = new Set(low(off));
  assert(low(on).length && [...flat].every((k) => low(on).includes(k)), 'the foot moved');
  assert(isClosed(on.tris), 'open');
});

Deno.test('wavy: cutouts bend with the wall and stay closed', () => {
  try {
    const s = plate(), b = build(s, { wavyFins: true, tunables: { cutout: 'honeycomb' } });
    assert(b.wavy.waved >= 4, `waved ${b.wavy.waved}`);
    for (const f of b.fins) if (f.wave) assert(isClosed(soup(b, f)), 'open');
  } finally { fins.applyTunables({ cutout: 'none' }); }
});

// one wall beside or across another, the second waved round the first
const pair = (a, b) => {
  const topo = blockTopo(-60, 60, -40, 40, 60, 64);
  const o = { topo, rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], offset: { x: 0, y: 0, z: 0 } };
  const first = drawnWall([...a[0], 60], [...a[1], 60], topo.pos, 0, o);
  const grid = planGrid(); grid.add(first.tris, first);
  const room = (moved, flat, line) => waveRoom(grid, null, line, (g) => g.top)(moved, flat);
  return { first, second: drawnWall([...b[0], 60], [...b[1], 60], topo.pos, 0, { ...o, wavy: true, waveClear: room }) };
};

Deno.test('wavy: beside a flat wall whose foot it already overlaps, bodies stay apart', () => {
  const { first, second } = pair([[-9, 2], [9, 2]], [[-30, 0], [30, 0]]);
  assert(first.ok && second.ok, 'walls');
  const side = Math.max(...second.tris.filter((p) => p[2] > 2 && Math.abs(p[0]) < 9).map((p) => p[1]));
  assert(side <= 2 - PROP.th / 2 - PROP.sideClear + 1e-6, `the body reaches y ${side.toFixed(2)}, its neighbour starts at 1.5`);
});

Deno.test('wavy: a wall across another keeps its wave and the crossing', () => {
  const { second } = pair([[0, -30], [0, 30]], [[-30, 0], [30, 0]]);
  assert(second.wavy, 'a crossing stopped the wave');
});
