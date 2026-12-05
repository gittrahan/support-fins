import { captureRoofSupports, roofSupportOwners } from '../web/fins/roof/support-ownership.js';
import { recordSupportSolid, moveSupportTriangles } from '../web/support-roles.js';
import { PROP } from '../web/prop/config.js';

const assert = (ok, message = 'assertion failed') => { if (!ok) throw Error(message); };
const equal = (a, b) => assert(JSON.stringify(a) === JSON.stringify(b), 'values differ');
function box(x = 0, y = 0, z = 0, size = 2) {
  const p = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
  return [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],
    [1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]]
    .flatMap(t => t.map(i => [x+p[i][0]*size,y+p[i][1]*size,z+p[i][2]*size]));
}
const built = triangles => ({ triangles, padTriangles: [] });
const emit = t => { recordSupportSolid(t); return t; };
const capture = (t = box()) => captureRoofSupports(() => built(emit(t)));

Deno.test('ownership: opaque generation identity, not copied geometry or handle', () => {
  const { value, capture: handle } = capture();
  const owners = roofSupportOwners(handle, value);
  assert(owners.valid && owners.groups.length === 1 && !owners.unknown.length);
  assert(!roofSupportOwners({}, value).valid);
  assert(!roofSupportOwners(structuredClone(handle), value).valid);
  assert(!roofSupportOwners(handle, structuredClone(value)).valid);
  assert(!roofSupportOwners(handle, capture().value).valid);
});

Deno.test('ownership: source XYZ mutation is reported, metadata is not authority', () => {
  const { value, capture: handle } = capture();
  value.triangles[0][0] += .25;
  assert(roofSupportOwners(handle, value).groups[0].changed);
  const unknown = box(10);
  const view = roofSupportOwners(handle, built([...value.triangles, ...unknown]),
    [{ triangles: Array.from({length:12}, (_,i)=>unknown.slice(i*3,i*3+3)), snapshot: [] }]);
  assert(view.unknown.length === 12, 'caller accepted[] must not authorize owners');
});

Deno.test('ownership: nesting and throws restore outer capture', () => {
  let inner;
  const outer = captureRoofSupports(() => {
    const a = emit(box());
    inner = capture(box(4));
    try { captureRoofSupports(() => { emit(box(8)); throw Error('stop'); }); } catch (_) { /* expected */ }
    const b = emit(box(12));
    return built([...a, ...inner.value.triangles, ...b]);
  });
  const view = roofSupportOwners(outer.capture, outer.value);
  assert(view.groups.length === 2 && view.unknown.length === 12);
  assert(roofSupportOwners(inner.capture, inner.value).groups.length === 1);
});

Deno.test('ownership: discarded vertices cannot authorize fabricated triangles', () => {
  let discarded;
  const result = captureRoofSupports(() => {
    discarded = emit(box());
    return built([discarded[0], ...box(8).slice(1,3)]);
  });
  const view = roofSupportOwners(result.capture, result.value);
  assert(view.groups.length === 0 && view.unknown.length === 1);
  const appended = roofSupportOwners(result.capture, built([...result.value.triangles, ...discarded]));
  assert(appended.unknown.length === 13, 'discarded solid was resurrected');
});

Deno.test('ownership: engine sharing retains only successful returned owners', () => {
  let discarded, failed, retained;
  const outer = captureRoofSupports(() => {
    const inner = captureRoofSupports(() => {
      discarded = emit(box(20));
      retained = emit(box(4));
      return built([...retained, ...box(40)]);
    }, { shareWithParent: true });
    try {
      captureRoofSupports(() => {
        failed = emit(box(60));
        throw Error('failed build');
      }, { shareWithParent: true });
    } catch (e) { assert(e.message === 'failed build'); }
    return built([...inner.value.triangles, ...discarded, ...failed]);
  });
  const view = roofSupportOwners(outer.capture, outer.value);
  assert(view.valid && view.groups.length === 1 && view.unknown.length === 36);
  equal(view.groups[0].triangles.flat(), retained);
  retained[0][0] += .25;
  assert(roofSupportOwners(outer.capture, outer.value).groups[0].changed);
});

Deno.test('ownership: legitimate translation preserves distinct owners and exact payload', () => {
  for (const materials of [false, true]) {
    const previous = {...PROP};
    try {
      Object.assign(PROP, { separateTines: materials, iface: 'none', tineDir: 'normal' });
      const run = () => built(moveSupportTriangles([...emit(box()), ...emit(box(1))], 5, 7));
      const ordinary = run(), result = captureRoofSupports(run);
      equal(result.value, ordinary);
      equal(Object.keys(result.value), Object.keys(ordinary));
      assert(PROP.separateTines === materials);
      if (!materials) assert(result.value.triangles.every(p => p.length === 3));
      const view = roofSupportOwners(result.capture, result.value);
      assert(view.groups.length === 2 && !view.unknown.length && view.groups.every(g => !g.changed));
    } finally { Object.assign(PROP, previous); }
  }
});

Deno.test('ownership: malformed and asynchronous builds refuse and clean up', () => {
  for (const run of [() => null, () => Promise.resolve(built([])), () => built([[0,0,0]])]) {
    let failed = false;
    try { captureRoofSupports(run); } catch (_) { failed = true; }
    assert(failed);
  }
  assert(roofSupportOwners(capture().capture, built([])).valid === false);
});
