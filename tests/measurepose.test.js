// The figures on a Suggest row (web/measurepose.js) are what clicking that row
// builds: the page's mode and settings, the fins removed by hand, the bed pad.
import { WEB, assert, assertClose, loadModel, analyze, fins } from './_util.js';
import * as THREE from '../web/vendor/three/three.module.js';

const { measurePose, measurePoses, measurable, meshVolumeMM3, landedRot } =
  await import(`${WEB}measurepose.js`);
const { suggestOrientations } = await import(`${WEB}orient.js`);
const { assignKeys } = await import(`${WEB}ui/finkeys.js`);
const { buildFins } = fins;

/** The page's build of `rot`, and what its receipt would weigh: every fin it
 *  shows, and the pad. */
function click(topo, rot, opts, removed = []) {
  const posed = landedRot(rot);
  const b = buildFins(topo, analyze(topo, 45, posed), posed, opts);
  const records = assignKeys(b.fins.map((f) => ({ ...f })));
  const tris = [];
  let walls = 0;
  for (const r of records) {
    if (removed.includes(r.sig)) continue;
    walls++;
    for (const [lo, hi] of r.triRanges) for (let i = lo; i < hi; i++) tris.push(b.triangles[i]);
  }
  return { walls, volume: meshVolumeMM3([...tris, ...b.padTriangles]), records, built: b };
}

const topo = loadModel('torus');
const { candidates } = suggestOrientations(topo, { top: 3 });

for (const mode of ['auto', 'full']) {
  Deno.test(`measurePoses: ${mode} figures are that mode's build, pad included`, () => {
    const opts = { mode, bedPad: true };
    const got = [];
    measurePoses(topo, candidates, { figures: { opts }, onMeasured: (i, m) => got.push([i, m]) });
    assert(got.length === candidates.filter(measurable).length && got.length > 0, `${got.length} measured`);
    for (const [i, m] of got) {
      const want = click(topo, candidates[i].rot, opts);
      assert(m.walls === want.walls, `pose ${i}: ${m.walls} fins, the build has ${want.walls}`);
      assertClose(m.volume, want.volume, 1e-6, `pose ${i} volume`);
    }
  });
}

Deno.test('measurePose: a removed fin is left out of the count and the grams', () => {
  const opts = { mode: 'auto', bedPad: true }, { rot } = candidates[0];
  const all = click(topo, rot, opts);
  const removed = [all.records[0].sig];
  const got = measurePose(topo, rot, { figures: { opts, removed } });
  const want = click(topo, rot, opts, removed);
  assert(got.walls === want.walls && got.walls === all.walls - 1, `${got.walls} of ${all.walls}`);
  assertClose(got.volume, want.volume, 1e-6, 'volume');
  assert(got.volume < all.volume, 'the removed fin still weighs');
});

Deno.test('measurePose: Draw mode adds only the pad', () => {
  const { rot } = candidates[0];
  const got = measurePose(topo, rot, { figures: { opts: { mode: 'draw', bedPad: true } } });
  const b = buildFins(topo, analyze(topo, 45, landedRot(rot)), landedRot(rot), { mode: 'draw', bedPad: true });
  assert(got.walls === null, `${got.walls} walls`);   // unknown: a row shows no count
  assertClose(got.volume, meshVolumeMM3(b.padTriangles), 1e-6, 'volume');
});

Deno.test('landedRot is what the page holds after turning the part that way', () => {
  const q = new THREE.Quaternion(), m4 = new THREE.Matrix4(), m3 = new THREE.Matrix3();
  const poses = [...candidates.map((c) => c.rot), [1, 0, 0, 0, -1, 0, 0, 0, -1],
    [-1, 0, 0, 0, 1, 0, 0, 0, -1], [-1, 0, 0, 0, -1, 0, 0, 0, 1], [0, 0, -1, 0, 1, 0, 1, 0, 0]];
  for (const r of poses) {
    m4.set(r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, 0, 0, 0, 1);
    q.setFromRotationMatrix(m4);
    const want = m3.setFromMatrix4(m4.makeRotationFromQuaternion(q)).elements;
    const got = landedRot(r);
    assert(want.every((v, i) => v === got[i]), `${got} vs ${want}`);
  }
});
