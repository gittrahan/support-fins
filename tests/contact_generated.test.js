import { assert, assertEquals } from "jsr:@std/assert";
import {
  analyze,
  buildTopology,
  fins,
  isClosed,
  isOriented,
  prop,
  tiltedBlockTopo,
} from "./_util.js";
import { gussetAt } from "../web/gusset.js";
import { matchContactMaterials } from "../web/contact-materials.js";
import { supportSolid } from "../web/support-materials.js";
import { manifold } from "../web/cut.js";

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const ZERO = { x: 0, y: 0, z: 0 };
const settings = { bodyMaterial: "body", fallbackMaterial: "fallback" };
const xyz = (tris) => tris.map((p) => p.slice(0, 3));
const contacts = (tris) =>
  [...new Set(tris.map((p) => p[4]))].filter((r) => r?.role === "tine");

// Paint the procedural SOURCE triangles, never a plane inferred from a generated
// contact. The middle band is explicitly unresolved; neither adjacent slot owns it.
function sourceBands(pos, axis, bands) {
  const clip = (poly, edge, sign) => {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const da = sign * (a[axis] - edge), db = sign * (b[axis] - edge);
      if (da >= 0) out.push(a);
      if ((da < 0) !== (db < 0)) {
        out.push(a.map((v, k) => v + da / (da - db) * (b[k] - v)));
      }
    }
    return out;
  };
  const regions = [];
  for (let i = 0; i < pos.length; i += 9) {
    const triangle = [0, 3, 6].map((k) =>
      Array.from(pos.slice(i + k, i + k + 3))
    );
    for (const [lo, hi, material] of bands) {
      const poly = clip(clip(triangle, lo, 1), hi, -1);
      for (let k = 1; k + 1 < poly.length; k++) {
        regions.push({ material, triangle: [poly[0], poly[k], poly[k + 1]] });
      }
    }
  }
  return regions;
}

async function volume(tris) {
  const w = await manifold(),
    solid = supportSolid(w, tris);
  try {
    assertEquals(solid.status(), "NoError");
    return solid.volume();
  } finally {
    solid.delete();
  }
}

async function checkMatch(tris, regions, axis, bands, matchedBelow = Infinity) {
  const before = structuredClone(tris);
  const result = await matchContactMaterials(tris, { ...settings, regions });
  assertEquals(tris, before, "matching mutated generated contacts");
  assertEquals(result.parts.map((p) => p.material).sort(), [
    "fallback",
    "filament:1",
    "filament:2",
  ]);
  assertEquals(result.diagnostics.map((d) => [d.role, d.code]), [[
    "tine",
    "unresolved-contact-material",
  ]]);
  let total = 0, fallback = 0;
  for (const p of result.parts) {
    assertEquals(p.role, "tine");
    assert(isClosed(p.triangles) && isOriented(p.triangles));
    const [lo, hi] = bands.find((b) =>
      (b[2] ?? settings.fallbackMaterial) === p.material
    );
    assert(
      p.triangles.every((v) =>
        (v[axis] >= lo - 1e-5 && v[axis] <= hi + 1e-5) ||
        p.material === settings.fallbackMaterial && v[2] >= matchedBelow - 1e-5
      ),
      `${p.material} crossed its exact source band`,
    );
    if (p.material !== settings.fallbackMaterial) {
      assert(p.triangles.every((v) => v[2] <= matchedBelow + 1e-5));
    }
    const v = await volume(p.triangles);
    assert(v > 1e-6, `empty ${p.material}`);
    await checkCoverage(tris, p, axis, bands, matchedBelow);
    total += v;
    if (p.material === settings.fallbackMaterial) fallback += v;
  }
  assert(
    Math.abs(total - await volume(tris)) < 1e-6,
    "matching changed contact volume",
  );
  assert(
    Math.abs(result.diagnostics[0].volume - fallback) < 1e-6,
    "fallback diagnostic lost volume",
  );
}

