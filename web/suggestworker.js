// Off-main-thread Suggest orientation.
//
// suggestOrientations analyses every candidate pose and then runs a full support
// build on the finalists to score them. On a 250k-face figure that was 15-35 s with
// the page frozen (no orbit, no Cancel, the browser offering to kill the tab). It
// is pure mesh math like buildFins, so it runs here, the way finworker.js runs the
// support build.
//
// The finalists' builds read the engine's settings (gap, pad, nozzle, wall lines,
// ...), and this Worker has its own copy of those modules that never sees the
// page's fields -- so the page sends the same tunables an Auto build sends, and
// they are applied before ranking. Without that a changed Support gap would rank
// with the default gap.
import { applyTunables } from './fins.js';
import { suggestOrientations } from './orient.js';
import { measurePoses } from './measurepose.js';

self.onmessage = (e) => {
  const { id, topology, threshold, tunables, figures, uncut } = e.data;
  try {
    applyTunables(tunables);
    // progress after every pose, shown on the Suggest button
    const onProgress = (f) => self.postMessage({ id, progress: f });
    const ranked = suggestOrientations(topology, { top: 3, threshold, onProgress });
    self.postMessage({ id, ranked });
    // then what a click on each listed pose would build, filled in as each one lands
    // (`uncut`: the part as modelled, when the one ranked has counterbore steps)
    if (figures) measurePoses(uncut ?? topology, ranked.candidates, { threshold, figures,
      onMeasured: (i, m) => self.postMessage({ id, measured: { i, figure: m } }) });
    self.postMessage({ id, done: true });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.stack) || err) });
  }
};
