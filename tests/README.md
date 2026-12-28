# Support-engine tests

Fast, offline invariant tests for the geometry the tool bakes into an STL. Pure
geometry in, triangle soup out -- so every test builds something and asserts a
property no future change may quietly break.

**`provenance.test.js`** pins the opt-in 3MF component metadata and subtraction
source-face hints used by project processing. It checks repeated/nested parts,
mirrored corner order, material identities and raw facet attributes, empty
cutters, and missing/cyclic dependencies. Asking for provenance must leave the
existing geometry and ordinary reader result unchanged. A boolean source-face
ID is not a paint mapping: consumers still need to verify geometric containment
before transferring triangle-relative painting to a split face.

```sh
deno test --allow-read tests/
```

## What's pinned (and why it exists)

**`sweep_slow.test.js`** -- the sweep gate's speed rule (`prototype/sweep/compare.js`):
a case more than 2x the base's time and over 1 s blocks, even when its output is
identical; under either threshold it passes; re-timed runs judge each side on its
best run, so a load spike clears and a real slowdown still blocks; a crash isn't
judged on time.

**`turn_sweep.test.js`** checks the internal height-dependent wall frame: ordinary
profiles and interface tags, closed sections, fixed-layer growth, unchanged lower
coordinates, and zero-turn parity. The CLI turning suites also compare direct
engine and worker results, conservative fallbacks, plate-neighbor reuse, project
preservation and resume. Turning is opt-in and has no public browser control.

**`source_materials.test.js`**, **`paint_tree.test.js`** -- optional categorical
3MF materials, inherited filament slots, equal-colour identities, recursive
Bambu/Orca/Prusa painting, resource scopes, volume ranges and mirrored original
corners. Invalid or ambiguous data remains explicit. The existing byte gate
also pins the unchanged ordinary reader/exporter. See
[`docs/SOURCE-MATERIALS.md`](../docs/SOURCE-MATERIALS.md) for the internal API.

**`support_materials.test.js`** -- opt-in browser material parts preserve generated
coordinates, piece ownership and the combined support shape. Covers closed solid
partitioning, tine/interface overlap priority, contact records, worker parity,
negative parts, painting and both 3MF layouts (Bambu/Orca components and
PrusaSlicer 2 volume ranges). Invalid solids and incompatible target metadata
fail without a partial export. Run this worker-enabled file with `deno test -A`.

