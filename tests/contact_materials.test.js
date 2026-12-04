import { assert, assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert';

import { block, isClosed, isOriented } from './_util.js';
import { matchContactMaterials } from '../web/contact-materials.js';
import { indexedSupportMesh } from '../web/support-materials.js';
import { manifold } from '../web/cut.js';
const soup = (p, record) =>
  Array.from({ length: p.length / 3 }, (_, i) => [...p.slice(i * 3, i * 3 + 3), 0, record]);
const body = soup(block(-2, -1, -1, 1, 0, 3), { role: 'body' });
const record = {
  role: 'tine',
  contact: { direction: [1, 0, 0], footprint: [[0, -1, 1], [0, 1, 1], [0, 1, 2], [0, -1, 2]] },
};
const tine = soup(block(-1, 0, -1, 1, 1, 2), record);
const patch = (y0, y1, material, x = 0) => [
  { material, triangle: [[x, y0, 1], [x, y1, 1], [x, y1, 2]] },
  { material, triangle: [[x, y0, 1], [x, y1, 2], [x, y0, 2]] },
];
const settings = { bodyMaterial: 'body', fallbackMaterial: 'fallback' };
async function volumes(parts) {
  const w = await manifold(), out = {};
  for (const p of parts) {
    const s = new w.Manifold(indexedSupportMesh(w, p.triangles));
    try {
      out[p.material] = (out[p.material] ?? 0) + s.volume();
      assertEquals(s.status(), 'NoError');
    } finally {
      s.delete();
    }
  }
  return out;
}
Deno.test('contact materials: exact two-region footprint splits closed tines and leaves the body fixed', async () => {
  const tris = [...body, ...tine], before = structuredClone(tris);
  const r = await matchContactMaterials(tris, {
    ...settings,
    regions: [...patch(-1, 0, 'one'), ...patch(0, 1, 'two')],
  });
  assertEquals(r.diagnostics, []);
  assertEquals(tris, before);
  const v = await volumes(r.parts);
  assert(Math.abs(v.one - 1) < 1e-6 && Math.abs(v.two - 1) < 1e-6 && Math.abs(v.body - 6) < 1e-6);
  for (const p of r.parts) assert(isClosed(p.triangles) && isOriented(p.triangles));
  assertEquals(
    await matchContactMaterials(tris, {
      ...settings,
      regions: [...patch(0, 1, 'two'), ...patch(-1, 0, 'one')],
    }),
    r,
  );
});
Deno.test('contact materials: missing, unknown, overlapping and distant ownership uses the explicit fallback', async () => {
  for (
    const regions of [
      [],
      patch(-1, 1, null),
      [...patch(-1, 1, 'one'), ...patch(-1, 1, 'two')],
      patch(-1, 1, 'one', .1),
      [...patch(-1, 1, 'one'), ...patch(-1, 1, null)],
    ]
  ) {
    const r = await matchContactMaterials([...body, ...tine], { ...settings, regions }),
      v = await volumes(r.parts);
    assert(Math.abs(v.fallback - 2) < 1e-6, JSON.stringify(v));
    assertEquals(r.diagnostics.length, 1);
  }
  const partial = await matchContactMaterials([...body, ...tine], {
    ...settings,
    regions: patch(-1, 0, 'one'),
  });
  const v = await volumes(partial.parts);
  assert(Math.abs(v.one - 1) < 1e-6 && Math.abs(v.fallback - 1) < 1e-6);
});
Deno.test('contact materials: equal-colour identities and thin painted regions are never collapsed', async () => {
  const r = await matchContactMaterials([...body, ...tine], {
    ...settings,
    regions: [...patch(-1, -.999, 'slot:1'), ...patch(-.999, 1, 'slot:2')],
  });
  assertEquals(r.diagnostics, []);
  const v = await volumes(r.parts);
  assert(v['slot:1'] > .0009 && v['slot:1'] < .0011);
  assert(v['slot:2'] > 1.9989);
});
Deno.test('contact materials: rotation, translation and mirroring retain footprint/material correspondence', async () => {
  for (const mirror of [false, true]) {
    const point = ([x, y, z]) => [20 - y, 30 + (mirror ? -x : x), z + 10],
      direction = ([x, y, z]) => [-y, mirror ? -x : x, z];
    const records = new Map();
    const tris = [...body, ...tine].map((p) => {
      if (!records.has(p[4])) {
        records.set(p[4], {
          ...p[4],
          ...(p[4].contact
            ? {
              contact: {
                direction: direction(p[4].contact.direction),
                footprint: p[4].contact.footprint.map(point),
              },
            }
            : {}),
        });
      }
      return [...point(p), 0, records.get(p[4])];
    });
    if (mirror) {
      for (let i = 0; i < tris.length; i += 3) [tris[i + 1], tris[i + 2]] = [tris[i + 2], tris[i + 1]];
    }
    const regions = [...patch(-1, 0, 'one'), ...patch(0, 1, 'two')].map((r) => ({
      ...r,
      triangle: r.triangle.map(point),
    }));
    const r = await matchContactMaterials(tris, { ...settings, regions }), v = await volumes(r.parts);
    assertEquals(r.diagnostics, []);
    assert(Math.abs(v.one - 1) < 1e-5 && Math.abs(v.two - 1) < 1e-5);
  }
});
Deno.test('contact materials: no-contact and malformed input behavior is explicit', async () => {
  assertEquals(await matchContactMaterials([], { ...settings, regions: [] }), { parts: [], diagnostics: [] });
  const r = await matchContactMaterials(body, { ...settings, regions: [] });
  assertEquals(r.parts.length, 1);
  assertEquals(r.diagnostics, []);
  await assertRejects(
    () => matchContactMaterials(tine, { regions: [], bodyMaterial: 'body' }),
    Error,
    'fallback',
  );
  await assertRejects(
    () =>
      matchContactMaterials(tine, {
        ...settings,
        regions: [{ material: 'a', triangle: [[NaN, 0, 0], [1, 0, 0], [0, 1, 0]] }],
      }),
    Error,
    'invalid source',
  );
});

Deno.test('contact materials: top interfaces and designed tine separation keep source registration', async () => {
  const roof = {
    role: 'interface',
    contact: { direction: [0, 0, 1], footprint: [[0, 0, 1.7], [4, 0, 1.7], [4, 2, 1.7], [0, 2, 1.7]] },
  };
  const patch = (
    x0,
    x1,
    material,
  ) => [{ material, triangle: [[x0, 0, 1.7], [x1, 0, 1.7], [x1, 2, 1.7]] }, {
    material,
    triangle: [[x0, 0, 1.7], [x1, 2, 1.7], [x0, 2, 1.7]],
  }];
  const r = await matchContactMaterials(soup(block(0, 4, 0, 2, 1, 1.4), roof), {
    ...settings,
    regions: [...patch(0, 2, 'one'), ...patch(2, 4, 'two')],
  });
  assertEquals(r.diagnostics, []);
  const v = await volumes(r.parts);
  assert(Math.abs(v.one - 1.6) < 1e-6 && Math.abs(v.two - 1.6) < 1e-6);
  for (const offset of [-.15, .15]) {
    const shifted = structuredClone(record);
    shifted.contact.surfaceOffset = offset;
    shifted.contact.footprint = shifted.contact.footprint.map(([x, y, z]) => [x - offset, y, z]);
    const contacts = soup(block(-1, -offset, -1, 1, 1, 2), shifted);
    const regions = [{ material: 'paint', triangle: [[0, -1, 1], [0, 1, 1], [0, 1, 2]] }, {
      material: 'paint',
      triangle: [[0, -1, 1], [0, 1, 2], [0, -1, 2]],
    }];
    const m = await matchContactMaterials(contacts, { ...settings, regions });
    assertEquals(m.diagnostics, []);
    assertEquals(m.parts.map((p) => p.material), ['paint']);
  }
});

Deno.test('contact materials: rooted contacts retain exact vertices and manifold topology', async () => {
  const { rootedMaterialTriangles, assertMaterialMesh } = await import('./_material-mesh.js');
  const { computeFins, optionsFromDialog } = await import('../plugins/shared/engine/fins_entry.js');
  // Model serialization is intentionally the ordinary six-decimal source path.
  const source = (await rootedMaterialTriangles()).map((p) => p.map((v) => +v.toFixed(6)));
  assertEquals(source.length / 3, 56);
  const options = optionsFromDialog(
    { layerHeight: .2, nozzle: .4, bridgeCounterbores: false },
    'cli',
  );
  const positions = Float64Array.from(source.flat());
  const generated = computeFins(positions, options, {
    supportMaterials: true,
    interfaceMode: 'all',
  });
  const ordinary = computeFins(positions, options);
  assertEquals(
    computeFins(positions, options, { supportMaterials: true }).triangles,
    ordinary.triangles,
    'material provenance changed default fins',
  );
  const beforeMatching = generated.triangles.slice();
  const shift = Object.values(generated.offset), regions = [];
  for (let i = 0; i < source.length; i += 3) {
    regions.push({
      material: 'filament:2',
      triangle: source.slice(i, i + 3).map((p) => p.map((v, k) => v + shift[k])),
    });
  }
  const result = await matchContactMaterials(generated.supportSolids, {
    regions,
    bodyMaterial: 'filament:1',
    fallbackMaterial: 'filament:1',
  });
  assert(result.parts.some((p) => p.role === 'interface' && p.material === 'filament:2'));
  assert(result.parts.some((p) => p.role === 'tine' && p.material === 'filament:2'));
  assert(result.diagnostics.some((d) => d.role === 'interface' && d.volume > 2));
  for (const p of result.parts) {
    const vertices = [], faces = [];
    p.vertexIds.forEach((id, i) => {
      vertices[id] = p.triangles[i];
    });
    for (let i = 0; i < p.vertexIds.length; i += 3) faces.push(p.vertexIds.slice(i, i + 3));
    assertMaterialMesh(vertices, faces);
  }
  assertEquals(generated.triangles, beforeMatching);
  assertEquals(computeFins(positions, options).triangles, ordinary.triangles);
});

Deno.test('contact materials: an explicit unknown role does not inherit a known source material', async () => {
  const regions = patch(-1, 1, 'paint').map((r) => ({ ...r, roleMaterials: { tine: null } }));
  const result = await matchContactMaterials([...body, ...tine], { ...settings, regions });
  assert(result.parts.filter((p) => p.role === 'tine').every((p) => p.material === 'fallback'));
  assert(result.diagnostics.some((d) => d.role === 'tine'));
});

Deno.test('contact materials: exact mesh validation checks vertex fans without an area cutoff', async () => {
  const { assertMaterialMesh } = await import('./_material-mesh.js');
  const tetrahedron = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const faces = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]];
  assertMaterialMesh(tetrahedron.map((p) => p.map((v) => v * 2 ** -45)), faces);
  assertThrows(
    () => assertMaterialMesh([tetrahedron[0], tetrahedron[1], [2, 0, 0], tetrahedron[3]], faces),
    Error,
    'exactly collinear face',
  );
  const points = [...tetrahedron, ...tetrahedron.map((p) => p.map((v) => -v))];
  const separate = [...faces, ...faces.map(([a, b, c]) => [a + 4, c + 4, b + 4])];
  // Identical XYZ at the contact are valid when the two shells retain distinct IDs.
  assertMaterialMesh(points, separate);
  // Both shells still have two oppositely oriented incident faces at every edge.
  const welded = separate.map((face) => face.map((id) => id === 4 ? 0 : id));
  assertThrows(() => assertMaterialMesh(points, welded), Error, 'disconnected vertex fan');
});
