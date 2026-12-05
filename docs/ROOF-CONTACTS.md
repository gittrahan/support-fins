# Automatic roof contacts

Auto can add contacts beneath roofs that its first set of fins leaves poorly
supported. The additional pass keeps the original support triangles and contact
lines. It considers transverse walls, plate-rooted rim walls and short contacts
resting inside an existing fin. A short contact records the actual fin it needs
as its root.

This deliberately changes Auto output where an additional contact passes both
geometry validation and the source-based coverage check. It adds no setting or
CLI flag. Draw, Full coverage, Prop, turning fins, vertical-tine resin and
nonpositive-gap configurations retain their existing generation paths. A part
balanced on a point without a bed pad receives no additional contacts.

## Construction and validation

The modules in `web/fins/roof/` run after the ordinary build, with its resolved
clearances, nozzle, materials, layer schedule and source pose. They do not read
slicer output or external services.

- The source view is an immutable snapshot of exact input-face XYZ coordinates.
  Spatial indexes retain every potentially nearby face. Small-hole ceilings
  remain collision geometry but cannot acquire new automatic contacts.
- Candidates use the existing wall and interface construction. The final emitted
  solids must have closed, outward boundaries and positive volume. Finite surface
  checks account for the complete intended ceiling and floor interfaces; other
  model surfaces retain their clearance.
- A short contact must have a complete attachment inside an authenticated,
  closed constituent of an existing fin. An unrelated nearby mesh, a copied
  description or a shared vertex cannot establish that attachment.
- Requested material interfaces and cutouts are retained. If their final geometry
  cannot satisfy the checks, that proposal is rejected. The pass does not switch
  off a requested interface or repair geometry to obtain acceptance.
- A candidate must improve sampled bare area or finite directional coverage,
  without worsening the measured regional coverage or losing existing contacts.
  Short contacts require directional improvement. These measurements describe
  source geometry, not the slicer's eventual bridge direction.
- Additions and captured tines are staged until validation succeeds. Rejected
  proposals do not alter original supports or their counters.

The directional selector uses a 0.01 mm contact-height resolution when relating
a trimmed finite top to its contact line. This is not an increased clearance
tolerance, a mesh-repair rule or a prediction of printable extrusion.

## Output, removal and materials

Original triangle coordinates, vertex material data, fin IDs, pad geometry and
the conservative unserved-region count remain intact. Added contacts have their
own ranges and IDs; volume, fin/prop counts and measured bare area include them.
Private source copies, construction records and proof callbacks do not enter
worker messages or exports.

Removing a supporting fin also hides its dependent contacts. Removing a contact
alone keeps its supporting fin. Undo, Restore and regeneration retain explicitly
removed spatial signatures separately from dependent removals. Live and parked
models apply the same filtering before export.

Support-material partitioning receives the actual body, tine and interface
roles, including roles on the new contacts. Nozzle or interface settings can
therefore affect which proposals pass; original support geometry is retained
when a new proposal is refused.

## Limits and verification

A closed support mesh and a lower geometric coverage score do not establish
adhesion, removal ease or a printable bead at every tip. Normal slicer checks
remain necessary. Some thin terminal sections can disappear during slicing,
and model-seated contacts intentionally retain the configured separation gap.
Physical results must be reported separately from software checks.

Focused geometry and removal regressions are in `tests/roof_*.test.js`.
Run the entry/worker/material integration with:

`deno test -A tests/roof_entry.test.js tests/roof_apply.test.js tests/roof_removal.test.js`

Changes to this shared engine also require the affected engine and adapter
suites, the root Deno gate, plugin build/test checks, geometry comparison and
browser checks described in the repository testing documentation. Inspect
intentional Auto differences; do not update golden files to conceal unexplained
changes. Performance comparisons use actual complete builds, with repeated
serial runs against the recorded upstream revision.
