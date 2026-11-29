# Support Fins — shared plugin code

Code every plugin that can run JavaScript shares, so they all run **the website's
engine (`web/*.js`), unmodified**, instead of keeping their own copy of the geometry.
A fix on the site reaches a plugin the next time it is built.

Diagnostics are off by default in `computeFins`, so ordinary plugins pay no
section-inspection cost. A host can explicitly pass `{ diagnostics: true }` for
a nozzle-width proxy, or `{ diagnostics: context }` for resolved slicing settings.
The CLI/MCP explicitly request inspection for their reports; the browser displays
fins first, then requests inspection in a separate worker message. Without a
working worker it displays the fins and reports inspection as unavailable.

Opted-in FDM Auto/Full results include `diagnostics.support`: locations of new support
starts, narrow layer sections and growth beyond a conservative 45-degree limit.
`status: "complete"` means that geometric inspection completed, **not** that a
slicer or printer accepted the supports. `incomplete` includes the stopping
piece/layer and reason; `unavailable` explains missing settings. Coordinates use
the returned support geometry's seated frame; subtract `offset` to locate them
in the input model. `diagnostics.coverage.points` contains existing sampled
contact-reach residuals `[x, y, z, area]`, not measured extrusion contacts.
The parallel `coverage.sourceFaces` arrays identify contributing input faces;
`coverage.contacts` associates each piece with its sampled wall-top points.
Support findings use zero-based layer indices. `z`/`sliceZ` use the seated frame,
while `printZ` is the layer's top height above the actual build plate. A preserved
project's elevated object therefore does not move the plate or layer schedule.

Ordinary hosts use the selected nozzle diameter as a labelled width proxy and
assume a uniform first layer. Actual line widths, adaptive walls, bridging,
extrusion order and separation gaps require slicer inspection. Preserved projects
instead supply saved ordinary-mesh widths and first/regular layer heights. Draw
and resin retain their existing paths. No support triangles or original counts
are changed by these diagnostics. The synchronous adapter and Python bridge
remain synchronous; human summaries distinguish support-section findings from
disconnected pieces of the model.

Intentional `model-below` starts remain in the detailed report but are excluded
from the risk count. Rapid growth also remains detailed-only: crossing the
45-degree envelope alone has not established missing or floating extrusion.
The count and finding navigation include unresolved starts and narrow sections.
These remain conservative findings: a slicer can print a section narrower than the configured
ordinary line width. In the browser, **Show findings** and **Previous/Next finding**
highlight each counted location and show its support ID, Z height and XY bounds.
Locations are hidden during regeneration, pose changes and manual support edits.

`model-below` means that some model material lies beneath the section at the
preceding model slice allowed by the bottom gap; partial seats are not called
wholly floating starts. It does not certify adhesion or the rest of the underside.
`narrow-below` records a new ordinary-width footprint above existing narrow
geometry of the same support. It stays detailed-only to avoid counting the narrow
run again as a new start. Narrow runs still count, and a narrow predecessor never
certifies another support as plate-rooted. Material farther below than the gap's
layer schedule is not credited as a model seat.

