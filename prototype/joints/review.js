// The clip and its slot as files to look at, built by the same modules the site will
// use. Writes print-ready STLs, a cutaway laid out for a render, and a section drawing
// taken from the solids themselves (not redrawn), so what you see is what prints.
//
//   deno run -A prototype/joints/review.js <out-folder> [clipSpec overrides as JSON]
//   deno run -A prototype/joints/review.js ~/Studio/no-glue/clip-v2 '{"grip":0.5}'
//
// The first test print (print/), all in the pose it prints in:
//   half.stl        40 x 24 x 26 block, two slots, cut face on the bed, a hole across it
//                   for a strap. Print two.
//   clip.stl        lies flat. Print four: two to use, two spare, since a clip that has
//                   clicked in does not come out again.
//   clip-loose.stl  0.05 mm slimmer all round, one dot on top. Print two, for when the
//                   plain ones will not go in.
// outline.json is the same clip and slot as flat outlines, for pull.py to pull apart.
import { chamferedPrism, clipEstimates, clipForPrint, clipOutline, clipSolid, clipSpec, slotOutline, slotRoom, slotSolid, trianglesOf, withSolids } from '../../web/joints.js';
import { writeBinarySTL } from '../../web/stl.js';

const [out, over = '{}'] = Deno.args;
if (!out) { console.error('usage: review.js <out-folder> [overrides JSON]'); Deno.exit(1); }
const s = clipSpec(JSON.parse(over));
const SIDE = 40, WIDE = 24, DEEP = 26, SPREAD = 10;        // the block, and each clip's distance from its middle
const STRAP = { r: 4, z: 17 };                  // the strap hole: past the slots, between them
const LOOSE = -0.05;

const save = async (name, solid) => {
  const path = `${out}/${name}.stl`;
  await Deno.mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
  await Deno.writeFile(path, new Uint8Array(await writeBinarySTL(trianglesOf(solid), name).arrayBuffer()));
};

/** One material's outline in the section, as an SVG path in millimetres. */
const pathOf = (section) => section.toPolygons()
  .map((ring) => 'M' + ring.map(([x, y]) => `${x.toFixed(3)},${(-y).toFixed(3)}`).join('L') + 'Z').join('');

await withSolids(async (w, own) => {
  const square = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ u: a * SIDE / 2, v: b * WIDE / 2, inner: false }));
  const slot = slotSolid(w, own, s), clip = clipSolid(w, own, s);
  const slots = own(own(slot.translate([-SPREAD, 0, 0])).add(own(slot.translate([SPREAD, 0, 0]))));
  // the strap hole prints on its side, so it is a teardrop, point away from the bed
  const drop = [[0, STRAP.r * Math.SQRT2]];
  for (let deg = 135; deg <= 405; deg += 15) drop.push([STRAP.r * Math.cos(deg * Math.PI / 180), STRAP.r * Math.sin(deg * Math.PI / 180)]);
  const hole = own(own(own(w.Manifold.extrude([drop], WIDE + 4)).rotate([90, 0, 0])).translate([0, WIDE / 2 + 2, STRAP.z]));
  const up = own(own(chamferedPrism(w, own, square, DEEP, s.mouth).subtract(slots)).subtract(hole));
  const down = own(up.rotate([180, 0, 0]));

  await save('print/half', up);
  await save('print/clip', clipForPrint(own, clip));
  const loose = clipForPrint(own, clipSolid(w, own, clipSpec({ ...JSON.parse(over), fit: LOOSE })));
  const dot = own(own(w.Manifold.cylinder(2, 0.8, 0.8, 24)).translate([0, 0, loose.boundingBox().max[2] - 0.4]));
  await save('print/clip-loose', own(loose.subtract(dot)));

  // cutaway: the near half of each block gone, one clip home and one on its way in
  const open = (m) => own(m.trimByPlane([0, 1, 0], 0));
  await save('view/up', own(open(up).translate([0, 0, 17])));
  await save('view/down', open(down));
  await save('view/clip_a', own(clip.translate([-SPREAD, 0, 0])));
  await save('view/clip_b', own(clip.translate([SPREAD, 0, 9])));

  const face = (m) => pathOf(own(own(m.rotate([-90, 0, 0])).slice(0)));
  const home = own(clip.translate([-SPREAD, 0, 0]));
  const X = -SPREAD - 9, W = 18, H = 28;
  await Deno.writeTextFile(`${out}/section.svg`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${X} ${-H / 2} ${W} ${H}" width="${W * 50}" height="${H * 50}">` +
    `<rect x="${X}" y="${-H / 2}" width="${W}" height="${H}" fill="#15181d"/>` +
    [[up, '#4b5563'], [down, '#38424f'], [home, '#ff7a1a']].map(([m, c]) => `<path d="${face(m)}" fill="${c}" fill-rule="evenodd"/>`).join('') + '</svg>');

  const flat = (pts) => pts.map((p) => [p.u, p.v]);
  await Deno.writeTextFile(`${out}/outline.json`, JSON.stringify({ spec: s, clip: flat(clipOutline(s)), slot: flat(slotOutline(s)) }));

  const e = clipEstimates(s), r = slotRoom(s), f = (x, n = 2) => x.toFixed(n);
  console.log(`[clip] ${f(2 * s.half, 1)} long x ${f(s.width + 2 * s.hook)} over the hooks x ${s.thick} thick, ${f(clip.volume() * 1.24e-3)} g in PLA`);
  console.log(`[clip] arms ${f(s.armLen, 1)} x ${s.arm}, relief ${s.relief}, core ${f(s.core)}, hooks reach ${s.grip} behind the step`);
  console.log(`[fit]  ${s.gap} a side, clip ${s.fit >= 0 ? '+' : ''}${s.fit}; the closed seam can open ${f(2 * s.slack)} before the hooks stop it`);
  console.log(`[room] each half needs ${f(r.u, 1)} x ${f(r.thick, 1)} x ${f(r.depth, 1)} deep per clip`);
  console.log(`[est.] arms stretch ${f(e.strain * 100, 1)}%, ${f(e.pushN, 0)} N to push one end in, one clip holds about ${f(e.holdN, 0)} N`);
});
