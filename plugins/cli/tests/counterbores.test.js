// Bridge counterbores from the command line (#504): on by default as on the site, the
// steps cut into the part written out, the ring left without fins.
import { run } from '../cli.js';
import { readSTL } from '../../../web/stl.js';
import { readThreeMF } from '../../../web/threemf.js';
import { assert, isClosed } from '../../../tests/_util.js';

const BORE = Deno.readFileSync(new URL('../../../tests/fixtures/counterbore_down.stl', import.meta.url));
const modelled = readSTL(BORE).length / 9;

async function cli(argv) {
  const fs = new Map([['cb.stl', BORE]]), out = [], err = [];
  const code = await run(argv, { read: async (p) => fs.get(p), write: async (p, b) => { fs.set(p, b); },
    out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, fs, out: out.join('\n'), err: err.join('\n') };
}

Deno.test('cli counterbores: an STL is the stepped part, with no fins under the ring', async () => {
  const r = await cli(['cb.stl', '-o', 'out.stl']);
  assert(r.code === 0, r.err);
  assert(r.out.includes('1 counterbore bridged in steps'), r.out);
  assert(!/too shallow/.test(r.out), `the ring is not bare: ${r.out}`);
  const tris = readSTL(r.fs.get('out.stl'));
  assert(isClosed(tris), 'one closed solid: the cut part, no fins');
  assert(tris.length / 9 !== modelled, 'the steps are cut in');
});

Deno.test('cli counterbores: a 3MF carries the stepped part', async () => {
  const r = await cli(['cb.stl', '-o', 'out.3mf', '--mode', 'full']);
  assert(r.code === 0 && r.out.includes('1 counterbore bridged in steps'), r.out + r.err);
  const m = await readThreeMF(r.fs.get('out.3mf'));
  assert(m.positions.length / 9 !== modelled && isClosed(m.positions), 'the cut part');
});

Deno.test('cli counterbores: --no-bridge-counterbores and --fins-only keep the part as modelled', async () => {
  const off = await cli(['cb.stl', '-o', 'out.stl', '--no-bridge-counterbores']);
  // as modelled, Auto's traced fins hold the ring: one fin under it
  assert(off.code === 0 && !off.out.includes('counterbore') && /\b1 wall\b/.test(off.out), off.out);
  // the part as modelled, then the fin: the file starts with the input's triangles unchanged
  const outTris = readSTL(off.fs.get('out.stl')), inTris = readSTL(BORE);
  assert(outTris.length > inTris.length && inTris.every((v, i) => Math.abs(outTris[i] - v) < 1e-3), 'as modelled');
  const only = await cli(['cb.stl', '-o', 'fins.stl', '--fins-only', '--mode', 'full']);
  assert(only.code === 0 && !only.out.includes('counterbore'), only.out);
  assert(readSTL(only.fs.get('fins.stl')).length > 0, 'Full fins the ring: the part is yours to keep as is');
});

Deno.test('cli counterbores: a part the steps can\'t be cut from is built as modelled, and said', async () => {
  // an open mesh: one triangle of the block's top face gone, far from the bore
  const tris = readSTL(BORE);
  let drop = -1;
  for (let t = 0; t < tris.length / 9 && drop < 0; t++) {
    const z = [2, 5, 8].map((k) => tris[t * 9 + k]);
    if (z.every((v) => Math.abs(v - 15) < 1e-4) && Math.abs(tris[t * 9]) > 10) drop = t;
  }
  assert(drop >= 0, 'a top-face triangle near the edge');
  const open = new Float32Array([...tris.subarray(0, drop * 9), ...tris.subarray(drop * 9 + 9)]);
  const { writeBinarySTL } = await import('../../../web/stl.js');
  const fs = new Map([['open.stl', new Uint8Array(await writeBinarySTL(Array.from({ length: open.length / 3 }, (_, i) => [open[i * 3], open[i * 3 + 1], open[i * 3 + 2]]), 'open').arrayBuffer())]]);
  const out = [], err = [];
  const code = await run(['open.stl', '-o', 'out.stl'], { read: async (p) => fs.get(p), write: async (p, b) => { fs.set(p, b); },
    out: (l) => out.push(l), err: (l) => err.push(l) });
  assert(code === 0, err.join('\n'));
  assert(err.join('\n').includes('counterbores left as modelled'), `warned: ${err}`);
  assert(!out.join('').includes('bridged in steps') && /\b1 wall\b/.test(out.join('')), `as modelled, Auto's fin holds the ring: ${out}`);
});

Deno.test('cli counterbores: --help lists the flag', async () => {
  const r = await cli(['--help']);
  assert(r.out.includes('--no-bridge-counterbores'), 'flag listed');
});