```
engine/fins_entry.js    posed triangle soup in (mm, z up) -> fin + bed-pad triangles out,
                        plus `pieces` (which triangles are which fin, for a host that
                        shows one object per fin), `overFaces` and `smallFaces` (the
                        input-face indices the site paints red and amber after generation;
                        amber includes area-based slivers and small holes left for bridging),
                        and with bridgeCounterbores the stepped bridges (`counterbores`) for
                        the host to take off the part: outlines per layer and closed solids
                        (web/counterbore.js, no boolean library). options.json's `hosts`
                        lists who shows that box; `schemaFor(host)` / host_schema(ctx, host)
                        give a host its dialog's options, and every other host never sees it
engine/draw_entry.js    Draw mode: the same soup + two points -> one hand-drawn wall
                        (web/draw.js drawnWall, called the way the site calls it)
engine/seat.js          what both entries do first: centre + snap the part, set the
                        clearances -- so a wall doesn't move with plate position
engine/bridge.js        base64 in/out for Python hosts running the bundle in V8 (mini-racer)
engine/options.json     the settings every plugin dialog is built from: key, type, default,
                        range or choices, label, tooltip, section, when it shows. Defaults,
                        ranges and choices are pinned to the website's controls (web/index.html)
                        by tests/options.test.js; fins_entry.js takes its defaults from it.
                        A host builds its dialog from it and passes the values through
                        optionsFromDialog() (and optionVisible() for show/hide; from Python,
                        host_options / host_visible), never by hand. Its user-facing
                        reference, docs/PLUGIN-CONFIG.md, is written by options_doc.js
                        (tests/options_doc.test.js fails when it is stale)
engine/report.js        the one-line result (walls, tines, overhangs not reached, floating
                        pieces) for JS hosts (the CLI); Python hosts' host_report says
                        the same words
vendor.py               mini-racer vendored into a plugin folder, per platform, for hosts
                        that can't pip-install (Cura, FreeCAD): their build.py uses it
bundle.py               esbuild: bridge.js + web/*.js -> one IIFE, global SupportFinsEngine
version.py              every plugin's version, 0.7.<n>: n = main's commit count at the last commit that
                        changed what the plugin ships (its folder + the files it bundles); each build stamps it
py/supportfins_host.py  Python side for plugins that run the bundle in mini-racer: start V8
                        (host_engine), run the engine on a soup and map the fins back to
                        the caller's frame (host_compute; host_compute_pieces adds the
                        per-fin pieces and overhang faces; host_draw_wall draws one wall);
                        a settings dialog's values to
                        engine options (host_schema, host_options, host_visible). Orca inlines it
                        at build time
py/supportfins_slice.py mesh -> per-layer polygons (split_shells, slice_soup, group_loops),
                        for hosts whose API takes layer polygons, not a mesh. Pure numpy.
                        Orca inlines it at build time
tests/                  Deno tests: same fins as the website, anywhere on the plate;
                        the base64 bridge round-trips exactly
ENGINE-SENSITIVITY.md   engine note: tine placement moves under 1e-13 mm of noise, and
                        how fins_entry.js neutralises it
```

```
python3 plugins/shared/bundle.py out.js     # needs esbuild (npx fetches it on demand)
python3 plugins/shared/version.py          # each plugin's version, as its build would stamp it
deno test --allow-read plugins/shared/tests/
python3 -m pytest -q plugins/shared/py/tests/   # needs numpy, trimesh, mini-racer==0.14.1
```

**What goes where.** Anything two plugins could use lives here: engine host, mesh
slicing, and next the options every dialog is built from. `plugins/<host>/` only calls
into that host's API (read the part, show a dialog, add the result). A plugin that
needs a new piece of geometry adds it here, with its own tests, instead of in its
adapter. Fusion is the exception: its `fins_core/` is pure Python because Fusion has no
numpy, and moves here only when another plugin wants per-fin objects.

Used by: [Orca](../orca/README.md) (inlines the bundle into its single-file plugin),
[Cura](../cura/README.md) and [FreeCAD](../freecad/README.md) (ship the bundle and the
Python host next to the plugin), and [Blender](../blender/README.md) (the same, with
mini-racer as a wheel Blender installs; it uses the per-fin pieces and drawWall), and
[Rhino](../rhino/README.md) (the same, with mini-racer pip-installed by Rhino 8 itself).
Onshape (FeatureScript) and Prusa (Lua) can't run JavaScript, so they don't use this.

