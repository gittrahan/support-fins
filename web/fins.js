/**
 * Combined support -- the entry point the app, the Worker and the plugins call.
 * `buildFins` builds the tined breakaway walls (prop.js) under the overhangs,
 * adds angled wedges under the broad downward faces no wall reached, lays a bed
 * pad under a part that barely touches the plate, and runs sway braces last.
 * docs/FIN-SPEC.md is where every number comes from.
 *
 * The tines are the point. A wall with only a gap constrains the part in one
 * direction and it falls away sideways -- Slant3D demos a cube doing exactly
 * that mid-print. Tines are what make it a *combined* support.
 *
 * WHY THE TINES ARE HORIZONTAL: a horizontal tine prints as one continuous layer
 * line -- the nozzle runs along the wall, crosses into the part and back out,
 * with no retraction, laying a single strong bead. A vertical tine is its own
 * little tower grown a dot per layer: frail, often never touching the part, and
 * a retraction each. Horizontal tines also lie in the plane of the layer lines,
 * which is what lets you BEND them to snap clean instead of tearing them out.
 *
 * LAYOUT. This file is the entry point: `buildFins`, `buildFinsCore` (auto and
 * prop), `applyTunables`, `coverPitch`, and re-exports of everything app.js,
 * orient.js, finworker.js, ui/, the plugins and the tests import. The pieces
 * live in web/fins/:
 *
 *   config.js     FIN, the tine, pad and coverage numbers the UI shares
 *   seating.js    how the part sits on the plate: contact, face/edge/point
 *   pad.js        PAD and the bed pad (conforming oval, or the brim-style one)
 *   wedges.js     angled wedges where no wall reaches; gripPatches for Draw
 *   shortwalls.js the last resort: short, stocky walls where nothing else reached
 *   coverage.js   which red must be held (MUST / tiny HOLE / near-plate LOW / user BARE)
 *                 and the reach rule that holds it -- shared with the coverage scoreboard
 *   leavebare.js  Leave bare: the overhangs the user's marks (opts.leaveBare) name
 *   keepout.js    Keep out: areas of the plate (opts.keepOut) no support stands in
 *   heldtines.js a built wall's tines held out of the tine capture until the pass keeps it
 *   fill.js       Full coverage: Draw-built walls under the red Auto left bare
 *   swayroom.js   Sway on: which brace feet the traced fins stop short of, and which give way
 *   apart.js      do two supports stand apart: exact, on their triangles
 *   gussetpick.js Auto gussets: with or without them, whichever is better on the finished mesh
 *   tall.js       face ribs on walls over BRACE.tallH, last, around everything placed
 *   downhill.js   downhill walls kept only if the whole build is no worse (#25)
 *   rimfins.js    Full coverage's fins under the free edges traced fins leave hanging
 *   traced.js     Traced fins (opts.traced, Auto and Full): long parallel fins per surface
 *
 * Each module imports only modules above it in this list and never fins.js.
 */
import { turnBuilt } from './prop/turn.js';
import { floatingPieces } from './pieces.js';
import { findWallPatches } from './planes.js';
import { liftCrests, liftsCrests } from './prop/crestlift.js';
import { BRACE, buildProps, crestOn, crestPart, noProps, PROP } from './prop.js';
import { buildSwayBraces } from './sway.js';
import { amongFins } from './fins/swayroom.js';
import { CUT, CUTOUT_PATTERNS } from './cutout.js';
import { FIN, laysTraced } from './fins/config.js';
import { buildPad, PAD } from './fins/pad.js';
import { bedContact, forgetSeated, seatedPartTris, seatingOf } from './fins/seating.js';
import { braceTallWalls } from './fins/tall.js';
import { waveWalls } from './fins/wavy.js';
import { lastResortWalls } from './fins/shortwalls.js';
import { bareArea, boxGrid, fillCoverage, heldRegions } from './fins/fill.js';
import { findIslands } from './islands.js';
import { bareAfterWedges, buildPerpFins, PERP, propServesPatch, unservedAfterWedges, wedgeVeto } from './fins/wedges.js';
import { judgeDownhill } from './fins/downhill.js';
import { tracedBuild } from './fins/traced.js';
import { automaticTargets, BARE, HOLE } from './fins/coverage.js';
import { autoGussets } from './gusset.js';
import { pickGussets } from './fins/gussetpick.js';
import { bareMask, maskArea } from './fins/leavebare.js';
import { dropInside, nearArea, seatedAreas } from './fins/keepout.js';
import { bends, CURVED } from './prop/curved.js';
import { applyNozzle, applyWallLines } from './nozzle.js';
import { supportPrintability } from './fins/printability.js';
import { firstLayerHeight, levelsOn, withLevels } from './prop/levels.js';

// Moved into web/fins/ (one module per concern); re-exported here so every
// importer of fins.js is unchanged.
export { FIN } from './fins/config.js';
export { PAD } from './fins/pad.js';
export { gripPatches, perpColumns } from './fins/wedges.js';
export { FILL, fillReach } from './fins/fill.js';

/**
 * Wedge row pitch for a coverage setting, mirroring prop.js's coverRowSpan: 0.5 is
 * the neutral default (coverSparse, the pre-slider behaviour), left of it loosens
 * toward coverExtraSparse, right of it tightens toward coverDense. Kept monotonic.
 */
function coverPitch(coverage) {
  const c = Math.max(0, Math.min(1, coverage));
  return c <= 0.5
    ? FIN.coverSparse + ((0.5 - c) / 0.5) * (FIN.coverExtraSparse - FIN.coverSparse)
    : FIN.coverSparse - ((c - 0.5) / 0.5) * (FIN.coverSparse - FIN.coverDense);
}

