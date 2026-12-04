import { assert, assertEquals, assertThrows } from 'jsr:@std/assert';
import { manifold } from '../web/cut.js';
import { partitionSupportMaterials, supportSolid } from '../web/support-materials.js';
import { rootedMaterialFixture } from '../prototype/material-parts/fixture.js';
import { analyze, block, buildTopology, fins } from './_util.js';

Deno.test('material precision: generated double coordinates survive the float32 binding', async () => {
  const w = await manifold(), p = block(0, 1, 0, 1, 0, 1);
  const scale = [1.123456789, 2.234567891, 3.345678912],
    shift = [12.123456789, -8.123456789, 4.56789123];
  const triangles = Array.from(
    { length: p.length / 3 },
    (_, i) => Array.from(p.slice(i * 3, i * 3 + 3), (v, k) => v * scale[k] + shift[k]),
  );
  const before = structuredClone(triangles), s = supportSolid(w, triangles);
  try {
    assert(Math.abs(s.volume() - scale.reduce((a, b) => a * b)) < 1e-10);
    assertEquals(s.boundingBox().min, shift);
    assertEquals(triangles, before);
  } finally {
    s.delete();
  }
  const bad = structuredClone(triangles);
  bad[0][0] += 1e-8; // distinct corner, yet indistinguishable in the float32 binding
  assertThrows(() => supportSolid(w, bad), Error, 'distinct vertices');
});

Deno.test('material precision: rotating a rooted sloping-contact control retains complementary parts', async () => {
  const shape = await rootedMaterialFixture(), positions = Float32Array.from(shape.flat());
  const topo = buildTopology({ getAttribute: () => ({ array: positions }) });
  const a = .37, c = Math.cos(a), s = Math.sin(a), rot = [c, s, 0, -s, c, 0, 0, 0, 1];
  const result = fins.buildFins(topo, analyze(topo, 45, rot), rot, {
    mode: 'auto',
    coverage: 1,
    tines: true,
    bedPad: false,
    tunables: { iface: 'flat', separateTines: true, tineDir: 'horizontal', nozzle: .4 },
  });
  const before = structuredClone(result.triangles);
  const partition = await partitionSupportMaterials(result.triangles);
  assert(partition.parts.some((p) => p.role === 'tine'));
  assert(partition.residual.missingVolume <= partition.residual.roundoff);
  assert(partition.residual.extraVolume <= partition.residual.roundoff);
  assertEquals(result.triangles, before);
});

