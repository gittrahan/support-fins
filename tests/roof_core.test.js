import { surfaceZsAt } from "../web/prop/surface.js";
import { roofCeilingCertificates } from "../web/fins/roof/certificates.js";
import { createRoofSource, triangleBounds } from "../web/fins/roof/source.js";
import {
  area,
  proveCapFacet,
  proveTriangle,
} from "../web/fins/roof/envelope.js";
import { roofRemovalClosure } from "../web/fins/roof/dependencies.js";

function assert(ok, message = "Assertion failed") {
  if (!ok) throw new Error(message);
}
function equal(a, b) {
  assert(
    JSON.stringify(a) === JSON.stringify(b),
    `${JSON.stringify(a)} != ${JSON.stringify(b)}`,
  );
}
function throws(fn) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  assert(threw);
}
const roof = (
  x = 0,
  z = 10,
) => [[[x, 0, z], [x, 4, z], [x + 4, 4, z]], [[x, 0, z], [x + 4, 4, z], [
  x + 4,
  0,
  z,
]]];
const inside = [[1, 1, 9.8], [2, 1, 9.8], [1, 2, 9.8]];

Deno.test("roof source snapshots exact XYZ without consuming material payloads", () => {
  const input = roof().map((t) =>
    t.map((p) => [...p, { material: 4 }, "crest"])
  );
  const original = JSON.stringify(input), source = createRoofSource(input);
  equal(source.triangles, roof());
  assert(JSON.stringify(input) === original);
  input[0][0][0] = 123;
  assert(source.triangles[0][0][0] === 0);
  throws(() => {
    source.triangles[0][0][0] = 42;
  });
  equal(source.patch([0], -1).sort(), [0, 1]);
  assert(createRoofSource(input).triangles[0][0][0] === 123);
});

Deno.test("roof source shares an immutable exact flat snapshot for spatial caches", () => {
  const input = [...roof(0, 12), ...roof(0, 4), ...roof(0, 12)]
    .map(t => t.map(p => [...p, { material: 4 }]));
  input[0][0][0] = -0;
  // Masked contacts are still obstacles/readings, including duplicate heights.
  const source = createRoofSource(input, [1, 1, 0, 0, 1, 1]);
  const flat = source.flat, fresh = source.triangles.flat(2);
  assert(source.flat === flat && Object.isFrozen(flat));
  assert(flat.length === fresh.length);
  assert(flat.every((v, i) => Object.is(v, fresh[i])), "exact XYZ and face order");
  equal(surfaceZsAt(flat, 1, 1), [12, 12, 4, 4, 12, 12]);
  for (const point of [[1, 1], [1, 2], [0, 0], [4, 4], [5, 5]]) {
    for (let repeat = 0; repeat < 3; repeat++) {
      equal(surfaceZsAt(source.flat, ...point),
        surfaceZsAt(source.triangles.flat(2), ...point));
    }
  }
  throws(() => { flat[0] = 42; });
  throws(() => { source.flat = []; });
  throws(() => { flat.push(42); });
});

Deno.test("roof source face cache preserves exact face readings and source isolation", () => {
  const input = [...roof(), ...roof(0, 4)], source = createRoofSource(input);
  for (let face = 0; face < input.length; face++) {
    const flat = source.flatFace(face);
    assert(Object.isFrozen(flat) && source.flatFace(face) === flat);
    equal(flat, input[face].flat());
    throws(() => { flat[2] = 123; });
    for (const point of [[1, 1], [1, 2], [0, 0], [4, 4], [5, 5]]) {
      equal(surfaceZsAt(flat, ...point), surfaceZsAt(input[face].flat(), ...point));
    }
  }
  // Warmed face grids retain their snapshot even when the same caller regenerates.
  input[0][0][2] = 100;
  const next = createRoofSource(input);
  assert(next.flatFace(0) !== source.flatFace(0));
  equal(surfaceZsAt(source.flatFace(0), 0, 0), [10]);
  equal(surfaceZsAt(next.flatFace(0), 0, 0), [100]);
  for (const face of [-1, .5, input.length, NaN]) throws(() => source.flatFace(face));
});

Deno.test("roof source surface cache is generation-local, never keyed by caller data", () => {
  const input = roof(), first = createRoofSource(input);
  equal(surfaceZsAt(first.flat, 1, 1), [10, 10]); // Warm the upstream grid.
  for (const triangle of input) for (const p of triangle) p[2] += 7;
  const next = createRoofSource(input);
  assert(first.flat !== next.flat);
  equal(surfaceZsAt(first.flat, 1, 1), [10, 10]);
  equal(surfaceZsAt(next.flat, 1, 1), [17, 17]);
  const empty = createRoofSource([]);
  assert(Object.isFrozen(empty.flat));
  equal(surfaceZsAt(empty.flat, 1, 1), []);
});