**Nozzle.** Schema-built CAD dialogs (FreeCAD, Blender, Rhino, SolidWorks) and MCP
settings offer the website's nozzle diameters, including 0.8 mm, with 0.4 mm as the
default. Slicer plugins don't ask (hostSupplied, like layer height): Cura reads the
part's extruder's `machine_nozzle_size`, Orca the wall extruder's `nozzle_diameter`,
the CLI's preserved-project mode the project's `nozzle_diameter`, and a size off the
site's list (0.3, 0.5) is used as is. Both Auto and Draw apply the diameter with
two-line walls on every call, resetting any previous nozzle/wall-line state.
Layer height and support gap remain separate settings. This exposes the existing
website scaling; it does not add material presets or nozzle-specific calibration.

**Layer boundaries.** A slicer host can pass `levels`: the z of every layer boundary
its slice uses, sorted, from 0, in the seated frame (the part's lowest point at 0).
A 0.3 mm first layer under 0.2 mm layers is `[0, 0.3, 0.5, 0.7, ...]`. Each tine then
fills exactly one of those layers, so a first layer of another height, or adaptive or
variable layer heights, no longer leave a tine across a layer boundary (two thin
beads). Sway brace tines, the bed pad's first layer and the interface crest's cut use
them too. Past the last boundary the top layer's height repeats. Without `levels` the
engine uses the uniform `layerHeight` grid from the plate, exactly as before.
`computeFins` and `drawWall` take it; it is not a dialog setting (not in options.json).
Orca passes its own layers; the other hosts pass none.

**Interface crest.** A host can pass `iface`: `false` (the default), `'flat'` or `'all'`,
the site's interface crest (`web/prop/crest.js`). `computeFins` and `drawWall` then
return `iface`, one byte per triangle of `triangles`: 1 for the crest (the top layer of
a wall under a near-level underside, or under every underside with `'all'`, plus the
tines with `'all'`), 0 for the rest. The engine tags these triangles on their vertices,
and flattening drops the tag, so a host that prints the crest in a second material
needs these bytes. The site's `'tines'` mode (tines only, as support roles) is not
offered: one byte per triangle cannot carry roles. Not a dialog setting; no plugin
sends it yet.

**Per-piece data and the bare-overhang recount.** Each of `computeFins`' pieces carries
`tines` (its tine count) and `line`, the engine's line for it, seated: a wall's or a
wedge's contact line, a sway brace's foot, null for the pad. `drawWall` returns its
`line` too. `bareOverhangs(positions, walls, options)` counts the overhangs that need
support and that no wall in `walls` serves (`{ kind, line }`, the line in the frame of
`positions`): the engine's `unserved`, recounted for a host that keeps only some of
the walls or adds drawn ones. For computeFins' own walls it matches `unserved` except
where only a wedge's foot comes near an overhang (the function's comment has the case).

**Separate walls.** In Full coverage, `separateWalls` keeps fill walls from crossing
other walls or sharing their bases, so a resin print doesn't cure them into one block.
It is `'auto'` (the default), `'on'` or `'off'`. Auto follows the tine direction the
way the site ticks its box: on for Vertical (resin) tines, off for Horizontal (FDM).
A dialog stores whatever it holds, so the schema carries Auto rather than the site's
self-ticking checkbox. Separation may leave more overhang unsupported, and thin ties
between tall walls stay (they snap). Auto mode ignores it.
FreeCAD, Blender, Cura, Rhino and SolidWorks expose the schema control; Orca accepts
`{"mode":"full","separateWalls":"on"}` in its plugin config. The CLI flag is
`--separate-walls <auto|on|off>`, and MCP uses `"separate-walls": "on"` in `settings`.
Fusion's hand-written dialog sends neither tine direction nor this setting, so it
builds FDM tines without separation; Prusa and Onshape don't use the shared engine.

CI: [`.github/workflows/plugins.yml`](../../.github/workflows/plugins.yml) rebuilds and tests
the plugins on every PR and push that touches `web/` or `plugins/`, and on main publishes
the builds to the [`plugins-latest`](https://github.com/gittrahan/support-fins/releases/tag/plugins-latest)
pre-release.
