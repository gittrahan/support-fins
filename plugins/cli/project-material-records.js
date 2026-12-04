/** Validate completed project material records, both fresh and resumed. */
export function validateProjectMaterialParts(parts, slots, nonempty, matching = null) {
  if (!Array.isArray(parts) || (nonempty && !parts.length) || (!nonempty && parts.length)) throw new Error('incomplete support material checkpoint');
  if (matching && (matching.version !== 1 || !Number.isSafeInteger(matching.fallback) || matching.fallback < 1
    || !Array.isArray(matching.diagnostics) || matching.diagnostics.some((d) => !['tine', 'interface'].includes(d.role)
      || d.code !== 'unresolved-contact-material' || !Number.isFinite(d.volume) || d.volume <= 0))) throw new Error('invalid matched contact checkpoint');
  if (slots && !!slots.match !== !!matching) throw new Error('incomplete matched contact checkpoint');
  if (slots?.match && slots.fallback !== matching.fallback) throw new Error('changed contact fallback');
  const seen = new Set();
  for (const part of parts) {
    const key = matching ? `${part?.role}:${part?.filament}` : part?.role;
    if (!part || !['body', 'tine', 'interface'].includes(part.role) || seen.has(key)
      || !Number.isSafeInteger(part.filament) || part.filament < 1
      || slots && (slots.match ? part.filament > slots.count || part.role === 'body' && part.filament !== slots.body : slots[part.role] !== part.filament)
      || !(part.triangles instanceof Float32Array || part.triangles instanceof Float64Array)
      || !part.triangles.length || part.triangles.length % 9 || !part.triangles.every(Number.isFinite)) {
      throw new Error('invalid support material part');
    }
    const ids = part.vertexIds;
    if (ids !== undefined || part.triangles instanceof Float64Array) {
      if (!(ids instanceof Uint32Array) || ids.length !== part.triangles.length / 3) {
        throw new Error('invalid support material vertex identities');
      }
      const positions = new Map();
      for (let i = 0; i < ids.length; i++) {
        const point = part.triangles.subarray(i * 3, i * 3 + 3), previous = positions.get(ids[i]);
        if (previous && point.some((v, k) => v !== previous[k])) throw new Error('inconsistent support material vertex identity');
        if (!previous) positions.set(ids[i], point);
        if (i % 3 === 0 && (ids[i] === ids[i + 1] || ids[i] === ids[i + 2] || ids[i + 1] === ids[i + 2])) {
          throw new Error('invalid support material face identities');
        }
      }
    }
    seen.add(key);
  }
}
