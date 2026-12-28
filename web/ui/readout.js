import { t, tn, whyText, currentLang } from './i18n.js';
/**
 * The status readout: the Fins/Pad rows, the note under them and its (i), the
 * grams receipt, and why a part got no fins.
 */
import { FIN, PAD } from '../fins.js';
import { bareArea, fillReach } from '../fins/fill.js';
import { keepCleared } from './keepout.js';
import { printabilityStats } from '../fins/printability.js';
import { PROP } from '../prop.js';
import { littleToStandOn, noFinsNeeded, nothingRefused } from '../clearnote.js';
import { separateSupportRoles } from '../support-roles.js';
import { el } from './dom.js';
import { meshVolumeMM3 } from '../measurepose.js';
import { orientChip, syncOrientChip } from './orientchip.js';
import { sentences } from './sentences.js';
import { check, now, stop } from '../verdict.js';
import { showVerdict } from './verdict.js';

// Vertical tines are resin pins (#309, prop/pins.js): count them as what they are.
const pinsOn = () => PROP.tineDir === 'vertical';
const tineCount = (n) => (pinsOn() ? tn('{n} pin', '{n} pins', n) : tn('{n} tine', '{n} tines', n));
import { removedIds } from './remove.js';
import { drawnWalls, drawMsg, selectedWall, selectedNote, drawShown, drawMaterial, drawShapeNow } from './walls.js';
import {
  finMode, finsVisible, materialDensity, syncSectionSums, autoLike,
} from './settings.js';
import { analysisTiming, part, topology, lastResult, rotM3, syncFlatNote } from './part.js';
import { islands, islandsBuilt } from './islands.js';
import { ifaceMaterial } from './scene.js';
import { activeAdded, activeWalls, finMaterial, padMaterial, builtRequest } from './finbuild.js';
import { syncReport } from './report.js';
import { syncSupportFindings } from './supportfindings.js';

// The "fins won't hold most of this" warning (updateReadout): over half the red bare,
// and at least this much of it, so a part with a few bare slivers isn't told to
// reach for tree supports.
const MOSTLY_BARE = { share: 0.5, area: 25 };

/**
 * Why did this part get no fins, in terms the user can act on?
 *
 * "No flat vertical face" is technically true and useless: it does not say
 * whether to rotate the part, accept it, or wait for draw mode. Each stage of
 * the search discards candidates for a different reason, so name the stage that
 * actually emptied out.
 */
function explainNoFins(b) {
  // A part balanced on a point cannot be rescued by ANY support UNLESS the
  // bed pad is on to seat it (the shelter hubs print exactly that way), so
  // saying "no flat face" or "part in the way" sends the user to tune
  // something that was never the problem. This outranks every mode-specific
  // reason below.
  if (b.seating?.kind === 'point' && !b.pad) {
    return t('this part touches the plate at a single point, so it has nothing to '
      + 'stand on. Turn the bed pad on to seat it, or rotate until it sits '
      + 'down on a face or an edge');
  }
  // Plate only (#218) emptied it: in any mode, that is the reason to name
  if (b.skipped?.onPart) {
    return t('part of the model sits under these overhangs, and Plate only is on — '
         + 'untick it to stand supports on the part, or rotate');
  }
  if (onlySmallHoles(b)) {
    return t('recognised small-hole ceilings are left unsupported to keep their openings clear; check bridging in the slicer');
  }
  if (b.keepOut?.bare >= 1) return t('your Keep out areas cover the overhangs here — remove one, or draw it smaller');
  if (b.mode === 'prop') {
    const s = b.skipped ?? {};
    if (!b.rejected.sites) return t('no overhangs to prop in this orientation');
    // Named in the order that tells the user the most. Each is a different
    // stage of the search, and lumping them into "blocked" is what let M5 be
    // recorded as working on a part where it built nothing.
    if (s.wanders) {
      return tn('{n} overhang is bowl-shaped rather than a ledge — its lowest points form a ring, not a '
                + 'line, so there is nothing for a wall to follow. Rotate, or switch to Draw and place one by hand',
                '{n} overhangs are bowl-shaped rather than a ledge — their lowest points form a ring, not a '
                + 'line, so there is nothing for a wall to follow. Rotate, or switch to Draw and place one by hand',
                s.wanders);
    }
    if (s.buried || s.weld) {
      return t('every wall that reaches these overhangs would fuse to the '
           + 'part — rotate, or switch to Draw and place one by hand');
    }
    if (s.blocked) {
      return t('no run of these overhangs is long enough to stand a wall under — '
           + 'the part is in the way, or they sit too close to the plate');
    }
    if (s.stub || s.noLine || s.sliver) {
      return t('the overhangs here are too small or too low to be worth a wall');
    }
    if (s.degenerate) {
      return t('the contact lines here collapse to a point — nothing to sweep along');
    }
    return t('no overhang here can take a prop in this orientation');
  }
  const st = b.patchStats ?? {};
  if (!b.patchCount) {
    // a cylinder or a mesh of small facets has no flat face wide enough
    return (st.tooNarrow ?? 0) > (st.notFlat ?? 0)
      ? t('nothing flat and wide enough to stand a fin against — curved or '
        + 'finely faceted surfaces have no flat face to grip')
      : t('no flat upright face on this part in this orientation');
  }
  if (!b.rejected.sites) {
    return st.tooHigh
      ? tn('{n} flat face found, but every one starts too far up the part — a fin would be mostly bare stilt. '
           + 'Rotate so a flat face runs down to the plate',
           '{n} flat faces found, but every one starts too far up the part — a fin would be mostly bare stilt. '
           + 'Rotate so a flat face runs down to the plate', st.tooHigh)
      : t('no usable face in this orientation — try rotating');
  }
  if (b.rejected.blocked) {
    return t('the part is in the way of every wall position on the faces it found '
         + '— rotate, or switch to Draw and place one by hand');
  }
  return t('the workable spots would put the fin inside the part — try rotating');
}

