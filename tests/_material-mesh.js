// Procedural rooted cube used by the native material controls. No user models.
import { assert, assertEquals } from 'jsr:@std/assert';
import { block, rotX } from './_util.js';
import { partitionSupportMaterials } from '../web/support-materials.js';

export async function rootedMaterialTriangles() {
  const soup = (p) =>
    Array.from({ length: p.length / 3 }, (_, i) => Array.from(p.slice(3 * i, 3 * i + 3)));
  const rot = rotX(35),
    cube = soup(block(-12, 12, -12, 12, 0, 24)).map((
      [x, y, z],
    ) => [x, rot[4] * y + rot[7] * z, rot[5] * y + rot[8] * z]);
  const zmin = Math.min(...cube.map((p) => p[2]));
  for (const p of cube) p[2] -= zmin;
  const body = [];
  for (
    const tris of [cube, soup(block(-14, 14, -14, 14, 0, 2)), soup(block(8, 30, -8, 8, 20, 24))]
  ) {
    const rec = { role: 'body' };
    body.push(...tris.map((p) => [...p, 0, rec]));
  }
  return (await partitionSupportMaterials(body)).parts[0].triangles;
}

// Independent exact check: scale the binary coordinates onto an integer lattice.
// Unlike an area cutoff this retains legitimately tiny triangles. Do not weld XYZ.
export function assertMaterialMesh(points, faces) {
  const edges = new Map(), fans = new Map();
  let volume = 0;
  const origin = points[faces[0][0]];
  for (const face of faces) {
    assertEquals(new Set(face).size, 3, 'repeated face identity');
    const p = face.map((id) => points[id]);
    assert(p.every((v) => v?.length === 3 && v.every(Number.isFinite)));
    let exact = p.flat();
    while (!exact.every(Number.isInteger)) {
      exact = exact.map((v) => v * 2);
      assert(exact.every(Number.isFinite));
    }
    exact = exact.map(BigInt);
    const u = [0, 1, 2].map((k) => exact[k + 3] - exact[k]);
    const v = [0, 1, 2].map((k) => exact[k + 6] - exact[k]);
    assert(
      [0, 1, 2].some((i) => u[i] * v[(i + 1) % 3] !== v[i] * u[(i + 1) % 3]),
      'exactly collinear face',
    );
    const [a, b, c] = p.map((q) => q.map((x, k) => x - origin[k]));
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) +
      a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    for (let k = 0; k < 3; k++) {
      const a = face[k], b = face[(k + 1) % 3], key = a < b ? `${a}/${b}` : `${b}/${a}`;
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push(a < b ? 1 : -1);
      // The opposite edge is part of this vertex's link. Keep identities, not XYZ.
      if (!fans.has(a)) fans.set(a, new Map());
      const link = fans.get(a), c = face[(k + 2) % 3];
      for (const [from, to] of [[b, c], [c, b]]) {
        if (!link.has(from)) link.set(from, new Set());
        link.get(from).add(to);
      }
    }
  }
  for (const edge of edges.values()) {
    assertEquals(edge.length, 2, 'non-two-incident edge');
    assertEquals(edge[0] + edge[1], 0, 'inconsistent edge orientation');
  }
  // Edge incidence alone accepts closed shells welded only at a point.
  for (const [id, link] of fans) {
    const seen = new Set(), pending = [link.keys().next().value];
    while (pending.length) {
      const neighbor = pending.pop();
      if (seen.has(neighbor)) continue;
      seen.add(neighbor);
      pending.push(...link.get(neighbor));
    }
    assertEquals(seen.size, link.size, `disconnected vertex fan: ${id}`);
  }
  assert(volume > 0, `non-positive direct serialized volume: ${volume}`);
  return volume;
}
