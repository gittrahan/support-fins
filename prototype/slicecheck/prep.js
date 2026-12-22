/**
 * The steps between an engine's triangles and the slicer, and back: the pose, the
 * plate shift, the 3MF, and which of the part object's extrusion is really a fin.
 * No slicer and no engine here, so the tests reach them.
 */
import { insideAt, roleOf } from './measure.js';

/** A soup posed as probe.js poses it: `up`, `X<deg>` or `Y<deg>`. */
export function pose(pos, name) {
  if (!/^(up|[XY]-?\d+(\.\d+)?)$/.test(name)) throw new Error(`pose ${name}: up, X<deg> or Y<deg>`);
  const out = Float64Array.from(pos);
  if (name === 'up') return out;
  const r = +name.slice(1) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  for (let i = 0; i < out.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (name[0] === 'X') { out[i + 1] = c * y - s * z; out[i + 2] = s * y + c * z; }
    else { out[i] = c * x + s * z; out[i + 2] = -s * x + c * z; }
  }
  return out;
}

export const triples = (flat, add) => {
  const out = new Array(flat.length / 3);
  for (let i = 0, j = 0; i < flat.length; i += 3, j++) out[j] = [flat[i] + add[0], flat[i + 1] + add[1], flat[i + 2] + add[2]];
  return out;
};

/**
 * writeThreeMF's bytes, the plate shift on the part, and the model XML that names its
 * geometry. `locked` is the CLI's and plugins' one-object form instead of the site's
 * two objects. `web` = { writeThreeMF, unzip, SEPARATE_CENTRE } of the engine's checkout.
 * @returns {{ bytes, xml, shift: [x, y] }}  plate = part coordinates + shift
 */
export async function model(part, fins, web, locked = false) {
  // only the two-object form with supports shifts its build items onto the plate:
  // give the other forms the same shift
  let by = [0, 0];
  if (locked || !fins.length) {
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (const list of [part, fins]) for (const p of list) for (let k = 0; k < 2; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    by = lo.map((v, k) => Math.max(web.SEPARATE_CENTRE - (v + hi[k]) / 2, 5 - v));
    const move = (p) => [p[0] + by[0], p[1] + by[1], p[2]];
    part = part.map(move);
    fins = fins.map(move);
  }
  const bytes = new Uint8Array(await (await web.writeThreeMF(part, fins, 'part', { separate: !locked })).arrayBuffer());
  const xml = new TextDecoder().decode((await web.unzip(bytes)).get('3D/3dmodel.model'));
  const t = xml.match(/<item [^>]*transform="([^"]+)"/)?.[1].split(' ').map(Number);
  return { bytes, xml, shift: t ? [t[9], t[10]] : by };
}

/**
 * Walls inside the part's object (folded in for GitHub #476, or the one-object form)
 * carry the part's label: cut every part line where it goes into or out of them, and
 * mark the pieces inside (`inFins`, which roleOf reads). Sample by sample, so a long
 * perimeter that passes through a tine stays part on both sides of it.
 * @param fins   [x,y,z] triangle points in part coordinates; shift as model() gives it
 */
export function splitByFins(layers, fins, shift, step = 0.25) {
  if (!fins.length) return layers;
  return layers.map((layer) => {
    const inside = insideAt(fins, layer.z - (layer.h || 0.2) / 2);
    const segs = [];
    const beads = new Map();     // per bead: how many times it has crossed
    for (const s of layer.segs) {
      if (roleOf(s) !== 0) { segs.push(s); continue; }
      const n = Math.max(1, Math.ceil(Math.hypot(s.x1 - s.x0, s.y1 - s.y0) / step));
      const at = (t) => [s.x0 + (s.x1 - s.x0) * t, s.y0 + (s.y1 - s.y0) * t];
      const flags = Array.from({ length: n }, (_, i) => {
        const [x, y] = at((i + 0.5) / n);
        return inside(x - shift[0], y - shift[1]);
      });
      for (let i = 0; i < n;) {
        let j = i;
        while (j < n && flags[j] === flags[i]) j++;
        const bead = beads.get(s.path) ?? { n: 0, in: flags[i] };
        if (bead.in !== flags[i]) { bead.n++; bead.in = flags[i]; }
        beads.set(s.path, bead);
        const [x0, y0] = at(i / n), [x1, y1] = at(j / n);
        segs.push({ ...s, x0, y0, x1, y1, e: (s.e ?? 0) * (j - i) / n, path: `${s.path}/${bead.n}`, inFins: flags[i] });
        i = j;
      }
    }
    return { ...layer, segs };
  });
}