// Independent axis-aligned coverage oracle: these procedural bands are
// extruded along the contacts' X direction. The positive gusset control also
// has a known upper association cutoff due to kissEnds' minimum-length clamp.
async function checkCoverage(tris, part, axis, bands, matchedBelow) {
  const w = await manifold(), owned = [], own = (s) => { owned.push(s); return s; };
  try {
    const source = own(supportSolid(w, tris)), actual = own(supportSolid(w, part.triangles));
    const { min, max } = source.boundingBox();
    const masks = bands.filter((b) => b[2] !== null).map(([lo, hi, material]) => {
      const a = min.map((v) => v - 1), b = max.map((v) => v + 1);
      a[axis] = lo; b[axis] = hi; b[2] = Math.min(b[2], matchedBelow);
      const box = own(w.Manifold.cube(b.map((v, k) => v - a[k])));
      const mask = own(box.translate(a));
      return { material, solid: own(source.intersect(mask)) };
    });
    const expected = part.material === settings.fallbackMaterial
      ? own(source.subtract(own(w.Manifold.union(masks.map((m) => m.solid)))))
      : masks.find((m) => m.material === part.material).solid;
    const deltas = [own(actual.subtract(expected)), own(expected.subtract(actual))];
    for (const s of owned) assertEquals(s.status(), "NoError");
    for (const delta of deltas) {
      assert(Math.abs(delta.volume()) < 1e-6, `${part.material} lost exact source coverage`);
    }
  } finally {
    for (const s of owned) s.delete();
  }
}

async function checkFallback(tris, regions) {
  const before = structuredClone(tris);
  const result = await matchContactMaterials(tris, { ...settings, regions });
  assertEquals(tris, before);
  assertEquals(result.parts.map((p) => p.material), [
    settings.fallbackMaterial,
  ]);
  assertEquals(result.diagnostics.map((d) => [d.role, d.code]), [[
    "tine",
    "unresolved-contact-material",
  ]]);
  assert(
    isClosed(result.parts[0].triangles) &&
      isOriented(result.parts[0].triangles),
  );
  const v = await volume(tris);
  assert(Math.abs(await volume(result.parts[0].triangles) - v) < 1e-6);
  assert(Math.abs(result.diagnostics[0].volume - v) < 1e-6);
}

// Negative controls: incorrect or missing registration must not assign these
// same solids to source paint outside the unchanged .01 mm association bound.
async function checkWrongOffset(tris, regions) {
  for (const offset of [undefined, 0, .2]) {
    const wrong = structuredClone(tris);
    for (const r of contacts(wrong)) {
      if (offset === undefined) delete r.contact.surfaceOffset;
      else r.contact.surfaceOffset = offset;
    }
    await checkFallback(wrong, regions);
  }
}

Deno.test("contact materials: traced tines match source bands with separation and overlap, without changing XYZ", async () => {
  const saved = { ...prop.PROP };
  try {
    const topo = tiltedBlockTopo(-20, 20, -20, 20, -20, 20, 30);
    const analysis = analyze(topo, 45, IDENTITY);
    assertEquals(analysis.offset, ZERO); // topo.pos is already in print space
    const bands = [[0, 5, "filament:1"], [5, 10, null], [10, 60, "filament:2"]];
    const regions = sourceBands(topo.pos, 2, bands);
    for (const offset of [-.15, .15]) {
      const build = (separateTines) =>
        fins.buildFins(topo, analysis, IDENTITY, {
          mode: "auto",
          traced: true,
          bedPad: true,
          tines: true,
          tunables: {
            iface: false,
            tineDir: "horizontal",
            tineContactOffset: offset,
            separateTines,
          },
        });
      const ordinary = build(false), tagged = build(true);
      assertEquals(
        xyz(tagged.triangles),
        xyz(ordinary.triangles),
        "capture changed ordinary traced XYZ",
      );
      const fin = tagged.fins.find((f) => f.traced === "fin");
      assert(fin, "no traced fin for matching");
      const tris = fin.triRanges.flatMap(([a, b]) =>
        tagged.triangles.slice(a, b)
      );
      // Three real closed tines from ONE traced fin bound the Boolean workload.
      const records = bands.map(([lo, hi]) =>
        contacts(tris).find((r) =>
          r.contact.footprint.every((p) => p[2] > lo + .1 && p[2] < hi - .1)
        )
      );
      for (const r of records) {
        assert(r, "no generated tine inside a source band");
        assertEquals(r.contact.surfaceOffset, offset);
      }
      const selected = tris.filter((p) => records.includes(p[4]));
      await checkMatch(selected, regions, 2, bands);
      await checkWrongOffset(selected, regions);
    }
  } finally {
    Object.assign(prop.PROP, saved);
  }
});

