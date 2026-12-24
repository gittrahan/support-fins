import { assert, assertEquals } from 'jsr:@std/assert';
import { analyze, blockTopo, fins, rotX, tiltedBlockTopo } from './_util.js';

const baseOpts = {
  mode: 'auto',
  tines: true,
  bedPad: true,
  layerHeight: 0.2,
  tunables: { nozzle: 0.4, wallLines: 2, tineDir: 'horizontal', propGap: 0.2, cutout: 'none' },
};

function requestWorker(worker, msg) {
  return new Promise((resolve, reject) => {
    const onMessage = ({ data }) => {
      if (data.progress) return;
      cleanup();
      resolve(data);
    };
    const onError = (e) => {
      cleanup();
      reject(e instanceof Error ? e : new Error(e.message || String(e)));
    };
    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage(msg);
  });
}

Deno.test('finworker resident topology: reuses cached topology across multiple builds', async () => {
  const topo = blockTopo(-10, 10, -10, 10, -10, 10);
  const workerTopo = structuredClone(topo);

  const rot1 = rotX(35);
  const res1 = analyze(topo, 45, rot1);
  const opts1 = baseOpts;

  const rot2 = rotX(50);
  const res2 = analyze(topo, 45, rot2);
  const opts2 = { ...baseOpts, tunables: { ...baseOpts.tunables, propGap: 0.3 } };

  const expected1 = fins.buildFins(topo, res1, rot1, opts1);
  const expected2 = fins.buildFins(topo, res2, rot2, opts2);
  assert(expected1.triangles.length > 0, 'first pose should produce fin triangles');
  assert(expected2.triangles.length > 0, 'second pose should produce fin triangles');

  const worker = new Worker(new URL('../web/finworker.js', import.meta.url), { type: 'module' });
  try {
    worker.postMessage({ type: 'setTopology', topoId: 1, topology: workerTopo });

    const reply1 = await requestWorker(worker, { id: 1, topoId: 1, result: res1, rot: rot1, opts: opts1 });
    assertEquals(reply1.error, undefined);
    assertEquals(reply1.id, 1);
    assertEquals(reply1.built.triangles, expected1.triangles);
    assertEquals(reply1.built.padTriangles, expected1.padTriangles);

    const reply2 = await requestWorker(worker, { id: 2, topoId: 1, result: res2, rot: rot2, opts: opts2 });
    assertEquals(reply2.error, undefined);
    assertEquals(reply2.id, 2);
    assertEquals(reply2.built.triangles, expected2.triangles);
    assertEquals(reply2.built.padTriangles, expected2.padTriangles);
  } finally {
    worker.terminate();
  }
});

Deno.test('finworker resident topology: backward compatibility when topology is passed directly', async () => {
  const rot = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const topo = tiltedBlockTopo(-10, 10, -10, 10, -10, 10, 35);
  const workerTopo = structuredClone(topo);
  const result = analyze(topo, 45, rot);
  const expected = fins.buildFins(topo, result, rot, baseOpts);
  assert(expected.triangles.length > 0, 'tilted block should produce fin triangles');

  const worker = new Worker(new URL('../web/finworker.js', import.meta.url), { type: 'module' });
  try {
    const reply = await requestWorker(worker, { id: 10, topology: workerTopo, result, rot, opts: baseOpts });
    assertEquals(reply.error, undefined);
    assertEquals(reply.id, 10);
    assertEquals(reply.built.triangles, expected.triangles);
    assertEquals(reply.built.padTriangles, expected.padTriangles);
  } finally {
    worker.terminate();
  }
});

Deno.test('finworker resident topology: unknown topoId without topology returns error message', async () => {
  const rot = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const topo = tiltedBlockTopo(-10, 10, -10, 10, -10, 10, 35);
  const result = analyze(topo, 45, rot);

  const worker = new Worker(new URL('../web/finworker.js', import.meta.url), { type: 'module' });
  try {
    const reply = await requestWorker(worker, { id: 99, topoId: 404, result, rot, opts: baseOpts });
    assertEquals(reply.id, 99);
    assertEquals(reply.built, undefined);
    assert(typeof reply.error === 'string' && reply.error.length > 0, 'expected non-empty error string');
  } finally {
    worker.terminate();
  }
});
