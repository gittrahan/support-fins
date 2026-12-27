/** Settings saved in a unit a field no longer uses, in the unit it has now. */

/** "Brace walls above" was in cm, as `tall-ribs-height`; it is `tall-ribs-mm` now. The
 *  new name is what tells the two apart: 80 was 80 cm in an old file. */
export function withTallRibs(form) {
  const { 'tall-ribs-height': cm, ...rest } = form;
  if (cm === undefined || rest['tall-ribs-mm'] !== undefined) return rest;
  const mm = typeof cm === 'string' && cm.trim() !== '' ? Number(cm) * 10 : NaN;
  return Number.isFinite(mm) ? { ...rest, 'tall-ribs-mm': String(+mm.toFixed(3)) } : rest;
}