/**
 * Apply the page's clearance settings to FIN / PROP / PAD.
 *
 * WHY THIS IS A PARAMETER AND NOT JUST A MODULE EDIT. ui/settings.js sets these objects
 * directly (the Support gap and Pad grip fields; a plugin's PLA/PETG profile
 * arrives the same way) and that works for anything it builds itself. But the real build runs in
 * finworker.js, a module Worker with its OWN instance of fins.js and prop.js: module
 * state does not cross a Worker boundary, so everything the page set stayed on the
 * page. PETG picked in Auto mode therefore printed PLA's clearances -- silently, since
 * the numbers on screen were right and only the geometry disagreed.
 *
 * So the values travel WITH the build request (opts.tunables, structured-cloned like
 * every other option) and are applied here, in whichever instance is doing the work.
 * Unknown or non-finite entries are ignored. Omitted rounded-foot settings reset
 * that opt-in geometry to legacy feet, without changing material clearances.
 */
// the FDM foot clearance, restored when the tine direction goes back to horizontal
const FOOT_GAP = PROP.footGap;

export function applyTunables(t = {}) {
  PROP.widenBedFeet = t?.widenBedFeet === true;
  FIN.roundFeet = PROP.roundFeet = PERP.roundFeet = t?.roundFeet === true;
  if (!t) return;
  const set = (obj, key, v) => { if (Number.isFinite(v)) obj[key] = v; };
  set(FIN, 'padH', t.padH);
  set(PAD, 'grab', t.padGrab);
  if (['auto', 'light', 'sure', 'custom'].includes(t.padStyle)) PAD.style = t.padStyle;
  if (t.padCustom) for (const k of Object.keys(PAD.custom)) set(PAD.custom, k, t.padCustom[k]);
  set(PROP, 'gap', t.propGap);
  if (Number.isFinite(t.sideClearance)) PROP.sideClear = Math.max(0.2, Math.min(1, t.sideClearance));   // welds() refuses closer anyway
  if (Number.isFinite(t.tineContactOffset)) PROP.tineContactOffset = Math.max(-0.2, Math.min(0.2, t.tineContactOffset));
  if (Number.isFinite(t.tallRibsHeight) && t.tallRibsHeight > 0) {
    BRACE.tallH = Math.min(2000, Math.max(1, t.tallRibsHeight));
  }
  // Tines per wall, exact (0 = off, the spacing rules decide): the tine coupon asks
  // how few still hold. Calibration only.
  if (Number.isInteger(t.tinesPerWall) && t.tinesPerWall >= 0) PROP.tinesPerWall = t.tinesPerWall;
  // The wedge keeps its own copy of the clearance, so the Support gap field and the
  // PETG profile never reached it -- not even on the main thread, where everything
  // else worked. One clearance, applied everywhere it is spelled.
  set(PERP, 'gap', t.propGap);
  // Not a clearance, but module state with the same Worker problem.
  if (CUTOUT_PATTERNS.includes(t.cutout)) CUT.pattern = t.cutout;
  // So is the interface crest's mode (GitHub #21, prop/crest.js).
  if ([false, 'flat', 'all', 'tines'].includes(t.iface)) PROP.iface = t.iface;
  // ...and the gap over its flat contacts (null: the support gap)
  if (t.ifaceGap === null || (Number.isFinite(t.ifaceGap) && t.ifaceGap >= 0)) PROP.ifaceGap = t.ifaceGap;
  // Page controls also send partial patches (for example, just clearances).
  if (Object.hasOwn(t, 'separateTines')) PROP.separateTines = t.separateTines === true;
  // And the tine direction (#309): 'vertical' lays resin pins (prop/pins.js).
  // A wall standing on the part welds its foot there too: resin builds the wall from
  // the part outward, so a foot `footGap` off the part would start as a floating island.
  if (['horizontal', 'vertical'].includes(t.tineDir)) {
    PROP.tineDir = t.tineDir;
    PROP.footGap = t.tineDir === 'vertical' ? 0 : FOOT_GAP;
  }
  if (Number.isFinite(t.bottomGap) && PROP.tineDir !== 'vertical') PROP.footGap = Math.max(0, Math.min(0.4, t.bottomGap));
  if (t.bottomAnchors !== undefined || t.tineDir !== undefined) {
    PROP.bottomAnchors = t.bottomAnchors === true && PROP.tineDir !== 'vertical';
  }
  if (Number.isFinite(t.pinDepth)) PROP.pinDepth = Math.max(0.05, Math.min(PROP.pinDepthMax, t.pinDepth));
  // And the nozzle and wall lines, which scale the support widths (nozzle.js).
  if (t.nozzle !== undefined) applyNozzle(t.nozzle);
  if (t.wallLines !== undefined) applyWallLines(t.wallLines);
}

