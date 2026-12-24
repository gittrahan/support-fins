/**
 * Which clearance settings have nothing to act on in the supports on screen
 * (GitHub #526: "many of the parameters I change for clearances do nothing").
 * Pure, so tests can hold it to what the engine builds; ui/clearnotes.js shows it.
 *
 * - bottom: no support stands on the part, the only place Bottom gap and Line
 *   anchors act (a foot on the plate has no gap). Another gap can still make the
 *   engine pick walls that do stand on it (the torus), so the note says where the
 *   settings act, not that changing them does nothing.
 * - pad: the Custom pad fields show, but this part needed no pad.
 *
 * `built` is Auto's or Full coverage's build (in Draw, only its pad counts: pass
 * `walls: false`), `drawn` the hand-placed supports standing. With no supports at
 * all there is nothing to explain, and the readout says why there are none.
 */
export function idleClearances({ built, drawn = [], walls = true, padStyle }) {
  if (!built) return { bottom: false, pad: false };
  const props = walls ? built.props ?? [] : [];
  const any = props.length > 0 || drawn.length > 0;
  // a gusset hangs off the part's side, so it counts as standing on it
  const onPart = props.some((p) => p.partAttached)
    || drawn.some((w) => w.kind === 'gusset' || w.info?.partAttached);
  return { bottom: any && !onPart, pad: padStyle === 'custom' && !built.pad };
}
