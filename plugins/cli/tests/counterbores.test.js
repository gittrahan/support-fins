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
  assert(off.code === 0 && !off.out.includes('counterbore') && /1 overhang is too shallow/.test(off.out), off.out);
  assert(readSTL(off.fs.get('out.stl')).length / 9 === modelled, 'as modelled');
  const only = await cli(['cb.stl', '-o', 'fins.stl', '--fins-only', '--mode', 'full']);
  assert(only.code === 0 && !only.out.includes('counterbore'), only.out);
  assert(readSTL(only.fs.get('fins.stl')).length > 0, 'Full fins the ring: the part is yours to keep as is');
});

Deno.test('cli counterbores: --help lists the flag', async () => {
  const r = await cli(['--help']);
  assert(r.out.includes('--no-bridge-counterbores'), 'flag listed');
});
