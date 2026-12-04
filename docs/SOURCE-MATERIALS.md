# Source material identities

`readThreeMF(bytes, { withMaterials: true })` and
`readThreeMFParts(parts, { withMaterials: true })` optionally retain categorical
source materials alongside the existing component provenance. Ordinary callers
keep the existing geometry, colours, raw painting and export behavior. This
internal interface supplies contact matching; ordinary decoding and the preview
remain unchanged unless their caller opts in.

Each returned object has `components` and a `materials` field:

- `materials.materials`: a catalog of package-local identities. `filament:N` identifies
  saved one-based filament slot N. A core 3MF identity includes the resource file,
  resource ID and entry index. Equal RGB values never merge identities. Names,
  types and display colours are descriptive metadata, not material matching.
- `materials.occurrences`: one entry per component occurrence, aligned with `components`.
  Its key includes the build item, component route and source mesh. Repeated
  references share source topology while retaining their own occurrence identity.
- `materials.occurrences[i].faces[j]`: the source face at `components[i].sourceFaces[j]`.
  It retains the inherited filament (`base`), core resource (`core`), applicable
  wall/infill/solid-infill assignments (`roles`) and exact painted `regions`.
- `materials.issues` and `materials.complete`: aggregated diagnostics. A face's `unresolved` reason
  identifies malformed paint, missing assignments, unavailable slots, conflicting
  settings, unsupported resource types or ambiguous mappings. Known identities
  are retained where possible; an unresolved face is not a successful match.

Region triangles use the **original face corner order**, in coordinates
`(0,0), (1,0), (0,1)`. `worldMaterialRegions(component, faceIndex, faceMaterials)`
maps them to the reader's transformed millimetre coordinates using its explicit
corner permutation. Mirroring must not silently reverse paint coordinates.
Face records are shared for repeated identical annotations; treat them as
read-only. The field's lifetime is the decoded input, with no global mesh cache.

Saved part or Prusa volume assignments override object assignments, then project
assignments. Bambu/Orca discard a sole volume's base extruder on import, using the
object's assignment. Base extruder zero inherits. A single declared filament slot can supply an
otherwise missing default; multiple slots cannot. Material-role overrides remain
separate from exterior colour painting: this field describes saved surface
assignments, not reconstructed interior sliced material volumes.

Feature-role inheritance follows the saved slicer dialect. Bambu's explicit
feature Default blocks a higher-level feature assignment. Prusa applies a local
base extruder to feature roles before local positive overrides. Orca's dedicated
`*_filament_id` selectors distinguish explicit slot 1 from the older selectors'
default-one spelling; bottom-surface material is retained separately. The native
controls use Bambu Studio 02.08.04.61, OrcaSlicer 2.5.0 and PrusaSlicer 2.9.7.

`sourceContactRegions` maps the decoded regions to posed source triangles. For a
subtracted surface it checks geometric containment as well as source-face hints;
cut-created surfaces remain unresolved. `matchContactMaterials` projects those
regions through the generated contact footprints, splits closed support solids,
and leaves bodies in their fixed material. The recorded tine separation/overlap
offset registers its footprint with the model surface. Surface association is
bounded to 0.01 mm; paint boundaries themselves are not expanded. Conflicting,
unsupported or uncovered regions use the caller's explicit fallback and return
diagnostics. This is surface matching, not a native slicer material solver.

The procedural regressions in `tests/contact_generated.test.js` match actual
traced and gusset tines to bands clipped from the original source triangles,
with positive and negative contact offsets, exact slot/fallback coverage and
unchanged ordinary XYZ. Gusset side kisses record their existing -0.01 mm
physical overlap independently of the configurable top-tine contact offset.
Registration removes that overlap, leaving only the bounded kiss-search error;
missing or wrong offset metadata deliberately falls back without moving source
planes or widening the 0.01 mm association bound. The positive-offset top-tine
control also retains its existing minimum-length clamp: only its lower strip
registers within the bound, while the remaining strip and the 0.1 mm unresolved
paint band use explicit fallback.

Unresolved source regions participate in ownership conflicts, but stay in the
fallback complement rather than being split out and then reunited with it.
This avoids redundant coplanar Booleans whose zero-thickness remainder can
corrupt a later union. The generated-contact regression checks closed solids,
per-material geometric coverage, total volume and fallback diagnostics without
relaxing the preservation tolerance.

