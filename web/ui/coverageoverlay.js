/**
 * The covered shade on part of a face (web/coverageshade.js): a thin skin over the
 * held sub-triangles, a child of the part so it turns with it.
 */
import * as THREE from 'three';
import { MODEL } from './scene.js';

let mesh = null, shown = null;

/** Show `tris` (part frame) on `part` in `color`, lit as `material` lights the part;
 *  null or empty takes the skin away. */
export function showCoverage(part, tris, material, color) {
  if (mesh && shown === tris && mesh.parent === part) return;
  if (mesh) { mesh.removeFromParent(); mesh.geometry.dispose(); mesh.material.dispose(); mesh = shown = null; }
  if (!part || !tris?.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(tris, 3));
  const colors = new Float32Array(tris.length);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = color.r; colors[i + 1] = color.g; colors[i + 2] = color.b; }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  const m = material.clone();
  m.onBeforeCompile = material.onBeforeCompile;   // clone() leaves it out: the cut's slate
  Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  mesh = new THREE.Mesh(g, m);
  mesh.layers.disable(MODEL);        // drawn once, as the hover overlays are
  mesh.raycast = () => {};           // a skin, never what a click lands on
  part.add(mesh);
  shown = tris;
}
