/**
 * What a slicer project says it prints at: nozzle, layer height, first layer. Pure.
 *
 * Bambu Studio / OrcaSlicer keep the profile as JSON, PrusaSlicer 2 as `; key = value`
 * lines. Only a value that holds for the whole project is returned: a tool changer with
 * two nozzle sizes, or an object with its own or variable layer heights, gives null for
 * that one rather than a number that is wrong for some of the plate.
 */
const BAMBU = 'Metadata/project_settings.config', PRUSA = 'Metadata/Slic3r_PE.config';
const OBJECTS = ['Metadata/model_settings.config', 'Metadata/Slic3r_PE_model.config'];
const VARIABLE = /layer_heights_profile|layer_config_ranges/i;

/** The one positive number `v` holds ("0.4", ["0.4", "0.4"], "0.4,0.4"), else null. */
function one(v) {
  const list = (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim());
  const n = list[0] === '' ? NaN : Number(list[0]);   // "50%" is no number of mm
  return Number.isFinite(n) && n > 0 && list.every((x) => Number(x) === n) ? n : null;
}

function profile(text) {
  const json = text(BAMBU);
  if (json) {
    let s;
    try { s = JSON.parse(json); } catch { return null; }
    if (!s || typeof s !== 'object') return null;
    return { nozzle: s.nozzle_diameter, layer: s.layer_height, first: s.initial_layer_print_height };
  }
  const ini = text(PRUSA);
  if (!ini) return null;
  const get = (key) => ini.match(new RegExp(`^\\s*;?\\s*${key}\\s*=\\s*(.*?)\\s*$`, 'm'))?.[1];
  return { nozzle: get('nozzle_diameter'), layer: get('layer_height'), first: get('first_layer_height') };
}

/** Every layer height an object or a part of one sets for itself. */
function ownHeights(text) {
  const out = [];
  for (const name of OBJECTS) {
    for (const [tag] of (text(name) ?? '').matchAll(/<metadata\b[^>]*>/g)) {
      if (/\bkey="layer_height"/.test(tag)) out.push(Number(tag.match(/\bvalue="([^"]*)"/)?.[1]));
    }
  }
  return out;
}

/**
 * @param parts Map of package member name -> bytes (zip.js unzip)
 * @returns { nozzle, layerHeight, firstLayer } in mm, each null when unknown, or null
 *          when the file carries no print profile
 */
export function readPrintSettings(parts) {
  const text = (name) => (parts.has(name) ? new TextDecoder().decode(parts.get(name)) : null);
  const p = profile(text);
  if (!p) return null;
  let layerHeight = one(p.layer);
  if (ownHeights(text).some((h) => h !== layerHeight) || [...parts].some(([n, d]) => VARIABLE.test(n) && d.length)) layerHeight = null;
  const out = { nozzle: one(p.nozzle), layerHeight, firstLayer: one(p.first) };
  return Object.values(out).some((v) => v !== null) ? out : null;
}
