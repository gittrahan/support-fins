// The Support gap in whole layers (one rule for the page, ui/settings.js, and the
// plugins and CLI, plugins/shared/engine/seat.js).
//
// A slicer prints whole layers, so the air between a support's top and the part can
// only be whole empty layers. A gap that isn't a multiple of the layer height prints as
// more or fewer depending on where the underside falls between two layers: 0.2 mm at
// 0.28 mm layers left NO empty layer under half the ledges sliced (PrusaSlicer and
// OrcaSlicer, the same counts), which welds. A multiple always prints as itself: both
// faces move by the same number of layers.

export const GAP_LAYERS = Object.freeze([1, 2, 3]);
/** mm Auto stays near: one empty 0.2 mm layer won the gap coupon (PLA, 2026-10-06). */
export const GAP_TARGET = 0.2;
/** mm the field stops at: the widest gap the coupon tried. One layer is always offered. */
export const GAP_MOST = 0.6;

const mm = (n, layerHeight) => Math.round(n * layerHeight * 1e4) / 1e4;   // 3 x 0.2 is 0.6

/** The whole layers (at least 1) nearest `gap` mm; halfway goes up, the safer release. */
export const nearestLayers = (gap, layerHeight) => Math.max(1, Math.floor(gap / layerHeight + 0.5 + 1e-6));

/** `gap` mm moved to the nearest whole layers, as mm. */
export const wholeGap = (gap, layerHeight) => mm(nearestLayers(gap, layerHeight), layerHeight);

/** Is `n` layers offered at this layer height? */
export const gapFits = (n, layerHeight) => n === 1 || n * layerHeight <= GAP_MOST + 1e-6;

/** The field's value ('auto' or a layer count, a string) as mm. */
export const gapMm = (choice, layerHeight) => (choice === 'auto'
  ? wholeGap(GAP_TARGET, layerHeight) : mm(Number(choice), layerHeight));

/** A gap saved while the field was in mm (0.1 to 0.4) as the field's value now: the old
 *  default is Auto, anything else its nearest whole layers. A value the field already
 *  has comes back as it is; one it can't read, null. */
export function gapChoice(saved, layerHeight) {
  const v = String(saved);
  if (v === 'auto' || GAP_LAYERS.some((n) => String(n) === v)) return v;
  const gap = Number(v);
  if (!(gap > 0 && gap < 1 && layerHeight > 0)) return null;
  if (Math.abs(gap - GAP_TARGET) < 1e-9) return 'auto';
  const n = Math.min(GAP_LAYERS.at(-1), nearestLayers(gap, layerHeight));
  return String(GAP_LAYERS.filter((k) => k <= n && gapFits(k, layerHeight)).at(-1));
}
