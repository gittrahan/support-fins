// The clip and its slot as files to look at, built by the same modules the site will
// use. Writes print-ready STLs, a cutaway laid out for a render, and a section drawing
// taken from the solids themselves (not redrawn), so what you see is what prints.
//
//   deno run -A prototype/joints/review.js <out-folder> [clipSpec overrides as JSON]
//   deno run -A prototype/joints/review.js ~/Studio/no-glue/clip-v2 '{"grip":0.5}'
//
// The test print (print/), all in the pose it prints in. The halves are also the pull-test
// pieces: any rig that ends in a 3/8 in shackle at each side can take them.
//   half.stl        40 x 24 block, two slots, cut face on the bed, and a 15 mm thick tab on
//                   top with a 12 mm hole. A 3/8 in shackle opens 16.7 mm and its pin is
//                   11.1 mm. Print two.
//   clip.stl        lies flat, ridge up. Print four: two to use, two spare, since a clip that
//                   has clicked in does not come out again.
//   clip-loose.stl  0.05 mm slimmer all round, one dot on top. Print two, for when the
//                   plain ones will not go in.
// outline.json is the same clip and slot as flat outlines, for pull.py to pull apart.
import { clipEstimates, clipForPrint, clipOutline, clipSolid, clipSpec, slotOutline, slotRoom, slotSolid, trianglesOf, withSolids } from '../../web/joints.js';
import { writeBinarySTL } from '../../web/stl.js';

const [out, over = '{}'] = Deno.args;
if (!out) { console.error('usage: review.js <out-folder> [overrides JSON]'); Deno.exit(1); }
const s = clipSpec(JSON.parse(over));
const SIDE = 40, WIDE = 24, SPREAD = 10;        // the block, and each clip's distance from its middle
const DEEP = Math.ceil(slotRoom(s).depth + 2);  // solid past the slots before the tab starts
// The tab. Its hole is a teardrop with the point up, and the pin bears near the point, so
// the plastic over it is as deep as the shackle allows (36.5 mm from pin to bow).
// The hole sits far enough out that the shackle's eyes (23 mm across) clear the slope.
const TAB = { wide: 32, thick: 15, r: 6, over: 11, foot: 4.5 };
const HOLE = DEEP + 15.5, TOP = HOLE + TAB.r + TAB.over;
const LOOSE = -0.05;
const EDGE = { wide: 0.2, ends: 0.4 };          // bevel round the cut face, against elephant's foot

const save = async (name, solid) => {
  const path = `${out}/${name}.stl`;
  await Deno.mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
  await Deno.writeFile(path, new Uint8Array(await writeBinarySTL(trianglesOf(solid), name).arrayBuffer()));
};

/** One material's outline in the section, as an SVG path in millimetres. */
const pathOf = (section) => section.toPolygons()
  .map((ring) => 'M' + ring.map(([x, y]) => `${x.toFixed(3)},${(-y).toFixed(3)}`).join('L') + 'Z').join('');

await withSolids(async (w, own) => {
  const slot = slotSolid(w, own, s), clip = clipSolid(w, own, s);
  const slots = own(own(slot.translate([-SPREAD, 0, 0])).add(own(slot.translate([SPREAD, 0, 0]))));
  // Each half's edge bevel is half the groove you see at the closed seam. It is its own
  // number, not the slot's mouth: the mouth went to 0.8 for the collar and took the groove
  // to 1.6 mm with it. The wide sides try a finer line; the ends keep print 2's to compare.
  const e0 = SIDE / 2, e1 = WIDE / 2, at = (z) => [Math.max(0, EDGE.ends - z), Math.max(0, EDGE.wide - z)];
  const rim = (z, top) => { const [a, b] = at(z), h = top ? DEEP - z : z; return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [i * (e0 - a), j * (e1 - b), h]); };
  const block = own(w.Manifold.hull([0, EDGE.wide, EDGE.ends].flatMap((z) => [...rim(z), ...rim(z, true)])));
  // the tab narrows as it climbs, so it needs no support, and the slope spreads the pull
  const slab = (x, y, z) => [[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]];
  const x = TAB.wide / 2, y = TAB.thick / 2, f0 = TAB.foot;
  const foot = own(w.Manifold.hull([...slab(x + f0 - 1, y + f0 - 1, DEEP - 1.5), ...slab(x + f0 - 1, y + f0 - 1, DEEP - 0.5), ...slab(x - 0.5, y - 0.5, DEEP + f0)]));
  const tab = own(w.Manifold.hull([...slab(x, y, DEEP - 1), ...slab(x, y, TOP - 5), ...slab(x - 5, y, TOP - 0.01), ...slab(x - 5.5, y - 0.5, TOP)]));
  const drop = [[0, TAB.r * Math.SQRT2]];
  for (let deg = 135; deg <= 405; deg += 15) drop.push([TAB.r * Math.cos(deg * Math.PI / 180), TAB.r * Math.sin(deg * Math.PI / 180)]);
  const hole = own(own(own(w.Manifold.extrude([drop], WIDE + 4)).rotate([90, 0, 0])).translate([0, WIDE / 2 + 2, HOLE]));
  const up = own(own(own(own(block.add(foot)).add(tab)).subtract(slots)).subtract(hole));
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
  const X = -SPREAD - 9, W = 18, H = 31;
  await Deno.writeTextFile(`${out}/section.svg`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${X} ${-H / 2} ${W} ${H}" width="${W * 50}" height="${H * 50}">` +
    `<rect x="${X}" y="${-H / 2}" width="${W}" height="${H}" fill="#15181d"/>` +
    [[up, '#4b5563'], [down, '#38424f'], [home, '#ff7a1a']].map(([m, c]) => `<path d="${face(m)}" fill="${c}" fill-rule="evenodd"/>`).join('') + '</svg>');

  const flat = (pts) => pts.map((p) => [p.u, p.v]);
  await Deno.writeTextFile(`${out}/outline.json`, JSON.stringify({ spec: s, clip: flat(clipOutline(s)), slot: flat(slotOutline(s)) }));

  const e = clipEstimates(s), r = slotRoom(s), f = (x, n = 2) => x.toFixed(n);
  console.log(`[clip] ${f(2 * s.half, 1)} long x ${f(s.width + 2 * s.hook)} over the hooks x ${s.thick} thick, ${f(clip.volume() * 1.24e-3)} g in PLA`);
  console.log(`[half] ${SIDE} x ${WIDE} x ${f(TOP, 1)}, tab ${TAB.thick} thick, hole ${2 * TAB.r} at ${f(HOLE, 1)}, ${f(up.volume() / 1000, 1)} cm3 solid`);
  console.log(`[clip] arms ${f(s.armLen, 1)} x ${s.arm}, relief ${s.relief}, core ${f(s.core)}, hooks reach ${s.grip} behind the step`);
  console.log(`[fit]  ${s.gap} a side, clip ${s.fit >= 0 ? '+' : ''}${s.fit}; rails stand ${s.crush} past the wall, the ridge ${f(s.thick + s.ridge - s.thick - 2 * s.gap)}`);
  console.log(`[room] each half needs ${f(r.u, 1)} x ${f(r.thick, 1)} x ${f(r.depth, 1)} deep per clip`);
  console.log(`[est.] arms stretch ${f(e.strain * 100, 1)}%, ${f(e.pushN, 0)} N to push one end in, one clip holds about ${f(e.holdN, 0)} N`);
});
