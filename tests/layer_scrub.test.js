// Pure print-layer Z-scrubber math (web/layerscrub.js): layer counts, 1-based
// layer-to-Z heights, Z-to-layer clamping, and round-trip consistency across
// standard, custom first-layer, and fine layer schedules.
import { assert } from './_util.js';
import { layerCount, layerIndexToZ, zToLayerIndex } from '../web/layerscrub.js';

Deno.test('layerCount: standard 0.2 / 0.2 schedule and float-noise boundary tolerance', () => {
  assert(layerCount(0.2, 0.2) === 1, 'exact first layer');
  assert(layerCount(0.1, 0.2) === 1, 'shorter than first layer');
  assert(layerCount(0, 0.2) === 1, 'zero height clamps to 1');
  assert(layerCount(-3, 0.2) === 1, 'negative height clamps to 1');
  assert(layerCount(0.4, 0.2) === 2, 'exact 2 layers');
  assert(layerCount(0.4000001, 0.2) === 2, 'tiny float overshoot stays at 2');
  assert(layerCount(0.41, 0.2) === 3, 'past layer 2 needs layer 3');
  assert(layerCount(20, 0.2) === 100, '20 mm at 0.2/0.2 is 100 layers');
  assert(layerCount(20, 0.2, 0.2) === 100, 'explicit default firstLayer matches');
});

Deno.test('layerCount: custom first layer 0.2 / 0.28 and fine 0.08 / 0.2', () => {
  assert(layerCount(0.28, 0.2, 0.28) === 1, '0.28 mm fits in first layer');
  assert(layerCount(0.48, 0.2, 0.28) === 2, '0.48 mm is 2 layers (0.28 + 0.20)');
  assert(layerCount(0.49, 0.2, 0.28) === 3, '0.49 mm needs 3rd layer');
  assert(layerCount(20, 0.2, 0.28) === 100, '20 mm at 0.2/0.28: 1 + ceil(19.72/0.2) = 100');

  assert(layerCount(0.2, 0.08, 0.2) === 1, 'fine 0.08/0.2 at 0.2 mm is 1 layer');
  assert(layerCount(0.28, 0.08, 0.2) === 2, 'fine 0.08/0.2 at 0.28 mm is 2 layers');
  assert(layerCount(10, 0.08, 0.2) === 124, '10 mm at 0.08/0.2: 1 + ceil(9.8/0.08) = 124');
});

Deno.test('layerIndexToZ: 1-based heights with clean 4-decimal rounding', () => {
  assert(layerIndexToZ(1, 0.2) === 0.2, 'L1 = 0.2');
  assert(layerIndexToZ(2, 0.2) === 0.4, 'L2 = 0.4');
  assert(layerIndexToZ(3, 0.2) === 0.6, 'L3 = 0.6 (no 0.6000000000000001)');
  assert(layerIndexToZ(100, 0.2) === 20, 'L100 = 20');
  assert(layerIndexToZ(0, 0.2) === 0.2, 'index < 1 clamps to first layer');
  assert(layerIndexToZ(-5, 0.2) === 0.2, 'negative index clamps to first layer');

  assert(layerIndexToZ(1, 0.2, 0.28) === 0.28, 'custom first layer L1');
  assert(layerIndexToZ(2, 0.2, 0.28) === 0.48, 'custom first layer L2');
  assert(layerIndexToZ(10, 0.2, 0.28) === 2.08, 'custom first layer L10');

  assert(layerIndexToZ(1, 0.08, 0.2) === 0.2, 'fine L1 = 0.2');
  assert(layerIndexToZ(2, 0.08, 0.2) === 0.28, 'fine L2 = 0.28');
  assert(layerIndexToZ(3, 0.08, 0.2) === 0.36, 'fine L3 = 0.36');
  assert(layerIndexToZ(100, 0.08, 0.2) === 8.12, 'fine L100 = 8.12');
});

Deno.test('zToLayerIndex: clamping and nearest-layer mapping', () => {
  assert(zToLayerIndex(-5, 100, 0.2) === 1, 'below bed clamps to 1');
  assert(zToLayerIndex(0, 100, 0.2) === 1, 'z = 0 clamps to 1');
  assert(zToLayerIndex(0.2, 100, 0.2) === 1, 'z = firstLayer maps to 1');
  assert(zToLayerIndex(0.25, 100, 0.2) === 1, 'closer to L1 than L2');
  assert(zToLayerIndex(0.31, 100, 0.2) === 2, 'closer to L2 than L1');
  assert(zToLayerIndex(50, 100, 0.2) === 100, 'above part clamps to maxLayers');
  assert(zToLayerIndex(10, 0, 0.2) === 1, 'maxLayers <= 0 still clamps to 1');

  assert(zToLayerIndex(0.28, 100, 0.2, 0.28) === 1, 'custom first layer L1');
  assert(zToLayerIndex(0.48, 100, 0.2, 0.28) === 2, 'custom first layer L2');
  assert(zToLayerIndex(0.1, 100, 0.2, 0.28) === 1, 'below custom first layer clamps to 1');

  assert(zToLayerIndex(0.28, 200, 0.08, 0.2) === 2, 'fine L2');
  assert(zToLayerIndex(0.36, 200, 0.08, 0.2) === 3, 'fine L3');
});

Deno.test('round-trip consistency across standard, custom first layer, and fine schedules', () => {
  const cases = [
    { maxZ: 20, lh: 0.2, fl: 0.2 },
    { maxZ: 20, lh: 0.2, fl: 0.28 },
    { maxZ: 15, lh: 0.08, fl: 0.2 },
    { maxZ: 30, lh: 0.12, fl: 0.24 },
  ];
  for (const { maxZ, lh, fl } of cases) {
    const total = layerCount(maxZ, lh, fl);
    assert(layerIndexToZ(total, lh, fl) >= maxZ - 1e-6, `top layer reaches maxZ (${lh}/${fl})`);
    if (total > 1) {
      assert(layerIndexToZ(total - 1, lh, fl) < maxZ - 1e-6, `penultimate layer below maxZ (${lh}/${fl})`);
    }
    for (let i = 1; i <= total; i++) {
      const z = layerIndexToZ(i, lh, fl);
      const back = zToLayerIndex(z, total, lh, fl);
      assert(back === i, `round-trip failed for L${i} (${lh}/${fl}): z=${z} -> L${back}`);
    }
  }
});
