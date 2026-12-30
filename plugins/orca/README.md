# Support Fins — OrcaSlicer plugin lane

Companion to [printfins.com](https://printfins.com), targeting **OrcaSlicer's Python
plugin system** (embedded CPython; single-`.py` PEP 723 plugins or `.whl`).

## Slice-time fins (`src/support_fins_orca.py`) — the write path exists

The table below is right that Orca's *model* API is read-only. But the
**slicing pipeline is writable**: at `Step.posSlice` a plugin can replace each
layer's slice polygons (`LayerRegion.slices.set/append`, then
`Layer.make_slices()`), and Orca carries the edit through perimeters, infill and
G-code. Orca's own samples do exactly this (`sandboxes/orca_inset_plugin_any.py`,
`orca_twistify_plugin_any.py`). This isn't the support-toolpath route either:
at `posSlice` there are no toolpaths yet, only the per-layer polygons a finned STL
would have produced.

So this plugin:

1. reads the part as Orca slices it (`PrintObject.model_object()` volumes through
   `PrintObject.trafo()`),
2. runs **the website's engine, unmodified** — `web/*.js` bundled with esbuild and
   executed in an embedded V8 ([mini-racer](https://pypi.org/project/mini-racer/)).
   The bundle and its bridge are shared with the other plugins
   ([`plugins/shared/`](../shared/README.md)),
3. cross-sections the fin shells at every layer's `slice_z` (the shared mesh slicer,
   `plugins/shared/py/supportfins_slice.py`) and merges them into the layer (Orca's
   own `union_ex` fuses the tines into the part).

No export, no re-import, no "fins land on the plate" API needed. Rotate the part,
re-slice, and the fins follow. Parts with Orca's **Enable support** on are skipped,
so the per-object support toggle picks fins vs Orca supports.

Tines sit on Orca's own layers. Each tine is one layer tall so it prints as one bead
and snaps off clean. When Orca's layers are off the uniform grid of the layer height
(a first layer of another height, variable layer height, adaptive layer height), the
plugin passes every layer boundary to the engine as `levels` (from each layer's
`print_z` and `height`), and each tine fills one of those layers. A uniform stack
passes none, and its fins are the ones it always got.

```
python3 plugins/orca/build.py                   # -> build/support_fins_orca.py (one file, ~110 KB)
deno test --allow-read tests/ plugins/shared/tests/
python3 -m pytest -q plugins/orca/tests/ plugins/shared/py/tests/   # needs numpy, trimesh, scipy, shapely, rtree, networkx, mini-racer
```

`src/support_fins_orca.py` holds only Orca glue. The build inlines the shared Python
modules (`plugins/shared/py/`: V8 host, mesh slicer) at their `# __SUPPORTFINS_*__`
marker lines, so the plugin still ships as one file.

Install and turn on (OrcaSlicer 2.5):

0. Easiest: in Orca, open the **Orca Cloud** plugin hub, search "Support Fins" and
   subscribe to the listing published from this repo
   (https://cloud.orcaslicer.com/app/plugins/shared-plugins/42520a1e-e6fd-47d6-956f-e18c2e108522).
   Every stable release publishes to it (`.github/workflows/plugins.yml`, job
   `orca-cloud`, via `cloud_release.py`), with the version printfins.com shows, so Orca
   updates it for you. Then carry on at step 2. To install a build by hand instead:
1. Drop `build/support_fins_orca.py` into `<data_dir>/orca_plugins/SupportFins/`
   (or Plugins ▸ Install plugin). Open **Plugins** from the main menu and tick
   **Support Fins**. Orca's bundled `uv` installs `numpy` and `mini-racer` from the
   PEP 723 header on that first activation.
2. In **Plugins**, run **Turn on Support Fins**. Activating the plugin alone does
   nothing: the process preset has to list it, and this adds it to the current one,
   keeping any other plugins there. A notification says what it did, and whether Orca's
   own supports would keep fins away. Save the preset to keep it on. **Turn off Support
   Fins** takes it out again, with any Support Fins settings kept in that preset. If fins
   still don't come, check that **Support Fins** itself is ticked in **Plugins**: these
   two can't see that. By hand, it is the process settings, **Advanced**, **Others
   ▸ Slicing Pipeline Plugin ▸ Add plugin**.

   Until then, adding a part (or else finishing a slice) says so once for each process
   preset that doesn't list Support Fins, or lists another install of it: `Support Fins
   is not on in the process preset "0.20mm Standard". To get fins, open Plugins, click
   the play button next to Turn on Support Fins, then slice.` (Orca's notification font has
   no ▷, which shows as `?`.) Nothing is said with `"enabled":
   false`, on a resin printer, or for a preset where **Turn off Support Fins** was run; **Turn on** forgets
   what was said about a preset, so it can be said once more if the preset loses it. This
   is kept in `orca_plugins/support_fins_notice.json`, outside the plugin's own folder,
   which an Orca Cloud update replaces. Presets are known by name: one saved under a new
   name is told once, even if the old one had been turned off (`src/not_on.py`).
3. Slice. Recent builds usually ask nothing: the engine now starts while the plugin
   loads, before Orca's permission checks are on. If Orca does show a **Plugin
   permission request** (reading Python's own library files, or `socket.__new__`,
   which is the local self-pipe of the asyncio loop mini-racer creates, not network
   access), answer Yes.
4. When the slice finishes, an Orca notification lists what each part got, one line
   per part: `Support Fins, bracket: 8 walls, 35 tines`, in the bottom-right corner of
   the 3D view. All-good results stay 20 seconds; warnings stay until you close them. Only parts Orca actually
   re-sliced are listed: edit one part and only that part's line shows (the others
   keep their fins), and a part that needs no fins isn't listed. It is a warning when something
   needs a look (overhangs too shallow for a fin this way up, Full coverage's overhang no
   wall reached or its wall limit, pieces held only by
   supports, support-section findings), and a serious warning when a part got no fins
   at all, e.g. a config key the engine refused.
   When overhangs are too shallow for a fin this way up, the line also names a pose
   that leaves fewer of them, checked by building the fins in it, for Orca's **Lay on
   face** (F) or rotate tool: `...; laying it on its left side (-X) leaves none of them`.
   It comes from the site's orientation suggester (plugins/shared/engine/tilt.js) and
   is named only when it really helps. Parts skipped because
   Orca's supports are on are named in one line, once per part while Orca is open, and
   again if its supports go off and back on (`src/no_fins.py`). To get fins on them where
   they are needed, turn off **Enable support**, rotate each part a little around Z, and slice
   again: Orca doesn't slice a part again when only its supports change, so without the
   rotation it has neither, and Orca may refuse the slice for an empty first layer. A
   warning then says to rotate it, once per time its supports go off. If numpy didn't load, one warning says no fins can be made and
   what to try. When fins, a bed pad or sway braces reach past the
   plate's printable area, a warning names the part, the side and how far to move it, or says
   it doesn't fit this way up (`src/off_plate.py`); nothing is trimmed or dropped. With `"enabled": false` nothing is said. If the slice fails for another reason, only
   the plate warning and the parts that got no fins because of a problem are listed. The full diagnostics still go to `support_fins_log.jsonl` next to the plugin;
   past 1 MB it is set aside as `support_fins_log.old.jsonl` and a new one starts.

**Turn on** also repairs a preset saved with another install of Support Fins: it names
the plugin, but Orca looks for the other install and adds no fins. When the preset
already points at this one, nothing is written (`src/turn_on.py` says how Orca keeps
that list). A script that fails makes Orca unload the whole plugin, so
these two never do: a problem is a notification with the reason and the steps by hand.

Fins are cached in memory for the Orca session: a re-slice of the same part (any spot on
the plate, same way up) with the same fin settings, layers and nozzle reuses them
instead of rebuilding. The log line says `fin_cache: hit` or `miss`.

### Settings (the plugin config)

**Plugins ▸ Support Fins ▸ Config** shows a settings page with the site's controls:
placement mode, overhang angle, tines, clearances, bed pad, sway braces and walls,
each shown only when it applies, as on printfins.com. Layer height and nozzle aren't
there: they are Orca's own. **Save** stores only what you changed, so every other
setting keeps following the site's defaults; **Site defaults** clears every change. The
page is built from the engine's own `options.json` when Orca opens it
(`src/config_page.html` + `config_page.js`, inlined by `build.py`), so a setting added
to the site shows up here without a plugin change. If the page can't be built, Orca
shows its plain JSON editor instead.

Underneath, the config is JSON, and you can still write it by hand. Besides its own two keys, `enabled` and `apply_to`
(`"no-supports"` skips parts with Orca's Enable support on, `"all"` fins every part),
it takes **every setting printfins.com and the other plugins have**: any key of
[`plugins/shared/engine/options.json`](../shared/engine/options.json), in the engine's
units, so a percent setting is the site's value / 100. Leave a key out to get the
site's default (the default config holds only the plugin's two keys, so it follows the
site when a default changes). For example:

```json
{"mode": "full", "gap": 0.3, "threshold": 50, "padStyle": "sure", "coverage": 0.7}
```

Calibration coupon results map straight across: `threshold` (angle), `gap`,
`padStyle`. Layer height and nozzle size are always Orca's own (the nozzle is the wall
extruder's `nozzle_diameter`), so `layerHeight` and `nozzle` are refused. A key the
engine doesn't know, or a value out of range, fails the slice with the engine's
message (`unknown dialog option sparkle`), instead of printing default fins. On/off
settings take `true`/`false` (or `1`/`0`).
Older configs' `tine_density` and `bed_pad: false` still work.

Every key, its values and default, with ready-to-paste configs (Full coverage, ...):
[docs/PLUGIN-CONFIG.md](../../docs/PLUGIN-CONFIG.md).

**Bridge counterbores** (on by default, as on the site): a counterbore opening
downward gets the stepped bridges taken off the part's own slices: on the first layer
over its ceiling a slot across the recess, on the next a rectangle round the hole, on
Orca's own layers (a thicker first layer or a variable layer height included). The
project's part isn't changed; the slice is. The ring gets no fins, and the result says
`1 counterbore bridged in steps`. `"bridgeCounterbores": false` keeps the part as
modelled. A step that reaches no layer is a warning, since the ring would then print
with nothing under it.

### What the tests pin (offline)

* `plugins/shared/tests/entry.test.js` — the plugin entry places the same fins as the
  website on the same posed part, anywhere on the plate; watertight; walls clear the
  part; tines bite.
* `tests/test_plugin.py` — against `tests/fake_orca.py` (same shapes/units as the real
  bindings): every layer's islands match an **independent** trimesh+shapely slice of
  part + fins, including off-centre placement and XY/Z shrinkage compensation;
  supports-on parts, other steps and a disabled config change nothing; errors come
  back as `RecoverableError`, never an exception mid-slice.
* `tests/test_no_fins.py` — a part skipped for its supports and a missing numpy each say
  so once, never from the slicing hook; a cancelled slice doesn't lose the message, and a
  part that is gone by then isn't named.
* `tests/test_not_on.py` — a preset without Support Fins is told once, when a part is added
  or a slice finishes, and not after Turn off; the file it remembers in can be broken or
  unwritable.
* `tests/test_turn_on.py` — turning on and off edits only our entry in the preset's list,
  a second click changes nothing, and a problem never comes back as a failure.
* `plugins/shared/ENGINE-SENSITIVITY.md` — an upstream engine finding (tine placement moves under
  1e-13 mm of noise) and how the plugin neutralises it.

### Checked in a real Orca build (2.5.0-dev nightly, Windows, 2026-09-23)

Part: `lbracket` tilted 35°, Elegoo Centauri Carbon 2 profile, 0.2 mm layers.
Compared the plugin's G-code with the website's finned STL sliced the normal way.

* Plugin log: `4 fin(s), 16 tine(s) on 139 layer(s)`, the same as the engine run
  offline.
* `PrintObject.bounding_box()` is the tight XY footprint, centred on the origin. The
  frame calibration measured a scale of 1.0000000 of nominal.
* From layer 4 up, every layer's wall toolpaths are **identical** to the finned STL.
  Total extrusion is within **0.01 %**.
* Layers 1–3 (the bed pad) overlap 87–97 %. Two Orca-side effects cause it, and
  the plugin now handles the first:
  * Orca puts a layer whose slice plane touches a top face *inside* the solid.
    The plugin now does the same (it was the other way, which dropped one pad layer).
  * Orca applies elephant-foot compensation during slicing, before the hook runs.
    The plugin now shrinks first-layer fins to match, leaving thin walls intact.
    It's approximate, since Orca's own routine is flow-aware.
* **Auto brim** is decided from the plain part, so Orca adds a brim around the pad
  that it wouldn't add for a finned STL. Set Brim type to *No brim* if you don't want it.
* Parts with **Enable support** on when they are sliced are skipped. The log reads `skipped (Orca supports are on for this part)`.

---

Maintainers: Orca Cloud takes an upload only from a run that a GitHub `release` event
started, as in its setup guide, and GitHub fires no event for a release made with the
workflow's own token. So `release.yml` makes releases with the repo secret
`RELEASE_TOKEN`: a fine-grained personal access token for this repository only,
**Contents: read and write**. Without it a release still ships everywhere else and warns
that it skipped Orca Cloud. When the token expires, make a new one with the same scope.

## The read/write split that shapes everything here

OrcaSlicer and PrusaSlicer expose **opposite halves** of what this tool needs, and
neither exposes both:

| | read the loaded mesh? | add geometry to the plate? |
|---|---|---|
| **PrusaSlicer 3.0** (Lua) | ❌ no triangle access | ✅ generative (`make_cube`…) — our Prusa plugin drops a fin you hand-place |
| **OrcaSlicer** (Python) | ✅ `orca.host` returns `vertices()`/`triangles()` | ❌ host is **read-only** — "nothing here mutates the model" |

So on Orca we can do the *smart* half Prusa can't — read the user's actual model and
**auto-fit** fins to its overhangs — but we **cannot** place the result on the live
plate. There is no add-object / import-mesh / make-primitive call anywhere in Orca's
plugin surface (verified across `orca.host`, `orca.script`, `orca.slicing`). The
honest ceiling: compute the fins in-Orca, write a finned `.3mf`, user does
`File ▸ Import`. That still beats the Prusa plugin (real auto-fit, not hand-placed),
it just isn't the "fins land on your plate automatically" the feature request imagined.

The one theoretical write-path is the slicing pipeline (`posSupportMaterial`, "mutate
the live slicing graph") — but that emits support as *toolpaths*, not our contoured
breakaway mesh fin. Different, deeper, lower-fidelity. Not the plan.

## Roadmap

1. **`support_fins_probe.py` — the spike (this commit).** Reads the loaded model via
   `orca.host`, runs the 45° overhang classification in **pure numpy** (no trimesh),
   reports faces/bbox/overhang-area per volume, and separately reports whether
   `trimesh` imports. Answers the two unknowns before we port anything: *does the read
   work on a real dragged-in model, and what deps can the port rely on?*
2. **Port the analysis + fit.** `spike_overhangs.py` → region/contact-line, then
   `spike_orient.py` (re-orient to minimise overhang) and `spike_fins.py` (contour the
   breakaway fins). Reimplement trimesh's few calls (submesh, surface sample) in numpy
   if step 1 says trimesh is absent.
3. **Export.** Reuse `web/threemf.js`'s structure (part + fins as separate placed
   objects, mm units, production UUIDs) to write a finned `.3mf` to disk. Filesystem
   writes are permitted (permission-gated audit hook).
4. **Funnel option.** A lightweight "flag my overhangs → open in printfins.com" panel
   using only the read-only mesh API — legit in-slicer discovery within the rules.

## Install (side-load)

OrcaSlicer → **Plugins** dialog → **Browse ▸ Install local plugin** → pick
`support_fins_probe.py`. Or drop it in `<data_dir>/orca_plugins/`. Load a model, then
**Plugins ▸ Run** the probe; the report comes back in the result dialog (and stdout).

**Status:** untested against a live OrcaSlicer build — written to the documented API.
Run the probe first; if it loads and reports sane overhang numbers, phase 2 is greenlit.
