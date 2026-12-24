/**
 * Pull-off removal direction arrows (View ▸ Show removal arrows).
 *
 * Draws a crisp outward peel arrow beside each kept support wall so the user
 * can see which way supports snap off after printing:
 *   - Green (#59d98e): plate-standing support (snap off sideways)
 *   - Amber (#ffb454): elevated / on-part support (minZ > 1.0 mm, tighter grip / flush cutters)
 *
 * Subscribes to fin builds, per-fin removals, restores and clears via a lightweight
 * MutationObserver on #s-fins plus `partchange`, keeping finbuild.js / readout.js untouched.
 */
import * as THREE from 'three';
import { el } from './dom.js';
import { scene, requestRender } from './scene.js';
import { lastBuilt, finMaterial, buildPending } from './finbuild.js';
import { finsVisible, finMode } from './settings.js';
import { removedIds } from './remove.js';

const SHOW_KEY = 'sf.showRemoval';
const GREEN = new THREE.Color().setHex(0x59d98e, THREE.SRGBColorSpace);
const AMBER = new THREE.Color().setHex(0xffb454, THREE.SRGBColorSpace);

const greenLineMat = new THREE.LineBasicMaterial({ color: GREEN, depthTest: false, transparent: true, opacity: 0.92 });
const amberLineMat = new THREE.LineBasicMaterial({ color: AMBER, depthTest: false, transparent: true, opacity: 0.92 });
const greenConeMat = new THREE.MeshBasicMaterial({ color: GREEN, depthTest: false, transparent: true, opacity: 0.92 });
const amberConeMat = new THREE.MeshBasicMaterial({ color: AMBER, depthTest: false, transparent: true, opacity: 0.92 });

// Unit arrowhead pointing along +X with apex at (0, 0, 0) and base at (-1, 0, 0).
const coneGeo = new THREE.ConeGeometry(0.36, 1, 12);
coneGeo.rotateZ(-Math.PI / 2);
coneGeo.translate(-0.5, 0, 0);

const group = new THREE.Group();
group.renderOrder = 9;
scene.add(group);

const lineGeos = [];
const toggle = el('show-removal');
let shown = false;
try { shown = localStorage.getItem(SHOW_KEY) === '1'; } catch { shown = false; }
if (toggle) toggle.checked = shown;

function clearArrows() {
  for (const g of lineGeos) g.dispose();
  lineGeos.length = 0;
  group.clear();
}

/** Arc-length midpoint and local segment tangent of a polyline in XY/Z. */
function midAlongLine(line) {
  if (line.length === 1) {
    const p = line[0];
    return { mx: p[0], my: p[1], mz: p[2] ?? 0, ltx: 0, lty: 0 };
  }
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    total += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  }
  let left = total * 0.5;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const seg = Math.hypot(dx, dy);
    if (seg >= left && seg > 1e-6) {
      const u = left / seg;
      return {
        mx: a[0] + u * dx,
        my: a[1] + u * dy,
        mz: (a[2] ?? 0) + u * ((b[2] ?? 0) - (a[2] ?? 0)),
        ltx: dx,
        lty: dy,
      };
    }
    left -= seg;
  }
  const a = line[0], b = line[line.length - 1];
  return {
    mx: (a[0] + b[0]) * 0.5,
    my: (a[1] + b[1]) * 0.5,
    mz: ((a[2] ?? 0) + (b[2] ?? 0)) * 0.5,
    ltx: b[0] - a[0],
    lty: b[1] - a[1],
  };
}

