# Support Fins

**Tip a part on edge, and Support Fins adds the breakaway support fins that make that
orientation printable — baked right into the STL.**

Live at **[printfins.com](https://printfins.com)**. Runs entirely in your browser: nothing
uploads, nothing installs, no account.

## Why

Printing a part flat is usually the weakest way to print it. Lying or diagonal layer
orientation tests up to ~3× stronger than standing up. Most people print flat anyway,
because the strong orientation needs supports, and slicer supports scar the surface, waste
plastic, and take longer to pick off than the part took to design.

Designed-in fins fix that, and they beat slicer supports in one way a slicer can't touch:
the support lives in the STL. Upload it anywhere — any printer, any filament, any slicer —
and it still comes out right. A slicer only ever outputs gcode for one machine.

No slicer generates these. OrcaSlicer's whole style list is Grid / Snug / Organic / Tree
Slim / Strong / Hybrid, and none of them modify the mesh or bond to the part on purpose.
The technique isn't new (Slant3D has evangelized designed-in supports for years), but until
now you had to CAD it by hand every time.

## How it works

1. Import an STL, 3MF, STEP or OBJ.
2. Rotate it. You're in control — Support Fins suggests, it never decides for you.
3. It shows you live: overhang count, how many can take a real fin, height, bed contact.
   Point at the load direction, answer one question — _does it pull apart, or does it
   lever?_ — and it scores orientations for strength too.
4. Export. Fins and a bed pad come baked into the STL (or 3MF).

For independently assignable support materials, choose **Interface material →
Tines only**, or enable **Separate tine material** with **Flat contacts** or
**Everywhere**. Choose **3MF compatibility** for Bambu/Orca or PrusaSlicer 2, then
export as 3MF and assign filaments to the named support bodies, tines and top
interfaces in your slicer. They remain parts of one support object. Elevated
groups or groups above an empty layer join the model as named **supports on
part**, retaining their material roles and placement. As with ordinary export,
this regrouping is avoided if a negative part would cut those supports away.
This FDM option is off by default; STL cannot retain material parts. A different-material tine may lose
grip: check stability and removal on a test print. Source-colour matching is not
automatic.

With **Flat contacts**, **Interface gap → None** lets the interface touch the part, for a
material that won't bond to it (PETG or HIPS under PLA). Export 3MF and give the
interface its own filament: in the part's own material it fuses.

Material parts are complementary, adjacent volumes: their combined shape preserves
the original supports, without deliberate overlap between body, tine and interface
parts. Geometric adjacency does not prove that different polymers will bond or
retain useful grip. During 3MF export, **Preparing support parts…** remains visible
while the parts are computed. If partitioning fails, no file is downloaded; turn
off **Separate tine material** and also leave **Tines only** mode before retrying.
Export warns when tine sections are narrower than the selected nozzle or fall
between the selected layer planes. This is an advisory check, using the nozzle
as a width proxy and equal first/subsequent layers, not a slicer simulation.
Inspect actual tine-material extrusion in preview: Classic walls can omit
contacts that Arachne or finer layers retain. Export never thickens or drops
tines to hide this limitation. An incomplete check is reported explicitly.

**Why you pick the rotation, not the software:** "stronger" means nothing without a load
direction, and the geometry doesn't contain one. Turn a solver fully loose and it'll hand
you a part 155 mm tall balanced on a needle with two sail-sized fins — technically optimal,
completely unprintable. (Ours did exactly that.) So the human makes the one call the
software can't, and the software does the rest.

## Status

The web app is live and does the full loop: load, rotate, score, fin, export. The geometry
engine is validated against third-party STLs and pinned by an offline test suite.

Working: overhang detection, bed-reachability, contoured breakaway fin walls, orientation +
load-direction scoring, the combined fin (wall + tines that fuse into the part — the whole
point; see `docs/FIN-SPEC.md`), optional sway braces that tie tall parts' sides on all
the way up (auto, or click an upright side in Draw), hand-placed gussets that stand off
an upright side to hold up an overhang above it, STL, 3MF, STEP and OBJ import, STL and 3MF export.

Still open: scale-aware fin profiles, and the bed pad on tilted exports.

### Nozzle size and wall lines

Set **Nozzle** (0.2–2.0 mm) to your printer's nozzle and the support widths follow it;
**Wall lines** (2 / 4 / 6 / 8) makes walls, wedges and sway braces thicker for tall parts.
The contact tip and tines stay one line wide either way. See
[the nozzle guide](docs/NOZZLE.md) for the sizes and what to check in the slicer.

### Rounded support feet

**Rounded feet** optionally rounds the corners of FDM bed-standing wall,
squat, wedge and Sway feet inside their existing clearance envelope. It starts
off, so existing geometry stays unchanged. Vertical/resin pin mode keeps its own
windowed/undercut feet, even if the setting is saved as on. The choice is undoable and saved in
3MF sessions. Engine callers opt in with `tunables: { roundFeet: true }`;
direct Sway callers use `roundFeet: true`. Omitted/false restores ordinary feet.
Segment joints overlap inside the foot contour rather than meeting face to face.
Rounding removes corner area; plate adhesion and tall-print stability have not
been physically compared. Check the sliced first layers and print-test before
using it for tall parts.

### Sway braces for tall parts

**Full brace depth** is an optional checkbox under Sway. It starts off, keeping
the usual 60 mm depth limit. On, **Brace depth** uses its selected 5–50% of the
actual brace height beyond that limit: a 999 mm brace at 15% reaches about 150 mm.
The wider foot needs more plate space and material; model/support collisions can
still shorten or refuse a brace. Check the build-volume preview and sliced first
layers. Thickness, contact tines and grip rules are unchanged; deeper metre-high
braces have not been physically print-tested. Undo/redo and 3MF sessions retain
the checkbox. Direct callers opt in with `sway: { on: true, uncappedDepth: true }`.

Tall, slender parts have a problem the fins were never built for: nothing overhangs, but
as the part grows, the nozzle's drag and each layer shrinking as it cools push the top
around. The part drifts, sags or wobbles, and every movement shows up as a layer line.
Sway braces stop that by tying the part's upright sides to a stiff support all the way up.

**What a sway brace is:** a vertical rib standing **edge-on** to an upright side (its stiff
direction). It's deep at the bed and tapers to a 4 mm flat top, gets thicker as it gets
taller, and sits on a thin foot on the plate. One-layer horizontal tines, spaced **evenly
up the full height**, tie it to the part. Like every support here, it stands off by the
breakaway gap and snaps off; only the tines touch the part.

**Using it:** tick **Sway braces (tall parts)** in the options panel. It's off by default.

- **Auto** braces the tallest sides for you: up to four faces facing different ways, so
  both axes are held, with each rib placed where its face reaches highest.
- **Draw**: one click on an upright side stands a brace there. Click a support you placed
  to select it (amber), then press **Delete** or **Remove selected**; Undo brings it back.
- **Anchor fins** (its own switch, just below) holds a part that leans over from its
  **back**, the side that faces up, instead of standing a wall under the side you see.
  Hover the back to preview one and click to stand it. It takes a back leaning up to
  45°, curved or flat, places nothing by itself, and uses the same brace settings.
  An anchor can also be short, down to 5 mm: click low on an upright side for a
  doorstop at its foot, so a tall part on a small base can't tip over. With Anchor fins
  on, **Brace depth** goes up to 200% (100% stands out as far as the anchor is tall);
  sway braces stop at 50%.
- Three settings appear while either is on: **Brace grip from** (height the tines start;
  0 = the whole height), **Brace tine spacing** (default 6 mm) and **Brace depth**
  (% of height at the bed; default 15%).
- Braces keep at least 1 mm of air between them. One that would run into another,
  for example straight across a narrow channel, is refused with a reason rather than
  fused into a bar that won't break away.

**Why this shape, not the old Brace fin:** the Brace fin lies flat against the face, so it
bends the easy way exactly when the part leans into it, and its tines bunch at the base
and spread out going up, leaving the top of a tall part, where the sway is, nearly
untied. Every number and the reasoning behind it is in `docs/FIN-SPEC.md` ("Sway
braces"); the code is `web/sway.js`, and `tests/sway.test.js` pins its behaviour.

**Status: printed.** Developed on a 249 mm fence-post cap, where Auto places 4 braces
(about 20 g of support) and hand-placed braces follow its gable up to 225 mm. Two test
prints (2026-09-22) both came out clean, so the defaults below — depth, thickness and
tine spacing — are the printed ones, not estimates.

### Gussets: fins off a side of the part

Some overhangs have nothing under them but more part, like the arm of an upside-down L.
A plate fin can't reach it without standing in the way, and the overhang is often too
far from the bed to be worth a tall wall anyway. A **gusset** comes off the upright side
instead. It is a wedge-shaped fin whose underside climbs at 50° from level, so it
prints without support of its own, and whose top holds up the overhang.

![Placing a gusset under an upside-down L](docs/images/gusset-place.gif)

**Using it:** in **Draw**, pick **Gusset** (next to Line and Curve). Click the upright side
under the overhang, then click the point on the overhang the gusset should reach out to.
It always runs square off the side. The second click only sets how far it reaches, and the
preview shows it before you commit. Backspace takes back the first click; Esc or a right
click cancels. Place as many as you like, side by side.

![Two gussets holding up the arm of an upside-down L](docs/images/gusset-app.png)

**How it holds on:**

- **Side tines, always.** One-layer tines tie the gusset's inner edge to the side, with one
  in its very first layer (so it never starts printing in air), one in its top layer, and
  the rest at most 2 mm apart. They're built even with Tines off.

  ![Side tines along a gusset's inner edge, from its first layer to its top](docs/images/gusset-side-tines.png)

- **Top tines** bite into the overhang when its underside is sloped and Tines is on. A flat
  ceiling gets none (horizontal tines have nothing to bite), so the gusset stops 0.2 mm
  short and the ceiling's first layer bridges onto it, like any other fin.
- Like every support here, it stands off the part by the breakaway gap, and only the
  tines touch it.

A gusset is refused, with the reason, if the side isn't solid where its tines go, if the
reach is too short, if it would run into the part, or if it would touch another support
(the two would fuse into one piece).

![The printed L with its gusset still attached](docs/images/gusset-print.jpg)

**Status: experimental.** One on a 25 × 20 × 35 mm upside-down L (2026-10-28) printed
clean and held the arm. Four of Auto's on a 30 × 23 × 50 mm L (2026-12-28) fused to the part and
didn't come off clean, so the page warns about them. The angle, gap and tine spacing are the starting values, not tuned
from prints yet. The numbers and reasoning are in `docs/FIN-SPEC.md` ("Gussets"), the
code is `web/gusset.js`, and `tests/gusset.test.js` pins its behaviour.

### Keeping a slicer project

Open one object from a Bambu Studio, OrcaSlicer or MakerWorld project and Export also has
**3MF (Keep project)**: the project itself with the fins added, so its plates, other
objects, colors and printer settings stay. The slicer's own supports are turned off for
that object only. Slice it again before printing; old toolpaths and plate pictures are
dropped. The part has to be as the project has it (not turned or resized), and when an
object can't be kept, the menu says why. It is the command line's `--preserve-project`
writer (`web/threemf/projectwrite.js`), with the fins that are on screen.

### The "no config, geometry only" notice

Opening the 3MF, **Bambu Studio** ("invalid config, load geometry data only") and
**PrusaSlicer** ("does not contain PrusaSlicer configuration. Only geometry was
loaded.") show a notice and import just the mesh. This is **expected and harmless** —
every slicer shows it for any geometry-only 3MF (Fusion 360, FreeCAD, even the 3MF
Consortium's own reference files). The part imports correctly oriented and sized; the
fins come in as intended. Just slice with supports off. (OrcaSlicer opens it without a
notice.)

The export ships **pure geometry with no slicer profile embedded** on purpose: baking
in a profile would silence the notice but replace whoever-opens-it's printer/filament/
print settings with ours on load, and it would have to be re-authored per slicer _and_
per slicer version — a worse trade than a one-time, benign notice on a file whose
geometry is already right. See `web/threemf/write.js` for the writer.

## Run it locally

The web app is vanilla ES modules — no build step. Serve it with the included dev server
(it disables caching so edits actually show up on reload):

```bash
python3 dev-server.py                      # http://localhost:8731/
python3 dev-server.py 8080                 # custom port
python3 dev-server.py --host 0.0.0.0       # reach from other devices on the LAN
```

By default the server binds to `127.0.0.1` (localhost only). Pass `--host 0.0.0.0`
to expose it to the local network — handy on a headless box like a Raspberry Pi
behind a firewall; the script prints the LAN address to open. The port is an
optional positional argument and `--help` lists every option.

### Run with Docker

```bash
docker compose pull web
docker compose up -d        # http://localhost:8731/
```

This uses the latest stable release by default.

The image runs nginx as the non-root user `nginx` (UID 101), listening on
container port **8080**. Compose maps it to host port **8731**. For a direct
container run, use `docker run --rm -p 8731:8080 ghcr.io/gittrahan/support-fins:latest`;
reverse proxies connecting directly to the container should also use port 8080.
It listens on IPv6 too where the host has IPv6, and on IPv4 only where the host
has it turned off; set `SUPPORT_FINS_IPV6=off` in the container's environment to
force IPv4 only.

**Port migration:** older images listen on port 80. Update custom port mappings,
proxy targets and health checks when upgrading to the non-root image. Keep an
older image paired with its release's Compose file (and port 80), rather than
using the current Compose file with it. Image changes on `main` reach `latest`
only after a release is published; until then, build this checkout locally to
use its matching image.

To pin a release, use that release's `docker-compose.yml` and add its version to
a `.env` file beside it:

```env
SUPPORT_FINS_VERSION=v1.0.0
```

To build the checked-out source instead:

```bash
docker compose up --build
```

Container checks run in the Docker CI workflow on Linux amd64 and arm64. To run
the same checks with Docker Engine, Buildx, Compose v2, Python 3 and curl installed:

```bash
bash .github/scripts/test-docker.sh
```

This builds a test image, checks Compose health and HTTP delivery on port 8731,
and repeats with a read-only filesystem, writable `/tmp` and no Linux
capabilities. It uses unique test resource names, removes its containers and image
on exit, and keeps diagnostics under `tmp/docker-smoke.*/evidence/`. Port 8731
must be free. Docker stores image layers and build cache in its own data directory.

The Python prototype is the proof of concept the engine was ported from — plain mesh math,
no CAD kernel:

```bash
pip install trimesh numpy manifold3d
python3 prototype/spike_overhangs.py yourpart.stl      # what needs support
python3 prototype/spike_fins.py yourpart.stl out.stl   # add fins
python3 prototype/spike_orient.py yourpart.stl         # rank orientations
python3 prototype/spike_arrow.py yourpart.stl 0,0,-1   # load-direction scoring
```

Tests (Deno for the JS engine):

```bash
deno test -A tests/
```

Developers can run the serial stock-model matrix with
`deno run -A prototype/material-stress/run.js --out tmp/material-stress`.
See [the stress runner documentation](prototype/material-stress/README.md).

### Releases

`main` is staging: once Cloudflare deploys the `live` branch, every merge shows up at the
`main` preview, not on printfins.com.
A PR that changes what a user sees says so in its description, one line per change:
`Changelog (held): Tines now reach the part on curved undersides.` The check in brackets is
held, stays, clean or easy; `Changelog: none` marks a PR nobody would notice. Every PR needs
one or the other: CI fails a PR whose description has neither, a line it can't read, or one
too long to release (editing the description reruns it). PRs don't edit
`web/changelog.json`, so they never conflict on it.
To ship, run Actions > release > Run workflow (version empty for the next patch, or say
`1.1.0`). It collects the Changelog lines of the PRs merged since the last release (the
run's summary warns about any PR without one), stamps them under that version, writes the landing card's
What's new list into `web/index.html`, runs the tests and pushes that as one release
commit to `main`; then it tags it, moves the `live` branch printfins.com deploys from,
attaches the plugin builds and publishes the Docker image. Fix an entry's wording in its PR
description before you run it. Releases are on the
[Releases page](https://github.com/gittrahan/support-fins/releases) and the site's landing card.

## The PrusaSlicer plugin (hand-placed)

`plugins/prusa/` is a native PrusaSlicer 3.0 plugin, **Support Fins → Add a Fin**. The 3.0
plugin sandbox can't read a loaded mesh's triangles, so it can't do the automatic tool. It
drops one angled-print support fin instead: a thin triangle whose slope you set 0.2 mm under
a tilted part's underside, with one-layer tines along it (Slope Angle, Fin Height, Tine
Spacing). You place it by hand; size it with Fin Height rather than the slicer's scale tool,
which would stretch the one-layer tines. Confirmed working in PrusaSlicer 3.0 alpha11
(2026-10-02). For fins shaped to the part automatically, use the browser app. See `plugins/prusa/README.md`.

## The SolidCraft plugin (export)

`plugins/solidcraft/` is an export for [SolidCraft](https://solidcraft.io): **File ▸ Export ▸
Support Fins 3MF** (or **STL**) writes the open design's part with its fins baked in, posed and
seated as the site exports it, byte for byte what the command line writes for the same mesh.
SolidCraft runs plugins as WebAssembly with no JIT, so the engine runs in QuickJS there:
seconds for a simple part, a couple of minutes for one with a hundred walls. See
`plugins/solidcraft/README.md`.

## Honest limitations

- Overhangs sitting over the _part_ rather than the plate aren't handled automatically.
  Fins attach to the bed, and a gusset off an upright side has to be placed by hand.
- Features shorter than roughly a 4 mm wall height are too short for a real fin.
- It won't pick your orientation for you. On purpose.

## Layout

```
web/         the browser app (live at printfins.com)
plugins/     slicer/CAD integrations (PrusaSlicer, OrcaSlicer, Onshape, Autodesk Fusion,
             SolidCraft), the command line, and an MCP server for AI clients
prototype/   Python/trimesh proof of concept the engine was ported from
docs/        FIN-SPEC.md — the verified fin geometry, with sources; PLUGIN-CONFIG.md —
             every plugin setting (Orca config keys, CLI flags)
tests/       offline geometry regression suite
```

Fins are separate closed solids appended to the mesh; the slicer unions them. The whole
engine is plain mesh math with no boolean kernel, because it has to run in the browser.

## Credit

The fin technique is Slant3D's — they've evangelized designed-in supports for years.
Support Fins just automates it. `docs/FIN-SPEC.md` cites their numbers directly.

## License

MIT. The license covers this tool, not what you make with it — STLs you run through Support
Fins are entirely yours, and the output carries no license obligation.

STEP import uses [occt-import-js](https://github.com/kovacsv/occt-import-js) (Open CASCADE
compiled to WebAssembly), vendored unmodified under `web/vendor/occt-import-js-0.0.23/` with its
LGPL-2.1 license files. The browser only downloads it when you go to import a file.

Pointer picks on dense parts use [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh),
vendored unmodified under `web/vendor/three-mesh-bvh-0.9.15/` with its MIT license.

---

Free and open source. If it ever saves you a print, you can [buy me a coffee on
Ko-fi](https://ko-fi.com/matthewtrahan) ☕.
