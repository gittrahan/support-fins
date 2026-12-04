# Support Fins — command line

printfins.com from a terminal: fin one part or a whole folder, then open the results in
any slicer. It's the answer for Bambu Studio, which has no plugin API: run the parts
through this, open the 3MFs in Bambu.

Same engine as the site and every plugin (`plugins/shared/engine/computeFins`), and the
same settings: the flags are generated from `plugins/shared/engine/options.json`
(every one, with its values and default: [docs/PLUGIN-CONFIG.md](../../docs/PLUGIN-CONFIG.md)).

Part-supported FDM walls have independent clearances: `--gap` controls their top,
`--side-clearance 0.35` the wide sides, and `--bottom-gap 0.2` the bottom (millimetres).
These defaults preserve existing output. Bottom gap does not lift plate feet;
resin keeps its welded bottom. `--bottom-anchors` adds optional short line contacts
to the model below; `--no-bottom-anchors` keeps the default gap-only foot.
Anchors need a positive bottom gap and enough verified floor for a nozzle-scaled
line contact. Walls without a safe contact are omitted and remain unsupported.
Contacts may mark the model: check coverage and the first support layers in your
slicer and print-test before use. There is no new material preset selection.

Side clearance is 0.2 to 1 mm: a wall closer than 0.2 mm would fuse to the part.

```
support-fins shelf.3mf --preserve-project --bottom-gap 0.2 --bottom-anchors
```

```
support-fins part.stl                          # -> part-fins.3mf next to it (part + fins)
support-fins part.stl --rot 0,35,0             # pose it first: the site's X · Y · Z readout
support-fins *.stl --gap 0.3 --coverage 70        # PETG: a wider Support gap
support-fins part.stl --nozzle 0.8             # scale supports for a 0.8 mm nozzle
support-fins roof.stl --mode full              # Full coverage: walls under every overhang Auto leaves bare
support-fins roof.stl --mode full --separate-walls on  # keep fill walls and their bases apart
support-fins part.stl -o out.stl               # one STL with part + fins merged
support-fins part.stl --fins-only              # part-fins-only.stl, lines up with part.stl
support-fins plate.3mf --object 2              # a 3MF with several objects: pick one
support-fins part.stl --json                   # one JSON line per file (stats + summary)
support-fins --help                            # every setting, with the site's defaults
```

**Separate walls.** `--separate-walls <auto|on|off>` (Full coverage) keeps fill walls
from crossing other walls or sharing their bases. Auto, the default, turns it on with
`--tine-dir vertical` and off otherwise, as the site does. It may leave more overhang
unsupported; thin ties between tall walls stay. In Auto placement (`--mode auto`) it changes no geometry
and produces an inactive-setting warning. It also works with preserved projects:

```sh
support-fins project.3mf --preserve-project --mode full --separate-walls on
```

It applies to selected objects without changing the saved slicer settings. With
`--resume`, changing this setting starts a fresh cache instead of reusing old fins.

**Bridge counterbores.** As on the site, a counterbore opening downward (a recess in the
underside narrowing into a screw hole) gets two one-layer steps cut into its ceiling: a
slot across the recess, then a rectangle round the hole. The slicer prints them as
bridges, so the ring comes out flat with no fins under it, and the summary says
`1 counterbore bridged in steps`. The STL or 3MF written is the stepped part; a 3MF that
keeps a slicer's negative parts gets the steps as one more negative part. The steps
follow `--layer-height`. `--no-bridge-counterbores` keeps the part as modelled, and
`--fins-only` and `--preserve-project` always do, since they don't write the part. A recess that isn't convex (the plain step shapes are exact only for a round or
straight-sided one) is left as modelled, with fins, and the summary says so.