/**
 * Generate supports for the part in its current orientation.
 *
 * @param opts.mode     'prop' (the default: a vertical breakaway wall under
 *                      each overhang, no tines) or 'auto' (tined walls PLUS
 *                      wedges under the faces no wall reached), or 'full'
 *                      (Auto, then fins/fill.js's walls under the red it left
 *                      bare; `fill` reports what no wall could reach). 'stabilize' is
 *                      an old name for 'auto'; 'draw' builds only the
 *                      seating + bed pad (the site's Draw mode places its own
 *                      walls and braces); any other mode builds 'prop'.
 * @param opts.bedPad   add the pad when bed contact is too small to hold
 * @param opts.levels   the print's layer boundaries (prop/levels.js): sorted z from
 *                      0 in the seated frame, for a host that knows how it slices
 *                      (a slicer plugin). Tines, the crest and the bed pad then sit
 *                      on those layers instead of the uniform layerHeight grid.
 *                      Left out (the site): the grid, as before.
 * @param opts.wavyFins bend the walls into a wave below their tips (fins/wavy.js); off
 *                      by default. built.wavy says how many of the walls took it.
 * @param opts.leaveBare points on the part ([x, y, z], the topology's frame) whose
 *                      overhang is to print unsupported (fins/leavebare.js): Auto and
 *                      Full place nothing there. built.leftBare says what they marked.
 * @param opts.keepOut  areas of the plate no support may stand in, at any height
 *                      ([{ corners, up }] in the topology's frame: fins/keepout.js).
 *                      Auto and Full; built.keepOut says how many applied and how much
 *                      red over them is left bare.
 */
export function buildFins(topo, result, rot, opts = {}) {
  return withLevels(opts.levels, () => buildFinsLevelled(topo, result, rot, opts));
}

function buildFinsLevelled(topo, result, rot, opts) {
  const build = (o) => buildLevelled(topo, result, rot, o);
  const built = opts.autoGussets ? pickGussets(opts, build) : build(opts);
  // Interface gap 0 (#428): last, so everything above has measured the plain build
  if (liftsCrests()) {
    built.triangles = liftCrests(built.triangles, seatedPartTris(topo, rot, result.offset));
    forgetSeated(topo);
  }
  return built;
}

function buildLevelled(topo, result, rot, opts) {
  // Keep the original analysis for rendering/export callers. Every automatic
  // pass below shares this view; Draw remains an explicit placement decision.
  // Leave bare (fins/leavebare.js): the overhangs the user marked, as a face mask
  // the classes below see. Draw places only what is drawn, so it has none.
  const leaveBare = opts.mode !== 'draw' ? bareMask(topo, result, opts.leaveBare) : null;
  if (opts.mode !== 'draw') result = automaticTargets(topo, leaveBare ? { ...result, leaveBare } : result, rot);
  // Keep out (fins/keepout.js): the user's areas as plan polygons, which every builder
  // below stays out of. Draw places what is drawn, wherever it is drawn.
  const areas = opts.mode !== 'draw' ? seatedAreas(opts.keepOut, rot, result.offset) : null;
  if (areas) opts = { ...opts, areas };
  const built = buildFinsAndBraces(topo, result, rot, opts);
  built.smallHoleRegions = result.smallHoleRegions ?? 0;
  // Face indices stay in the caller's input order. Reuse the generation's mask
  // for highlighting; rendering must not reclassify during a pose drag. Draw is
  // an explicit placement decision and has no automatic exclusions.
  built.smallHoleMask = opts.mode === 'draw' ? null
    : leaveBare ? Uint8Array.from(result.coverageClasses, (c) => (c === HOLE ? 1 : 0)) : result.excludedSupportFaces;
  // what the user left bare, said apart from what no wall could reach (ui/readout.js)
  built.leftBare = leaveBare ? { regions: result.leftBareRegions, area: maskArea(topo, leaveBare), mask: leaveBare } : null;
  // Wavy fins (fins/wavy.js): off unless asked for. Turned walls are rebuilt from their
  // own recipe below, so they stay flat.
  if (opts.mode !== 'draw' && opts.wavyFins === true && !opts.turning) waveWalls(topo, result, rot, built, areas);
  // Tall walls get face ribs, last, around everything placed (fins/tall.js). Draw
  // ribs its own walls on the page (draw.js braceTall).
  if (opts.mode !== 'draw' && opts.tallRibs !== false) braceTallWalls(topo, result, rot, built, areas);
  if (opts.turning && opts.mode !== 'draw') turnBuilt(topo, result, rot, built, opts.turning);
  if (areas) dropInside(built, areas);
  crestPart(null);   // the crest's part is only for this build (a Worker keeps no mesh)
  // A piece of the part that starts in mid-air (a cut clean through, a loose
  // body) needs saying no matter what was placed: see floatingPieces.
  built.floating = floatingPieces(topo, result, rot);
  // How much red the walls leave bare (fins/fill.js bareArea), so the readout can say
  // it: Auto measures its own walls; Full already knows its leftover, and only the
  // total is added. Draw's walls are placed on the page, so it has none.
  // `coverage` rides along so the page can re-measure after fins are removed by hand.
  const coverage = opts.coverage ?? 0.5;
  if (opts.mode === 'auto' || opts.mode === 'stabilize') {
    // (traced fins measured it already, on these walls: a sway brace holds no red)
    const pre = built.bareMeasured, tops = built.fins.reduce((n, w) => n + (w.kind !== 'sway' ? w.line?.length ?? 0 : 0), 0);
    built.bare = { ...(pre && pre.tops === tops && (opts.coverage ?? 0.5) === (opts.coverage ?? FIN.coverDefault)
      ? { area: pre.area, total: pre.total } : bareArea(topo, result, rot, opts, built)), coverage };
  } else if (opts.mode === 'full' && built.fill) {
    // (a wall dropInside took held some of what the fill counted as held)
    if (built.keptOut || opts.measureBare) built.fill.unservedArea = bareArea(topo, result, rot, opts, built).area;
    built.bare = { area: built.fill.unservedArea,
                   total: bareArea(topo, result, rot, opts, { fins: [] }).total, coverage };
  }
  if (areas) {
    // `regions`: how many overhangs are bare mostly because of the areas, so the readout
    // doesn't call those too shallow for a fin
    const { points, sourceFaces } = bareArea(topo, result, rot, opts, built, true);
    const regionOf = new Map(result.regions.flatMap((g, ri) => g.faces.map((f) => [f, ri])));
    const by = new Map();
    let bare = 0;
    points.forEach((p, i) => {
      const over = nearArea(p[0], p[1], areas) ? p[3] : 0;
      const ri = sourceFaces[i].map((f) => regionOf.get(f)).find((r) => r !== undefined);
      const r = by.get(ri) ?? by.set(ri, { all: 0, over: 0 }).get(ri);
      r.all += p[3]; r.over += over; bare += over;
    });
    built.keepOut = { count: areas.length, bare, regions: [...by.values()].filter((r) => r.over > r.all / 2).length };
  }
  built.seatingSkipped = built.fins.reduce((n, f) => n + (f.seatingSkipped ?? 0), 0);
  built.anchorsSkipped = built.fins.reduce((n, f) => n + (f.anchorsSkipped ?? 0), 0);
  // Synchronous hosts explicitly opt in. The browser instead calls inspectFins
  // in a second worker message after displaying this build.
  if (opts.diagnostics) Object.assign(built, inspectFins(topo, result, rot, built, opts));
  forgetSeated(topo);   // nor the seated part: a page building inline would hold it
  return built;
}