// An intentional empty result is different from a failed placement. Do not let
// a hole beside another target, or an unsafe part, hide the real failure.
// The overhangs the user marked Leave bare (built.leftBare) are as intentional.
function onlySmallHoles(b) {
  const left = b.smallHoleRegions + (b.leftBare?.regions ?? 0);
  return b.mode !== 'draw' && left > 0
    && left === lastResult?.regions.length
    && !b.unserved && !b.skipped?.onPart && !b.floating?.length
    && !b.sway?.reason
    && !(b.seating?.kind === 'point' && !b.pad);
}

/** Pieces joined to nothing: said whoever places the walls. */
const floatingNote = (pieces) => stop(
  tn('one piece of this part isn’t joined to the rest: it starts {drop} mm up, '
     + 'held only by supports. Check the model is one piece (a hole or cut may go right through)',
     '{n} pieces of this part aren’t joined to the rest: the first starts {drop} mm up, '
     + 'held only by supports. Check the model is one piece (a hole or cut may go right through)',
     pieces.length, { drop: pieces[0].drop.toFixed(1) }));

/** A gusset starts in mid-air, so unless another support fills the layers below it the
 *  export makes it a part of the model (threemf/write.js strandedFrom), and the slicer
 *  runs the part's wall out into its tines. */
const gussetNote = () => check(t('gussets can fuse to the part: in a test print their tines didn’t come off clean. Try a small test print first'));

/** The red no wall could reach. A few mm² is worth a line, not an amber verdict: the same
 *  5 mm² from which Full coverage offers another orientation (renderFinActions). */
const outOfReach = (area) => (area >= 5 ? check : String)(
  t('{area} mm² of overhang no wall can reach this way up — tilt the part, or add a wall by hand', { area }));

// Grams use the selected material's density (materialDensity, set by applyMaterial),
// so the number is honest rather than pretending to be machine truth.

const partVolumeCache = new WeakMap();
/** Signed solid volume of the part mesh (topology.pos, flat Float32Array), mm^3. */
function partVolumeMM3(topo) {
  if (!topo?.pos?.length) return 0;
  let cached = partVolumeCache.get(topo);
  if (cached !== undefined) return cached;
  const p = topo.pos;
  let v = 0;
  for (let i = 0; i + 8 < p.length; i += 9) {
    const ax = p[i],     ay = p[i + 1], az = p[i + 2];
    const bx = p[i + 3], by = p[i + 4], bz = p[i + 5];
    const cx = p[i + 6], cy = p[i + 7], cz = p[i + 8];
    v += ax * (by * cz - bz * cy)
       - ay * (bx * cz - bz * cx)
       + az * (bx * cy - by * cx);
  }
  cached = Math.abs(v) / 6;
  partVolumeCache.set(topo, cached);
  return cached;
}

export const fmtGrams = (g) => (g < 9.95 ? g.toFixed(1) : String(Math.round(g)));

let lastReceipt = { part: null, grams: null };

/**
 * The "what did this actually get me" receipt. The headline -- the mass of
 * breakaway support the tool adds -- is EXACT (we generate that geometry, and
 * this volume was cross-checked against buildFins' own wall volume). It ticks as
 * you re-orient, so a better pose visibly costs less support.
 *
 * The saving vs. the slicer's own supports is deliberately NOT computed per part:
 * we can't slice in the browser, and a made-up "you saved 5.2 g" is exactly what
 * loses trust on the first print. Instead the sub-line states the MEASURED result
 * from the test prints (see video notes), which is a claim we can stand behind.
 */
function updateReceipt() {
  const box = el('r-main');
  const pctEl = el('r-part-pct');
  const deltaEl = el('r-delta');
  if (!part || !finsVisible) {
    lastReceipt = { part: null, grams: null };
    box.hidden = true;
    if (pctEl) pctEl.hidden = true;
    if (deltaEl) deltaEl.hidden = true;
    return;
  }
  const added = activeAdded();
  if (!added.length) {
    lastReceipt = { part, grams: 0 };
    box.hidden = true;
    if (pctEl) pctEl.hidden = true;
    if (deltaEl) deltaEl.hidden = true;
    return;
  }
  const addedVol = meshVolumeMM3(added);
  const grams = addedVol * materialDensity / 1000;
  el('r-grams').textContent = `${fmtGrams(grams)} g`;

  if (pctEl) {
    const partVol = partVolumeMM3(topology);
    if (partVol > 0) {
      const pct = Math.round(100 * addedVol / partVol);
      pctEl.textContent = pct >= 1 ? t('({pct}% of part)', { pct }) : t('(<1% of part)');
      pctEl.hidden = false;
    } else {
      pctEl.hidden = true;
    }
  }

  if (deltaEl) {
    if (lastReceipt.part === part && lastReceipt.grams !== null) {
      const delta = grams - lastReceipt.grams;
      if (Math.abs(delta) >= 0.2) {
        if (delta < 0) {
          const savePct = lastReceipt.grams > 0 ? Math.round(100 * -delta / lastReceipt.grams) : 0;
          deltaEl.textContent = savePct >= 1
            ? `−${fmtGrams(-delta)} g (−${savePct}%)`
            : `−${fmtGrams(-delta)} g`;
          deltaEl.className = 'r-delta save';
        } else {
          deltaEl.textContent = `+${fmtGrams(delta)} g`;
          deltaEl.className = 'r-delta add';
        }
        deltaEl.hidden = false;
        lastReceipt = { part, grams };
      } else if (Math.abs(delta) > 1e-4) {
        deltaEl.hidden = true;
        lastReceipt = { part, grams };
      }
    } else {
      deltaEl.hidden = true;
      lastReceipt = { part, grams };
    }
  } else {
    lastReceipt = { part, grams };
  }

  box.hidden = false;
}