**Rotation.** The part is finned the way it sits in the file (z up), unless `--rot`
turns it. `--rot` takes the numbers printfins.com shows under the part ("X 35° · Y 0° ·
Z 0°" is `--rot 35,0,0`), in the same order (three.js Euler XYZ), so a pose found on
the site carries over. The output is posed, centred over the origin, and seated on
z = 0, as the site exports it. `--fins-only` instead lines the fins up with the part as
it is in your file, so it can't take `--rot`.

A Support Fins 3MF (the site's or this tool's) is refused as input: it already has fins.
Settings the site would hide (`--sway-reach` without `--sway`) run but warn.

**Settings** are the site's, in the site's units: percent sliders take 0-100
(`--coverage 70`, `--tine-density 50`), on/off settings are `--sway` / `--no-tines`.
`--nozzle` takes a diameter in mm: 0.2, 0.25, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4,
1.6, 1.8 or 2.0. Ordinary STL/3MF processing defaults to 0.4 mm; it does not
read printer settings. Nozzle scaling uses the website's two-line walls and
contact-tip/tine sizing. It does not select a material profile or change layer
height or the support gap.

**What it tells you.** One line per file: walls, tines, and anything left unsupported
(overhangs too shallow for a fin this way up, Full coverage's overhang no wall reached,
pieces that start in mid-air). That is a
report, not a failure: exit 0. Exit 1 = a file couldn't be read or finned (the other
files still are); exit 2 = bad arguments, nothing ran.

## Running it

The download (printfins.com ▸ Plugins, or `support-fins.mjs` on the `plugins-latest`
release) is the whole tool in one file:

```
deno run -RW support-fins.mjs part.stl                 # Deno 2
node support-fins.mjs part.stl                         # Node 20.10+
```

From a checkout (`python3 plugins/cli/build.py` makes that file):

```
deno run -RW plugins/cli/support-fins.js part.stl      # Deno 2
node plugins/cli/support-fins.js part.stl              # Node 20.10+
```

Single-file binary (no Deno or Node needed to run it, ~70 MB):

```
deno compile -RW --include plugins/shared/engine/options.json \
  -o support-fins plugins/cli/support-fins.js
```

For an AI client (Claude Code, Claude Desktop), the same tool is an MCP server:
[`plugins/mcp/`](../mcp/README.md).

## Keeping a Bambu Studio project

Use `--preserve-project` on a Bambu Studio/MakerWorld project (or one saved by a
Bambu-based slicer with the same layout: OrcaSlicer, QIDI Studio) to keep its original
painting, filament/printer/process settings, object positions and plates. Sequential
objects with negative parts use baked replacement bodies as described below:

```sh
support-fins project.3mf --preserve-project
# -> project-fins-project.3mf, all printable objects on all plates

support-fins project.3mf --preserve-project --list-objects
support-fins project.3mf --preserve-project --list-plates
support-fins project.3mf --preserve-project --plate 2 --plate 5
support-fins project.3mf --preserve-project --plate 5 --object 7
support-fins project.3mf --preserve-project --object 2 --object 7 -o selected-fins.3mf
support-fins project.3mf --preserve-project --fin-extruder 2 --disable-native-supports
support-fins project.3mf --preserve-project --object 2 --nozzle 0.8
```

Each model's fins become their own object, `<name> supports`, with the model's pose
and plate, the way the site's 3MF exports them: each keeps its own perimeters, so a
tine only touches the part and breaks away cleanly. The slicer's own supports are off
on that object. Bambu Studio reports "G-code path conflicts" between a model and its
supports object because the tines touch it; that is expected, and the plate still
prints. A project or plate that prints by object instead gets the fins as a part of each
model (they would otherwise print after it), with a warning. Models needing no fins
get nothing. Unselected and nonprintable objects remain in the output.

`--list-objects` shows a plate summary followed by the original build-item
numbers, names, resource IDs and plate IDs. `--list-plates` shows just the summary:
each plate's ID, total object count and printable-object count, including empty
plates. Both commands are read-only and respect `--plate` filters. They list
objects without testing whether their meshes/settings can generate fins;
`--object` does not filter the listings. Choose one listing command at a time.

Use the displayed plate IDs with `--plate`; repeat it to select several plates.
These are the project's IDs, which may have gaps, not positions in the list.
If a plate has no stored ID, its 1-based position is used in both listing and
selection. Repeated IDs are deduplicated and objects retain their project order.
Without `--plate`, the default remains all printable objects across all plates.
For generation, every requested plate must exist and contain a printable object;
otherwise the command fails before generating fins or writing output. Listing an
empty plate is allowed. Counts refer to build items, including repeated instances.

Use the listed build-item numbers with `--object`, or a unique object name.
Build-item numbers are not 3MF resource IDs. Several `--object` flags select several
objects. With `--plate`, each object selector must match within the chosen plates;
numbers remain project-wide and names must be unique within those plates.
For example, `--plate 5 --object 7` selects original object 7 only if it is on
plate 5. Unselected plates and objects keep their geometry, placement and settings
in the full output project; stale slice artifacts are discarded as described below.

