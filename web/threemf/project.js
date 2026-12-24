/**
 * Browser-native Bambu Studio / OrcaSlicer / MakerWorld project 3MF helpers.
 *
 * Pure ES module (zero Node imports, zero DOM): reads print profile metadata
 * from `Metadata/project_settings.config` and exports a preserved project 3MF
 * that keeps thumbnails, AMS painting, plate configs, and printer/filament
 * settings intact while adding Support Fins geometry and disabling native
 * slicer supports.
 */

import { unzip, zipDeflate } from '../zip.js';
import { meshXML } from './write.js';

const PROJECT_SETTINGS = 'Metadata/project_settings.config';
const ROOT_MODEL = '3D/3dmodel.model';

const dec = new TextDecoder();
const enc = new TextEncoder();

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

function posNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function firstPosNum(v) {
  if (Array.isArray(v)) {
    for (const item of v) {
      const n = posNum(item);
      if (n !== null) return n;
    }
    return null;
  }
  return posNum(v);
}

/**
 * Inspect a 3MF package (raw bytes or an already-unzipped `Map<string, Uint8Array>`)
 * for Bambu Studio / OrcaSlicer project settings.
 * Returns `null` if the archive is not a Bambu/Orca project or its settings JSON
 * cannot be parsed.
 */
export async function readProjectInfo(bytes) {
  const parts = bytes instanceof Map
    ? bytes
    : await unzip(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes);
  const raw = parts.get(PROJECT_SETTINGS);
  if (!raw) return null;

  let cfg;
  try {
    const text = typeof raw === 'string' ? raw : dec.decode(raw);
    cfg = JSON.parse(text);
  } catch {
    return null;
  }
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return null;

  const nozzle = firstPosNum(cfg.nozzle_diameter);
  const layerHeight = firstPosNum(cfg.layer_height);
  const firstLayer = firstPosNum(cfg.initial_layer_print_height);
  const enableSupport = cfg.enable_support === '1' || cfg.enable_support === 1 || cfg.enable_support === true;
  const printerModel = (typeof cfg.printer_model === 'string' && cfg.printer_model)
    || (typeof cfg.printer_settings_id === 'string' && cfg.printer_settings_id)
    || null;
  const filamentTypes = Array.isArray(cfg.filament_type)
    ? cfg.filament_type.filter((s) => typeof s === 'string' && s)
    : [];

  return {
    nozzle,
    layerHeight,
    firstLayer,
    enableSupport,
    printerModel,
    filamentTypes,
    isBambuOrOrca: true,
  };
}

/**
 * Inject Support Fins geometry back into an original Bambu/Orca project 3MF,
 * preserving every other entry verbatim (thumbnails, AMS paint, plates,
 * model_settings.config, etc.) and optionally disabling native slicer supports.
 *
 * `finTris` are in Support Fins print space (`p_app = p_file - centre + offset`
 * when unrotated) and are transformed back into the original 3MF's world print
 * space (`p_file = p_app - offset + centre`).
 *
 * @returns Promise<Blob>  a .3mf package (`type: 'model/3mf'`)
 */
export async function exportPreservedProject(
  origBytes,
  {
    finTris = [],
    partName = 'part',
    offset = { x: 0, y: 0, z: 0 },
    centre = [0, 0, 0],
    disableNativeSupports = true,
  } = {},
) {
  const parts = await unzip(origBytes instanceof ArrayBuffer ? new Uint8Array(origBytes) : origBytes);
  if (!parts.has(PROJECT_SETTINGS)) {
    throw new Error(`Missing ${PROJECT_SETTINGS}: not a Bambu/Orca project 3MF.`);
  }
  if (!parts.has(ROOT_MODEL)) {
    throw new Error(`Missing ${ROOT_MODEL}: invalid 3MF archive.`);
  }

  let cfg;
  try {
    cfg = JSON.parse(dec.decode(parts.get(PROJECT_SETTINGS)));
  } catch (err) {
    throw new Error(`Invalid JSON in ${PROJECT_SETTINGS}: ${err.message}`);
  }
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    throw new Error(`Invalid project settings object in ${PROJECT_SETTINGS}.`);
  }
  if (disableNativeSupports) {
    cfg.enable_support = '0';
  }
  parts.set(PROJECT_SETTINGS, enc.encode(JSON.stringify(cfg, null, 4)));

  const ox = offset?.x ?? 0;
  const oy = offset?.y ?? 0;
  const oz = offset?.z ?? 0;
  const cx = centre?.[0] ?? 0;
  const cy = centre?.[1] ?? 0;
  const cz = centre?.[2] ?? 0;

  const placedFinTris = (finTris ?? []).map((p) => [
    p[0] - ox + cx,
    p[1] - oy + cy,
    p[2] - oz + cz,
  ]);

  if (placedFinTris.length > 0) {
    let modelXml = dec.decode(parts.get(ROOT_MODEL));
    let maxId = 0;
    for (const m of modelXml.matchAll(/<(?:object|basematerials)\b[^>]*\bid="(\d+)"/g)) {
      const id = Number(m[1]);
      if (Number.isSafeInteger(id) && id > maxId) maxId = id;
    }
    const newId = maxId + 1;
    const objXml = `<object id="${newId}" type="model" name="${esc(partName)} supports">${meshXML(placedFinTris)}</object>`;
    const itemXml = `<item objectid="${newId}" printable="1"/>`;

    const resClose = modelXml.lastIndexOf('</resources>');
    if (resClose < 0) {
      throw new Error(`Invalid ${ROOT_MODEL}: missing </resources>.`);
    }
    modelXml = modelXml.slice(0, resClose) + objXml + modelXml.slice(resClose);

    const buildClose = modelXml.lastIndexOf('</build>');
    if (buildClose >= 0) {
      modelXml = modelXml.slice(0, buildClose) + itemXml + modelXml.slice(buildClose);
    } else {
      const selfBuild = modelXml.match(/<build\s*\/>/);
      if (!selfBuild) {
        throw new Error(`Invalid ${ROOT_MODEL}: missing </build>.`);
      }
      const idx = selfBuild.index;
      modelXml = modelXml.slice(0, idx) + `<build>${itemXml}</build>` + modelXml.slice(idx + selfBuild[0].length);
    }

    parts.set(ROOT_MODEL, enc.encode(modelXml));
  }

  const entries = [];
  for (const [name, data] of parts.entries()) entries.push({ name, data });
  const zipBlob = await zipDeflate(entries);
  return new Blob([zipBlob], { type: 'model/3mf' });
}
