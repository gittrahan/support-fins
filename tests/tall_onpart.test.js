// GitHub #530: Auto's walls inside a cup -- a 100 mm tube with a 4 mm floor and an
// inward lip at the top -- stand ~92 mm tall on the floor, 9-13 mm long, and swayed off
// it on a bed slinger. Nothing braced them: face ribs needed the plate under them and a
// wall over BRACE.tallH, and traced spokes never asked. Pinned: such walls get face
// ribs standing on the floor at footGap, as the walls do (never lower, never over air);
// unticked (tallRibs false) builds none; a short cup's walls are left alone.
import { assert, analyze, buildTopology, fins, prop, block } from './_util.js';
import { braceTallWalls, planGrid } from '../web/fins/tall.js';
const { BRACE, PROP } = prop;

/** An octagonal cup `h` tall, revolved from its profile in 8 segments: 25 mm to its
 *  outer corners, 4 mm wall, a 4 mm floor, and a 4 mm lip in from the rim over its top
 *  4 mm (the overhang the walls hold). Like the reporter's hexagonal tube, it gets
 *  walls 10-12 mm long (a hexagon here gets 16-23 mm ones, not slim). */
function cup(h) {
  const prof = [[0, 0], [25, 0], [25, h], [17, h], [17, h - 4], [21, h - 4], [21, 4], [0, 4]];
  const N = 8, t = [];
  const at = ([r, z], k) => [r * Math.cos(2 * Math.PI * k / N), r * Math.sin(2 * Math.PI * k / N), z];
  for (let i = 0; i < prof.length; i++) {
    const a = prof[i], b = prof[(i + 1) % prof.length];
    for (let k = 0; k < N; k++) {
      const a0 = at(a, k), a1 = at(a, k + 1), b0 = at(b, k), b1 = at(b, k + 1);
      // outward winding (the profile runs counter-clockwise in r, z)
      if (a[0] > 0) t.push(...a0, ...a1, ...b0);
      if (b[0] > 0) t.push(...a1, ...b1, ...b0);
    }
  }
  const pos = new Float32Array(t);
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
  const rot = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return { topo, rot, res: analyze(topo, 45, rot) };
}
const build = (s, o = {}) => fins.buildFins(s.topo, s.res, s.rot, { mode: 'auto', bedPad: true, ...o });
/** Support vertices inside the cup's cavity (plan), in the seated frame. */
const inside = (b) => b.triangles.filter((v) => Math.hypot(v[0], v[1]) < 20.5);

Deno.test('tall on part: walls on a cup floor get face ribs standing on it (#530)', () => {
  const s = cup(100);
  const on = build(s), off = build(s, { tallRibs: false });
  const walls = off.fins.filter((f) => f.kind === 'prop' && f.height > BRACE.slimH);
  assert(walls.length >= 2, `tall walls inside the cup: ${walls.length}`);
  const vOn = inside(on), vOff = inside(off);
  assert(vOn.length > vOff.length, `ribs added inside: ${vOn.length} vs ${vOff.length}`);
  // the floor's top is z 4 here (seated frame: the cup sits on the plate): every support
  // vertex in the cavity stands footGap over it or higher -- a rib never drops into the
  // floor or reaches past its wall's own bottom
  const floorTop = 4 + PROP.footGap;
  for (const v of vOn) assert(v[2] >= floorTop - 1e-6, `support vertex at z ${v[2].toFixed(3)} under the floor gap`);
  // ...and the added ribs are tall: some vertex of them reaches well up the wall
  const offKeys = new Set(vOff.map((v) => v.join()));
  const added = vOn.filter((v) => !offKeys.has(v.join()));
  const top = Math.max(...added.map((v) => v[2]));
  assert(top > floorTop + 0.6 * (100 - 4 - floorTop), `ribs reach only ${top.toFixed(1)} mm`);
});

Deno.test('tall on part: a short cup\'s walls get none', () => {
  // 40 mm walls are under slimH and tallH: nothing braces them
  const low = cup(44);
  const a = build(low), b = build(low, { tallRibs: false });
  assert(inside(a).length === inside(b).length, `a 40 mm wall gets no ribs: ${inside(a).length} vs ${inside(b).length}`);
});

Deno.test('tall on part: planGrid separates elevated ribs from pads below while catching same-height clashes', () => {
  const g = planGrid();
  const pad = [[0, 0, 0], [10, 0, 0], [10, 10, 0.6], [0, 0, 0], [10, 10, 0.6], [0, 10, 0.6]];
  g.add(pad, null);
  const upperRib = [[4, 4, 20], [6, 4, 20], [5, 5, 90]];
  assert(!g.hits(upperRib, 1), 'an upper-shelf rib clashed with a pad far below it');
  const neighbor = [[4, 4, 25], [6, 4, 25], [5, 5, 30]];
  g.add(neighbor, 2);
  assert(g.hits(upperRib, 1), 'an upper-shelf rib ignored an adjacent support at the same height');
});

Deno.test('tall on part: elevated slim wall over a bed pad braces and keeps clear of same-shelf supports', () => {
  // Block representing an upper shelf at z = 0..60 supporting a wall at z = 60..130 (height 70)
  const pos = block(-20, 20, -20, 20, 0, 60);
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
  const rot = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const res = analyze(topo, 45, rot);
  const line = [[-4, 0, 130 - PROP.gap], [0, 0, 130 - PROP.gap], [4, 0, 130 - PROP.gap]];
  // Wall 0 has height 70 (< 60+130? yes: 0.85 * 70 = 59.5 < 60), plus a bed pad under [ -10..10 ]
  const pad = [[ -10, -10, 0], [10, -10, 0], [10, 10, 0.5], [-10, -10, 0], [10, 10, 0.5], [-10, 10, 0.5]];
  const built = braceTallWalls(topo, res, rot, {
    triangles: [], padTriangles: pad,
    fins: [{ kind: 'prop', height: 70, line, triRanges: [] }],
  });
  assert(built.tallRibs > 0, 'elevated wall over a bed pad was blocked by the pad below it');

  // Now place an adjacent support standing on the same z=60 shelf next to the wall's ribs
  const blocker = [[0, 2, 60], [1, 2, 60], [0, 2, 120], [0, 2, 60], [0, 2, 120], [1, 2, 60]];
  const blocked = braceTallWalls(topo, res, rot, {
    triangles: blocker, padTriangles: pad,
    fins: [
      { kind: 'prop', height: 70, line, triRanges: [] },
      { kind: 'prop', height: 60, braces: true, line: [[-2, 2, 120], [2, 2, 120]], triRanges: [[0, blocker.length]] },
    ],
  });
  assert(blocked.tallRibs === built.tallRibs - 1,
    `expected same-shelf neighbor to block one rib (${built.tallRibs - 1}), got ${blocked.tallRibs}`);
});
