/**
 * Pure print-layer Z-scrubber math for Section View (zero DOM dependencies).
 *
 * Layer indices are 1-based: layer 1 spans [0, firstLayer] (top at `firstLayer`),
 * layer 2 spans [firstLayer, firstLayer + layerHeight], and so on, matching
 * web/prop/levels.js's first-layer schedule.
 */

function positiveOr(v, fallback) {
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

/**
 * Total number of print layers needed to reach `maxZ` mm.
 * Always returns an integer >= 1.
 */
export function layerCount(maxZ, layerHeight, firstLayer = 0.2) {
  const lh = positiveOr(layerHeight, 0.2);
  const fl = positiveOr(firstLayer, 0.2);
  if (!Number.isFinite(maxZ) || maxZ <= fl) return 1;
  return 1 + Math.ceil(Math.max(0, maxZ - fl - 1e-6) / lh);
}

/**
 * World Z height (mm) at the top of 1-based layer `index`, rounded to 4 decimals.
 */
export function layerIndexToZ(index, layerHeight, firstLayer = 0.2) {
  const lh = positiveOr(layerHeight, 0.2);
  const fl = positiveOr(firstLayer, 0.2);
  const i = Number.isFinite(index) ? index : 1;
  return +(fl + Math.max(0, i - 1) * lh).toFixed(4);
}

/**
 * Map a world Z height (mm) to its nearest 1-based layer index, clamped to
 * [1, Math.max(1, maxLayers)].
 */
export function zToLayerIndex(z, maxLayers, layerHeight, firstLayer = 0.2) {
  const lh = positiveOr(layerHeight, 0.2);
  const fl = positiveOr(firstLayer, 0.2);
  const cap = Math.max(1, Number.isFinite(maxLayers) ? Math.floor(maxLayers) : 1);
  if (!Number.isFinite(z) || z <= fl) return 1;
  return Math.min(cap, Math.max(1, 1 + Math.round((z - fl) / lh)));
}