/** Inspect an existing build, without generating or changing any triangles.
 * Callers must bind the result to the same model, pose, options and build. */
export function inspectFins(topo, result, rot, built, opts) {
  if (!opts.diagnostics || opts.tunables?.tineDir === 'vertical'
      || !['auto', 'stabilize', 'full'].includes(opts.mode)) return {};
  applyTunables(opts.tunables);
  // The build's small-hole mask already identifies its automatic targets. Avoid
  // reclassifying geometry or constructing exclusion solids for a report.
  // Leave bare's marks (built.leftBare) are excluded the same way, and measured so.
  const bare = built.leftBare?.mask;
  result = { ...result, ...(bare ? { leaveBare: bare } : {}),
             regions: result.regions.filter((r) => !built.smallHoleMask?.[r.faces[0]] && !bare?.[r.faces[0]]) };
  try {
    const flat = typeof built.triangles[0] === 'number', per = flat ? 9 : 3;
    // Engine vertices may carry interface colours and material/solid identity.
    // Sections consume XYZ only; keep the original tagged build for export.
    const xyz = (p) => p.length > 3 ? p.slice(0, 3) : p;
    const soup = flat ? [...built.triangles] : built.triangles.map(xyz);
    const pieces = (built.fins ?? []).map((f) => ({ id: String(f.id),
      ranges: f.triRanges.map(([a, b]) => [a / per, b / per]) }));
    const pad = built.padTriangles ?? [];
    if (pad.length) {
      const start = soup.length / per;
      const padFlat = typeof pad[0] === 'number';
      if (flat === padFlat) for (const p of pad) soup.push(flat ? p : xyz(p));
      else if (flat) for (const p of pad) soup.push(...xyz(p));
      else for (let i = 0; i < pad.length; i += 3) soup.push([pad[i], pad[i + 1], pad[i + 2]]);
      pieces.push({ id: 'pad', ranges: [[start, soup.length / per]] });
    }
    const printability = supportPrintability(soup, pieces, () => seatedPartTris(topo, rot, result.offset), opts.diagnostics);
    // This is the existing sampled contact-reach metric, not measured slicer
    // contact. Preserve Full's historical scoreboard and unserved counts.
    const coverage = { basis: 'sampled-contact-reach', ...bareArea(topo, result, rot, opts, built, true) };
    return { printability, coverage };
  } finally { forgetSeated(topo); }
}