/** Contextual 1-click action chips directly below #s-fin-note. */
function renderFinActions(built) {
  const box = el('fin-actions');
  if (!box) return;
  box.replaceChildren();
  if (!built) {
    box.hidden = true;
    syncOrientChip();
    return;
  }
  const chips = [];
  const add = (label, onClick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn sm action-chip';
    b.textContent = label;
    b.addEventListener('click', onClick);
    chips.push(b);
  };
  if (built.seating?.kind === 'point' && !built.pad) {
    add(t('Turn on Bed pad'), () => {
      const sel = el('bed-pad');
      if (!sel) return;
      sel.value = 'auto';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  if ((built.skipped?.onPart ?? 0) > 0 && el('plate-only')?.checked) {
    add(t('Allow supports on part'), () => {
      const chk = el('plate-only');
      if (!chk) return;
      chk.checked = false;
      chk.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  if (!built.fill && finMode === 'auto' && ((built.bare && built.bare.area >= 15) || built.unserved > 0)) {
    add(t('Try Full coverage'), () => {
      const sel = el('fin-mode');
      if (!sel) return;
      sel.value = 'full';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  if (built.unserved > 0 || (built.fill && built.fill.unservedArea >= 5)) {
    chips.push(orientChip());
  }
  box.append(...chips);
  box.hidden = !chips.length;
  syncOrientChip();
}

/** Route the readout to the active mode. */
let lastBuilt = null;
let lastMs = null;

export function updateReadout(built, ms) {
  // the Suggest rows' figures hold only for these supports' settings (suggest.js);
  // queued, so it runs after whatever is updating has finished
  queueMicrotask(() => document.dispatchEvent(new Event('supportschange')));
  lastBuilt = built;
  if (ms != null) lastMs = ms;
  syncSupportFindings(finsVisible && autoLike() && builtRequest()?.built === built
    && !removedIds.size && !(drawShown() && drawnWalls.some((w) => w.ok)) ? built?.printability : null);
  syncFlatNote((built && finsVisible && finMode !== 'draw' ? built.fins.filter((f) => !removedIds.has(f.id)).length : 0)
    + (drawShown() ? drawnWalls.filter((w) => w.ok).length : 0));
  if (finMode === 'draw') updateDrawReadout(built, ms);
  else updateFinReadout(built, ms);
  // the midair-starts card: what Full coverage's walls left bare (a Full build with no
  // fill pass -- a point-seated part, pad off -- walls none), else the plain count
  islandsBuilt(finsVisible && finMode === 'full' && built
    ? (built.fill ? { bare: built.fill.islandsBare, capped: built.fill.islandsCapped } : { all: true }) : null);
  updateReceipt();
  showVerdict(finsVisible ? notes : [], finsVisible ? judged : null);
  syncReport();
}

/**
 * Flat contacts is on and there are walls, but no wall top got a crest (every contact
 * tilted): say so, or the export quietly has no interface part to set. Walls only --
 * a pad alone is no support to put an interface on.
 */
function ifaceNote() {
  if (separateSupportRoles()) {
    const tris = activeWalls();
    if (!tris.length) return null;
    if (!tris.some((v) => v[4]?.role === 'tine')) return t('No tines to separate in this build.');
    return t('3MF exports tines as their own material part. Assign filaments in the slicer; different-material tines may lose grip.');
  }
  if (PROP.iface !== 'flat') return null;
  const tris = activeWalls();
  if (!tris.length || tris.some((v) => v[3] === 1)) return null;
  return t('Interface material: no flat contacts here, so every support prints in one material');
}

/**
 * Two audiences, two homes. `lead` is what this build did and didn't do, ranked by
 * ../verdict.js: the status card shows what the verdict is about and folds the rest.
 * `detail` is how it works, which nobody needs to see twice: it stays behind the (i)
 * on the Fins row. Either can be empty. `on` is what the verdict goes by (verdictOf);
 * null: nothing is built, so there is none.
 */
let notes = [], judged = null;
function setFinNote(lead, detail, on) {
  notes = lead;
  judged = on;
  const info = el('s-fin-info');
  const text = sentences(detail, currentLang);
  if (text) { info.title = text; info.hidden = false; }
  else { info.title = ''; info.hidden = true; }
}

/**
 * Draw mode's readout. Reports the breakaway WALLS the user drew by hand (a wall
 * per line, straight onto the overhang), plus the pad/seating verdict from
 * buildFins. When a drawn wall can't build it says WHY -- silence-as-success is
 * the exact bug M5's scoreboard was built on.
 */
function updateDrawReadout(built, ms) {
  finMaterial.transparent = padMaterial.transparent = drawMaterial.transparent = ifaceMaterial.transparent = false;
  finMaterial.opacity = padMaterial.opacity = drawMaterial.opacity = ifaceMaterial.opacity = 1;
  const box = el('s-fins');
  el('s-pad').textContent = built ? padStatus(built) : '—';

  const ok = drawnWalls.filter((w) => w.ok);
  const bad = drawnWalls.length - ok.length;
  const tines = ok.reduce((a, w) => a + (w.info?.tines ?? 0), 0);
  const braces = ok.filter((w) => w.kind === 'sway' && !w.anchor).length;
  const anchors = ok.filter((w) => w.kind === 'sway' && w.anchor).length;
  const gussets = ok.filter((w) => w.kind === 'gusset').length;
  const walls = ok.length - braces - anchors - gussets;
  // a gusset's side tines are built with Tines off too: counted on their own
  const sideTines = ok.reduce((a, w) => a + (w.info?.sideTines ?? 0), 0);
  const ribs = ok.reduce((a, w) => a + (w.kind === 'sway' ? 0 : w.info?.braces ?? 0), 0);
  // cross ribs counted with what they brace: sway braces' with the braces, anchors' with the anchors
  const crossesOf = (anchor) => ok.reduce((a, w) => a + (w.kind === 'sway' && !w.anchor === !anchor ? w.info?.cross ?? 0 : 0), 0);
  const ribsTxt = (n) => (n ? ` · ${tn('{n} brace rib', '{n} brace ribs', n)}` : '');
  const parts = [];
  if (walls) parts.push(tn('{n} drawn wall', '{n} drawn walls', walls) + (ribs ? ` · ${tn('{n} wall rib', '{n} wall ribs', ribs)}` : ''));
  if (braces) parts.push(tn('{n} sway brace', '{n} sway braces', braces) + ribsTxt(crossesOf(false)));
  if (anchors) parts.push(tn('{n} anchor fin', '{n} anchor fins', anchors) + ribsTxt(crossesOf(true)));
  if (gussets) parts.push(tn('{n} gusset', '{n} gussets', gussets)
    + (sideTines ? ` · ${tn('{n} side tine', '{n} side tines', sideTines)}` : ''));
  box.textContent = ok.length
    ? parts.join(' + ') + (tines ? ` · ${tineCount(tines)}` : '')
    : t('none yet');
  box.classList.toggle('warn', ok.length === 0);

  const lead = [];
  const help = [];
  const seatingSkipped = ok.reduce((n, w) => n + (w.info?.seatingSkipped ?? 0), 0);
  if (seatingSkipped) lead.push(tn("Landing unchanged on {n} wall; no verified correction. Inspect support starts in the slicer.",
    "Landing unchanged on {n} walls; no verified correction. Inspect support starts in the slicer.", seatingSkipped));
  if (gussets) lead.push(gussetNote());
  const skippedAnchors = ok.reduce((n, w) => n + (w.info?.anchorsSkipped ?? 0), 0);
  if (skippedAnchors) lead.push(tn('Line anchors skipped on {n} wall; ordinary gap-only wall retained.',
    'Line anchors skipped on {n} walls; ordinary gap-only walls retained.', skippedAnchors));
  if (!drawnWalls.length && !drawMsg) {
    lead.push(now(drawShapeNow() === 'paint'
      ? t('Brush over an overhang to lay walls under what you paint')
      : drawShapeNow() === 'gusset'
      ? t('Click a side of the part under an overhang, then the overhang itself, '
        + 'to stand a gusset off the side')
      : drawShapeNow() === 'curve'
      ? t('Click the two ends of a curve on the overhang, then a point it runs through, '
        + 'to lay a curved breakaway wall under it')
      : t('Click two points across an overhang (a line lands right where you '
        + 'draw it, red faces included) to lay a breakaway wall under it')));
  }
  if (ok.length) {
    help.push(tines
      ? (pinsOn() ? t('The pins attach each wall to the part, as a resin print needs.')
        : t('The tines grab onto the part and bend away when you snap the wall off.'))
      : t('Each wall stops a hair under the part (0.2mm) so it snaps off clean. Turn '
        + 'Tines on if you want it to grip the part.'));
  }
  // A brace you place by hand is built even where Auto would refuse to stand one,
  // so say what it is doing: below its first tine it holds nothing and nothing
  // holds it, which is worth knowing but is your call to make.
  const stilted = ok.filter((w) => w.kind === 'sway' && (w.info?.stilt ?? 0) > 20);
  if (stilted.length) {
    const tallest = Math.max(...stilted.map((w) => w.info.stilt));
    help.push(tn('One brace stands up to {mm}mm before gripping the part — that much of it prints as a '
                 + 'lone wall. Fine if it prints; rotate so that side reaches the plate if it wobbles.',
                 '{n} braces stand up to {mm}mm before gripping the part — that much of it prints as a '
                 + 'lone wall. Fine if it prints; rotate so that side reaches the plate if it wobbles.',
                 stilted.length, { mm: Math.round(tallest) }));
  }
  if (bad) {
    const one = drawnWalls.find((w) => !w.ok);
    const reason = one?.info?.reason ? ` (${whyText(one.info)})` : '';
    lead.push(stop(tn('{n} wall couldn’t build here{reason}. Undo, or redraw',
                      '{n} walls couldn’t build here{reason}. Undo, or redraw', bad, { reason })));
  }
  if (drawMsg) lead.push(now(drawMsg));
  if (selectedWall) lead.push(now(selectedNote()));
  if (built?.floating?.length) lead.push(floatingNote(built.floating));
  if (built?.seating?.kind === 'point') {
    lead.push(built.pad
      ? t('this part balances on one point, so the bed pad is holding it. Print with the pad on')
      : stop(t('this part balances on one point. Turn the bed pad on to seat it, or rotate until it sits down')));
  }
  if (built) lead.push(padNote(built));
  const iface = ifaceNote();
  if (iface) lead.push(iface);
  setFinNote(lead, help, { placed: ok.length > 0 });
  renderFinActions(built);
  if (ms != null) el('s-time').textContent = `${analysisTiming} · ${t('pad')} ${ms.toFixed(0)} ms`;
}

/**
 * The Light pad grips by first-layer squish along the part's first-layer outline.
 * A part on a point or a small round foot has only a few mm of it, so fins/pad.js
 * builds Sure hold there instead (pad.autoSure) -- say so, since the user picked
 * Light. A Custom pad with a gap on such a foot gets a warning instead of a swap.
 */
function padStatus(built) {
  syncAutoLabel(built);
  // switched off on a part that would get one isn't "not needed"
  if (!built.pad) return built.seating?.bedArea < FIN.padMinArea ? t('off') : t('not needed');
  return built.pad.autoSure ? t('Sure hold (small foot)') : t('added');
}
// The Auto option names what it built, so the dropdown never claims Light while
// the pad on screen is Sure hold.
function syncAutoLabel(built) {
  const opt = el('bed-pad').querySelector('option[value="auto"]');
  const p = built?.pad;
  opt.textContent = !p || PAD.style !== 'auto' ? t('Auto') : p.style === 'sure' ? t('Auto (Sure hold)') : t('Auto (Light)');
  syncSectionSums();
}
function padNote(built) {
  const p = built.pad;
  if (!p?.smallFoot) return '';
  const mm = p.outline < 1 ? t('under 1 mm') : `${p.outline.toFixed(0)} mm`;
  if (p.autoSure) {
    return t('this part meets the plate on a small foot ({mm} of first-layer edge), too little for a '
         + 'Light pad to grip, so Auto made it Sure hold, touching the part to hold it', { mm });
  }
  if (PAD.style === 'light') {
    return check(t('this part meets the plate on a small foot ({mm} of first-layer edge); a Light pad has '
         + 'almost nothing to grip. Auto or Sure hold holds it', { mm }));
  }
  if (PAD.style === 'custom' && PAD.custom.gap > 0) {
    return check(t('this part meets the plate on a small foot ({mm} of first-layer edge); a pad with a gap '
         + 'has almost nothing to grip. Sure hold, or Pad gap 0, holds it', { mm }));
  }
  return '';
}

function updateFinReadout(built, ms) {
  finMaterial.transparent = padMaterial.transparent = false;
  finMaterial.opacity = padMaterial.opacity = 1;
  const box = el('s-fins');
  if (!built) {
    box.textContent = '—';
    box.classList.remove('warn');
    el('s-pad').textContent = '—';
    setFinNote([], [], null);
    renderFinActions(null);
    return;
  }
  el('s-pad').textContent = padStatus(built);
  const n = built.fins.length;
  const standing = n - built.fins.filter((f) => removedIds.has(f.id)).length;    // removed by hand
  const kind = built.mode === 'prop' ? 'prop' : 'fin';
  // Hand-added walls (Suggest + Draw mix) count toward the tally too.
  const drawnOk = drawShown() ? drawnWalls.filter((w) => w.ok).length : 0;
  let autoTxt;
  if (autoLike(built.mode)) {
    // Named apart so the readout is honest: the support fins sit on the overhangs
    // (tined when the toggle is on), the props are the fallback under ledges too
    // flat to take a fin. "N fins" alone would hide which is which.
    const p = built.propCount, b = built.braceCount;
    const seg = [];
    if (b) seg.push(tn('{n} support fin', '{n} support fins', b) + (built.tines ? ' · ' + tineCount(built.tines) : ''));
    if (p) seg.push(tn('{n} prop', '{n} props', p));
    autoTxt = seg.join(' + ');
  } else {
    autoTxt = n
      ? (kind === 'prop' ? tn('{n} prop', '{n} props', n) : tn('{n} support fin', '{n} support fins', n))
        + (built.mode === 'prop' || !built.tines ? '' : ` · ${tineCount(built.tines)}`)
      : '';
  }
  const drawnTxt = drawnOk ? `${autoTxt ? ' + ' : ''}${t('{n} drawn', { n: drawnOk })}` : '';
  const removedN = removedIds.size;
  const removedTxt = removedN ? ` (${t('{n} removed', { n: removedN })})` : '';
  const sw = built.sway;
  const ribTxt = built.tallRibs ? ` · ${tn('{n} wall rib', '{n} wall ribs', built.tallRibs)}` : '';
  const wavyTxt = built.wavy?.waved ? ` · ${t('{n} wavy', { n: built.wavy.waved })}` : '';
  const swayTxt = sw?.count
    ? `${autoTxt || drawnTxt ? ' + ' : ''}${tn('{n} sway brace', '{n} sway braces', sw.count)}`
      + (sw.tines ? ` · ${t('{n} brace tines', { n: sw.tines })}` : '')
      + (sw.cross ? ` · ${tn('{n} brace rib', '{n} brace ribs', sw.cross)}` : '')
    : '';
  const noneNeeded = !n && !removedN && !sw?.count
    && !(drawShown() && drawnWalls.length) && onlySmallHoles(built);
  // the counterbores' steps took the only overhang (ui/counterbores.js): nothing to fin
  const bridged = part?.userData.step?.count ?? 0;
  const bridgedOnly = bridged > 0 && !n && !removedN && !sw?.count && !(drawShown() && drawnWalls.length)
    && lastResult?.regions.length === 0 && !built.unserved && !built.floating?.length
    && !(built.seating?.kind === 'point' && !built.pad);
  // no overhang at all this way up, and the part sits flat
  const nothingToHold = !bridged && !islands.length && !removedN && !sw?.count && !(drawShown() && drawnWalls.length)
    && noFinsNeeded(lastResult, built);
  // at most slivers, shaded and counted (the green "Only small overhangs this way up.").
  // A start in midair has a card of its own (ui/islands.js) and turns the verdict amber.
  // With a Keep out area on, steadying fins may be what it blocked, and the build doesn't
  // say so: then no verdict, only "No overhangs this way up."
  const refusedNone = nothingRefused(lastResult, built);
  const onlySlivers = refusedNone && !islands.length && !sw?.count && !built.keepOut
    && !(drawShown() && drawnWalls.length);
  box.textContent = (autoTxt + ribTxt + wavyTxt + drawnTxt + swayTxt + removedTxt) || (noneNeeded
    ? (built.leftBare?.regions
      ? t('none: every overhang is marked Leave bare')
      : tn('none needed: small hole left for bridging', 'none needed: small holes left for bridging', built.smallHoleRegions))
    : nothingToHold || onlySlivers ? t('none needed')
    : bridgedOnly ? tn('none needed: counterbore bridged in steps', 'none needed: counterbores bridged in steps', bridged)
      : t('none possible'));
  box.classList.toggle('warn', n === 0 && !drawnOk && !sw?.count && !noneNeeded && !bridgedOnly && !nothingToHold && !onlySlivers);

  // `lead` = what this build did and didn't do, ranked for the verdict; `help` = how
  // it works, behind the (i) (setFinNote).
  const lead = [];
  const help = [];
  if (built.inspectionPending) lead.push(t('Checking support sections…'));
  else if (built.inspectionUnavailable) lead.push(t('Support-section checks are unavailable. Inspect supports in the slicer.'));
  if (built.printability) {
    const check = printabilityStats(built.printability);
    if (removedIds.size || drawnOk) {
      lead.push(t('Support-section checks describe the original generation. Inspect supports again after manual changes.'));
    } else if (check.supportCheck === 'incomplete') {
      lead.push(t('Support-section checks are incomplete. Inspect all supports in the slicer.'));
    } else if (check.supportCheck === 'unavailable') {
      lead.push(t('Support-section checks are unavailable for these settings.'));
    } else if (check.supportFindings) {
      lead.push(tn('{n} support-section finding needs slicer inspection (first at {z} mm).',
        '{n} support-section findings need slicer inspection (first at {z} mm).',
        check.supportFindings, { z: check.supportFirstZ.toFixed(1) }));
    }
    help.push(t('The count includes narrow sections and unresolved starts. Rapid growth remains in the detailed report only. Model material below a start does not prove a printable seat. Check extrusion paths and gaps in the slicer.'));
    if (built.printability.context?.basis === 'nozzle-proxy') help.push(t('Section widths use the selected nozzle as a proxy; actual slicer line widths and first-layer settings may differ.'));
  }
  const seatingSkipped = built.fins.reduce((n, f) => n + (removedIds.has(f.id) ? 0 : f.seatingSkipped ?? 0), 0)
    + (drawShown() ? drawnWalls.reduce((n, w) => n + (w.ok ? w.info?.seatingSkipped ?? 0 : 0), 0) : 0);
  if (seatingSkipped) lead.push(tn("Landing unchanged on {n} wall; no verified correction. Inspect support starts in the slicer.",
    "Landing unchanged on {n} walls; no verified correction. Inspect support starts in the slicer.", seatingSkipped));
  const skippedAnchors = built.fins.reduce((n, f) => n + (removedIds.has(f.id) ? 0 : f.anchorsSkipped ?? 0), 0)
    + (drawShown() ? drawnWalls.reduce((n, w) => n + (w.ok ? w.info?.anchorsSkipped ?? 0 : 0), 0) : 0);
  if (skippedAnchors) lead.push(tn('Line anchors skipped on {n} wall; ordinary gap-only wall retained.',
    'Line anchors skipped on {n} walls; ordinary gap-only walls retained.', skippedAnchors));
  // nothing red, but up on an edge with no fin: what it lacks is a hold on the plate. (Its
  // own flat note says the same, so that one goes: showVerdict's `flatSaid`.)
  const wobbly = !drawnOk && littleToStandOn(lastResult, built);
  if (wobbly) {
    lead.push(built.seating?.kind === 'point'
      ? check(t('this part balances on one point, so the bed pad is holding it. Print with the pad on'))
      : (built.pad ? check : stop)(t('It has little to stand on, though, so it needs a bed pad or fins to hold it.')));
  }
  if (n && !standing && !drawnOk) lead.push(check(t('you removed every fin here')));
  if (built.fins.some((f) => f.kind === 'gusset' && !removedIds.has(f.id))
      || (drawShown() && drawnWalls.some((w) => w.ok && w.kind === 'gusset'))) lead.push(gussetNote());
  if (nothingToHold) {
    // (nothing went wrong: no reason to give)
  } else if (!n && !drawnOk) {
    // Nothing placed: the box names the outcome, this the why. Sway braces alone still
    // leave the overhangs bare; a small hole or a bridged counterbore is meant to be.
    const why = explainNoFins(built);
    if (noneNeeded || bridgedOnly) help.push(why);
    else if (refusedNone) {
      if (lastResult.rawRegionCount) lead.push(now(t('Only small overhangs this way up.')));
      else if (built.keepOut) lead.push(now(t('No overhangs this way up.')));
    } else if (!wobbly) lead.push(stop(why));
  } else if (n) {
    if (autoLike(built.mode)) {
      // Make "why no tines" legible: props never take tines, only the gripping
      // fins do, so a part that gets only props shows no tines and that's correct.
      const b = built.braceCount, p = built.propCount;
      if (b) {
        help.push(built.tines
          ? (pinsOn() ? t('The pins attach each wall to the part, as a resin print needs.')
            : t('The tines grab onto the part and bend away when you snap the supports off.'))
          : t('The fins stand a hair off the part (0.2mm) so they pop off. Turn Tines on if you want them to grip.'));
      }
      if (p && !b) {
        help.push(t('These are plain props, not gripping fins. The overhangs here are '
          + 'too shallow or curved to stand a fin against, so there are no tines to add.'));
      } else if (p) {
        help.push(tn('The {n} prop sit under overhangs too shallow to grip, so those get no tines.',
                     'The {n} props sit under overhangs too shallow to grip, so those get no tines.', p));
      }
    } else if (built.mode === 'prop') {
      help.push(t('Each one stops a hair under the part (0.2mm) so it pops off instead of needing a cut.'));
    }
  }
  if (drawnOk) {
    lead.push(tn('plus {n} wall you added by hand', 'plus {n} walls you added by hand', drawnOk));
  }
  // Hand-placement feedback has to surface here too (Suggest + Draw mix), or a
  // rejected wall fails silently -- the same silence-as-success trap as M5. This
  // one is an interactive failure, so it stays visible, not behind the (i).
  if (drawShown()) {
    const bad = drawnWalls.length - drawnOk;
    if (bad) {
      const one = drawnWalls.find((w) => !w.ok);
      const reason = one?.info?.reason ? ` (${whyText(one.info)})` : '';
      lead.push(stop(tn('{n} drawn wall couldn’t attach here{reason}', '{n} drawn walls couldn’t attach here{reason}', bad, { reason })));
    }
    if (drawMsg) lead.push(now(drawMsg));
    if (selectedWall) lead.push(now(selectedNote()));
  }
  // Worth saying even when something WAS placed: a point-balanced part is
  // standing on the added pad and nothing else, so the pad is load-bearing,
  // not cosmetic. Must-see -> stays visible.
  if (n && built.seating?.kind === 'point') {
    lead.push(built.pad
      ? t('this part balances on one point, so the bed pad is holding it. Print with the pad on')
      : stop(t('this part balances on one point with nothing under it. Turn the bed pad on, or rotate until it sits down')));
  }
  lead.push(padNote(built));
  if (built.floating?.length) lead.push(floatingNote(built.floating));
  if (built.sagRisk) {
    lead.push(check(t('coverage is below the anti-sag guide, so a broad overhang may sag '
                      + 'between supports — nudge the slider right if the surface bows')));
  }
  // Full coverage (fins/fill.js): what it added, and -- must-see, in the panel --
  // the red it couldn't reach, never hidden.
  const fl = built.fill;
  // What the walls leave bare (built.bare, fins/fill.js bareArea). Fins removed by
  // hand held red too: measure again against the walls left (the build's own number
  // would hide what the removal dropped). Hand-drawn walls aren't counted, so after
  // one the line can only overstate what is bare.
  let ba = built.bare;
  if (ba && removedIds.size && topology && lastResult) {
    // (less what was marked Leave bare, as the build measured it)
    const res = built.leftBare ? { ...lastResult, leaveBare: built.leftBare.mask } : lastResult;
    ba = bareArea(topology, res, rotM3.elements, ba,
                  { fins: built.fins.filter((f) => !removedIds.has(f.id)) });
  }
  // What is bare over a Keep out area is the user's choice, with its own line below: not
  // the shape's doing, and nothing Full coverage could add
  const kept = built.keepOut?.bare ?? 0;
  if (ba && kept) ba = { ...ba, area: Math.max(0, ba.area - kept) };
  const pct = ba?.total ? Math.max(1, Math.round(100 * ba.area / ba.total)) : 0;
  // More than half the red still bare, and not a few slivers: a figure, a mini, an
  // organic shape. Fins hold the spine and the big overhangs there, not the rest
  // (local issue 008's de-scope), and the user should hear that before printing.
  // Not when nothing was placed ("none possible" says why), and in Auto not under a
  // sparse slider: there the bare share is the slider's, not the shape's.
  const mostlyBare = !!ba && standing > 0 && ba.area >= MOSTLY_BARE.area && ba.area > MOSTLY_BARE.share * ba.total
    && (fl || (built.bare.coverage ?? FIN.coverDefault) >= FIN.coverDefault);
  if (fl) {
    if (fl.walls) {
      help.push(tn('Full coverage added {n} wall under overhangs Auto left bare.',
                   'Full coverage added {n} walls under overhangs Auto left bare.', fl.walls));
    } else if (fl.bareBefore < 1 && n) {
      help.push(t('Auto already reaches every overhang here, so Full coverage added nothing.'));
    }
    // (what is over a Keep out area is said by its own line below)
    const bare = Math.round(Math.max(0, fl.unservedArea - kept));
    if (fl.stopped) {
      // Stop on a live build (ui/livebuild.js): the walls shown, not the best layout
      lead.push(check(t('Full coverage was stopped early, with {area} mm² of overhang still bare — change any setting to build it in full', { area: bare })));
    } else if (fl.capped) {
      lead.push(check(t('Full coverage stopped at its wall limit with {area} mm² of overhang still bare — rotate the part, or add a wall by hand', { area: bare })));
    } else if (bare >= 1 && !mostlyBare) {   // (else the figure warning below says it)
      lead.push(outOfReach(bare));
    }
  }
  // Curved walls in Auto: the fill pass under the regions a forced curve won, and
  // -- must-see, as in Full coverage -- the red there it couldn't reach
  const cf = built.curvedFill;
  if (cf) {
    if (cf.walls) {
      help.push(tn('Curved walls: added {n} wall under overhang the curves left bare.',
                   'Curved walls: added {n} walls under overhang the curves left bare.', cf.walls));
    }
    const bare = Math.round(Math.max(0, cf.unservedArea - kept));
    if (cf.capped) {
      lead.push(check(t('Curved walls stopped at the wall limit with {area} mm² of overhang still bare — untick it, or switch to Full coverage', { area: bare })));
    } else if (bare >= 1) {
      lead.push(outOfReach(bare));
    }
  }
  // The figure warning in the panel: a build that holds under half of a figure
  // mustn't read as done. Otherwise Auto's bare share is a fact in the notes, not a
  // warning: a tilted cube's strip past its end walls counts there and prints fine.
  // Full says its own above; a curved fill's line covers only its regions.
  if (mostlyBare) {
    lead.push(check(fl
      ? t('Lots of small or tucked-in overhang here ({pct} % still bare in Full coverage). For figures and minis, slicer tree supports often do better.', { pct })
      : t('Lots of small or tucked-in overhang here ({pct} % bare). Try Full coverage; for figures and minis, slicer tree supports often do better.', { pct })));
  } else if (ba && !fl && n && Math.round(ba.area) >= 1) {
    lead.push(t('Auto leaves {area} mm² ({pct} %) of overhang more than {reach} mm from a wall — Full coverage adds walls there',
                { area: Math.round(ba.area), pct, reach: Math.round(fillReach(built.bare.coverage)) }));
  }
  // Curved walls in Full: the straight build held more, so it was kept
  if (built.curvedDropped) {
    help.push(t('Curved walls: straight walls do better than curves here, so Full coverage built straight walls under each overhang region. Untick Curved walls for its long fins, or switch to Auto for curves.'));
  }
  // (in Full coverage the fill's own line above says what is still bare)
  const shallow = built.unserved - (built.keepOut?.regions ?? 0);
  if (shallow > 0 && !fl) {
    lead.push(tn('{n} overhang is too shallow for a fin this way up. Tilt the part steeper so a fin can '
                 + 'follow it (try Suggest orientation), or add a wall by hand.',
                 '{n} overhangs are too shallow for a fin this way up. Tilt the part steeper so a fin can '
                 + 'follow it (try Suggest orientation), or add a wall by hand.', shallow));
  }
  // Leave bare (ui/leavebare.js): the user's choice, said apart from what no wall reached
  if (built.leftBare?.regions) {
    // (with every overhang marked, nothing else is left to judge the build by)
    lead.push((noneNeeded ? check : String)(
      tn('{n} overhang marked Leave bare prints with no support ({area} mm²) — click it again with Leave bare to support it',
         '{n} overhangs marked Leave bare print with no support ({area} mm²) — click one again with Leave bare to support it',
         built.leftBare.regions, { area: Math.round(built.leftBare.area) })));
  }
  // Keep out (ui/keepout.js): what the areas cost, or that a tilt took them away
  if (built.keepOut?.bare >= 1) {
    lead.push(t('{area} mm² of overhang over your Keep out areas has no support: no fin could reach it from beside them', { area: Math.round(built.keepOut.bare) }));
  }
  if (keepCleared) lead.push(now(t('tilting the part cleared your Keep out areas — Undo brings both back')));
  if (built.smallHoleRegions) {
    lead.push(tn('{n} small-hole ceiling left unsupported for bridging — check the slicer preview and print settings.',
                 '{n} small-hole ceilings left unsupported for bridging — check the slicer preview and print settings.',
                 built.smallHoleRegions));
  }
  // Plate only (#218) left these bare: say so, so the red isn't a mystery
  const onPart = built.skipped?.onPart ?? 0;
  if (onPart) {
    lead.push(tn('{n} support was cut short or left off because part of the model sits under '
                 + 'the overhang and Plate only is on. Untick it to stand them on the part.',
                 '{n} supports were cut short or left off because part of the model sits under '
                 + 'the overhang and Plate only is on. Untick it to stand them on the part.', onPart));
  }
  // Sway braces were asked for, so say what they did -- and why, if nothing.
  if (sw) {
    if (!sw.count) lead.push(now(`${t('no sway braces')}: ${whyText(sw)}`));
    else {
      help.push(t('The sway braces stand edge-on against the tall sides and are tied on '
        + 'by tines all the way up, so the top can’t drift or wobble as it prints.'));
      if (sw.skipped) {
        help.push(tn('{n} brace spot was blocked by the part or its supports. Switch to Draw and click an upright side to place one by hand.',
                     '{n} brace spots were blocked by the part or its supports. Switch to Draw and click an upright side to place one by hand.', sw.skipped));
      }
    }
  }
  const iface = ifaceNote();
  if (iface) lead.push(iface);
  setFinNote(lead, help, {
    placed: standing > 0 || drawnOk > 0 || !!sw?.count,
    clear: noneNeeded || bridgedOnly || nothingToHold || onlySlivers,
    flatSaid: wobbly || (refusedNone && !!built.keepOut && !lastResult.rawRegionCount),
  });
  renderFinActions(built);
  // ms is absent when a hand-drawn wall (Suggest + Draw mix) re-runs the readout
  // without rebuilding the auto fins -- don't touch the timing line then, and
  // never throw, or the updateReceipt() call after this one never happens.
  if (ms != null) el('s-time').textContent = `${analysisTiming} · ${t('fins')} ${ms.toFixed(0)} ms`;
}

window.addEventListener('languagechange', () => { if (lastBuilt) { syncAutoLabel(lastBuilt); updateReadout(lastBuilt, lastMs); } });