// Closed upside-down L, extruded along Y. Its upright is x=5 and its sloped
// underside is z=23.5+x/2. This is the procedural sloped-arm case in gusset.test.js.
function slopedL() {
  const poly = [[0, 0], [5, 0], [5, 26], [25, 36], [25, 41], [0, 41]],
    tris = [];
  const at = ([x, z], y) => [x, y, z];
  for (let i = 0; i < poly.length - 2; i++) {
    const [a, b, c] = [poly.at(-1), poly[i], poly[i + 1]];
    tris.push(at(a, 0), at(c, 0), at(b, 0), at(a, 20), at(b, 20), at(c, 20));
  }
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    tris.push(at(a, 0), at(b, 0), at(b, 20), at(a, 0), at(b, 20), at(a, 20));
  }
  // The XZ polygon above winds the extruded surface inward.
  for (let i = 0; i < tris.length; i += 3) {
    [tris[i + 1], tris[i + 2]] = [tris[i + 2], tris[i + 1]];
  }
  const pos = new Float32Array(tris.flat());
  return buildTopology({
    getAttribute: (k) => k === "position" ? { array: pos } : null,
  });
}

Deno.test("contact materials: gusset side kisses and top tines match source bands without changing XYZ", async () => {
  const saved = { ...prop.PROP };
  try {
    const topo = slopedL();
    const bands = [[0, 9.95, "filament:1"], [9.95, 10.05, null], [
      10.05,
      20,
      "filament:2",
    ]];
    const regions = sourceBands(topo.pos, 1, bands);
    let sideXYZ;
    for (const offset of [-.15, .15]) {
      Object.assign(prop.PROP, {
        iface: false,
        tineDir: "horizontal",
        tineContactOffset: offset,
      });
      const build = (separateTines) => {
        prop.PROP.separateTines = separateTines;
        return gussetAt([5, 10, 18], [15, 10, 31], [1, 0, 0], topo.pos, {
          topo,
          rot: IDENTITY,
          offset: ZERO,
          tines: true,
          tineDensity: 1,
          layerHeight: .2,
        });
      };
      const ordinary = build(false), tagged = build(true);
      assert(ordinary.ok && tagged.ok, ordinary.reason ?? tagged.reason);
      assertEquals(
        xyz(tagged.tris),
        xyz(ordinary.tris),
        "capture changed ordinary gusset XYZ",
      );
      const records = contacts(tagged.tris);
      // Side kisses keep their built-in overlap near x=5, not PROP.tineContactOffset.
      const side = records.find((r) =>
        r.contact.footprint.every((p) => p[0] > 4.9 && p[0] < 5.1)
      );
      const top = records.find((r) =>
        r.contact.footprint.every((p) => p[0] > 6)
      );
      assert(side && top, "missing side/top tine for matching");
      assertEquals(
        side.contact.surfaceOffset,
        -.01,
        "gusset side kiss must not inherit PROP offset",
      );
      assertEquals(top.contact.surfaceOffset, offset);
      assertEquals(side.contact.direction, [-1, 0, 0]);
      // The unchanged -.01 overlap plus bisection error is outside the bound
      // WITHOUT registration; the recorded physical offset restores matching.
      assert(
        side.contact.footprint.every((p) => 5 - p[0] > .01 && 5 - p[0] < .0102),
      );
      const sideTris = tagged.tris.filter((p) => p[4] === side);
      sideXYZ ??= xyz(sideTris);
      assertEquals(
        xyz(sideTris),
        sideXYZ,
        "PROP offset changed the side kiss geometry",
      );
      await checkMatch(sideTris, regions, 1, bands);
      await checkWrongOffset(sideTris, regions);
      const topTris = tagged.tris.filter((p) => p[4] === top);
      // Keep this exact generated contact for both signs. At +.15 its top
      // reaches kissEnds' minimum length: registered x=7.7 vs source x=7.8.
      // Only the lower strip remains within .01 of the ORIGINAL sloped source.
      // Solve that cutoff independently from x=2*(z-23.5), not a fake paint plane.
      let matchedBelow = Infinity;
      if (offset > 0) {
        const [bottom, , upper] = top.contact.footprint;
        const error = (p) => p[0] - offset - 2 * (p[2] - 23.5);
        assert(Math.abs(error(bottom)) < .0002);
        assert(Math.abs(error(upper) + .1) < 1e-10);
        matchedBelow = bottom[2] + (upper[2] - bottom[2]) *
          (-.01 - error(bottom)) / (error(upper) - error(bottom));
      }
      await checkMatch(topTris, regions, 1, bands, matchedBelow);
      await checkWrongOffset(topTris, regions);
    }
  } finally {
    Object.assign(prop.PROP, saved);
  }
});
