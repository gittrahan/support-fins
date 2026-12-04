import { assert, assertEquals } from 'jsr:@std/assert';
import { assertMaterialMesh, rootedMaterialTriangles } from '../../../tests/_material-mesh.js';
import { materialCLI, materialFixture } from './_material-fixture.js';
import { ProjectZip } from '../project-zip.js';
import { openProjectCache } from '../project-cache.js';
import { child, children, xmlTree } from '../project-xml.js';

// Shared precision, topology, source-preservation and resume checks for both paths.
export async function assertRootedMaterialProject({ upright, mirror, args }) {
  const source = await materialFixture({
    positions: Float64Array.from((await rootedMaterialTriangles()).flat()),
    upright,
    mirror,
    paint: () => '8',
    sequence: 'by object',
  });
  const folder = await Deno.makeTempDir();
  let saved, loads = 0;
  try {
    const io = {
      openProjectCache: async (request) => {
        const c = await openProjectCache(
          { ...request, cacheDir: folder },
          async () => 'rooted-materials',
        );
        return {
          ...c,
          save: async (n, v) => {
            saved = structuredClone(v);
            return c.save(n, v);
          },
          load: async (n) => {
            const v = await c.load(n);
            if (v) {
              loads++;
              for (
                const key of [
                  'materialParts',
                  'contactMaterials',
                  'triangles',
                  'offset',
                  'stats',
                  'diagnostics',
                ]
              ) assertEquals(v[key], saved[key]);
            }
            return v;
          },
        };
      },
    };
    const failed = await materialCLI(source, [...args, '--resume'], {
      ...io,
      writeProject: async () => {
        throw new Error('test write failure');
      },
    });
    assertEquals(failed.code, 1);
    assert(
      saved.materialParts.every((p) =>
        p.triangles instanceof Float64Array && p.vertexIds instanceof Uint32Array
      ),
    );
    const resumed = await materialCLI(source, [...args, '--resume'], io),
      fresh = await materialCLI(source, args);
    assertEquals(resumed.code, 0, resumed.err.join('\n'));
    assertEquals(fresh.code, 0, fresh.err.join('\n'));
    assertEquals(loads, 1);
    const zip = new ProjectZip(resumed.files.get('part-fins-project.3mf')),
      original = new ProjectZip(source);
    const path = '3D/SupportFins/supports.model', xml = await zip.text(path);
    const normalize = (s) => s.replace(/p:UUID="[^"]*"/g, '');
    assertEquals(
      normalize(xml),
      normalize(await new ProjectZip(fresh.files.get('part-fins-project.3mf')).text(path)),
    );
    assertEquals(resumed.result.objectResults, fresh.result.objectResults);
    for (const path of ['3D/Objects/body.model', 'Metadata/project_settings.config']) {
      assertEquals(await zip.read(path), await original.read(path));
    }
    const meshes = children(child(xmlTree(xml), 'resources'), 'object').map((o) => child(o, 'mesh'))
      .filter(Boolean);
    assertEquals(meshes.length, saved.materialParts.length);
    for (const [i, mesh] of meshes.entries()) {
      const points = children(child(mesh, 'vertices'), 'vertex').map((v) =>
        ['x', 'y', 'z'].map((k) => +v.attrs[k])
      );
      const faces = children(child(mesh, 'triangles'), 'triangle').map((t) =>
        ['v1', 'v2', 'v3'].map((k) => +t.attrs[k])
      );
      const p = saved.materialParts[i];
      assertEquals(faces.length, p.vertexIds.length / 3, 'serialization discarded faces');
      assertEquals(
        points.length,
        new Set(p.vertexIds).size,
        'serialization welded distinct identities',
      );
      assertMaterialMesh(points, faces);
      // Inverse build transform: reflection, rotation and saved translation; no float32 reimport.
      const q = upright ? 1 : Math.cos(35 * Math.PI / 180),
        s = upright ? 0 : Math.sin(35 * Math.PI / 180);
      const restored = faces.flatMap((f) =>
        (mirror ? [f[0], f[2], f[1]] : f).map((id) => points[id])
      );
      restored.forEach((point, j) => {
        const expected = Array.from(p.triangles.slice(3 * j, 3 * j + 3));
        const world = [
          point[0] * (mirror ? -1 : 1) + 60 + saved.offset.x,
          q * point[1] - s * point[2] + 60 + saved.offset.y,
          s * point[1] + q * point[2] + saved.offset.z,
        ];
        world.forEach((v, k) =>
          assert(
            Math.abs(v - expected[k]) <= Number.EPSILON * 128 * Math.max(1, Math.abs(v)),
            'inverse transform lost coordinates',
          )
        );
      });
    }
    return saved.materialParts;
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}
