/**
 * What a test print's result sets (Calibrate menu ▸ Apply test print results).
 * Pure: `picks` is { angle, gap, grip, pad, cutout }, each '' for "No change" or what
 * is written on the print; returns { setting's id: value } for those picked alone, so
 * a result never touches a setting its print says nothing about. What each print is
 * read for: docs/CALIBRATION.md.
 */
export const RESULTS = {
  angle: (v) => ({ thr: String(Math.min(70, Math.max(30, Number(v)))) }),       // the slider's range
  gap: (v) => ({ gap: v }),                                                     // in whole layers
  grip: (v) => (v === 'off' ? { tines: false } : { tines: true, 'tine-density': v }),
  // the gap was printed with these three; Custom starts from the preset showing before
  pad: (v) => ({ 'bed-pad': 'custom', 'pad-h': '0.2', 'pad-gap': v, 'pad-grip': '0', 'pad-margin': '4' }),
  cutout: (v) => ({ cutout: v }),
};

export function resultSettings(picks) {
  const out = {};
  for (const [k, set] of Object.entries(RESULTS)) if (picks[k]) Object.assign(out, set(picks[k]));
  return out;
}