Deno.test("roof adjacency does not weld nearby or disconnected coplanar faces", () => {
  const source = createRoofSource([...roof(), ...roof(4 + 1e-9)]);
  equal(source.patch([0], -1).sort(), [0, 1]);
  equal(source.patch([0], 1), []);
  throws(() => source.patch([99], -1));
});

Deno.test("roof index enumerates all nearby pairs, not only an exempt ceiling", () => {
  const triangles = [...roof(), ...roof(0, 9.9), [[1, 1, 9], [1, 2, 10], [
    1,
    1,
    10,
  ]], ...roof(100)];
  const source = createRoofSource(triangles);
  equal(source.query(inside, .25), [0, 1, 2, 3, 4]);
  for (let j = 0; j < 80; j++) {
    const t = inside.map((p) => [p[0] + j / 8 - 2, p[1], p[2] + j / 40 - 1]);
    const radius = j / 200, b = triangleBounds(t);
    const brute = triangles.flatMap((q, i) => {
      const a = triangleBounds(q);
      return [0, 2, 4].every((k) =>
          a[k] <= b[k + 1] + radius && a[k + 1] >= b[k] - radius
        )
        ? [i]
        : [];
    });
    equal(source.query(t, radius), brute);
  }
  equal(createRoofSource([]).query(inside, 1), []);
  throws(() => source.query(inside, NaN));
});

Deno.test("finite roof and floor envelopes respect the saved gap", () => {
  assert(proveTriangle(inside, roof(), [0, 1], .2, -1).valid);
  assert(!proveTriangle(inside, roof(), [0, 1], .201, -1).valid);
  const floor = roof(0, 0).map((t) => [...t].reverse());
  assert(
    proveTriangle(inside.map((p) => [p[0], p[1], .2]), floor, [0, 1], .2, 1)
      .valid,
  );
  assert(!proveTriangle(inside, floor, [0, 1], .2, -1).valid);
  throws(() => proveTriangle(inside, roof(), [0, 1], NaN, -1));
});

Deno.test("finite envelope refuses protected holes and overlapping ceiling layers", () => {
  const overHole = [[1, 1, 9.8], [3, 1, 9.8], [1, 3, 9.8]];
  assert(!proveTriangle(overHole, roof(), [0], .2, -1).valid);
  const layered = [...roof(), ...roof(0, 11)];
  equal(
    proveTriangle(inside, layered, [0, 1, 2, 3], .2, -1).reason,
    "uncovered-interface",
  );
  equal(
    proveCapFacet(inside, layered, [0, 1, 2, 3], .2).reason,
    "overlapping-ceiling-heights",
  );
});

Deno.test("finite crease gap uses clipped cell extrema, not just center sampling", () => {
  const source = roof();
  source[0][1][2] = 9;
  assert(!proveTriangle(inside, source, [0, 1], .2, -1).valid);
  assert(
    proveTriangle(inside.map((p) => [p[0], p[1], 8.8]), source, [0, 1], .2, -1)
      .valid,
  );
});

Deno.test("finite vertical cap facets retain the complete upper interval", () => {
  const t = [[1, 1, 8], [2, 1, 8], [1, 1, 9.8]];
  assert(proveCapFacet(t, roof(), [0, 1], .2).valid);
  assert(!proveTriangle(t, roof(), [0, 1], .2, -1).valid);
  assert(
    !proveCapFacet(t.map((p, i) => i === 2 ? [p[0], p[1], 9.9] : p), roof(), [
      0,
      1,
    ], .2).valid,
  );
  assert(
    !proveCapFacet(t.map((p) => [p[0] + 5, p[1], p[2]]), roof(), [0, 1], .2)
      .valid,
  );
  assert(
    !proveCapFacet(t, roof().map((q) => [...q].reverse()), [0, 1], .2).valid,
  );
});

Deno.test("finite envelopes preserve translation, rotation, reflection and tessellation", () => {
  for (const angle of [0, .43, 1.7]) {
    for (const mirror of [-1, 1]) {
      const map = (p) => [
        100000 + mirror * p[0] * Math.cos(angle) - p[1] * Math.sin(angle),
        -200000 + mirror * p[0] * Math.sin(angle) + p[1] * Math.cos(angle),
        p[2] + 700,
      ];
      const source = roof().map((t) =>
        (mirror < 0 ? [...t].reverse() : t).map(map)
      );
      const split = source.flatMap((t) => {
        const mid = t[0].map((v, k) => (v + t[1][k] + t[2][k]) / 3);
        return [[t[0], t[1], mid], [t[1], t[2], mid], [t[2], t[0], mid]];
      });
      assert(proveTriangle(inside.map(map), source, [0, 1], .2, -1).valid);
      assert(
        proveTriangle(inside.map(map), split, [0, 1, 2, 3, 4, 5], .2, -1).valid,
      );
      const vertical = [[1, 1, 8], [2, 1, 8], [1, 1, 9.8]].map(map);
      assert(area(vertical) === 0);
      assert(proveCapFacet(vertical, source, [0, 1], .2).valid);
    }
  }
});

