// Imported 3MF support blockers (web/threemf/common.js + web/threemf/read.js):
// triangles painted with state 2 (blocker) in Bambu/Orca `paint_supports` or
// PrusaSlicer `slic3rpe:custom_supports` are recorded as triangle indices on each
// returned object (`supportBlockers`), ignoring enforcers (state 1) and unpainted
// faces, and preserving index alignment through <components> assembly & transforms.

import { assert, assertEquals } from 'jsr:@std/assert';
import { readThreeMF } from '../web/threemf/read.js';
import { SUPPORT_PAINT_ATTRS, REL_3DMODEL } from '../web/threemf/common.js';
import { zipStore } from '../web/zip.js';
import { encodePaintState } from '../web/paint-tree.js';

async function pack(xml) {
  const blob = zipStore([
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + `<Relationship Id="r" Target="/3D/3dmodel.model" Type="${REL_3DMODEL}"/></Relationships>`,
    },
    { name: '3D/3dmodel.model', data: xml },
  ]);
  return new Uint8Array(await blob.arrayBuffer());
}

function quadVerts() {
  return [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10]]
    .map((p) => `<vertex x="${p[0]}" y="${p[1]}" z="${p[2]}"/>`).join('');
}

function modelWithTris(triAttrsList) {
  const tris = triAttrsList.map((extra, i) => {
    const v1 = 0, v2 = 1 + (i % 4), v3 = 2 + (i % 4);
    return `<triangle v1="${v1}" v2="${v2}" v3="${v3}"${extra ? ' ' + extra : ''}/>`;
  }).join('');
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
    + `<resources><object id="1" type="model" name="part"><mesh><vertices>${quadVerts()}</vertices>`
    + `<triangles>${tris}</triangles></mesh></object></resources>`
    + '<build><item objectid="1"/></build></model>';
}

Deno.test('3MF blockers: SUPPORT_PAINT_ATTRS exports Bambu/Orca and PrusaSlicer attribute names', () => {
  assertEquals(SUPPORT_PAINT_ATTRS, ['paint_supports', 'slic3rpe:custom_supports']);
});

Deno.test('3MF blockers: Bambu/Orca paint_supports extracts only state-2 blocker faces', async () => {
  const enforcer = encodePaintState(1); // "4"
  const blocker = encodePaintState(2);  // "8"
  const unpainted = encodePaintState(0); // "0"
  const xml = modelWithTris([
    '',                                     // 0: unpainted (no attr)
    `paint_supports="${enforcer}"`,         // 1: enforcer only
    `paint_supports="${blocker}"`,          // 2: blocker (whole face)
    `paint_supports="${unpainted}"`,        // 3: explicit unpainted
    'paint_supports="041"',                 // 4: split (state 0 + state 1 -> enforcer only)
    'paint_supports="481"',                 // 5: split (state 1 + state 2 -> contains blocker)
  ]);
  const r = await readThreeMF(await pack(xml));
  assertEquals(r.objects.length, 1);
  assertEquals(r.objects[0].tris, 6);
  assertEquals(r.objects[0].supportBlockers, [2, 5]);
});

Deno.test('3MF blockers: PrusaSlicer slic3rpe:custom_supports extracts only state-2 blocker faces', async () => {
  const enforcer = encodePaintState(1, { format: 'prusa' }); // "4"
  const blocker = encodePaintState(2, { format: 'prusa' });  // "8"
  const xml = modelWithTris([
    `slic3rpe:custom_supports="${blocker}"`,  // 0: blocker
    `slic3rpe:custom_supports="${enforcer}"`, // 1: enforcer
    '',                                       // 2: unpainted
    'slic3rpe:custom_supports="481"',         // 3: split with blocker
    'slic3rpe:custom_supports="041"',         // 4: split with enforcer only
  ]);
  const r = await readThreeMF(await pack(xml));
  assertEquals(r.objects.length, 1);
  assertEquals(r.objects[0].supportBlockers, [0, 3]);
});

Deno.test('3MF blockers: component assembly and transforms preserve blocker triangle index alignment', async () => {
  const v = quadVerts();
  const xml = '<?xml version="1.0" encoding="UTF-8"?>'
    + '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
    + '<resources>'
    + `<object id="1" type="model"><mesh><vertices>${v}</vertices><triangles>`
    + '<triangle v1="0" v2="1" v3="2" paint_supports="4"/>'
    + '<triangle v1="0" v2="2" v3="3" paint_supports="8"/>'
    + '</triangles></mesh></object>'
    + `<object id="2" type="model"><mesh><vertices>${v}</vertices><triangles>`
    + '<triangle v1="0" v2="1" v3="2" slic3rpe:custom_supports="8"/>'
    + '<triangle v1="0" v2="2" v3="3"/>'
    + '</triangles></mesh></object>'
    + '<object id="3" type="model" name="assembly"><components>'
    + '<component objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>'
    + '<component objectid="2" transform="1 0 0 0 1 0 0 0 1 20 0 0"/>'
    + '</components></object>'
    + '</resources>'
    + '<build><item objectid="3" transform="1 0 0 0 1 0 0 0 1 5 5 0"/></build></model>';
  const r = await readThreeMF(await pack(xml));
  assertEquals(r.objects.length, 1);
  assertEquals(r.objects[0].tris, 4);
  assertEquals(r.objects[0].supportBlockers, [1, 2]);
});

Deno.test('3MF blockers: plain 3MF without blockers omits supportBlockers and ignores invalid data', async () => {
  const plain = await readThreeMF(await pack(modelWithTris(['', 'paint_supports="4"', 'paint_supports="0"'])));
  assertEquals(plain.objects[0].supportBlockers, undefined);

  const malformed = await readThreeMF(await pack(modelWithTris(['paint_supports="ZZZ"', 'paint_supports="8"'])));
  assert(malformed.objects.length === 1);
  assertEquals(malformed.objects[0].supportBlockers, [1]);
});

Deno.test('3MF blockers: each face says how much of it is painted', async () => {
  const r = await readThreeMF(await pack(modelWithTris(['paint_supports="8"', 'paint_supports="481"'])));
  assertEquals(r.objects[0].supportBlockers, [0, 1]);
  assertEquals(r.objects[0].supportBlockerShares, [1, 0.5]);   // half blocker, half enforcer
});
