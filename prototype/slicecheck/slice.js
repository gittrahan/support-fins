/** One 3MF through OrcaSlicer's command line, cached by what went into it. */
export const ORCA = '/Applications/OrcaSlicer.app/Contents/MacOS/OrcaSlicer';
const DENSITY = 1.24, AREA = Math.PI * (1.75 / 2) ** 2;
export const grams = (mm) => mm * AREA * DENSITY / 1000;

export async function sha(...chunks) {
  const all = new Uint8Array(await new Blob(chunks).arrayBuffer());
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', all))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 20);
}

/** What the measurement needs from a preset, on top of the shipped one. */
export const PROCESS_ALWAYS = Object.freeze({
  enable_arc_fitting: '0', gcode_label_objects: '1', independent_support_layer_height: '0',
});
export const SUPPORT_KINDS = Object.freeze({
  none: { enable_support: '0' },
  tree: { enable_support: '1', support_type: 'tree(auto)', support_style: 'default' },
  normal: { enable_support: '1', support_type: 'normal(auto)', support_style: 'grid' },
  snug: { enable_support: '1', support_type: 'normal(auto)', support_style: 'snug' },
});
/** A solid part, so an inner line never reads as "over air" for crossing a gap in
 *  15% infill. Only the measuring slice; print time comes from the shipped infill. */
export const SOLID = Object.freeze({ sparse_infill_density: '100%', sparse_infill_pattern: 'zig-zag' });

/**
 * @param model   { bytes: Uint8Array of the 3MF, id: string that names its geometry }
 * @returns {{ gcode: string, cached: boolean, conflict: boolean }}; throws with the exit
 *   code if refused. `conflict`: the CLI stopped on a G-code path conflict between two
 *   objects (exit 155), which --no-check skips; the G-code is the same print.
 */
export async function slice(model, profiles, process, cacheDir, { orca = ORCA } = {}) {
  try { return { ...await sliceOnce(model, profiles, process, cacheDir, orca, []), conflict: false }; }
  catch (e) {
    if (e.code !== CONFLICT) throw e;
    return { ...await sliceOnce(model, profiles, process, cacheDir, orca, ['--no-check']), conflict: true };
  }
}

const versions = new Map();
/** The slicer's own name and version ("OrcaSlicer-2.5.2"), part of every cache id. */
export async function version(orca = ORCA) {
  if (!versions.has(orca)) {
    const r = await new Deno.Command(orca, { args: ['--help'], stdout: 'piped', stderr: 'piped' }).output();
    const name = new TextDecoder().decode(r.stdout).match(/^\S*Slicer-[\w.-]+/m)?.[0];
    if (!name) throw new Error(`no version from ${orca} --help`);
    versions.set(orca, name);
  }
  return versions.get(orca);
}

/** OrcaSlicer's CLI_GCODE_PATH_CONFLICTS (-101) as an exit status. */
const CONFLICT = 155;

async function sliceOnce(model, profiles, process, cacheDir, orca, flags) {
  const settings = { ...profiles.process, ...PROCESS_ALWAYS, ...process };
  const texts = [profiles.machine, settings, profiles.filament].map((p) => JSON.stringify(p));
  const id = await sha(await version(orca), model.id, ...texts, ...flags);
  const out = `${cacheDir}/g/${id}.gcode`;
  try { return { gcode: await Deno.readTextFile(out), cached: true }; }
  catch (e) { if (!(e instanceof Deno.errors.NotFound)) throw e; }
  const dir = await Deno.makeTempDir({ prefix: 'slicecheck-' });
  try {
    const names = ['machine', 'process', 'filament'];
    for (let i = 0; i < 3; i++) await Deno.writeTextFile(`${dir}/${names[i]}.json`, texts[i]);
    await Deno.writeFile(`${dir}/model.3mf`, model.bytes);
    const child = new Deno.Command(orca, {
      // --arrange 0: otherwise the CLI moves the part and its supports apart
      args: [...flags, '--arrange', '0', '--slice', '0', '--debug', '3', '--outputdir', `${dir}/out`,
        '--load-settings', `${dir}/machine.json;${dir}/process.json`,
        '--load-filaments', `${dir}/filament.json`, `${dir}/model.3mf`],
      cwd: dir, stdout: 'piped', stderr: 'piped',
    });
    const r = await child.output();
    let gcode;
    try { gcode = await Deno.readTextFile(`${dir}/out/plate_1.gcode`); }
    catch {
      const log = new TextDecoder().decode(r.stdout) + new TextDecoder().decode(r.stderr);
      // --debug 3 names the reason on its own line ("found slicing warnings: Object ...")
      const lines = log.split('\n');
      const named = lines.filter((l) => /slicing warnings|empty|can't|cannot|outside|conflict/i.test(l));
      let why = (named.length ? named : lines.filter((l) => /error/i.test(l))).slice(-2)
        .map((l) => l.replace(/^.*?\] */, '').replaceAll(dir, '')).join(' | ');
      if (r.code === CONFLICT) why = 'G-code path conflict between objects';
      throw Object.assign(new Error(`OrcaSlicer refused it (exit ${r.code}): ${why.slice(0, 300)}`), { code: r.code });
    }
    await Deno.mkdir(`${cacheDir}/g`, { recursive: true });
    await Deno.writeTextFile(out, gcode);
    return { gcode, cached: false };
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}