Deno.test("root removal closure uses actual ids, restores implicitly removed caps only", () => {
  const fins = [{ id: 90 }, { id: 3 }, { id: 45, dependsOn: [90] }, {
    id: 8,
    dependsOn: [45],
  }];
  equal([...roofRemovalClosure(fins, new Set([90]))], [90, 45, 8]);
  equal([...roofRemovalClosure(fins, new Set([45]))], [45, 8]);
  equal([...roofRemovalClosure(fins, new Set())], []);
  equal(
    [...roofRemovalClosure([...fins].reverse(), new Set([90, 8]))].sort(),
    [45, 8, 90].sort(),
  );
  equal([...roofRemovalClosure(fins, new Set([8]))], [8]);
  equal(fins[0], { id: 90 });
  throws(() => roofRemovalClosure([{ id: 1, dependsOn: [99] }], new Set()));
  throws(() => roofRemovalClosure([{ id: 1 }, { id: 1 }], new Set()));
  throws(() =>
    roofRemovalClosure(
      [{ id: 1, dependsOn: [2] }, { id: 2, dependsOn: [1] }],
      new Set(),
    )
  );
});

Deno.test("finite coverage detects an interior hole, not just missing endpoints", () => {
  const rect = (
    x0,
    y0,
    x1,
    y1,
  ) => [[[x0, y0, 10], [x0, y1, 10], [x1, y1, 10]], [
    [x0, y0, 10],
    [x1, y1, 10],
    [x1, y0, 10],
  ]];
  const ring = [
    ...rect(0, 0, 4, 1.5),
    ...rect(0, 2.5, 4, 4),
    ...rect(0, 1.5, 1.5, 2.5),
    ...rect(2.5, 1.5, 4, 2.5),
  ];
  const spanning = [[.5, .5, 9.8], [3.5, .5, 9.8], [2, 3.5, 9.8]],
    ids = ring.map((_, i) => i);
  assert(!proveTriangle(spanning, ring, ids, .2, -1).valid);
  assert(!proveCapFacet(spanning, ring, ids, .2).valid);
});

Deno.test("ceiling certificates bind exact final XYZ and generation, not mutable caller arrays", () => {
  const input = roof(),
    source = createRoofSource(input),
    context = roofCeilingCertificates(source);
  const candidate = [inside.map((p) => [...p, "interface", 5])],
    cert = context.certify(candidate, [0, 1], .2);
  assert(cert.valid && context.matches(cert, candidate, .2));
  assert(!context.matches({ ...cert }, candidate, .2));
  assert(!context.matches(cert, candidate, .21));
  assert(!roofCeilingCertificates(source).matches(cert, candidate, .2));
  candidate[0][0][3] = "other-material";
  assert(context.matches(cert, candidate, .2)); // geometry only; payload retained
  candidate[0][0][2] += .01;
  assert(!context.matches(cert, candidate, .2));
  input[0][0][2] = 0;
  assert(source.triangles[0][0][2] === 10);
  assert(!context.certify([], [0, 1], .2).valid);
  const disconnected = roofCeilingCertificates(
    createRoofSource([...roof(), ...roof(10)]),
  );
  assert(!disconnected.certify([inside], [0, 1, 2, 3], .2).valid);
  assert(!context.certify([inside], [999], .2).valid);
});

Deno.test("ceiling certificates refuse excluded small-hole contact owners without dropping collision faces", () => {
  const input = roof(), mask = new Uint8Array(input.length);
  mask[0] = 1;
  const source = createRoofSource(input, mask);
  assert(roofCeilingCertificates(createRoofSource(input)).certify([inside], [0, 1], .2).valid);
  const proof = roofCeilingCertificates(source).certify([inside], [0, 1], .2);
  assert(!proof.valid && proof.reason === "ineligible-ceiling-owner");
  assert(source.triangles.length === input.length && source.adjacency[0].includes(1));
  assert(source.query(input[0], .01).includes(0), "excluded contact is still a collision source");
  mask[0] = 0;
  assert(!roofCeilingCertificates(source).certify([inside], [0, 1], .2).valid, "eligibility must be snapshotted");
});