**`inside_ray.test.js`** -- `insidePart`'s ray through a shared vertex or edge still
answers correctly, both ways, and a ray clear of them answers as before. On
`ball_in_ball.stl` (#450, `fixtures/gen_ball_in_ball.py`) the ball hanging in the cavity
gets its wall under its lowest point, centred on its axes or not, and no wall enters
the part.

**`sway_clearance.test.js`** -- square-ended Sway feet and bodies keep the 1 mm
clearance without imaginary round caps rejecting opposite sides of a thin wall.
Pins rotated 2/6 mm walls, cross ribs, duplicate refusal, actual overlap and gaps
below the clearance; the existing Sway tests still refuse facing braces across an
open channel.

**`sway_cross_gauge.test.js`** -- Cross uses the actual Sway gauge at 0.2–2 mm
nozzles and 2/4/8 wall lines, keeps the flange margin, and checks the wider body
against the part and neighbouring supports. Pins real worker output, removal
ownership, contact-material tags and STL/3MF geometry on a synthetic metre post.

Each of these is a regression that actually shipped once. The tests are the
fence around it.

**`golden.test.js`** -- the exact supports the site builds, at its default settings,
for a few reference scenes (Matthew's site check: `cube.stl` at X40, Auto and Draw;
PETG; lbracket, sphere, torus, staircase; sway on a bar). Every test below pins a
property or a count; a change that keeps every count (PR #149's wall steps, on the
default cube) passes them all. This one hashes the geometry, so **any** change fails
and names the scene. A change you mean: re-record and commit `tests/golden/` with the
PR, saying why in its body -- the golden diff is how review sees the default moved:

```sh
UPDATE_GOLDEN=1 deno test -A tests/golden.test.js
```

**`tall.test.js`** -- Brace tall walls (local issue 046, `web/fins/tall.js`): a shelf
110 mm up gets face ribs and a 60 mm one doesn't, unticked builds triangle-for-triangle
as without the pass, every rib stands on the plate under the tip taper, none runs into
another support, and a drawn wall gets them only with `braceTall`.

**`stability.test.js`** -- the same part nudged by 1e-9 rad builds the same supports,
on 24 scenes (local issue 023: 14 of them used to change -- an end station dropped one
ulp off surfaceZAt's grid, a part edge in a wall's end-cap plane read as a pierce, a
level wall's comb anchored at whichever end noise made lower). Plus the end-cap case on
`solidClearance` directly, at nudges where the old parallel test misfired. Builds come
from `_scene.js`, the site's exact call, shared with `golden.test.js`.

**`tines.test.js`** -- `emitTines` on a controlled solid block:
- teeth **point INTO the part**, flush with the wall's flanks -- never standing
  proud as sideways tabs "laying on" the surface;
- teeth are **thin horizontal bridges** (one layer line), never tall dropped towers;
- on a wall along a leaning face's **level contour**, teeth still **bite into the
  face** -- the bite heading comes from the part (nearest-face inward normal), not
  the wall's run. This one shipped broken: the bite was taken from the run tangent,
  which only lands right when the wall happens to run up the slope, so tines on a
  contour-following wall lay FLAT. The earlier "point INTO the part" test missed it
  because its block put the run tangent *into* the part by construction;
- an overhang a tooth cannot reach into gets **no tine** (no gripping air).

**`nearface.test.js`** -- `nearestFaces` (`web/prop/nearface.js`), the grid each tine
asks for the faces it aims at, gives **exactly** the full scan's answer: the same
faces, the same ties (probes on vertices and edge midpoints), in face order, on nine
stress models in three poses, and again after the pose changes.

**`weld.test.js`** -- `buildTopology`'s weld (numeric hash tables) gives **exactly** the
topology the old string-keyed Map did: vertex and edge counts and every adjacency pair
in order, on every stress model, a shuffled dense grid jittered under the weld step,
and the key edge cases (-0, half-micron rounding, NaN, huge coordinates, duplicates).

**`bores.test.js`** -- bores get supported (reversed 2026-09-27 after print tests):
- a bore's ceiling gets a **part-attached wall on the bore floor**, flagged `inBore`;
- that wall runs **along the bore axis**, so it pulls out an open end;
- no `bore` skip reason: a refusal is counted as `stub` / `blocked` / `buried`
  (the old `bore` count was mostly short runs, e.g. artichoke X30's 54).

**`part_wall_ends.test.js`** -- a wall standing on the part keeps its ends off the
part's side walls (GH #119: in a recessed box the walls ran to the box's end wall and
welded). A wall run under a lip to 0.1 mm short of the end wall: parity probing passes
that station, the outline measurement (`welds`) trims it. A DRAWN wall (Draw, and the
Full fill pass) trims its ends the same way (`trimmedEnds`) when given the topology.

**`part_ledge.test.js`** -- straight walls whose clearance probes reach a ledge but
whose actual first layer stands over air (#482). Procedural closed ledges cover
moving onto the ledge, extending to a lower surface, reported ordinary-wall
fallbacks (including the station cap), keep-clear volumes, open source sections,
nozzle/layer scaling, supplied layer boundaries, transforms and no-op parity.
Draw braces use the rerouted floor; pre-existing collision refusals still apply.
Cutout bends stay solid; upper contacts, interface tags and turning recipe replay
are preserved. Native slicing and physical adhesion/removal remain separate gates.

**`small_holes.test.js`** -- automatic placement honours the existing tiny-hole
coverage exemption: recognised circular bores stay clear in Auto and Full, while
larger bores and neighbouring overhangs keep their supports. Procedural geometry
checks the classifier boundary, shared-plugin reporting, unchanged highlighting,
pose-local classification, cavity keep-clear volumes ending at the actual floor,
nearby ceilings in Full mode and the explicit Draw path. Axially subdivided
bores reproduce coincident ray hits on CAD mesh seams, with translated X/Y bores,
two tessellations, both seating paths, and a larger supported control. This reuses
the existing heuristic, not an exact diameter measurement or a general removability test.

**`wedge_clear.test.js`** -- a wedge never runs through the part under the face it
holds (GH #254: a channel at 45deg got a wedge under its upper plate straight through
the lower one, impossible to remove). A U-channel at X±45; points sampled across each
blade triangle, since a blade through a plate has no vertex inside it.

**`raster.test.js`** -- raster placement (`web/prop/raster.js`), raced per region:
- a curved underside the tube route left bare (flat torus at X30: 4%) gets **held**;
- a swap **never raises the lowest tine** (the part's base grip) past 0.1 mm and
  **never drops a wedge** -- bore_bracket X45 lost its bed-gripping wedge to a raster
  wall once (1.2 -> 22.9 mm) before `wedgeVeto`;
- `raster: false` builds the normal pass alone;
- tines sit **square to their wall** (along its run or straight across); an angled
  tine is only the fallback where no square one reaches the part (raster torus X30
  had 12 of 22 diagonal).
Shapes: curved fixtures `tests/fixtures/{bowl,dome_ceiling,torus_flat}.stl`
(`gen_curved.py`), plus stress models sphere/torus (they swap) and tube/portal (wedges).

**`supports.test.js`** -- `buildFins` on the stress models, tilted so they place fins:
- the fin **wall never fuses into the STL** (it clears the part by the breakaway
  gap; only tines bite in);
- fin feet **fuse into the bed pad** and reach the plate -- a wall lifted off its
  pad is unsupported;
- added geometry is **watertight**;
- a tilted part gets a **tined, gripping** fin.

**`low_edge.test.js`** -- a slab whose underside is a shallow cylinder (R 130, 2.2 mm
of bow) lying on the plate gets a wall at **each edge of its low band** (where the
underside climbs past the squat floor, ~14.6 mm out) at sparse, default and dense.
Main put the nearest at 23.4 mm, ~9 mm of near-flat underside bare on each side
(a customer's DRO housing on its bowed back; at the default coverage one side got
nothing). The row is added beside the layout, never moved into it, and **no two
squat brims fuse** -- on the slab, and on a 40 mm cube at X60Z30 sparse, where the
first version added a squat wall 1.6 mm from the one main builds (review).

**`pad.test.js`** -- the bed pad styles (FIN-SPEC "Bed pad styles"):
- **Sure hold** is a smooth oval that conforms under a tilted part's flank, stays
  watertight, and thins into a gap on PETG numbers;
- **Light** is the default, **one layer** thick at any layer height, and its
  SLICED first-layer gap (pad vs part sections at mid-height) is > 0.1 mm -- past
  the slicers' 0.098 mm closing -- at X30, X40 and X45, while staying within about
  a bead of the part (a brim, not a moat). At 0.1 mm it welded shut at X40;
- **Custom**'s thickness, spread and grip all reach the geometry;
- **Auto** (the default) is **Sure hold on a small foot** (cone tip, sphere,
  cylinder on its rim) and Light elsewhere -- an explicit Light or Custom is never
  swapped -- and the swapped pad meets the part even on PETG numbers;
- a **wedge foot** never runs under the part it braces (fails on the old foot,
  which crossed a cube's edge).

**`sway_room.test.js`** -- Sway on: braces never take the place of fins the overhang needs, still go in where
they fit, and the panel says why when none does.

**`auto_gussets.test.js`** -- opt-in side gussets: off by default, used only where the finished mesh is
smaller, no more overhang is bare and no other support touches a gusset; undoable and saved.

**`browser_project_3mf.test.js`** -- "3MF (Keep project)": when it is offered and why not,
slicer supports off for the finned object alone, fins on the part's own plate and in its
frame, fins a slicer refuses as their own object joined to the part, the rest untouched.
**`oldform.test.js`** -- a session saved while "Brace walls above" was in cm comes back at the
same height, now that the field is in mm.

**`sentences.test.js`** -- the panel's notes join as sentences: a capital first, one full stop
last, whichever way each message was written, in every language.

**`suggest_note.test.js`** -- the line above the Suggest rows is about the row picked, or the
best pose by name when none is; no weight before it is measured.

**`suggest_worker.test.js`** -- Suggest orientation's Worker (`web/suggestworker.js`) ranks
**exactly** as `suggestOrientations` does on this thread, on a torus with the default
settings and with a changed Support gap sent as tunables -- and the two rankings
differ, so the gap really reached the Worker.

**`orient.test.js`** -- the orientation/strength logic behind the left rail (pure,
no DOM), so a change to a verdict or a solver can't silently drift:
- **`layerVerdict`** buckets a pose's posture -- tall = weak, flat = strong, on its
  side = mixed -- and now returns **posture only** (the always-on text note was
  dropped; this locks that so a future edit can't quietly re-add it);
- **`loadAlignment`** reads a pull as good/mixed/poor from how much of it crosses
  the layers, with the good/mixed cut pinned at 60deg off in-plane;
- **`suggestOrientations`** turns a part saved tilted (a baked-in overhang) back to
  its support-free flat pose and ranks it first, best-first and well-formed;
- **`suggestStrengthPose`** lays an axial pull into the layer plane on a *seated*
  pose (never the needle-tower), and declines to turn an already in-plane load.

**`cutout.test.js`** -- wall cutouts (issue #34), holes through tall breakaway walls
(diamond / triangle / arch one per cell, and the staggered lattice):
- every piece is a **closed, outward-wound** solid (the slicer unions them);
- the cut wall **never reaches outside** the solid wall it replaces, and removes
  real material (mid-plane sampled, winding number so overlapping pieces count once);
- the **contact top, foot and end posts stay solid**;
- **no hole roof is flatter than 45deg** -- nothing bridges open air (checked by
  loosening `CUT.slope`: the arch then fails);
- pattern off, or a wall too short for a hole, is **byte-identical** to before;
- on a **sloped** fin (a tipped cube's underside) the lattice **climbs the slope**
  (>30% removed; the first per-cell version cut ~one hole there) and still never bridges;
- on **real parts** (stress models, Auto) no pattern leaves the support open or makes
  it **heavier** than solid -- a wall where only a speck of a hole fits stays solid;
- a **part-standing** wall cuts too, and the pick reaches an **Auto** build through
  `opts.tunables` (the Worker has its own copy of `cutout.js`).

**`interface.test.js`** -- the interface crest (GitHub #21, `web/prop/crest.js`):
- off, **nothing is tagged** (the sweep pins off as byte-identical);
- **everywhere**, for prop walls with tines, a wedge, Full, a cut wall, squat walls, and
  **flat contacts** on a wall standing on the part (lifted and welded) and the portal's
  flat ceiling: body and crest each come out **closed and outward-wound**, **lose no
  plastic** of the one-body build (a flat crest adds only its untapered tip, < 5%), and
  add **no zero-area triangle**;
- flat contacts give a flat ceiling a **full-width** (th) crest, and a 35° cube's tilted
  underside and its tines **none**;
- the crest is **one layer** of the Layer height field (0.2 and 0.3 mm);
- **no body vertex rises into its crest**;
- everywhere, a **sway brace's tines** are tagged too;
- the separate 3MF writes the crest as a **part of the supports object** (a floating
  object of its own is refused by Orca) and reads back with every triangle; the locked
  form folds it into the supports.

**`threemf_bytes.test.js`** -- a byte gate for the 3MF writer and reader: fixed
inputs (locked, separate, interface, session, painted, PrusaSlicer 2, each slicer
fixture's negative part, two models on a plate with and without a bed) hashed as
their unzipped entries, and every reader result hashed (the three slicer fixtures,
each written file read back, `readThreeMFParts` with each option). Recorded before
`web/threemf.js` was split into `web/threemf/`; a change meant to be output-neutral
must leave it green, and a deliberate format change updates the hashes and says why.

**`threemf.test.js`** -- the 3MF container, both directions (the only tests here
that aren't fin geometry, because the file format is equally part of the product):
- our own export **round-trips** back to the same geometry, both bodies intact
  through the `<components>` assembly;
- the declared **unit** is honoured (inch/cm/m/micron -> mm) -- 3MF states its
  units, and ignoring that is the "imported at 1/25 scale" bug on the way IN;
- `<build><item>` and `<component>` **transforms compose** -- a reader that keeps
  only one imports the part offset from the plate;
- **DEFLATE** entries read, which matters because every real exporter compresses
  and our writer only ever emits STORE, so the round-trip test alone would miss it;
- **ZIP64** archives read, in both the "sizes and offset overflowed" and
  "offset only" shapes (the ZIP64 extra field holds only the fields that actually
  overflowed, in a fixed order, so a reader that assumes all three mis-parses the
  second). This one shipped broken: ZIP64 was refused outright on the assumption
  that no 3MF would use it, and a real user file did -- writers enable it for
  reasons of their own, not only past the 4GB limit. Unresolvable placeholders
  still fail loudly;
- **support/non-printable bodies** stay out of the part geometry (leftover support
  in a plate would otherwise poison the overhang analysis);
- the **production extension** reads: Bambu/Orca/MakerWorld put each object in its
  own part (`3D/Objects/object_N.model`) referenced by `<component p:path="...">`,
  and a root-only reader throws on these -- which is most real multi-object files;
- object ids are **scoped per part file**: two parts legally reuse `id="1"`, so a
  single global id->object map (three.js's `ThreeMFLoader`) silently assembles the
  wrong geometry on a clash -- the test pins that the two survive as distinct edge
  lengths (this is issue #14's second, quieter half);
- a plate's objects come back **separately and named** (from
  `Metadata/model_settings.config`) so the caller can let the user pick which to
  fin, rather than merging a plate of distinct models into one soup;
- a slicer's **negative parts, modifiers and support blockers** (#104) stay out of the
  part, kept by kind with their settings in each slicer's own words, and the export
  writes them back beside the part (never into the object holding the fins: a
  negative part cuts every part of its object) -- Bambu/Orca and PrusaSlicer 3 as one
  assembly named in both configs, PrusaSlicer 2 as triangle ranges of one mesh;
  `cut.test.js` pins that each real slicer file, exported uncut with its negative
  and opened again, cuts to the same part (or its saved session would not restore);
- a broken file **fails loudly**: a triangle indexing a missing vertex drops that
  face alone (dropping a partial one would shear the rest of the mesh), and a
  non-ZIP or mesh-free package throws rather than opening blank.

**`obj.test.js`** -- the OBJ reader in `web/obj.js` (the site and the command line):
an indexed mesh reads back as the same triangles; quads and n-gons fan; `v/vt/vn` and
negative references resolve; `o` splits objects (the picker / `--object`), groups and
materials don't; the sniffer never takes a binary or ASCII STL; no faces or a dangling
reference is an error, not an empty part.

**`stl.test.js`** -- the STL reader in `web/stl.js` (the command line and these tests
use it; the site parses with three.js's `STLLoader`):
- our own binary export **reads back** as the same triangles, and ASCII does too;
- binary is decided by **size**, not by a leading `solid`: CAD exporters (SolidWorks)
  start binary headers with it, and reading one as text opens an empty part; bytes
  left after the last triangle still read as binary, as three.js reads them;
- ASCII with CRLF, exponents, upper-case keywords and a BOM reads;
- a **truncated, empty or non-STL** file throws instead of opening blank.

**`navpresets.test.js`** -- the Mouse menu's presets (`web/ui/navpresets.js`, #53):
- **Default** is the old OrbitControls mapping (left orbits, right pans);
- every preset can orbit and pan with a mouse button (a held modifier swaps the two);
- the CAD presets (Fusion, Onshape, SolidWorks, Blender) leave **left-drag** unbound,
  so left stays the picking button, and bind the packages' own buttons;
- an unknown remembered key falls back to Default.

**`viewpresets.test.js`** -- the View popover's camera views (`web/ui/viewpresets.js`, #350):
- Front / Back / Left / Right / Top / Bottom each put the camera on its own side of
  the orbit target, at the distance it was (the zoom and the spot being drawn at stay);
- Top and Bottom lean a hair toward the front, so OrbitControls keeps a heading
  (straight down its up axis it has none);
- the glide between views swings round the target at the same distance (Front to
  Back in a straight line would run through it);
- every view has a label and a tooltip.
- the **view cube**'s faces read upright from outside (and its middle cells are the
  buttons' views); its 3x3 cells give 26 distinct views -- each corner on 3 faces,
  each edge on 2; a click straight up or down leans to the front like Top/Bottom.

**`clearnote.test.js`** -- "No supports needed this way up" shows only when the engine
adds nothing: a part on an edge or a point has no overhang but still gets a bed pad and
often fins, and the note says that instead. The Fins row says "none needed", not "none
possible", only for a part that sits flat with nothing blocked. Checked against real builds, and translated in every locale.

**`verdict.test.js`** -- the status card's one-line verdict (`web/verdict.js`) is never greener than a
message under it, and no message is lost: what isn't in view is counted in "3 more notes".

**`menuplace.test.js`** -- the Export, Calibrate and Plugins menus slide back on screen
where a wrapped bar would hang them off the left of the window, on opening and on a resize.

**`i18n_all.test.js`** -- every string the page shows is translated in every locale, with its
placeholders kept. `_i18n_strings.js` reads the strings off the source: `t()`/`tn()` calls,
the lists and engine reasons handed to them by name, and index.html's `data-i18n*` markup. A
new list walked by `t(x.label)` needs a line there. An `aria-label` in index.html without
`data-i18n-aria`, or one a script sets without `t()`, fails too.

**`refused.test.js`** -- the reasons with numbers in them (`web/refused.js`): the English is word for word
what it was, and `whyText` says each in every locale with its numbers.

**`aria_labels.test.js`** -- `data-i18n-aria`: a screen reader's label follows the language, and back to English.

**`home_view_i18n.test.js`** -- Home on the view cube fits the plate's models: its tooltip
says so in the code and in every locale.

**`step.test.js`** -- STEP import through the real vendored OpenCascade WASM (the
same `stepObjects()` the app's worker output goes through):
- a STEP is recognised by its **content** (the `ISO-10303-21;` magic), not its name;
- a one-body file imports at the right **size and volume** and as a **closed** solid
  (a missing or inside-out face shows up as a volume error, not just a bbox one);
- curved faces are **finely faceted** (an 8 mm bore gets 60+ sides) -- these
  triangles are what gets printed, so coarse tessellation is a quality bug;
- several bodies come back as several **pickable objects**, named from the file;
- a kernel failure or garbage file **throws**, never opens a blank part;
- the imported part runs through `analyze` + `buildFins` and gets a fin.
Fixtures (`tests/fixtures/*.step`) are made with FreeCAD.

**`rest.test.js`** -- `web/ui/rest.js`, the "run once the cursor rests" helper behind the Sway brace
ghost: a burst of moves runs once with the last target after the pause; cancel (click, leaving the part) drops it.
**`triindex.test.js`** -- Sway's lowestHit through the XY triangle grid (`web/triindex.js`,
`web/swayhit.js`) against the full scan, `Object.is`-equal on 400 random rib boxes per scene
over 8 scenes (hits and misses), with and without the rib's z bounds (the per-candidate box test).

**`swaycrop.test.js`** -- Sway's cross ribs built from the cropped part (`web/swaycrop.js`)
equal those built from the whole part, on random feet/leans/gauges over 5 scenes; a post click still
gets both arms.

**`sway.test.js`** -- sway braces (`web/sway.js`) on a 150 mm post (plain blocks,
no stress models needed):
- a tall part gets braces, watertight, and the **rib never fuses** into the part;
- every tine is **one layer**, on the layer grid, and bites into solid;
- tines run **all the way up at even spacing**, and "grip from" keeps them off below it;
- a short part gets none **and says why**; Draw's one-click brace works on a side and
  refuses a roof; `buildFins` without the option is unchanged;
- a brace straight across a channel from another is **refused**, a staggered one is not.

**`sway_curved.test.js`** -- hand-placed braces on a back that **curves up its height**
(GH #351), on bent arms built in the test (convex 20→60°, concave 45→5°): every spot up the back
takes a brace, full height or capped; the concave one runs to its top, the convex one stops
near where its back passes 45°; the rib stays out of the part, never overhangs past 45°, and
its tines stay short. All three fail on the flat-patch faces they replaced.
**`sway_curved_i18n.test.js`** -- the rollover refusal is in `web/sway.js` and every locale.

**`plate_only.test.js`** -- Plate only (#218), every support on the build plate:
- a drawn line with part under it is **refused, naming the setting**; over open plate
  the wall is byte-identical;
- Auto and Full on the portal at Y90 build **no wall on the part** and count the
  dropped one (`skipped.onPart`), never stilting it through the part;
- off by default, and a part with nothing over it is unchanged.

See `docs/FIN-SPEC.md` for the spec these encode. `prototype/stress/run.js` is the
broader sweep (all models × poses) for eyeballing; this suite is the pass/fail gate.

`sway_depth.test.js` verifies the optional full-depth percentage on metre-high
braces, unchanged capped/short geometry, expanded-foot collisions with the part
and existing supports, collision-limited height/depth, real Auto worker on/off
requests, removal ownership and STL/component-3MF export with interface tags.
Full brace depth starts off in the browser; legacy goldens stay unchanged.
`wavy.test.js` checks the wavy fins: off is the plain build; on, every fin, tine, contact
vertex and bare area is the flat build's, bent bodies stay closed, keep their thickness and
come no nearer the part, ribs stand on the bent body, and a wall that can't wave is untouched.
`wavy_i18n.test.js` holds its strings to every locale.

`nudge.test.js` checks hand walls on narrow ledges (web/nudge.js): a line whose foot would cut
into the part slides out the least that fits and stays under the overhang, other refusals are
left alone, one dab of the smallest brush lays the shortest wall, and slid walls never land on
another wall.

`standing.test.js` checks Paint beside a wall that stands (web/standing.js): two ledges whose
corners nearly touch each get a wall, by two dabs or one stroke, the same ledge still gets no
second one, and walls that would touch are refused. Every dab of the smallest brush places a wall.

`overlap.test.js` checks parts made of solids pushed into each other: no fin is built
buried in them, and cavities, negative shells and open shells still read as open air.

`buried.test.js` checks the readout on such parts: an underside wholly sunk into (or flush on)
another solid is no overhang, and the sunk piece isn't called loose. A face partly in the open,
a cavity's ceiling, a print-in-place gap and an open mesh stay red.

`rounded_feet.test.js` checks inscribed corner arcs and overlapping segment joints,
ordinary/squat/wedge/Sway bodies and interface contacts, clearance, removal ranges,
opt-in-to-legacy reset and STL/component-3MF export on a synthetic metre-high post.
The browser toggle starts off; legacy geometry references are unchanged. Physical
adhesion and tall-print stability still need comparison prints.

**`arc.test.js`** — arc walls (`web/prop/arc.js`): a slot through a tube's wall
(`fixtures/gen_slot.py`: Ø30 with a 1.6 mm wall, Ø50 with 2.5 mm) gets ONE wall along its
ceiling in Auto and in Full, bending, every station inside the strip, ≥ 95% of the ceiling
right over it and nothing inside the part. The same slot tilted 30° slopes, so no region
takes an arc (a slope is downhill.js's).

**`end_rows.test.js`** — flush end rows as a judged candidate (`web/prop/endrows.js`): a tilted
cube wins its four flush walls in the race; tshape at X60 (sparse) keeps its three flush
walls on a judge tie, as `endRows:false` builds them; a portal
keeps its wedge (the race's `hold`) where the mid-strip rows would serve its patch.

**`rim.test.js`** — rim walls (`web/prop/rim.js`): a ledge off one edge, whose rows stop
4 mm short of its free edge, gets a wall under that edge in pieces no longer than
`RIM.pieceLen` and none along the attached edge; `rimWalls:false` and `raster:false`
build none; a tilted face (tube X25) gets none and keeps its 4 walls; a deck laid on two
unwelded posts reads as attached there and takes no rim.

**`circular.test.js`** — local circular/annular measurements and conical-recess
placement (`web/prop/circular.js`). `_circular.js` generates publishable closed
fixtures independently of any supplied project. Checks translation, duplicate
instances, Z rotations 0/5/15/30/90°, triangle order, tessellation, unchanged
recesses on different-height bodies, genuinely different recesses, coverage
settings, Full mode, nearby-context phase, closed meshes and shared-adapter
agreement, including a neighbouring exempt small bore in either region order.
Ellipses and incomplete rings retain their existing path. Circle
counts are derived from geometry; the tests compare instances rather than pin
an observed count. Run `deno test -A tests/circular.test.js` during iteration.

**`report.test.js`** — the "Something didn't get supported?" report (`web/report.js`,
local issue 064): the settings JSON a user files rebuilds the same fins from their file.
A page-like request (a pose, settings off their defaults; Full coverage with the island
starts the page passes) goes through `JSON.stringify`/`parse` and the engine is reset to
its defaults before `replayReport`, which must give the same support and pad triangles
and the same coverage numbers -- dropping the tunables from the JSON fails it. A part at
150 % replays at its scale; the wrong scale, another mesh or an unknown version is
refused. The issue link fills the `coverage-report.yml` form's `summary` and `settings`
fields, its JSON parses back whole, and a request too long for a link points at Copy
settings instead. Replay takes the mesh the page built on: a file the import changed
(units, a 3MF's transforms or merged objects, STEP, negative-part cuts) must be brought to
that mesh first, or the size / triangle-count check refuses it.