Bambu/Orca `paint_color` and Prusa `mmu_segmentation` are decoded as subdivision
trees, retaining inherited regions and extended slot identities. Their extended
state encodings differ: Bambu uses repeated F extensions, while current Prusa
uses an E escape followed by two nibbles for states 17–255. The independently
implemented codec is in `web/paint-tree.js`; the existing CLI import path remains
available. Format references are the serialization definitions in
[Bambu Studio](https://github.com/bambulab/BambuStudio/blob/v02.08.02.60/src/libslic3r/TriangleSelector.cpp)
and [PrusaSlicer 2.9.7](https://github.com/prusa3d/PrusaSlicer/blob/version_2.9.7/src/libslic3r/TriangleSelector.cpp).

Core material and colour resources retain their own identities. Interpolated
corner properties and texture resources are unresolved. A core colour has no
implicit mapping to a filament, even if its RGB equals a saved slot's colour.
When core and filament assignments coexist, both are retained for an explicit
mapping; unpainted regions do not choose between them by colour proximity.

Raw source attributes, including seam/support painting and unknown attributes,
remain untouched in component provenance. This API neither repairs geometry nor
rewrites painting. A subtraction source-face hint alone is insufficient to move
paint onto a new face: consumers must prove geometric containment, and new cut
surfaces without such evidence remain unresolved. Callers must surface explicit
fallbacks instead of claiming a guessed material was preserved.

## Generated material parts and printing limits

Project export retains generated material-part coordinates without decimal
truncation and preserves vertex identities, including through the inverse build
transform. Resume retains their exact double-precision coordinates and identities.
This applies to fixed-role assignments and opt-in contact matching; coincident XYZ
alone do not weld distinct vertices. Original model geometry, paint and saved
profiles/settings remain unchanged. Matching still requires an explicit fallback
for unknown, conflicting or uncovered regions, with diagnostics rather than guessed
material assignments.

Valid 3MF geometry and correct material selection do not guarantee extrusion.
Slicers may omit separately assigned thin regions, particularly with Classic walls
and thin-wall detection off. Inspect the actual extrusion preview; thinner features
may require profile adjustments. Arachne or thin-wall processing may help but do
not guarantee retention. The application preserves saved source profiles and
explicit fallback assignments.

Focused verification:

```sh
deno test -A tests/source_materials.test.js tests/paint_tree.test.js \
  tests/provenance.test.js tests/threemf_bytes.test.js plugins/cli/tests/paint.test.js
```

## Browser mapping and preview

In the browser, **Match contact materials** enables source-matched tines and top
interfaces for FDM. Choose a fixed **Body filament** and an explicit **Fallback
filament**. Flat interfaces are used when no interface mode was selected; choose
Everywhere or Tines only for the corresponding contact roles.

The palette rows describe destination filament slots. Imported declared slots
initially map to the same numbers. Core material resources and unresolved slots
need an explicit mapping or use the fallback. Equal colours remain separate
identities. Mappings belong to their source file, so editing one imported file's
mapping does not change another file's mapping. Source painting is not recoloured.
Match the destination slot numbers to the model's materials in the slicer: the
browser does not export printer or filament presets.

**Preview materials** shows the active model's exact decoded paint regions and
its actual partitioned support parts. Unknown source surfaces are grey. The status
reports unresolved contacts assigned to the fallback. Preview is replaced after
a rebuild and discarded immediately when the model, pose or support visibility
changes. Leaving preview restores the normal overhang/fin display. The viewer's
preview setting does not alter STL geometry.

3MF export writes assigned parts in one support object. Select **Bambu / Orca**
or **PrusaSlicer 2** to match the destination's part layout. Cross-dialect source
painting is not silently translated: use the matching source/destination format.
Single-model sessions retain the source field, palette, mapping and fallback;
old sessions opt out. Editing the source geometry, painting or slicer settings
invalidates the saved field and prompts a mapping review on import. Multiple models retain separate per-source mappings and
per-plate export settings. The CLI remains the path for preserving full project
settings and editable project structure.

Material partitioning must preserve the combined support shape. An invalid or
numerically ambiguous partition stops preview/export with an explanation; it
does not repair generated geometry or export a partly matched result.

Software checks do not establish bonding, support stability or removal ease.
Different-material contacts still need a test print with the intended materials.