Deno.test("material precision: matched browser XML retains closed identified meshes in worker and inline exports", async () => {
  const { rootedMaterialTriangles, assertMaterialMesh } = await import(
    "./_material-mesh.js"
  );
  const { computeFins, optionsFromDialog } = await import(
    "../plugins/shared/engine/fins_entry.js"
  );
  const { partitionSupportExport } = await import(
    "../web/material-worker-client.js"
  );
  const { assignedBrowserParts } = await import("../web/browser-materials.js");
  const { writePlate3MF, writeThreeMF } = await import("../web/threemf.js");
  const { ProjectZip } = await import("../plugins/cli/project-zip.js");
  const { xmlTree, child, children } = await import(
    "../plugins/cli/project-xml.js"
  );
  // Same procedural rooted source as the contact regression, not a Float32 readback.
  const source = (await rootedMaterialTriangles()).map((p) =>
    p.map((v) => +v.toFixed(6))
  );
  const generated = computeFins(
    Float64Array.from(source.flat()),
    optionsFromDialog({
      layerHeight: .2,
      nozzle: .4,
      bridgeCounterbores: false,
    }, "cli"),
    { supportMaterials: true, interfaceMode: "all" },
  );
  const before = structuredClone(generated.supportSolids);
  const shift = Object.values(generated.offset), regions = [];
  for (let i = 0; i < source.length; i += 3) {
    regions.push({
      material: "filament:2",
      triangle: source.slice(i, i + 3).map((p) =>
        p.map((v, k) => v + shift[k])
      ),
    });
  }
  const matching = {
    regions,
    bodyMaterial: "filament:1",
    fallbackMaterial: "filament:1",
  };
  const settings = { nozzle: .4, layerHeight: .2 };
  const Original = globalThis.Worker;
  let workerReplies = 0, inlineAttempts = 0, workerResult;
  let referenceXML;
  try {
    for (const mode of ["worker", "inline"]) {
      // Observe a real worker response: a silent client fallback must not pass as worker coverage.
      globalThis.Worker = mode === "worker"
        ? class extends Original {
          constructor(...args) {
            super(...args);
            this.addEventListener("message", ({ data }) => {
              if (data.result) workerReplies++;
            });
          }
        }
        : class {
          constructor() {
            inlineAttempts++;
            throw new Error("test inline export");
          }
        };
      const result = await partitionSupportExport(
        generated.supportSolids,
        settings,
        { matching },
      );
      if (mode === "worker") {
        assertEquals(
          workerReplies,
          1,
          "actual material worker did not return a result",
        );
        workerResult = result;
      } else {
        assertEquals(inlineAttempts, 1);
        assertEquals(result, workerResult, "worker and inline matching differ");
      }
      assert(
        result.parts.some((p) =>
          p.role === "tine" && p.material === "filament:2"
        ),
      );
      assert(
        result.parts.some((p) =>
          p.role === "interface" && p.material === "filament:2"
        ),
      );
      assert(
        result.parts.some((p) =>
          p.triangles.some((v) => v.some((x) => x !== +x.toFixed(6)))
        ),
        "fixture must exercise more than six decimal places",
      );
      for (const typed of [false, true]) {
        const identified = typed
          ? {
            ...result,
            parts: result.parts.map((p) => ({
              ...p,
              vertexIds: Uint32Array.from(p.vertexIds),
            })),
          }
          : result;
        const assigned = assignedBrowserParts(identified, [{}, {}]);
        for (let i = 0; i < assigned.parts.length; i++) {
          const part = assigned.parts[i], original = identified.parts[i];
          assertEquals(part.filament, +original.material.slice(9));
          assert(
            part.vertexIds === original.vertexIds,
            "browser slot assignment discarded vertex identities",
          );
          assert(
            part.triangles === original.triangles,
            "browser slot assignment rewrote geometry",
          );
          if (typed) assert(part.vertexIds instanceof Uint32Array);
        }
        const expectedFaces = assigned.parts.flatMap((p) => {
          const faces = [];
          for (let i = 0; i < p.triangles.length; i += 3) {
            faces.push(
              JSON.stringify(
                p.triangles.slice(i, i + 3).map((v) => v.slice(0, 3)),
              ),
            );
          }
          return faces;
        }).sort();
        const expectedVertices = assigned.parts.reduce(
          (n, p) => n + new Set(p.vertexIds).size,
          0,
        );
        const expectedFilaments = [
          ...new Set(assigned.parts.map((p) => p.filament)),
        ].sort();
        for (const writer of ["plate", "single"]) {
          const name = "rooted",
            options = { separate: true, materialParts: assigned.parts };
          const blob = writer === "plate"
            ? await writePlate3MF([{
              name,
              partTris: source,
              finTris: [],
              materialParts: assigned.parts,
            }], { separate: true })
            : await writeThreeMF(source, [], name, options);
          const archive = new ProjectZip(
            new Uint8Array(await blob.arrayBuffer()),
          );
          const xml = await archive.text("3D/3dmodel.model");
          const objects = children(child(xmlTree(xml), "resources"), "object");
          const meshes = objects.filter((o) =>
            child(o, "mesh") && o.attrs.name?.includes("(filament ")
          );
          assert(
            meshes.length >= assigned.parts.length,
            "missing named material meshes",
          );
          const actualFaces = [], filaments = new Set();
          let vertexCount = 0;
          for (const object of meshes) {
            filaments.add(+object.attrs.name.match(/\(filament (\d+)\)/)[1]);
            const mesh = child(object, "mesh");
            const points = children(child(mesh, "vertices"), "vertex").map((
              v,
            ) => ["x", "y", "z"].map((k) => Number(v.attrs[k])));
            const faces = children(child(mesh, "triangles"), "triangle").map((
              t,
            ) => ["v1", "v2", "v3"].map((k) => Number(t.attrs[k])));
            // Independent exact collinearity, oriented edge incidence, vertex fans and signed volume.
            assertMaterialMesh(points, faces);
            vertexCount += points.length;
            for (const face of faces) {
              actualFaces.push(JSON.stringify(face.map((id) => points[id])));
            }
          }
          assertEquals([...filaments].sort(), expectedFilaments);
          assertEquals(
            vertexCount,
            expectedVertices,
            "serialized identities were welded or lost",
          );
          assertEquals(
            actualFaces.sort(),
            expectedFaces,
            "material coordinates lost precision or faces",
          );
          if (referenceXML === undefined) referenceXML = xml;
          else {
            assertEquals(
              xml,
              referenceXML,
              `${mode}/${typed ? "typed" : "array"}/${writer} XML differs`,
            );
          }
        }
      }
    }
  } finally {
    globalThis.Worker = Original;
  }
  assertEquals(
    generated.supportSolids,
    before,
    "matching or serialization mutated the source",
  );
});
