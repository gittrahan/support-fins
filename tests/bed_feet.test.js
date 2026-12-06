// ADD MISSING FIN FEET (Orca's widenBedFeet): a wall standing partly on the part and
// partly on the plate gets the standard foot where it stands on open plate. Off by
// default; on, the added solid is a flat foot on the plate, clear of the part.
import { analyze, loadModel, fins, prop, insidePart, rotX, assert } from './_util.js';
import { siteOpts } from './_scene.js';

const { PROP } = prop;
const topo = loadModel('portal'), rot = rotX(60);
const res = analyze(topo, 45, rot);

function build(widenBedFeet) {
  const o = siteOpts();
  if (widenBedFeet !== undefined) o.tunables = { ...o.tunables, widenBedFeet };
  return fins.buildFins(topo, res, rot, o);
}

// buildFins' triangles: a flat list of [x, y, z] points, three to a triangle
const key = (t, i) => t.slice(i, i + 3).flat().map((v) => v.toFixed(4)).join();

Deno.test('bed feet: off by default, and the default build is the off build', () => {
  const a = build(), b = build(false);
  assert(a.triangles.length === b.triangles.length, 'no key and false built differently');
  assert(PROP.widenBedFeet === false, 'option left on after an off build');
});

Deno.test('bed feet: on, portal X60 gets plate feet that stay flat and out of the part', () => {
  const off = build(false), on = build(true);
  assert(on.propCount === off.propCount, `walls changed: ${off.propCount} -> ${on.propCount}`);
  const had = new Set();
  for (let i = 0; i < off.triangles.length; i += 3) had.add(key(off.triangles, i));
  const added = [];
  for (let i = 0; i < on.triangles.length; i += 3) {
    if (!had.has(key(on.triangles, i))) added.push(...on.triangles.slice(i, i + 3));
  }
  assert(added.length > 0, 'no feet added');
  for (const [x, y, z] of added) {
    assert(z > -1e-6 && z < PROP.baseH + 1e-6, `foot vertex at z ${z}, outside 0..baseH`);
    assert(!insidePart(topo, rot, res.offset, x, y, z), `foot vertex inside the part at ${x},${y},${z}`);
  }
  build(false);  // leave module state as the other tests expect
});
