// "Try a sample model" is most people's first look: the file it loads exists, Auto holds
// it as it lands, and the tip that another way up is better has nothing to say.
import { assert, assertEquals } from 'jsr:@std/assert';
import { readSTL } from '../web/stl.js';
import { buildTopology, analyze } from '../web/overhangs.js';
import { suggestOrientations } from '../web/orient.js';
import { measurePose } from '../web/measurepose.js';
import { orientNudge } from '../web/orient-nudge.js';

const WEB = new URL('../web/', import.meta.url);
const UP = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const PLA = 1.24 / 1000;   // g per mm³

const io = await Deno.readTextFile(new URL('ui/io.js', WEB));
const file = io.match(/for \(const id of \['drop-sample', 'empty-sample'\]\)[\s\S]*?loadURL\('([^']+)'\)/)?.[1];

Deno.test('the sample model is a part, not a test print, and prints well as it loads', async () => {
  assert(file && !file.startsWith('calibration/'), `the sample is ${file}`);
  const array = readSTL(await Deno.readFile(new URL(file, WEB)));
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array } : null) });
  const figures = { opts: { mode: 'auto', bedPad: true } };
  const { overArea } = analyze(topo, 45, UP);
  const now = measurePose(topo, UP, { figures });
  assert(now.walls >= 5, `${now.walls} fins`);
  assert(now.bare < 5, `${now.bare} mm² left bare`);

  const { candidates } = suggestOrientations(topo, { top: 3, threshold: 45 });
  assert(candidates.length > 0);
  for (const best of candidates) {
    const m = measurePose(topo, best.rot, { figures });
    assertEquals(orientNudge({
      overArea, grams: now.volume * PLA, best, bestGrams: m.volume * PLA, bestWalls: m.walls,
      bare: now.bare, bestBare: m.bare,
    }), null);
    // and not by a hair: a small engine change shouldn't bring the tip up
    assert(m.volume > now.volume * 0.75, `${m.volume} mm³ against ${now.volume}`);
  }
});
