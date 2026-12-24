/** Validate completed project material records, both fresh and resumed. */
export function validateProjectMaterialParts(parts, slots, nonempty) {
  if (!Array.isArray(parts) || (nonempty && !parts.length) || (!nonempty && parts.length)) throw new Error('incomplete support material checkpoint');
  const seen = new Set();
  for (const part of parts) {
    if (!part || !['body', 'tine', 'interface'].includes(part.role) || seen.has(part.role)
      || !Number.isSafeInteger(part.filament) || part.filament < 1
      || slots && slots[part.role] !== part.filament || !(part.triangles instanceof Float64Array)
      || !part.triangles.length || part.triangles.length % 9 || !part.triangles.every(Number.isFinite)) {
      throw new Error('invalid support material part');
    }
    const ids = part.vertexIds;
    if (!(ids instanceof Uint32Array) || ids.length !== part.triangles.length / 3) {
      throw new Error('invalid support material vertex identities');
    }
    const first = new Map();
    for (let i = 0; i < ids.length; i++) {
      const j = first.get(ids[i]);
      if (j === undefined) first.set(ids[i], i);
      else for (let k = 0; k < 3; k++) {
        if (part.triangles[3 * i + k] !== part.triangles[3 * j + k]) throw new Error('inconsistent support material vertex identity');
      }
      if (i % 3 === 0 && (ids[i] === ids[i + 1] || ids[i] === ids[i + 2] || ids[i + 1] === ids[i + 2])) {
        throw new Error('invalid support material face identities');
      }
    }
    seen.add(part.role);
  }
}
