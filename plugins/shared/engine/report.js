// The one-line result every host shows, from computeFins' stats: what was placed
// and -- quality first -- what wasn't: overhangs too shallow for a fin this way up,
// Full coverage's red its walls left bare, and pieces that start in mid-air. Same
// facts as the website's readout (web/ui/readout.js), shorter.
//
// Python hosts have the same line in py/supportfins_host.py host_report; keep the
// two word for word (plugins/cli/tests/cli.test.js checks them against each other
// when python3 is on the PATH).

// Python's f"{x:.1f}": an exact tie rounds to even (4.25 -> 4.2), where toFixed rounds up.
function oneDecimal(x) {
  const t = x * 10;
  const f = Math.floor(t);
  const r = t - f === 0.5 ? (f % 2 === 0 ? f : f + 1) : Math.round(t);
  return (r / 10).toFixed(1);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function supportDiagnosticLine(stats) {
  if (stats.supportCheck === 'incomplete') return 'support-section checks are incomplete; inspect all supports in the slicer';
  if (stats.supportCheck === 'unavailable') return 'support-section checks are unavailable for these settings';
  if (stats.supportFindings) return `${plural(stats.supportFindings, 'support-section finding', 'support-section findings')} ${stats.supportFindings === 1 ? 'needs' : 'need'} slicer inspection (first at ${oneDecimal(stats.supportFirstZ)} mm)`;
  return '';
}

/** @param {object} stats  computeFins(...).stats */
export function reportLine(stats) {
  const walls = (stats.braces || 0) + (stats.props || 0);   // tined + plain, as the site counts
  let head = `${plural(walls, 'wall', 'walls')}, ${plural(stats.tines || 0, stats.pins ? 'pin' : 'tine', stats.pins ? 'pins' : 'tines')}`;
  // Sway braces hold the tall sides, not an overhang: never added to the walls.
  if (stats.swayBraces) head += `, ${plural(stats.swayBraces, 'sway brace', 'sway braces')}`;
  const parts = [head];
  const support = supportDiagnosticLine(stats);
  if (support) parts.push(support);
  if (stats.smallHoleRegions) {
    parts.push(`${plural(stats.smallHoleRegions, 'small-hole ceiling', 'small-hole ceilings')} left unsupported for bridging`);
  }
  // the host took the steps off the part (Bridge counterbores): no fins there, flat
  if (stats.counterbores) parts.push(`${plural(stats.counterbores, 'counterbore', 'counterbores')} bridged in steps`);
  if (stats.counterboresModelled) parts.push(`${plural(stats.counterboresModelled, 'counterbore', 'counterbores')} left as modelled (the recess isn't convex)`);
  if (stats.seatingSkipped) parts.push(`Landing unchanged on ${plural(stats.seatingSkipped, 'wall', 'walls')}; no verified correction, inspect support starts in the slicer`);
  if (stats.anchorsSkipped) parts.push(`Line anchors skipped on ${plural(stats.anchorsSkipped, 'wall', 'walls')}; ordinary gap-only walls retained`);
  const unserved = stats.unserved || 0;
  if (unserved) {
    parts.push(`${unserved} overhang${unserved === 1 ? ' is' : 's are'} too shallow `
      + 'for a fin this way up (tilt the part steeper)');
  }
  // Full coverage's red its walls didn't reach (the site's readout says the same)
  const fullBare = stats.fullBare || 0;
  if (stats.fullCapped) {
    parts.push(`Full coverage stopped at its wall limit with ${fullBare} mm² of overhang still bare (rotate the part)`);
  } else if (fullBare) {
    parts.push(`${fullBare} mm² of overhang no wall can reach this way up (tilt the part)`);
  }
  const floating = stats.floating || 0;
  if (floating) {
    const drop = oneDecimal(Number(stats.floatingDrop || 0));
    parts.push((floating === 1
      ? `one piece isn't joined to the rest: it starts ${drop} mm up`
      : `${floating} pieces aren't joined to the rest: the first starts ${drop} mm up`)
      + ', held only by supports');
  }
  return parts.join('; ');
}
