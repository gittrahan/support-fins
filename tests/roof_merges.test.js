import { createRoofMergeContext } from '../web/fins/roof/support-merges.js';
import { captureRoofSupports } from '../web/fins/roof/support-ownership.js';
import { recordSupportSolid } from '../web/support-roles.js';

const assert = (ok, message = 'assertion failed') => { if (!ok) throw Error(message); };
function box(x = 0, y = 0, z = 0, size = 2) {
  const p = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
  return [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],
    [1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]]
    .map(t => t.map(i => [x+p[i][0]*size,y+p[i][1]*size,z+p[i][2]*size]));
}
const inverted = triangles => triangles.map(([a,b,c]) => [a,c,b]);
function build(solids = [box()], unknown = []) {
  // Registration must occur during real capture, not by importing test emitters.
  const { capture, value } = captureRoofSupports(() => {
    const triangles = [];
    for (const solid of solids) {
      const flat = solid.flat();
      recordSupportSolid(flat);
      triangles.push(...flat);
    }
    triangles.push(...unknown.flat());
    return { triangles, padTriangles: [] };
  });
  return { capture, value, context: createRoofMergeContext(capture) };
}
function accept(fixture, candidate, count) {
  const result = fixture.context.validate(candidate, fixture.value);
  assert(result.valid, JSON.stringify(result));
  assert(result.overlaps === count, `expected ${count} overlaps: ${JSON.stringify(result)}`);
  assert(result.scope === 'generated-support-overlaps');
}
function reject(fixture, candidate, reason) {
  const result = fixture.context.validate(candidate, fixture.value);
  assert(!result.valid && result.reason.includes(reason), JSON.stringify(result));
}

Deno.test('roof merges: crossing closed positive generated constituents', () => {
  accept(build(), box(1, 0.5, 0.5), 1);
});
Deno.test('roof merges: containment counts without boundary crossing in either direction', () => {
  accept(build([box(0,0,0,4)]), box(1,1,1,1), 1);
  accept(build([box(1,1,1,1)]), box(0,0,0,4), 1);
});
Deno.test('roof merges: tangent and coincident generated constituents', () => {
  accept(build(), box(2,0,0), 1);
  accept(build(), box(), 1);
});
Deno.test('roof merges: independent distant owner cannot invalidate the intersected owner', () => {
  accept(build([box(), box(50,50,50).slice(1)]), box(1,0.5,0.5), 1);
  accept(build(), box(50,50,50), 0);
});
Deno.test('roof merges: multiple independent owners and disconnected candidate components', () => {
  accept(build([box(), box(10,10,10)]), [...box(0.5,0.5,0.5,0.5), ...box(10.5,10.5,10.5,0.5)], 2);
});
Deno.test('roof merges: intersecting unknown has no generated support authority', () => {
  reject(build([box()], box(1,1,1)), box(1,0.5,0.5), 'unknown');
});
Deno.test('roof merges: enclosing unknown is refused even with all faces clear', () => {
  reject(build([], box(-5,-5,-5,10)), box(), 'unknown');
});
Deno.test('roof merges: far unknown is excluded but aggregate ambiguous bounds refuse', () => {
  accept(build([box()], box(50,50,50)), box(1,0.5,0.5), 1);
  reject(build([], [...box(-10,-10,-10), ...box(10,10,10)]), box(), 'unknown');
});
Deno.test('roof merges: open and inverted overlapping owners refuse', () => {
  reject(build([box().slice(1)]), box(0.5,0.5,0.5,0.5), 'generated support');
  reject(build([inverted(box())]), box(0.5,0.5,0.5,0.5), 'generated support');
});
Deno.test('roof merges: self-crossing owner cannot grant intentional overlap', () => {
  reject(build([[...box(), ...box(1,0.5,0.5)]]), box(0.5,0.5,0.5,0.5), 'generated support');
});
Deno.test('roof merges: owner edits invalidate a previously successful cached check', () => {
  const fixture = build();
  accept(fixture, box(1,0.5,0.5), 1);
  fixture.value.triangles[0][0] += 0.25;
  reject(fixture, box(1,0.5,0.5), 'changed');
});
Deno.test('roof merges: each call checks appended unknown, including enclosing pads', () => {
  const fixture = build();
  accept(fixture, box(1,0.5,0.5), 1);
  fixture.value.padTriangles.push(...box(-5,-5,-5,10).flat());
  reject(fixture, box(1,0.5,0.5), 'unknown');
});
Deno.test('roof merges: forged captures and copied or replaced build arrays refuse', () => {
  const fixture = build();
  for (const forged of [{}, { valid: true }, { ...fixture.capture }]) {
    assert(!createRoofMergeContext(forged).validate(box(), fixture.value).valid);
  }
  assert(!fixture.context.validate(box(), { ...fixture.value, triangles: fixture.value.triangles.slice() }).valid);
  assert(!fixture.context.validate(box(), { ...fixture.value, padTriangles: fixture.value.padTriangles.slice() }).valid);
  assert(!fixture.context.validate(box(), build().value).valid);
  fixture.value.triangles = fixture.value.triangles.map(p => p.slice());
  reject(fixture, box(), 'ownership');
});
Deno.test('roof merges: invalid candidates refuse even with no owners', () => {
  const fixture = build([]);
  for (const candidate of [[], box().slice(1), inverted(box()), [...box(), ...box(1,0.5,0.5)], [[[NaN,0,0],[0,1,0],[0,0,1]]]]) {
    reject(fixture, candidate, 'candidate');
  }
});
Deno.test('roof merges: a candidate verdict never authorizes later changed XYZ', () => {
  const fixture = build();
  const candidate = box(1,0.5,0.5);
  accept(fixture, candidate, 1);
  for (const t of candidate) [t[1],t[2]] = [t[2],t[1]];
  reject(fixture, candidate, 'candidate');
});

Deno.test('roof merges: overlapping bounds alone do not imply contact between valid owners', () => {
  const turned = shift => box().map(t => t.map(([x,y,z]) =>
    [(x-y)/Math.SQRT2+shift, (x+y)/Math.SQRT2+shift, z]));
  // These parallel rotated boxes have overlapping AABBs but a positive gap.
  const owner = turned(0), candidate = turned(1.5);
  accept(build([owner]), candidate, 0);
  // The same bounds cannot exclude volume in an unproved open owner.
  reject(build([owner.slice(1)]), candidate, 'generated support');
});
Deno.test('roof merges: containment checks every component of an intersected owner', () => {
  accept(build([[...box(50,50,50), ...box(1,1,1,1)]]), box(0,0,0,4), 1);
});
Deno.test('roof merges: captured generated pads have the same closed ownership authority', () => {
  const { capture, value } = captureRoofSupports(() => {
    const padTriangles = box().flat();
    recordSupportSolid(padTriangles);
    return { triangles: [], padTriangles };
  });
  accept({ value, context: createRoofMergeContext(capture) }, box(0.5,0.5,0.5,0.5), 1);
});
Deno.test('roof merges: finite typed XYZ is accepted without mutating candidate or normal output', () => {
  const fixture = build();
  const candidate = box(1,0.5,0.5).map(t => t.map(p => Float64Array.from(p)));
  const before = JSON.stringify([candidate, fixture.value]);
  accept(fixture, candidate, 1);
  assert(JSON.stringify([candidate, fixture.value]) === before, 'validation mutated geometry');
});