function meshVolume(tris) {
  let v = 0;
  for (let i = 0; i + 2 < tris.length; i += 3) {
    const a = tris[i], b = tris[i + 1], c = tris[i + 2];
    v += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return Math.abs(v) / 6;
}

function buildFinsAndBraces(topo, result, rot, opts = {}) {
  // A complete build must explicitly opt into role capture. Partial page patches
  // preserve it, but an independent ordinary caller must not inherit it.
  applyTunables({ separateTines: false, ...(PROP.iface === 'tines' ? { iface: false } : {}), ...opts.tunables });
  // the interface crest's 'flat' test reads the underside off the seated part
  crestPart(crestOn() ? seatedPartTris(topo, rot, result.offset) : null, opts.layerHeight);
  const mode = opts.mode ?? 'prop';
  let gus = null;
  let coreResult = result;
  if (opts.autoGussets && !opts.plateOnly && (mode === 'auto' || mode === 'stabilize' || mode === 'full')) {
    const partTris = seatedPartTris(topo, rot, result.offset);
    gus = autoGussets(topo, result, rot, partTris, {
      ...opts, supports: boxGrid(opts.areas), leaveBareMask: result.excludedSupportFaces,
    });
    if (gus.fins.length) {
      const combinedExcluded = new Uint8Array(topo.nFaces);
      if (result.excludedSupportFaces) combinedExcluded.set(result.excludedSupportFaces);
      for (let f = 0; f < topo.nFaces; f++) if (gus.heldMask[f]) combinedExcluded[f] = 1;
      const combinedCoverage = result.coverageClasses ? Uint8Array.from(result.coverageClasses) : null;
      if (combinedCoverage) {
        for (let f = 0; f < topo.nFaces; f++) if (gus.heldMask[f]) combinedCoverage[f] = BARE;
      }
      const keptRegions = result.regions.filter((r) => !r.faces.every((f) => combinedExcluded[f]));
      const excludedSupportVolumes = [...(result.excludedSupportVolumes ?? []), ...gus.triangles];
      coreResult = {
        ...result,
        regions: keptRegions,
        excludedSupportFaces: combinedExcluded,
        ...(combinedCoverage ? { coverageClasses: combinedCoverage } : {}),
        excludedSupportVolumes,
      };
    }
  }
  let built = buildFinsCore(topo, coreResult, rot, opts);
  if (gus?.fins.length && !(built.seating?.kind === 'point' && !built.pad)) {
    const base = built.triangles.length;
    const fins = built.fins ?? [];
    let nextId = fins.reduce((m, f) => Math.max(m, (f.id ?? -1) + 1), fins.length);
    const gusFins = gus.fins.map((g) => ({
      ...g,
      id: nextId++,
      triRanges: g.triRanges.map(([a, b]) => [a + base, b + base]),
    }));
    const withTines = opts.tines ?? true;
    let gusVol = 0;
    for (const g of gus.fins) {
      for (const [a, b] of g.triRanges) gusVol += meshVolume(gus.triangles.slice(a, b));
    }
    built = {
      ...built,
      triangles: [...built.triangles, ...gus.triangles],
      fins: [...fins, ...gusFins],
      tines: (built.tines ?? 0) + gus.tines + gus.sideTines,
      braceCount: (built.braceCount ?? 0) + (withTines ? gusFins.length : 0),
      propCount: (built.propCount ?? 0) + (withTines ? 0 : gusFins.length),
      volume: (built.volume ?? 0) + gusVol,
      bareMeasured: undefined,
    };
  }
  // Sway braces are an optional ADD-ON to whatever the mode placed (sway.js): a
  // tall part still needs its overhangs held, and bracing its sides is a
  // separate job on separate faces.
  // Draw stands its braces by hand (ui/walls.js), so it never gets Auto's.
  if (opts.mode === 'draw' || !opts.sway?.on) return built;
  // Braces run LAST, so everything this mode placed is already on the plate: hand
  // the props' and wedges' centrelines over as things to stand clear of. Fused to
  // one of those, a brace is no longer a piece that snaps off by itself.
  const sw = buildSwayBraces(topo, result, rot,
    { roundFeet: FIN.roundFeet, ...opts.sway, tines: opts.tines, layerHeight: opts.layerHeight, iface: PROP.iface,
      avoid: amongFins(built),
      tineContactOffset: opts.sway.tineContactOffset ?? PROP.tineContactOffset, areas: opts.areas,
      // "Brace tall walls" cross-ribs a brace over its start height, exactly as it
      // does the drawn walls. The page sends the threshold through swayOpts (it is
      // Infinity when the box is unticked); a caller that says nothing -- the
      // plugins, the golden scenes -- keeps the plain brace it always got.
      crossAbove: opts.tallRibs === false ? Infinity : (opts.sway?.crossAbove ?? Infinity) });
  // Each brace also gets a fin record: the Auto view draws and exports only the
  // triangles some record claims (per-fin removal), so an unrecorded brace would
  // be counted in the readout but never shown or written out.
  const base = built.triangles.length;
  const fins = built.fins ?? [];
  let id = fins.reduce((m, f) => Math.max(m, (f.id ?? -1) + 1), fins.length);
  const braces = sw.ribs.map((r) => ({
    height: r.height, length: r.depth, tines: r.tines, rows: 0, stilt: 0, lean: 0, bearing: 0, site: null,
    id: id++, kind: 'sway',
    triRanges: [[r.triRange[0] + base, r.triRange[1] + base]],
    line: r.foot, span: r.depth,
  }));
  return {
    ...built,
    triangles: [...built.triangles, ...sw.triangles],
    fins: [...fins, ...braces],
    sway: { count: sw.count, tines: sw.tines, skipped: sw.skipped, reason: sw.reason,
            ...(sw.why ? { why: sw.why, params: sw.params } : {}),   // for the page to translate (refused.js)
            // Cross ribs ("Brace tall walls") built on the braces, for the readout
            cross: (sw.ribs ?? []).reduce((a, r) => a + (r.cross ?? 0), 0),
            // The outlines travel back so a brace the user then clicks by hand can be
            // checked against these: Auto builds in the Worker, so the page has no
            // other way to know where they stand. Plain data, structured-cloneable.
            braces: (sw.ribs ?? []).map((r) => ({ foot: r.foot, halfW: r.halfW, th: r.th,
                                          height: r.height, levels: r.levels, arms: r.arms })) },
  };
}

/** Auto's result plus the fill pass's walls (fins/fill.js), merged the way the
 *  short walls are: triangles appended, props and fins carrying ranges into them.
 *  Its targets include the island starts (islands.js): `opts.islands` when the page
 *  found them already (the worker's topo has no vertex ids), else found here. */
function withFill(topo, result, rot, opts, auto) {
  const islands = opts.fillRegions ? [] : (opts.islands ?? findIslands(topo, result, rot));
  const f = fillCoverage(topo, result, rot, { ...opts, islands }, auto);
  const at = auto.triangles.length;
  const props = f.props.map((q) => ({ ...q, triRanges: q.triRanges.map(([a, b]) => [a + at, b + at]) }));
  let wid = auto.fins.length;
  const fins = props.map((q) => ({
    seatingSkipped: q.seatingSkipped ?? 0, anchorsSkipped: q.anchorsSkipped ?? 0, height: q.height, length: q.span, tines: q.tines, rows: 0, stilt: 0, lean: 0, bearing: 0, site: null,
    id: wid++, kind: 'prop', fill: true, triRanges: q.triRanges, line: q.line, span: q.span,
    ...(q.joined ? { joined: true } : {}), ...(q.braces ? { braces: q.braces } : {}),
  }));
  const withTines = opts.tines !== false;
  return {
    ...auto,
    triangles: [...auto.triangles, ...f.triangles],
    props: [...auto.props, ...props],
    fins: [...auto.fins, ...fins],
    tines: (auto.tines ?? 0) + f.tines,
    braceCount: (auto.braceCount ?? 0) + (withTines ? fins.length : 0),
    propCount: (auto.propCount ?? 0) + (withTines ? 0 : fins.length),
    fill: { walls: f.stats.walls, rows: f.stats.rows ?? 0, rowsLost: f.stats.rowsLost ?? 0, rowBuilds: f.stats.rowBuilds ?? 0, joined: f.stats.joined ?? 0, ribs: f.stats.ribs, ties: f.stats.ties, tries: f.stats.tries, checks: f.stats.checks, capped: f.stats.capped, refused: f.stats.refused,
            bareBefore: f.stats.startArea, unservedArea: f.unserved.area, unservedPts: f.unserved.pts,
            islands: islands.length, islandsBare: f.unserved.islands ?? 0, islandPts: f.unserved.islandPts ?? [],
            islandsCapped: !!f.stats.islandsCapped, ...(f.stats.stopped ? { stopped: true } : {}) },
  };
}

function buildFinsCore(topo, result, rot, opts = {}) {
  const mode = opts.mode ?? 'prop';
  const padOut = [];

  // THE COMBINED SUPPORT IS A TINED PERPENDICULAR RIB (prop.js), not the old
  // beside-the-face fin that lay FLAT against the part. A support fin has to stand
  // PERPENDICULAR to the part -- a wall UNDER the overhang, rising off the plate as
  // an upside-down T, gripped along its top by a comb of tines -- the way a human
  // draws one and the way it actually prints. The earlier geometry leaned the wall
  // parallel to the face (planes.js "the fin leans with the part"), which put a
  // 35deg-raked blade flat on a 35deg-tilted cube: wrong, and the reason this was
  // rebuilt.
  //
  // So both the grip mode ('stabilize') and the recommendation ('auto') now
  // deliver prop.js's rib with the tine comb ON. prop.js already sites these
  // correctly: one wall down a curved tube's lowest line, rows across a wide flat
  // overhang, part-attached where a floor sits under the overhang -- all watertight
  // and weld-certified. Tines default ON here (that is what makes it "combined"
  // rather than a plain breakaway prop); 'prop' proper leaves them off. The old
  // leaning-fin machinery (rankSites / chooseSpan / buildFin) was deleted once
  // nothing reached it; git history has it.
  // Traced fins (fins/traced.js, Auto's default; `traced: false` opts out): the seating and pad as Draw builds them,
  // then its own walls, with Auto's wedges and the fill pass as fallbacks. Full coverage
  // is the same with the whole fill pass on top (config.js laysTraced says when)
  if (laysTraced(opts, mode)) {
    const coverage = Math.max(0, Math.min(1, opts.coverage ?? FIN.coverDefault));
    return tracedBuild(topo, result, rot, opts, {
      base: buildFinsCore(topo, result, rot, { ...opts, mode: 'draw' }),
      pitch: coverPitch(coverage), withFill: (o, built) => withFill(topo, result, rot, o, built) });
  }
  if (mode === 'auto' || mode === 'stabilize' || mode === 'full') {
    // Downhill walls (issue #25) stay only if the whole build is no worse for them:
    // see fins/downhill.js. Unset = judge both; true / false = build that one.
    // (`raster: false` is the tests' normal-pass-alone switch: no races at all.)
    if (opts.downhill === undefined) {
      if (opts.raster === false) return buildFinsCore(topo, result, rot, { ...opts, downhill: false });
      // Curved walls (prop/curved.js): ticked, the curve is forced -- no judge in
      // Auto, where its own fill takes what the curves leave. In Full the curves can
      // break up the fill's rows (coffee bean on its side: held -5%), so the unticked
      // Full build is built too and the curved one stays only if it holds within
      // CURVED.fullSlack of it, grips no higher and keeps every wedge (fins/downhill.js);
      // the readout says when the curves were dropped.
      if (opts.curvedWalls === true) {
        const curved = () => buildFinsCore(topo, result, rot, { ...opts, downhill: true });
        if (mode !== 'full') return curved();
        return judgeDownhill(topo, result, rot, (on) => (on ? curved()
          : { ...buildFinsCore(topo, result, rot, { ...opts, curvedWalls: undefined, traced: false }), curvedDropped: true }),
        // the slack is for a curve: a ticked build whose downhill walls all run
        // straight is judged as the downhill walls are, strictly
        (b) => (bends(b.props.filter((q) => q.downhill)) ? CURVED.fullSlack : 0));
      }
      return judgeDownhill(topo, result, rot, (downhill) => buildFinsCore(topo, result, rot, { ...opts, downhill }));
    }
    const withTines = opts.tines ?? true;
    // Wide-face coverage (0 sparse .. 1 dense) drives how densely a broad face is
    // lined -- the prop rows (buildProps reads opts.coverage, forwarded below) and
    // the wedge row pitch here. Denser only ADDS supports and never loosens past
    // the structural cap, so dragging it right can't strand an overhang. Pinned by
    // tests/coverage.test.js.
    const coverage = Math.max(0, Math.min(1, opts.coverage ?? FIN.coverDefault));
    const covPitch = coverPitch(coverage);
    // The wedge candidates: broad down-facing patches. Found before the props so
    // a raster wall can be kept off the ones the normal pass leaves to a wedge
    // (wedgeVeto).
    const wedgeable = findWallPatches(topo, rot, result.offset, null, result.excludedSupportFaces).filter((p) =>
      p.n.z < -0.05 && p.area >= PERP.minArea && (p.u1 - p.u0) >= PERP.minWidth);
    const wedgeOpts = { tines: withTines, pitch: covPitch, tineDensity: opts.tineDensity,
                        layerHeight: opts.layerHeight, areas: opts.areas };
    const base = buildFinsCore(topo, result, rot, { ...opts, mode: 'prop', tines: withTines,
      rasterVeto: wedgeVeto(wedgeable, topo, rot, result.offset, wedgeOpts) });

    // Add ANGLED WEDGES on grippable down-facing patches that NO prop wall
    // reached -- the wide/long leaning face where a vertical wall is blocked by
    // the part itself. "Reached" is decided in SPACE (a prop line under the
    // patch's footprint), not by face-index, because a wall-patch and an overhang
    // region grow from different seeds and don't share a face set. Patches props
    // already serve are left untouched, so the reachable parts don't change.
    const wedgeTris = [];
    const wedgeRecs = [];   // per-wedge records, triRange into wedgeTris (pre-offset)
    let wedgeTines = 0;
    let wedgedPatches = 0;
    for (const p of wedgeable) {                    // downward, broad faces only
      if (propServesPatch(p, base.props)) continue; // a prop already stands under it
      const w = buildPerpFins(p, topo, rot, result.offset, wedgeOpts);
      if (!w.count) continue;
      // Offset each wedge's range from its per-call `out` into the merged
      // wedgeTris array, so the range lands correctly in the final triangles.
      const off = wedgeTris.length;
      for (const v of w.triangles) wedgeTris.push(v);
      for (const wd of w.wedges) {
        wedgeRecs.push({ triRange: [wd.triRange[0] + off, wd.triRange[1] + off],
                         line: wd.line, height: wd.height, span: wd.span, tines: wd.tines ?? 0 });
      }
      wedgeTines += w.tines; wedgedPatches++;
    }
    const wedgeCount = wedgeRecs.length;

    // LAST RESORT: short walls under the regions no wall or wedge reached (issue
    // #121's strut lattice). Only bare regions, so a served part is unchanged.
    // `lastResort: false` skips it, like `raster: false` (the tests' baselines).
    // A point-seated part with the pad off gets no walls (the prop-mode gate below);
    // the last resort must not build them back.
    const noShort = opts.lastResort === false || (base.seating?.kind === 'point' && !base.pad);
    const short = noShort ? { triangles: [], props: [], served: [], tines: 0 } : lastResortWalls(topo, result, rot, { ...opts, tines: withTines, coverage },
                                  base.servedRegions ?? [], wedgeTris, [...base.triangles, ...wedgeTris]);

    // Unified per-fin array: each entry carries its triangle segment(s) into the
    // final `built.triangles`, so the UI can address and remove an individual fin
    // by its geometry. Prop ranges already index `base.triangles` (the prefix of
    // the merged array); wedge ranges are offset past it by base.triangles.length.
    // base.fins[i] is order-aligned with base.props[i] (it is built from it), so
    // the existing stats fields carry over and only triRanges/id/kind are added.
    const baseLen = base.triangles.length;
    const fins = base.props.map((q, i) => ({
      ...(base.fins[i] ?? {}),                     // existing stats (height/length/tines/...)
      id: q.id ?? i, kind: 'prop',
      tines: q.tines ?? 0,                         // the prop's own count; base.fins[i] carries 0 (#037)
      triRanges: q.triRanges ?? [],
      line: q.line, span: q.span, height: q.height,
      ...(q.turnWall ? { turnWall: q.turnWall } : {}),
    }));
    let wid = fins.length;
    for (const wd of wedgeRecs) {
      fins.push({
        height: wd.height, length: wd.span, tines: wd.tines ?? 0, rows: 0, stilt: 0, lean: 0, bearing: 0, site: null,
        id: wid++, kind: 'wedge',
        triRanges: [[wd.triRange[0] + baseLen, wd.triRange[1] + baseLen]],
        line: wd.line, span: wd.span,
      });
    }
    const shortAt = baseLen + wedgeTris.length;
    // Into the merged triangles, for fins AND props (prototype/examples/compare.js
    // reads props' ranges against result.triangles).
    const shortProps = short.props.map((q) => ({ ...q, triRanges: q.triRanges.map(([a, b]) => [a + shortAt, b + shortAt]) }));
    for (const q of shortProps) {
      fins.push({
        seatingSkipped: q.seatingSkipped ?? 0, anchorsSkipped: q.anchorsSkipped ?? 0, height: q.height, length: q.span, tines: q.tines ?? 0, rows: 0, stilt: 0, lean: 0, bearing: 0, site: null,
        id: wid++, kind: 'prop', short: true,
        triRanges: q.triRanges,
        line: q.line, span: q.span,
      });
    }
    const servedRegions = [...(base.servedRegions ?? []), ...short.served];
    const auto = {
      ...base, mode,
      triangles: [...base.triangles, ...wedgeTris, ...short.triangles],
      props: [...base.props, ...shortProps],
      servedRegions,
      fins,
      tines: (base.tines ?? 0) + wedgeTines + short.tines,
      // A tined rib/wedge IS the combined support (a "brace"); a tineless one is a
      // plain prop. Report the split so the stress harness / UI metrics keep working.
      braceCount: withTines ? fins.length : wedgeCount,
      propCount: withTines ? 0 : base.fins.length + short.props.length,
      unserved: wedgedPatches ? unservedAfterWedges(topo, rot, result, servedRegions, wedgeTris)
                              : (base.unserved ?? 0) - short.served.length,
    };
    // FULL COVERAGE (fins/fill.js): Auto, then walls under the red it left bare. Not
    // on a point-seated part with the pad off, which gets no walls at all (above).
    // (`lastResort: false` is the tests' Auto baseline switch; it doesn't turn the fill off)
    const noWalls = base.seating?.kind === 'point' && !base.pad;
    if (mode === 'full' && !noWalls) {
      opts.progress?.auto(auto.triangles);      // a live build (fins/progress.js): Auto's walls are in
      const full = withFill(topo, result, rot, { ...opts, tines: withTines, coverage }, auto);
      // `unserved` came over from Auto: a region it left bare that the fill's walls
      // hold is served now, or every host says "too shallow for a fin" under them
      if (full.unserved && full.fins.length > auto.fins.length) {
        const bare = bareAfterWedges(topo, rot, result, servedRegions, wedgeTris);
        full.unserved = bare.length - heldRegions(topo, result, rot, { coverage }, auto,
                                                  full.fins.slice(auto.fins.length), bare).length;
      }
      return full;
    }
    // Curved walls in Auto (prop/curved.js): a forced curve can leave overhang the
    // straight walls held, so the fill pass runs under the regions a curve won --
    // there only, rows off. Its numbers are its own (`curvedFill`): the readout's Full
    // coverage lines are Full's, but the red it couldn't reach is said all the same.
    // (a curve traced across a group's slivers counts for every region in it: prop/trace.js)
    const curved = new Set(auto.props.filter((q) => q.downhill && bends([q])).flatMap((q) => q.members ?? [q.region]));
    if (mode === 'auto' && opts.curvedWalls === true && curved.size && !noWalls) {
      const f = withFill(topo, result, rot, { ...opts, tines: withTines, coverage, longWalls: false, fillRegions: curved }, auto);
      return { ...f, fill: undefined,
               curvedFill: { walls: f.fill.walls, unservedArea: f.fill.unservedArea, capped: f.fill.capped } };
    }
    return auto;
  }

  // Prop (and any other mode) is its own support, built by its own module -- a
  // wall UNDER each overhang with no tines.
  const contact = bedContact(topo, result, rot);
  const seating = seatingOf(result, contact.pts);
  const pad = (opts.bedPad ?? true) && result.bedArea < FIN.padMinArea
    ? buildPad(contact.pts, seatedPartTris(topo, rot, result.offset), padOut,
               levelsOn() ? firstLayerHeight() : opts.layerHeight) : null;
  // A part seated on a POINT gets no props -- nothing standing on the plate
  // can hold a part that never touches it -- UNLESS the bed pad is on, in
  // which case the pad is what seats it and the walls have something to work
  // against. That is not speculation, it is the shelter workflow this whole
  // tool descends from: hub.py's apex hub is a SPHERE-bottomed part with
  // 0.0 mm2 of bed contact, and it printed cleanly as core pad + two webs
  // (tools/shelter/hub.py --supports). The first version of this gate
  // refused it -- the flagship real-world part, the one breakaway.py was
  // written for -- while the readout said "rotate", which is exactly the
  // advice the printed evidence contradicts. Refuse only when the user has
  // turned the pad off.
  // Draw builds no walls here: it exports only the pad and hand-placed walls, so a
  // full prop pass would be thrown away (1 s+ on a big part).
  const built = mode === 'draw' || (seating.kind === 'point' && !pad)
    ? noProps() : buildProps(topo, result, rot, opts);
  return {
    triangles: built.triangles, padTriangles: padOut, pad, mode,
    // Carry each prop's triangle range + identity up so per-fin removal can
    // address an individual fin regardless of which mode produced it. The stats
    // fields (height/length/tines/...) are preserved; triRanges/id/kind/line are
    // additive on top of built.props (which already carry them).
    fins: built.props.map((q) => ({
      seatingSkipped: q.seatingSkipped ?? 0, anchorsSkipped: q.anchorsSkipped ?? 0, height: q.height, length: q.span, tines: 0, rows: 0,
      stilt: 0, lean: 0, bearing: 0, site: null,
      id: q.id, kind: q.kind ?? 'prop',
      triRanges: q.triRanges ?? [], line: q.line, span: q.span,
      ...(q.turnWall ? { turnWall: q.turnWall } : {}),
    })),
    props: built.props,
    volume: built.volume,
    // Prop's own reasons, unflattened. These USED to be squashed into the
    // stabilize-shaped object below, which keeps only `blocked` -- so noLine,
    // notALine, stub, degenerate and buried were dropped before anything could
    // read them. M5 was then measured through that channel and recorded as
    // working on parts where it built nothing: hub_post_foot reported
    // `blocked: 0` at 0 degrees when the real reason was `buried: 1`.
    // Whatever explains a failure has to survive the trip to the UI.
    skipped: built.skipped,
    rejected: { blocked: built.skipped.blocked, tooFewTines: 0,
                sites: result.regions.length,
                tried: result.regions.length },
    patchCount: 0, patchStats: {}, tines: built.tines ?? 0,
    servedRegions: built.servedRegions ?? [],
    // regions minus SERVED REGIONS, not minus the prop count: a region can
    // yield several walls now that it is split into sub-patches, and the old
    // subtraction would go negative.
    unserved: result.regions.length - built.served,
    sagRisk: built.sagRisk ?? false,
    seating,
    tip: null,
  };
}