With `--json`, both listing commands add a `plates` array such as
`[{"id":"2","objects":3,"printableObjects":2},{"id":"5","objects":0,"printableObjects":0}]`.
`--list-objects` retains its existing `objects` array with original numbers and
identities; `--list-plates` omits that object list. Both return `output: null`.

The regular layer height comes from the project's `layer_height`, with object and
part overrides considered. The first-layer height is a different setting.
Missing, conflicting or variable layer heights (per object) require an explicit
`--layer-height` for fin generation; this does not change the project's slicing
settings. Fins inherit the object's base filament, or an unambiguous part
assignment. `--fin-extruder N` selects an existing 1-based filament slot; the
original palette and model assignments stay intact.

**Separate support materials (FDM).** Select existing filament slots independently
for tines and top interfaces. The support bodies keep `--fin-extruder`, or the
same inherited base filament as before. Both print-by-layer and print-by-object
projects use named material parts within their existing export arrangement.

```sh
# Bodies in slot 1, tines in slot 2; no separate top interface
support-fins project.3mf --preserve-project --fin-extruder 1 --tine-extruder 2
# Three independent roles, including interfaces on sloped undersides
support-fins project.3mf --preserve-project --fin-extruder 1 --tine-extruder 2 \
  --interface-extruder 3 --interface-mode all --resume
```

`--interface-extruder` enables top interfaces under flat undersides by default
(`--interface-mode flat`). `all` also includes sloped undersides, potentially
requiring tool changes on many more layers. Without a tine selector, tines keep
the body filament. No new palette slots are created; equal-colour slots remain
distinct. These settings are project-only and reject vertical resin tines.
They do not automatically match the model's painting.
Combining them with `--turn-fins` retains straight fins and reports a warning:
turning does not yet preserve the separate material parts' semantic records.
JSON object results include a `materials` array with each generated role, filament
slot and exported triangle count; original fin/tine statistics keep their meanings.

Separate materials can reduce tine grip and need compatible bonding/removal
properties; verify the material combination before a full print. The existing
sequential-print warning still applies: supports are parts of the model there.
Source meshes, painting and saved print settings are unchanged by these selectors.
Omitting them preserves the previous output. `--check` verifies the slot choices;
partition feasibility and printable extrusion still require generation and slicing.