/** Vertical span [minZ, maxZ] of a fin from its triangles, with polyline fallback. */
function finZRange(f, tris) {
  let minZ = Infinity, maxZ = -Infinity;
  if (tris?.length && f.triRanges?.length) {
    for (const [lo, hi] of f.triRanges) {
      const end = Math.min(hi, tris.length);
      for (let i = lo; i < end; i++) {
        const z = tris[i][2];
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
  }
  if (!Number.isFinite(minZ)) {
    const pts = f.line?.length ? f.line : f.foot;
    const topZ = pts?.length ? (pts[Math.floor(pts.length / 2)][2] ?? 0) : (f.height ?? 0);
    maxZ = topZ;
    minZ = Math.max(0, topZ - (f.height ?? topZ));
  }
  return { minZ, maxZ };
}

function addShafts(pts, mat) {
  if (!pts.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  lineGeos.push(g);
  const segs = new THREE.LineSegments(g, mat);
  segs.renderOrder = 9;
  group.add(segs);
}

/** Rebuild all pull-off direction arrows for the current build. */
export function syncRemovalArrows() {
  clearArrows();
  if (!shown || !finsVisible || finMode === 'draw' || buildPending() || finMaterial.transparent || !lastBuilt?.fins?.length) {
    requestRender();
    return;
  }

  const tris = lastBuilt.triangles;
  const greenPts = [];
  const amberPts = [];

  for (const f of lastBuilt.fins) {
    if (removedIds.has(f.id)) continue;

    let mx, my, mz, nx, ny, off;
    const { minZ, maxZ } = finZRange(f, tris);

    if (f.kind === 'sway') {
      const pts = f.foot?.length >= 2 ? f.foot : f.line;
      if (!pts || pts.length < 2) continue;
      const a = pts[0], b = pts[pts.length - 1];
      mx = (a[0] + b[0]) * 0.5;
      my = (a[1] + b[1]) * 0.5;
      mz = (minZ + maxZ) * 0.5;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const d = Math.hypot(dx, dy);
      if (d > 1e-4) {
        nx = dx / d;
        ny = dy / d;
      } else {
        const r = Math.hypot(mx, my);
        nx = r > 1e-4 ? mx / r : 1;
        ny = r > 1e-4 ? my / r : 0;
      }
      if (mx * nx + my * ny < 0 && d <= 1e-4) { nx = -nx; ny = -ny; }
      off = Math.max(1.0, d * 0.35);
    } else {
      const line = f.line;
      if (!line || !line.length) continue;
      const mid = midAlongLine(line);
      mx = mid.mx;
      my = mid.my;
      mz = Number.isFinite(minZ) && Number.isFinite(maxZ) ? (minZ + maxZ) * 0.5 : mid.mz;

      let tx = line[line.length - 1][0] - line[0][0];
      let ty = line[line.length - 1][1] - line[0][1];
      let tLen = Math.hypot(tx, ty);
      if (tLen < 1e-3) {
        tx = mid.ltx;
        ty = mid.lty;
        tLen = Math.hypot(tx, ty);
      }
      if (tLen > 1e-4) {
        tx /= tLen;
        ty /= tLen;
        nx = -ty;
        ny = tx;
        if (mx * nx + my * ny < 0) { nx = -nx; ny = -ny; }
      } else {
        const r = Math.hypot(mx, my);
        nx = r > 1e-4 ? mx / r : 1;
        ny = r > 1e-4 ? my / r : 0;
      }
      off = 0.9;
    }

    const elevated = minZ > 1.0;
    const spanRef = Math.max(f.height ?? 0, f.span ?? 0);
    const arrowLen = Math.max(4.5, Math.min(11, 3.8 + spanRef * 0.18));
    const headLen = Math.min(3.2, Math.max(1.6, arrowLen * 0.32));

    const sx = mx + nx * off;
    const sy = my + ny * off;
    const ex = mx + nx * (off + arrowLen - headLen);
    const ey = my + ny * (off + arrowLen - headLen);
    const txp = mx + nx * (off + arrowLen);
    const typ = my + ny * (off + arrowLen);

    (elevated ? amberPts : greenPts).push(sx, sy, mz, ex, ey, mz);

    const cone = new THREE.Mesh(coneGeo, elevated ? amberConeMat : greenConeMat);
    cone.position.set(txp, typ, mz);
    cone.rotation.z = Math.atan2(ny, nx);
    cone.scale.setScalar(headLen);
    cone.renderOrder = 9;
    group.add(cone);
  }

  addShafts(greenPts, greenLineMat);
  addShafts(amberPts, amberLineMat);
  requestRender();
}

toggle?.addEventListener('change', (e) => {
  shown = e.target.checked;
  try { localStorage.setItem(SHOW_KEY, shown ? '1' : '0'); } catch { /* storage off */ }
  syncRemovalArrows();
});

document.addEventListener('partchange', syncRemovalArrows);

const sFins = el('s-fins');
if (sFins && typeof MutationObserver !== 'undefined') {
  new MutationObserver(syncRemovalArrows).observe(sFins, {
    childList: true, characterData: true, subtree: true,
  });
}

syncRemovalArrows();
