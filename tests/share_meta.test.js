// The tags a search result or a pasted link is built from (web/index.html head),
// and the share image they point at (web/share.png).
import { assert, assertEquals } from 'jsr:@std/assert@1';

const read = (name) => Deno.readFile(new URL(`../web/${name}`, import.meta.url));
const html = new TextDecoder().decode(await read('index.html'));
const meta = (key) => html.match(new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)">`))?.[1];

Deno.test('index.html has a title, description, canonical URL and share tags', () => {
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
  const description = meta('description');
  assert(title, 'no title');
  assert(description && description.length < 155, `description: ${description?.length} characters`);
  assert(html.includes('<link rel="canonical" href="https://printfins.com/">'), 'no canonical URL');
  assertEquals(meta('og:url'), 'https://printfins.com/');
  assertEquals(meta('twitter:card'), 'summary_large_image');
  for (const net of ['og', 'twitter']) {
    assertEquals(meta(`${net}:title`), title);
    assertEquals(meta(`${net}:description`), description);
    assertEquals(meta(`${net}:image`), 'https://printfins.com/share.png');
    assert(meta(`${net}:image:alt`), `no ${net}:image:alt`);
  }
});

Deno.test('share.png is the size the tags declare and under 300 KB', async () => {
  const png = await read('share.png');
  const header = new DataView(png.buffer, png.byteOffset);
  assertEquals(header.getUint32(0), 0x89504e47, 'not a PNG');
  assertEquals(header.getUint32(16), Number(meta('og:image:width')));
  assertEquals(header.getUint32(20), Number(meta('og:image:height')));
  assert(png.length < 300 * 1024, `${png.length} bytes`);
});