Generated material parts preserve coordinate precision and vertex identities through
export and resume; source geometry, paint and saved profiles remain unchanged. See
[material-part details](../../docs/SOURCE-MATERIALS.md#generated-material-parts-and-printing-limits).

**Match contact materials.** To match tines and top interfaces to the model's
saved surface assignments, choose an explicit fallback slot:

```sh
support-fins project.3mf --preserve-project --fin-extruder 1 \
  --match-contact-materials --contact-fallback-extruder 2 --interface-mode all
```

Bodies retain the fixed support filament. Contacts crossing a painted boundary
are split into closed material parts using the saved regions, including recursive
painting; slots with identical displayed colours remain distinct. Flat interfaces
are enabled by default; `--interface-mode all` also includes sloped undersides.
Choose matching or fixed `--tine-extruder`/`--interface-extruder` assignments.

Uncovered, conflicting or unsupported source regions use the required fallback
and produce a warning. This includes newly exposed cut surfaces without proven
exterior painting. Matching follows saved surface assignments and applicable
extrusion-role settings, not a reconstruction of the slicer's interior material
propagation. Inspect the named role/filament parts in the slicer. No palette slots
are added, colours guessed, inputs repaired or support bodies recoloured.

Valid 3MF geometry does not guarantee extrusion: slicers may omit separately
assigned thin regions, particularly with Classic walls and thin-wall detection off.
Inspect the actual extrusion preview; thinner features may require profile
adjustments. Arachne or thin-wall processing may help but do not guarantee retention.
The application preserves saved source profiles and explicit fallback assignments.

Both print sequences keep their existing export and removal caveats. `--check`
validates the source and fallback slot; matching completeness needs generation.
Resume retains the matched parts and fallback diagnostics, so a reused result
reports the same warnings. The JSON `contactMaterials` record includes the
fallback slot and unresolved role volumes in mm³.

**Nozzle diameter.** Project mode reads `nozzle_diameter` from
`Metadata/project_settings.config`. A single value, or an array of identical
diameters such as `["0.4", "0.4"]`, applies to the selected objects, used as saved
(a 0.5 mm nozzle builds at 0.5). A missing or unreadable value, or different
diameters such as `["0.4", "0.8"]`, builds at the 0.4 mm default, as before this
setting existed, with a warning on each object; `--check` reports the same.
Filament slots are not nozzle indices: `--fin-extruder` does not resolve which
physical nozzle prints an object.

An explicit `--nozzle` takes precedence for all selected objects. For a project
with different nozzle sizes, select objects printed with the same diameter and
supply that diameter explicitly. The override changes fin geometry only; the
saved printer settings remain unchanged, and the CLI reports a warning.
The project is the source of truth: save the intended printer/nozzle settings
in your slicer first. The CLI does not verify installed hardware, flow type or
left/right tool assignments. Non-0.4 mm projects now use their saved diameter
instead of the previous fixed 0.4 mm scaling; 0.4 mm output is unchanged.

Native slicer supports are preserved, and the CLI reports when they remain
enabled: both native supports and fins may print, and their toolpaths can conflict
in the slicer. `--disable-native-supports`
sets `enable_support` to false only on selected objects and their part overrides.
The project-wide setting and unselected objects are retained.

**Re-slice the output in Bambu Studio.** Generated toolpaths, slice information
and referenced plate previews are discarded because they describe the old
geometry. User-authored layer-change commands are retained. Original mesh files
and other unchanged members retain their compressed ZIP bytes; only the necessary
manifests/settings, new support resources and any baked replacement bodies are written.

This mode preserves the existing pose, so it cannot be combined with `--rot` or
`--fins-only`. The input is protected against path aliases, symbolic links and
hard links. An existing output requires `--overwrite`; the completed project is
published atomically; an aborted run does not publish an incomplete archive.
Without `--object` (including plate-only selections), a model this mode can't handle
(variable layer heights, an unsupported negative part, a shared instance, no plate) is skipped with a warning and left as it
was; the rest get fins. If none of the selected objects can be processed, the
command fails without writing output. A model named with `--object` must work,
or nothing is written.

The initial supported layout is a millimeter Bambu project with component
assemblies referencing external mesh files and explicit plate assignments.
Negative parts are supported when the object's effective project/plate print
sequence is **print by layer**. Supports are calculated from the subtracted shape;
the original editable bodies, cutters and painting remain in the project. Fins
are separate objects on the same plate, so the original cutters do not cut them.
Existing placement rules still apply: recognized small holes are left for bridging,
while larger cutouts may receive fins. The saved print sequence is never changed.

Subtraction must succeed completely. Missing/empty cutters, open bodies, unapplied
cutters, or cutters removing the whole body make that object incompatible; no fins
are generated from an uncut or partially cut fallback. Batch and plate-only runs
leave such objects unchanged and can write a partial result for the others;
explicit `--object` selections fail without publishing output.

For **print by object**, the CLI bakes the cuts into replacement normal parts and
attaches fins to that same build object. This keeps the saved build order, plate,
placement and applicable object/part settings; it does not create another object
that would print after the body. Active cutter references are removed only on
processed objects that receive fins. Objects needing no fins retain their editable
bodies and cutters. Keep the original project: baked cutters are no longer
independently editable in the output. Ordinary objects without negatives keep
their existing sequential behavior.

Baking also clears stale per-part assembly-restore transforms and cut-editing
records for converted objects. The current build pose and object-level assembly
placement are retained; use the original project to restore or edit original parts.

Surviving colour, seam and support painting and distinct filament-slot assignments
are retained. **New cut surfaces inherit their owning part's material settings by
default.** Sliced colours and interior material regions may differ from the original;
every baked object warns that the sliced preview needs inspection and may require
manual repainting or material correction. Fins attached as parts also retain the
existing warning that their tines weld to the body.

Sequential baking requires closed source meshes, fixed layer settings and normal
and negative parts. Variable-layer profiles, layer setting ranges, unsupported
modifiers or triangle attributes and ambiguous material assignments are rejected;
`--layer-height` does not bypass these conversion limits. Automatic source-mesh
repair is not performed. Bambu Studio/MakerWorld is the initial conversion target.
Re-slice with collision checks enabled: conversion does not certify printer-head
clearance or that the saved layout is safe for sequential printing.

For these objects, `--check` performs full conversion and replacement-mesh
serialization as well as analysis. It can therefore take longer than a listing
or a support-only compatibility check. It generates no fins, output project or
checkpoints. Its compatible result does not certify sliced material regions,
removability, collision clearance or sequential print order.

Shared build instances, inline-only assemblies, ZIP64 archives and other slicer project formats
are refused with an explanation (in the every-object default, a model with one is skipped). Direct output from this mode is refused as
input to avoid adding fins twice. Individually editable fins are not included.

### Optional turning fins

`--turn-fins` replaces eligible upper straight walls with gradual turns ending in
one top strip, while retaining their lower attachments. The shared engine sweeps
its normal wall profile, foot and top interface through the turn; retained lower
tines keep their original contact coordinates. It is **off by default**;
`--no-turn-fins` explicitly keeps ordinary output. The source bodies, negative
parts, painting, filament assignments, placement and saved settings stay unchanged.

```sh
support-fins project.3mf --preserve-project --turn-fins
support-fins project.3mf --preserve-project --turn-fins --turn-angle 90
```

Automatic direction crosses an explicit bridge angle saved for the source
object. With automatic bridge direction, it uses the shared engine's geometric
anchor rule: bridge between opposite supports, otherwise the longer free run.
Near-square roofs without an explicit direction and already aligned fins stay
unchanged. Conflicting per-part bridge angles retain straight fins. `--turn-angle`
overrides the top direction in plate XY: 0 is along X, 90 along Y; angles from 0
through 180 are accepted, with 180 equivalent to 0. It requires `--turn-fins`.
This geometry-based choice does not predict all bridge, perimeter or infill paths.
Improving bridge-infill support can leave other perimeter spans less supported.
Inspect all sliced roof paths and choose an override or retain straight fins
when needed.

The initial planner handles fixed-layer FDM print-by-layer projects with closed
source geometry, a straight upper wall and enough height for the turn. It requires
explicit saved nozzle, first/subsequent layer heights, ordinary extrusion widths
and positive lateral clearance. Automatic widths, rafts, variable layers, resin,
sequential printing and conflicting nozzle/layer overrides are unsupported when
turning is enabled. These turning restrictions produce a warning and ordinary
straight fins, including explicit object selections. Ordinary source/generation
errors still follow the usual project selection rules. The feature does not change the printer settings to fit a turn.

The turn must fit beneath the roof, clear the source and other printable plate
objects and neighboring generated supports, preserve existing side contacts and
avoid excluded overhang columns. Previously accepted turns reserve their bounding
envelopes conservatively; a close pair can therefore remain straight. Neighbor
analysis is serial and may add processing time on crowded plates. Each neighbor's
unchanged fins are computed once per plate and released when that plate finishes.
Growth is bounded geometrically to 45 degrees per layer. Unsupported roofs,
insufficient clearance or an unprovable attachment retain the original fin with
an explanation. The initial roof reach bound is 6 mm; it is a conservative scope
limit, not a material-specific guarantee against sagging. Turning does not add
foundations or fix pre-existing floating lower starts. Native supports are left
as saved unless `--disable-native-supports` is supplied.

Project statistics include `turnedFins`, `turningSkipped`, `turningReasons` and
`turningDetails` (piece, direction and layer span). Original fin/tine counts retain
their meanings; triangle counts reflect replacements. Resume stores completed
turns and restores the same warnings. Changing activation, angle, input, settings
or runtime invalidates reuse without changing the checkpoint format. `--check`
validates source/settings compatibility only; eligibility, connections and final
printability require generation and slicing. Listings do not generate turns.

Always inspect the output in the slicer. A successful geometric check does not
establish adhesion, removal ease or roof quality for a new model/material.

### Resume an interrupted project run

Enable checkpoints on the **first run**, then repeat the command after an interruption:

```sh
support-fins project.3mf --preserve-project --resume
# Optional: place the cache elsewhere, for example with a read-only source folder.
support-fins project.3mf --preserve-project --resume --cache-dir /path/to/cache -o /path/to/output.3mf
```

`--resume` saves each successfully processed object's fin geometry, including objects
that need no fins. For baked sequential objects, a versioned, checksummed record
also saves complete replacement meshes at double precision, painting, material
settings, source mappings and warnings. Reuse bypasses subtraction, paint remapping
and fin generation; failed conversions are never checkpointed. Restarting reuses
completed objects; the interrupted object starts over. The source project is
untouched, and output is written only after processing.
With separate support materials, checkpoints also retain a versioned, checksummed
partition and each part's filament slot. Reuse bypasses partitioning and reproduces
the same warnings. Changes to role selectors or interface mode start a new run;
incomplete or corrupt material records are recomputed.
Default-mode skipped objects are still reported and left unchanged; they are never
marked complete in the cache. Explicitly selected objects still must all succeed.

The default cache is `<input>.fins-cache` beside the input (for example,
`project.3mf.fins-cache`). `--cache-dir` chooses a parent cache folder that can hold
several projects/runs. The CLI reports the actual run directory and reused objects
on stderr, keeping `--json` stdout machine-readable. Checkpoints are local geometry
data; keep them private like the original model.

Reuse requires identical source-file contents, object selection, processing settings
and runtime code/build. Changing any of those starts a fresh cache, with a message.
Source checkouts include uncommitted runtime-source changes in that check; runtime
upgrades can also invalidate checkpoints. Changing only the output filename, logging
or `--overwrite` does not invalidate them. A damaged checkpoint is reported and its
object recomputed. A checkpoint-write failure stops that file's processing, retaining
earlier checkpoints rather than continuing without recovery.

For negative-bearing objects, only results from successful complete subtraction
are checkpointed. Reusing a compatible checkpoint skips both subtraction and fin
generation; an incompatible object's failed subtraction is retried on the next run.

Completed checkpoints for the run are removed only after the output is successfully
written. An interrupted run or output failure retains them. Incompatible runs and
unfinished temporary writes may remain; delete their reported cache directories
manually when no command is using them. Cleanup never recursively deletes the
`--cache-dir` folder. Concurrent runs can repeat work when a checkpoint is removed
before it is read. Runs without `--resume` neither read nor write checkpoints;
`--cache-dir` requires `--resume`, which cannot be combined with `--list-objects`.

### Inspect generated support sections

FDM Auto/Full generation reports geometric support-section findings, including
thin starts and disconnected upper sections. `--json` includes their piece IDs,
zero-based layer indices, heights and XY bounds in `diagnostics`; preserved-project
results provide these per object. Locations use the seated support frame; subtract
`diagnostics.offset` to recover input-frame positions (after `--rot`, if supplied).
`printZ` is the layer's top height above the build plate. These checks do not add
or remove fins, and a completed check does not certify toolpaths, adhesion or
removal. Inspect the final project in your slicer.
Coverage face indices refer to the engine's input mesh. For preserved projects
with negative parts, this is the temporary subtracted analysis mesh, rather than
the original editable component triangles.

For fixed-layer preserved print-by-layer projects, diagnostics use saved printer
nozzle, ordinary outer-wall/first-layer widths, first/regular layer heights and
bottom separation. Native-support line widths and fin-generation overrides do
not replace those saved settings. Missing, automatic or conflicting settings
are reported as unavailable rather than guessed. Sequential and variable-layer
projects retain their existing generation paths without this additional check.
`--check` still checks source compatibility without generating or inspecting fins.
Compatible resume records retain diagnostic locations and reproduce the warnings.

Intentional model-seated starts (`root: "model-below"`) are recorded without
adding to the risk count. Rapid growth is also retained only in the detailed
report; it does not increase the count or determine its first height. Counted
unresolved starts and narrow sections are geometric preflight, not predicted
slicer failures. In procedural native checks with Bambu
Studio 02.08.04.61, a 0.50 mm isolated strip was omitted while its wider control
produced toolpaths, but a flagged 0.80 mm strip had extrusion on all 15 layers despite a configured
0.82 mm line width. An abrupt widening from 4 to 12 mm at Z=4 mm produced actual
extrusion beyond the previous layer's 45-degree envelope; slicing still completed.
These checks used 0.8 mm nozzles, 0.4 mm layers, Classic walls, thin-wall detection
off and native supports off. They establish the need for inspection, not physical
printability. Use the reported bounds and layer to check your actual toolpaths.

Possible model seats include partial overlap and use the actual preceding model
slice allowed by the saved bottom gap, including a different first-layer height.
Transitions from existing narrow support geometry (`root: "narrow-below"`) remain
in the detailed report without being counted again as new floating starts. The
original narrow-section warning remains. Neither category certifies printability.

### Check compatibility before generating fins

```sh
support-fins project.3mf --preserve-project --check
support-fins project.3mf --preserve-project --check --object 2 --object 7 --json
# Check with the same overrides you intend to use for generation:
support-fins project.3mf --preserve-project --check --layer-height 0.2 --fin-extruder 2 --nozzle 0.8
```

`--check` inspects all printable objects, or the objects selected with `--plate`
and `--object`.
It checks project settings and loads referenced meshes one object at a time using
the same reader as generation. For eligible negative-bearing objects it also
performs the same complete subtraction validation, which can take substantial
time and memory on large meshes. It reports the first blocking reason for each
incompatible object and continues checking the rest, even with explicit selections.
Native-support and ordinary print-by-object warnings are informational; negative
parts with print-by-object are incompatible. Nonprintable and
unselected objects are excluded from the report; `--list-objects` still lists all
build items (within any `--plate` filter) without checking compatibility.

The check reads the input only: no fins, output project or cache are created, and
no output destination is tested. It works even when the default output already
exists. With Deno, a check needs no write permission:

```sh
deno run --allow-read plugins/cli/support-fins.js project.3mf --preserve-project --check
```

Do not combine `--check`
with `--list-objects`, `--list-plates`, `--output` or `--overwrite`; the existing project-mode
restrictions on `--rot` and `--fins-only` also apply.

A compatible result means the current project settings and reader accepted the
object, including subtraction when applicable. It does **not** guarantee that generation, output writing, slicing or
printing will succeed, or that all overhangs can receive fins. Checks do not repair
meshes. A problem in a shared manifest can affect several objects. Running a check
is optional; normal generation keeps its existing checks without an additional
full-project scan.

Exit codes:

- `--check`: **0** when all selected objects pass; **1** when any is incompatible,
  no printable objects are selected, or the project cannot be read.
- Generation: **0** when output is written, including runs that skip some objects;
  **1** for failure (including all objects skipped). Explicit selections still
  must all succeed before output is written.
- **2** for invalid command arguments in either mode. For several input files, a
  failed check/file makes the overall exit code 1; other files are still processed.

### Per-object reports

Project checking and generation report every selected object's identity, plate,
status, first blocking `reason` (or `null`), and `warnings` (an array of messages).
The terminal report includes summary counts and whether output was written.

`--json` keeps existing fields, including `objects` for successfully processed
objects during generation, and adds:

- `mode`: `check` or `generate`.
- `outputWritten`: whether this invocation wrote an output project.
- `objectResults`: all selected objects, in build order, with `number`, `id`,
  `name`, `plate`, `status`, `reason` and `warnings`. Compatible check results also
  include the resolved `layerHeight` and `filament`.
- Once nozzle settings are resolved, `objectResults` also includes numeric
  `nozzle` (mm) and `nozzleSource` (`project`, `override`, or `default` when the
  project's diameter was missing or mixed). Successful generation
  includes these fields in `objects` and the output's
  `Metadata/support_fins_project.json` marker as well. Terminal reports show the
  diameter and its source.
- `summary`: `selected` and a count for each status below, including zero counts.

| Status | Meaning |
| --- | --- |
| `compatible` / `incompatible` | Check accepted the object / found a blocking problem. No fins generated. |
| `processed` | Generation completed for this object with support geometry. |
| `no_supports` | Generation completed with no support geometry. This does not prove support is unnecessary. |
| `skipped` | Default-mode generation left an unsupported or failed object unchanged. |
| `failed` | An explicitly selected object failed, aborting generation. |
| `not_processed` | The run aborted before this object's processing completed. |

`processed` and `no_supports` describe computation; always check `outputWritten`
before treating the results as saved. If a later object or the final write fails,
the report retains known outcomes, but no output was written. If the project or
selection cannot be read, object identities may be unavailable and the result list
is empty. Existing files at the output path are not evidence of this run's success.

Completed check reports go to stdout, including incompatible checks with exit 1;
`objects` is empty and `output` is `null`. Successful generation reports also go
to stdout. Fatal errors keep the existing stderr JSON record with `input` and
`error`, now accompanied by the report fields when available. Progress and warnings
remain on stderr, which may contain non-JSON lines. `--list-objects` and ordinary
non-project exports retain their existing report formats. Reasons and warning
messages are descriptive text; use status values and counts for automation.

## Code

- `support-fins.js` — the entry: gives `cli.js` a file system (Deno or Node) and an exit code.
- `cli.js` — flags, pose, read STL/3MF, `computeFins`, write. No file system of its own.
- `project.js` — preserve Bambu projects; `project-zip.js` / `project-xml.js` edit
  archive members and manifests, and `project-io.js` protects atomic output.
- `project-report.js` — selected-object outcomes, counts and terminal formatting.
- `project-cache.js` — optional checksummed per-object checkpoints for project mode.
- `project-analysis.js` — per-object mesh loading and strict negative-part subtraction for preserved projects.
- `project-bake-input.js` — internal archive-to-conversion boundary. Resolves saved
  filament/role assignments and fixed layer heights, checks compatibility, and
  binds results to source/settings/runtime fingerprints. Rejects variable-layer
  profiles, layer setting ranges, unsupported modifiers and shared build instances.
  It loads one selected dependency tree and does not retain decoded source meshes
  in its result. It writes no project or checkpoint.
- `project-bake.js` — internal negative-part conversion, with Bambu paint-region
  remapping in `project-paint.js` / `bambu-paint.js`. Export parts retain material
  identities, support/seam annotations and source-face mappings. Paint subdivision
  is separate from the unchanged geometry used for support analysis. New cut
  surfaces inherit their owning part's existing material settings by default;
  the result includes an object warning about possible sliced-material changes
  and manual corrections. `project-sequential.js` plans the production replacement
  resources and manifest edits. `tests/_bake-export.js` also exercises body-only
  export independently of fin generation.
- `tests/cli.test.js` — `deno test -A plugins/cli/tests/`. Runs in memory: CLI fins equal
  `computeFins` on the posed part, and match the website's own path on lbracket@35.
- The summary line is `plugins/shared/engine/report.js`, word for word with the Python
  hosts' `host_report`.

The internal conversion regressions run with:

```sh
deno test -A plugins/cli/tests/paint.test.js plugins/cli/tests/project-bake.test.js plugins/cli/tests/project-bake-input.test.js
```

These procedural fixtures check actual painted areas across cuts and mirrored or
rotated transforms, recursive and extended paint codes, distinct material slots,
inheritance, disappearing components, invalid data, and export/reimport. Unknown
triangle attributes (including fuzzy-skin painting) and interpolated per-corner
core materials are rejected by conversion. No nearest-face or majority-color
fallback is used. Input meshes are not repaired. Exact zero-area faces in the
boolean's float32 export are omitted; when they represent a split edge, adjacent
faces use the same existing, exactly collinear vertices. No surface is filled and
no vertex is moved. The remaining indexed surface must pass closed-mesh validation;
analysis positions are retained verbatim. Software tests do not establish physical
print behavior.

Converted bodies and cutters must be closed manifold meshes. Open boundaries or
non-manifold topology that prevent complete subtraction are rejected, without
returning a partial conversion. Repair these source meshes externally, check that
their painting and material assignments survived, and save a new 3MF before
retrying. Automatic repair of painted source meshes is outside this service's
scope; the material warning below does not permit invalid geometry.

The default internal conversion preserves surviving exterior painting and part
assignments, and leaves new cut surfaces unpainted so they inherit the owning
part's existing material and wall/infill settings. It does not reconstruct the
original sliced interior material regions or flatten an object to one filament.
No opt-in flag is required. Callers must display the returned warning for every
successfully converted object: sliced colors and material regions may differ,
and the user should inspect the preview and manually correct painting or material
assignments if needed. Bambu can extend retained painting onto new surfaces, so
base-material inheritance is not a promise about the final sliced color.

Geometry, surviving paint, material identities, settings and placement remain
validation requirements. Incomplete subtraction, invalid geometry, unsupported
attributes and ambiguous assignments still fail. Native material-region
comparisons are diagnostic for this policy; they must not be presented as exact
preservation passes. Sequential project generation presents these warnings on
both fresh and resumed conversions.

Line anchors are inactive at zero Bottom gap and with resin pins. When no safe
contact fits a wall, its ordinary gap-only geometry is retained. The report counts
these kept walls as “Line anchors skipped on N walls”; it does not count rejected
placement attempts or lost coverage. Curved and finely tessellated floors may not
admit safe contacts. Inspect retained gap-only walls in the slicer before printing.
