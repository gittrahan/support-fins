// HOW MANY WALLS the reference parts get. The rest of the suite pins what makes
// a wall right (closed, clear of the part, gripping), not where walls go -- so a
// placement change can add two walls to a plain cube with every test green (#143:
// Matthew saw it in the test build first). A change that moves walls on purpose
// updates these numbers in the same PR, where review sees it; one that didn't
// mean to fails here. Wall COUNTS only: tine counts shift with float noise
// (plugins/shared/ENGINE-SENSITIVITY.md). Auto, bed pad, default coverage.
import { loadModel, analyze, fins, rotX, rotY, assert } from './_util.js';

const PINS = [
  // model, pose, rotation, walls
  ['cube', 'X25', rotX(25), 4],       // the end rows move out flush to the free edges, re-spaced at the pitch (#143 had added two beside them)
  ['cube', 'X35', rotX(35), 4],       // flush on every overhang now, not only up to 30deg (#269: X35-X44 kept a 6.7 mm bare strip)
  ['cube', 'X40', rotX(40), 4],
  ['cube', 'X60', rotX(60), 4],
  ['cube', 'Y35', rotY(35), 4],
  ['lbracket', 'X35', rotX(35), 5],   // the plugins' reference part (plugins/*/tests pin its tines too)
  ['lbracket', 'Y35', rotY(35), 5],
  ['ramp', 'X45', rotX(45), 0],
  ['wedge', 'X45', rotX(45), 0],
  ['tube', 'X25', rotX(25), 4],
  ['arch', 'X25', rotX(25), 5],       // likewise (#143 had 6, doubled at the edges)
];

for (const [name, pose, rot, want] of PINS) {
  Deno.test(`layout: ${name} ${pose} gets ${want} walls`, () => {
    const topo = loadModel(name), res = analyze(topo, 45, rot);
    const got = fins.buildFins(topo, res, rot, { mode: 'auto', traced: false, bedPad: true, tines: true, coverage: 0.5 }).props.length;
    assert(got === want, `${name} ${pose}: ${got} walls, pinned ${want} -- if the change is meant, update the pin`);
  });
}

// Sway on withholds flush end rows past 30deg (PROP.edgeFlatDegSway): a flush end wall stands
// where the braces go, and the braces win. The cube at X40 keeps main's 3 walls at the
// thirds and both its braces; with Sway off it gets 4, flush to both side edges.
Deno.test('layout: cube X40 with Sway on keeps 3 walls and both braces', () => {
  const topo = loadModel('cube'), rot = rotX(40), res = analyze(topo, 45, rot);
  const b = fins.buildFins(topo, res, rot, { mode: 'auto', traced: false, bedPad: true, tines: true, coverage: 0.5, sway: { on: true } });
  assert(b.props.length === 3, `${b.props.length} walls with Sway on, pinned 3`);
  assert(b.sway?.count === 2, `${b.sway?.count} sway braces, pinned 2`);
});
