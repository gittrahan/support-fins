// The sweep gate's speed rule (prototype/sweep/compare.js): a case more than 2x the
// base's time and over 1 s blocks; re-timed runs (vs-base.sh) are judged on the best.
import { assert } from './_util.js';

const COMPARE = new URL('../prototype/sweep/compare.js', import.meta.url).pathname;
const row = (ms, extra = {}) => ({ ms, walls: 1, squat: 0, braces: 0, wallLen: 10, lowTop: 1, tines: 4, lowTine: 0.2,
  unserved: 0, tris: 12, grams: 1, cov: 90, hash: 1, ...extra });

async function compare(base, head, ...args) {
  const dir = await Deno.makeTempDir();
  const write = (name, obj) => { const p = `${dir}/${name}`; Deno.writeTextFileSync(p, JSON.stringify(obj)); return p; };
  const [b, h] = [write('b.json', base), write('h.json', head)];
  const out = await new Deno.Command(Deno.execPath(), { args: ['run', '-A', COMPARE, b, h, '--slow', `${dir}/slow.json`, ...args],
    stdout: 'piped', stderr: 'piped' }).output();
  const text = new TextDecoder().decode(out.stdout);
  const slow = JSON.parse(Deno.readTextFileSync(`${dir}/slow.json`));
  await Deno.remove(dir, { recursive: true });
  return { code: out.code, text, slow };
}

Deno.test('sweep speed: over 2x the base and over 1 s blocks, even when the output is identical', async () => {
  const r = await compare({ a: row(400), b: row(300), c: row(1000) }, { a: row(1200), b: row(900), c: row(1900) });
  assert(r.code === 1, r.text);
  assert(JSON.stringify(r.slow) === '["a"]', `only a: 2x and over 1 s (${r.slow})`);
  assert(/case got SLOWER[^\n]*: 1\n\s+a\s+400 -> 1200 ms/.test(r.text), r.text);
});

Deno.test('sweep speed: under 2x, or under 1 s, passes', async () => {
  const r = await compare({ b: row(300), c: row(1000) }, { b: row(900), c: row(1900) });
  assert(r.code === 0 && r.slow.length === 0, r.text);
});

Deno.test('sweep speed: re-timed runs judge each side on its best run', async () => {
  const dir = await Deno.makeTempDir();
  const w = (n, o) => { const p = `${dir}/${n}`; Deno.writeTextFileSync(p, JSON.stringify(o)); return p; };
  const b2 = w('b2.json', { a: row(450) }), b3 = w('b3.json', { a: row(420) });
  const h2 = w('h2.json', { a: row(700) }), h3 = w('h3.json', { a: row(1500) });
  const cleared = await compare({ a: row(400) }, { a: row(1200) }, '--retimed', `${b2},${b3}`, `${h2},${h3}`);
  assert(cleared.code === 0 && cleared.slow.length === 0, `a load spike, not a slowdown: ${cleared.text}`);
  const h4 = w('h4.json', { a: row(1300) }), h5 = w('h5.json', { a: row(1250) });
  const held = await compare({ a: row(400) }, { a: row(1200) }, '--retimed', `${b2},${b3}`, `${h4},${h5}`);
  assert(held.code === 1 && /400 -> 1200 ms \(best of 3\)/.test(held.text), held.text);
  await Deno.remove(dir, { recursive: true });
});

Deno.test('sweep speed: a crash is not judged on time', async () => {
  const r = await compare({ a: row(400) }, { a: { error: 'boom' } });
  assert(r.slow.length === 0 && /NEW CRASH: 1/.test(r.text), r.text);
});
