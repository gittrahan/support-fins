/** Append-only integration for eligible Auto builds. The caller
 * captures its one original build, keeping its exact arrays alive until this
 * function returns. Construction and proofs never become worker/export data.
 */
import { PROP } from '../../prop/config.js';
import { FIN } from '../config.js';
import { keepTines } from '../heldtines.js';
import { constructRoofProposals } from './construction.js';
import { createRoofContactValidator } from './validation.js';
import { createRoofBenefit } from './benefit.js';
import { roofRemovalClosure } from './dependencies.js';

export function roofContactsEnabled(opts, built = null) {
  return ['auto', 'stabilize'].includes(opts.mode) && opts.traced !== false &&
    !opts.turning && PROP.tineDir !== 'vertical' && PROP.gap > 0 && PROP.footGap > 0 &&
    !(built?.seating?.kind === 'point' && !built.pad);
}

// Explicit public data selection. In particular, do not spread a proposal's
// constructor, captured source, certificates, callbacks or private material proof.
function publicProp(proposal, start, length) {
  const prop = { line: proposal.line, triRanges: [[start, start + length]] };
  for (const key of ['height', 'span', 'tines', 'seatingSkipped', 'anchorsSkipped',
    'partAttached', 'squat', 'traced', 'inBore']) {
    if (proposal[key] !== undefined) prop[key] = proposal[key];
  }
  if (proposal.dependsOn) prop.dependsOn = [...proposal.dependsOn];
  return prop;
}

function publicFin(prop, id) {
  return {
    seatingSkipped: prop.seatingSkipped ?? 0, anchorsSkipped: prop.anchorsSkipped ?? 0,
    height: prop.height, length: prop.span, tines: prop.tines ?? 0,
    rows: 0, stilt: 0, lean: 0, bearing: 0, site: null, id, kind: 'prop',
    triRanges: prop.triRanges, line: prop.line, span: prop.span,
    traced: prop.traced, braces: [],
    ...(prop.dependsOn ? { dependsOn: prop.dependsOn } : {}),
  };
}

function volume(vertices) {
  let sum = 0;
  for (let i = 0; i < vertices.length; i += 3) {
    const [a, b, c] = vertices.slice(i, i + 3);
    sum += a[0] * (b[1] * c[2] - b[2] * c[1]) +
      a[1] * (b[2] * c[0] - b[0] * c[2]) +
      a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return Math.abs(sum) / 6;
}

export function appendRoofContacts(topo, result, rot, opts, built, capture) {
  if (!roofContactsEnabled(opts, built)) return built;
  // No automatic overhang regions means no roof proposals. Avoid building a
  // second source index on a high-resolution part with no overhangs.
  if (result.regions?.length === 0) return built;
  // The original Auto engine clamps coverage. Feed that same effective value
  // to the stricter internal scorer without changing the caller's options.
  const coverage = Math.max(0, Math.min(1, opts.coverage ?? FIN.coverDefault));
  if (!Number.isFinite(coverage)) return built;
  const effective = { ...opts, mode: 'auto', coverage };
  const proposals = constructRoofProposals(topo, result, rot,
    effective, { built, capture });
  if (!proposals.eligible || !proposals.props.length) return built;
  const validator = createRoofContactValidator(proposals.context, capture);
  if (!validator.valid) return built;
  const descriptors = proposals.props.map(p => ({
    ...p, sourceFaces: p.construction.sourceFaces, sheet: p.construction.sheet,
  }));
  const benefit = createRoofBenefit({ source: proposals.context.source,
    proposals: descriptors, topo, result, rot, built, options: effective,
    config: proposals.context.config });
  const added = [], props = [], fins = [], captures = [];
  let id = built.fins.reduce((next, f) => Math.max(next, f.id + 1), 0);
  let tines = 0;
  for (let i = 0; i < proposals.props.length; i++) {
    const proposal = proposals.props[i];
    if (!validator.validate(proposals.candidates[i], built).valid) continue;
    const vertices = proposal.triRanges.flatMap(([lo, hi]) => proposals.triangles.slice(lo, hi));
    const ticket = benefit.propose(descriptors[i], vertices);
    if (!ticket.accepted) continue;
    const prop = publicProp(proposal, built.triangles.length + added.length, vertices.length);
    props.push(prop); fins.push(publicFin(prop, id++));
    // Keep tag-bearing vertex arrays, not XYZ-only copies. Stage privately so an
    // exception cannot partially append geometry or leak a candidate's tines.
    for (const vertex of vertices) added.push(vertex);
    for (const tine of proposal.captures ?? []) captures.push(tine);
    tines += proposal.tines ?? 0;
    benefit.commit(ticket);
  }
  if (!fins.length) return built;
  const allFins = [...built.fins, ...fins];
  roofRemovalClosure(allFins, new Set()); // every cap must name a retained real root
  const triangles = [...built.triangles, ...added], measurement = benefit.measure().bare;
  const withTines = opts.tines ?? true;
  const output = {
    ...built, triangles, props: [...built.props, ...props], fins: allFins,
    tines: (built.tines ?? 0) + tines,
    braceCount: (built.braceCount ?? 0) + (withTines ? fins.length : 0),
    propCount: (built.propCount ?? 0) + (withTines ? 0 : fins.length),
    volume: volume(triangles),
    bareMeasured: { area: measurement.area, total: measurement.total, tops: measurement.tops },
  };
  // Preserve the original conservative unserved-region count. A new contact or
  // lower sampled bare area alone does not establish complete coverage.
  return keepTines({ value: output, tines: captures });
}
