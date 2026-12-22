/**
 * The Bambu Lab A1 presets OrcaSlicer ships, flattened into three JSON files its CLI
 * can load. The app (2.5.x) packs its own copies into BBL.opc and its CLI ignores
 * `inherits` / `include`, so the source JSON is fetched from the matching release tag
 * on GitHub (public files, cached under --cache) and the chain merged here.
 */
export const ORCA_TAG = 'v2.5.2';
const BASE = `https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/${ORCA_TAG}/resources/profiles`;
export const PRESETS = {
  machine: 'Bambu Lab A1 0.4 nozzle',
  process: '0.20mm Standard @BBL A1',
  filament: 'Generic PLA @BBL A1',
};

export async function loadProfiles(cacheDir) {
  const dir = `${cacheDir}/profiles-${ORCA_TAG}`;
  await Deno.mkdir(dir, { recursive: true });
  const get = async (rel) => {
    const file = `${dir}/${rel.replaceAll('/', '__')}`;
    try { return JSON.parse(await Deno.readTextFile(file)); } catch (e) { if (!(e instanceof Deno.errors.NotFound)) throw e; }
    const url = `${BASE}/${rel.split('/').map(encodeURIComponent).join('/')}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`profile ${rel}: HTTP ${res.status}`);
    const text = await res.text();
    await Deno.writeTextFile(file, text);
    return JSON.parse(text);
  };
  const vendors = [];
  for (const vendor of ['BBL', 'OrcaFilamentLibrary']) {
    const index = await get(`${vendor}.json`);
    const names = new Map();
    for (const [key, list] of Object.entries(index)) {
      if (key.endsWith('_list')) for (const e of list) names.set(e.name, `${vendor}/${e.sub_path}`);
    }
    vendors.push(names);
  }
  const flat = async (name, depth = 0) => {
    const rel = vendors.map((v) => v.get(name)).find(Boolean);
    if (!rel || depth > 12) throw new Error(`profile not found: ${name}`);
    const own = await get(rel);
    let out = own.inherits ? await flat(own.inherits, depth + 1) : {};
    for (const inc of own.include ?? []) out = { ...out, ...await flat(inc, depth + 1) };
    return { ...out, ...own };
  };
  const out = {};
  for (const [kind, name] of Object.entries(PRESETS)) {
    const p = await flat(name);
    delete p.inherits;
    delete p.include;
    out[kind] = { ...p, name, from: 'system' };
  }
  return out;
}
