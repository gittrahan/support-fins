import { assert } from './_util.js';
import { heldCapture } from '../web/fins/heldtines.js';
import { createRoofConstruction } from '../web/fins/roof/construction.js';
import { proveTriangle } from '../web/fins/roof/envelope.js';

const throws = (fn) => { let threw = false; try { fn(); } catch { threw = true; } assert(threw, 'expected throw'); };
function captureState(run) {
  const desc = Object.getOwnPropertyDescriptor(globalThis, '__TINECAP');
  try { run(); } finally {
    if (desc) Object.defineProperty(globalThis, '__TINECAP', desc);
    else delete globalThis.__TINECAP;
  }
}
Deno.test('roof construction: required capture restores absence, disabled values and nested exceptions', () => captureState(() => {
  delete globalThis.__TINECAP;
  const off = heldCapture(() => { assert(!Object.hasOwn(globalThis, '__TINECAP')); return 9; });
  assert(off.value === 9 && off.tines.length === 0);
  const held = heldCapture(() => {
    const outer = globalThis.__TINECAP;
    outer.push('outer');
    const inner = heldCapture(() => { globalThis.__TINECAP.push('inner'); return 7; }, true);
    assert(inner.value === 7 && inner.tines[0] === 'inner');
    throws(() => heldCapture(() => { globalThis.__TINECAP.push('discard'); throw Error('nested'); }, true));
    assert(globalThis.__TINECAP === outer && outer.length === 1);
  }, true);
  assert(held.tines.length === 1 && !Object.hasOwn(globalThis, '__TINECAP'));
  throws(() => heldCapture(() => { throw Error('outer'); }, true));
  assert(!Object.hasOwn(globalThis, '__TINECAP'));
  for (const value of [undefined, null, false, []]) {
    globalThis.__TINECAP = value;
    heldCapture(() => globalThis.__TINECAP.push('isolated'), true);
    assert(Object.hasOwn(globalThis, '__TINECAP') && globalThis.__TINECAP === value);
  }
}));
Deno.test('roof construction: ordinary owned-plane bound is not finite coverage permission', () => {
  const p = (x,y) => [x,y,10+(x<0?-.2:.8)*x];
  const [a,b,c,d,e,f] = [[-2,-2],[0,-2],[0,2],[-2,2],[2,-2],[2,2]].map(q=>p(...q));
  const source = [[a,c,b],[a,d,c],[b,f,e],[b,c,f]];
  const generation = createRoofConstruction(source);
  generation.config = { th: .2, tip: .2, gap: .2 };
  const wall = generation.wall({ id: 0, faces: [0,1,2,3] });
  const line = [[.25,0,10.2,'payload'],[1.5,0,11.2,'payload']];
  const before = JSON.stringify({source,line});
  const top = wall.envelopeTop(line);
  assert(top.every(q=>q[3]==='payload'));
  assert(top.some((q,i)=>q[2]<line[i][2]-.1), 'owned remote plane must bound ordinary construction');
  assert(JSON.stringify({source,line})===before, 'source or line mutated');
  const beyond = [[2.1,0,8],[2.2,0,8],[2.1,1,8]];
  assert(!proveTriangle(beyond,generation.source.triangles,wall.roof.sourceFaces,.2,-1).valid,
    'a safely lowered but uncovered triangle is NOT validated');
});
Deno.test('roof construction: large source bounds use bounded loops', () => {
  // More faces than V8 can spread into Math.min/max, without quadratic shared edges.
  const source = Array.from({length: 140000}, (_,i) => {
    const x=(i%400)*2, y=Math.floor(i/400)*2;
    return [[x,y,1],[x+1,y,1],[x,y+1,1]];
  });
  const context = createRoofConstruction(source);
  assert(context.source.triangles.length===source.length);
});
