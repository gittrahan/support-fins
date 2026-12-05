/** Internal construction seam. Receives the engine's resolved PROP
 * configuration; never installs settings, changes an ordinary result, or accepts
 * a candidate. The returned records are construction inputs/outputs, not a
 * clearance or closed-solid certificate. No diagnostics are read here.
 */
import { PROP } from '../../prop/config.js';
import {roofBoundarySnapshot} from './boundary.js';
import { surfaceZsAt } from '../../prop/surface.js';
import { constructTracedRoofProposals } from '../traced.js';
import { seatedPartTris } from '../seating.js';
import { heldCapture } from '../heldtines.js';
import { createRoofSource, normalZ, xyzTriangle } from './source.js';
import { planeZ, proveTriangle, ROOF_EPS as E } from './envelope.js';
import { BottomCorrectionError, finiteBottomEnvelope, prepareBottomCorrection } from './finite-bottom.js';
import { rimIntervals } from './rim.js';
import {roofMaterialCandidateMatches,captureOrdinaryRoofEmission} from './material-emission.js';
import {rimPlateBody} from './rim-body.js';
import {finiteRimEndpoints} from './rim-endpoints.js';
import {classifyRoofSourcePairs,createRoofContactValidator} from './validation.js';
import {shortRoofRoutes,createSupportCapBuilder,supportCapRecord} from './support-caps.js';
import {drawnLine} from '../../draw.js';
import {floorLine} from '../../prop/mold.js';
import {PART_BAND} from '../../prop/attached.js';

// Only the completed constructor can issue contact ownership. Weak keys are
// opaque handles, NOT a cache of proofs on mutable input. Every use rechecks
// both the construction observations and every final XYZ coordinate.
const contactGenerations = new WeakMap(), generationContexts = new WeakMap();
function observation(value) {
  if (Array.isArray(value)) {
    const copy = value.map(observation);
    // Molded floors carry enumerable array properties (notably moldedGap).
    // They are proof inputs too, not JSON payload to silently discard.
    for (const key of Object.keys(value)) {
      const index = Number(key);
      // map already observed present indices (and preserved holes). Only the
      // canonical spelling of an in-range integer is an index: '00', '-1',
      // fractional keys and 2**32-1 are still enumerable proof metadata.
      if (Number.isInteger(index) && index >= 0 && index < value.length && String(index) === key) continue;
      if (typeof value[key] !== 'function') copy[key] = observation(value[key]);
    }
    return Object.freeze(copy);
  }
  if (value && typeof value === 'object') return Object.freeze(Object.fromEntries(
    Object.entries(value).filter(([,v]) => typeof v !== 'function').map(([k,v]) => [k,observation(v)])));
  return value;
}
function sameObservation(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = Object.keys(a).filter(k => typeof a[k] !== 'function');
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && sameObservation(a[k],b[k]));
}
function issueContacts(generation, built) {
  let context=generationContexts.get(generation);
  if(!context) {
    context=Object.freeze({source:generation.source,config:observation(generation.config)});
    generationContexts.set(generation,context);contactGenerations.set(context,new WeakMap());
  }
  const records=contactGenerations.get(context);
  const candidates = built.props.map(proposal => {
    const vertices = proposal.triRanges.flatMap(([a,b]) => built.triangles.slice(a,b));
    const triangles = Array.from({length:vertices.length/3}, (_,i) => vertices.slice(i*3,i*3+3));
    const candidate = Object.freeze({triangles, construction:proposal.construction});
    records.set(candidate, Object.freeze({
      triangles:roofBoundarySnapshot(triangles.map(t => xyzTriangle(t))),
      construction:observation(proposal.construction),
      floorOwners:observation(proposal.construction.floorOwners()),
      supportCap:supportCapRecord(proposal.construction),
      materials:proposal.construction.materials,
    }));
    return candidate;
  });
  contactGenerations.set(context, records);
  return {context, candidates};
}

/** Internal authentication, deliberately no caller-facing issuance function. */
export const isRoofConstructionContext = context => contactGenerations.has(context);
export function roofConstructionRecord(context, candidate) {
  const record = contactGenerations.get(context)?.get(candidate);
  if (!record) return {valid:false, reason:'unissued-construction'};
  const actual = candidate.triangles;
  if (!Array.isArray(actual) || actual.length !== record.triangles.length ||
      !record.triangles.every((t,i) => actual[i]?.length === 3 &&
        t.every((p,j) => p.every((v,k) => actual[i][j]?.[k] === v))))
    return {valid:false, reason:'changed-final-xyz'};
  if (record.materials && (candidate.construction.materials!==record.materials ||
      !roofMaterialCandidateMatches(record.materials,actual.flat())))
    return {valid:false,reason:'changed-final-material'};
  if (!sameObservation(candidate.construction, record.construction))
    return {valid:false, reason:'changed-construction'};
  return {valid:true, record};
}

export function createRoofConstruction(source, excludedSupportFaces = null) {
  const context = createRoofSource(source, excludedSupportFaces);
  let zmin = Infinity, zmax = -Infinity;
  for (const triangle of context.triangles) for (const point of triangle) {
    zmin = Math.min(zmin, point[2]);
    zmax = Math.max(zmax, point[2]);
  }
  // Same finite barycentric reading as the engine. The core index retains ALL
  // candidates in the column, not just the owner or nearest face.
  const readingsAt = (point) => {
    const [x, y] = point;
    if (!context.triangles.length) return [];
    const ids = context.query([[x,y,zmin],[x,y,zmax],[x,y,zmin]], E);
    return ids.flatMap(face => {
      return surfaceZsAt(context.flatFace(face), x, y).map(z => ({face, z}));
    });
  };
  const flat=context.flat;
  const generation = {
    source: context, sheets: [], rimPlans: [], capPlans: [], config: null,
    planCaps(spacing,rules) {this.spacing=spacing;this.capPlans=shortRoofRoutes(context,this.sheets,this.config,rules,spacing);},
    planRims(spacing) {
      for (const sheet of this.sheets) {
        if (!(sheet.ring || sheet.holed) || sheet.kind === 'tiny') continue;
        for (const plan of rimIntervals(context, sheet.faces, sheet.heading.u, spacing, this.config))
          this.rimPlans.push({ sheet: sheet.id, ...plan });
      }
    },
    wall(sheet) { return createWallConstruction(this, sheet, readingsAt); },
    rimEndpoints(plan,emit) {
      return finiteRimEndpoints(context,plan,this.config,(points,faces)=>{
        const line=points.map(p=>{
          const zs=faces.flatMap(f=>surfaceZsAt(context.flatFace(f),...p));
          return [...p,Math.min(...zs)];
        });
        if(line.some(p=>!Number.isFinite(p[2])))return {ok:false,reason:'rim station has no finite source seat'};
        const construction=this.wall({id:plan.sheet,faces}),floor=floorLine(line,flat);
        const r=rimPlateBody(line,floor,context,construction,0,faces);if(!r.ok)return r;
        const issued=issueContacts(this,{triangles:r.tris,props:[{construction,triRanges:[[0,r.tris.length]]}]});
        const proof=classifyRoofSourcePairs(issued.context,issued.candidates[0]);
        return proof.valid?{ok:true,top:r.top,footprint:construction.footprint}:{ok:false,reason:proof.reason,witness:proof.witness};
      },emit);
    },
    supportCaps(supports) {
      const builder=createSupportCapBuilder(context,supports.built,supports.capture,this.config,this.spacing);
      return {valid:builder.valid,reason:builder.reason,candidates:route=>builder.candidates(route),build:(route,choice)=>{
        const cap=builder.build(route,choice);if(!cap.ok)return cap;
        cap.q.triRanges=[[0,cap.verts.length]];
        const issued=issueContacts(this,{triangles:cap.verts,props:[cap.q]});
        return {...cap,context:issued.context,candidate:issued.candidates[0]};
      }};
    },
    rimBody(construction,A,B,M,faces) {
      const line=drawnLine(A,B,flat,PROP.stationStep,PART_BAND,true,M);
      if(!line||line.length<PROP.minStations)return {ok:false,reason:'rim plate construction needs a finite straight contact'};
      return rimPlateBody(line,floorLine(line,flat),context,construction,0,faces);
    },
  };
  return generation;
}

function createWallConstruction(generation, sheet, readingsAt) {
  const {source, config: cfg} = generation;
  const proof = (t, ids, gap, sign) => proveTriangle(t, source.triangles, ids, gap, sign);
  const strip = (u,v,a,b) => [[u[a],u[b],v[b]],[u[a],v[b],v[a]]];
  const wall = {
    sheet: sheet.id, sourceFaces: sheet.faces, config: cfg,
    flankFootprint: true, floors: [], mold: null, sweeps: [], seat: null,
    envelopeTop(line) {
      const seeds = line.flatMap(p => readingsAt(p).filter(q => source.contactEligible[q.face] && Math.abs(q.z-p[2]) <= E).map(q => q.face));
      const faces = source.patch(seeds, -1), width = Math.max(cfg.th,cfg.tip)/2;
      const edges = line.map((p,i) => {
        const a=line[Math.max(0,i-1)],b=line[Math.min(line.length-1,i+1)],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
        return [-1,1].map(s=>[p[0]+s*width*dy/len,p[1]-s*width*dx/len,p[2]-cfg.gap]);
      });
      const drops=line.map(()=>0), initial=[];
      for(let i=0;i+1<line.length;i++) for(const t of strip(edges[i],edges[i+1],0,1)) {
        const p=proof(t,faces,cfg.gap,-1); initial.push({segment:i,...p});
        // Match the frozen ordinary constructor: bound every owned patch plane
        // over this strip. This is construction only, NOT a clearance exemption.
        // The final finite interfaces and all neighboring surfaces still require
        // independent validation; uncovered footprints must remain refused.
        let d=0;
        for (const face of faces) {
          const bounds=t.map(q=>planeZ(source.triangles[face],q)-q[2]);
          if (bounds.every(Number.isFinite)) d=Math.max(d,cfg.gap-Math.min(...bounds));
        }
        drops[i]=Math.max(drops[i],d); drops[i+1]=Math.max(drops[i+1],d);
      }
      const top=line.map((p,i)=>[p[0],p[1],p[2]-drops[i],...p.slice(3)]);
      this.roof={originalTop:line,top,sourceFaces:faces,drops,initial};
      return top;
    },
    floorOwners() {
      const mold=this.mold, native=mold?.reading, carry=mold?.floorCarry;
      if(!native || !carry) return [];
      const stationQueries=Array.from({length:native.top.length},()=>[]);
      // Readings supplied to sideFloors, including ties, before station carry.
      const queries=Array.from({length:native.top.length},()=>[]);
      native.queries.forEach((q,queryIndex)=>queries[q.station].push({q,queryIndex}));
      for(let i=0;i<native.top.length;i++) {
        const offsets=new Map();
        for(const {queryIndex,q} of queries[i]) {
          const highest=Math.max(0,...q.readings.filter(z=>z<q.ceiling));
          if(!offsets.has(q.across)) offsets.set(q.across,[]);
          offsets.get(q.across).push({queryIndex,q,highest});
        }
        for(const samples of offsets.values()) {
          const high=Math.max(...samples.map(s=>s.highest));
          for(const {queryIndex,q,highest} of samples) if(highest>0 && highest===high)
            for(const hit of readingsAt(q.point)) if(hit.z===highest && normalZ(source.triangles[hit.face])>.7)
              stationQueries[i].push({sourceStation:i,queryIndex,across:q.across,along:q.along,point:[...q.point,highest],face:hit.face});
        }
      }
      const roots=[];
      for(let station=0;station<carry.sampled.length;station++) for(const side of [3,4])
        for(const sourceStation of carry.contributors[station][side]) for(const q of stationQueries[sourceStation])
          roots.push({...q,station,side,rawSide:carry.sampled[sourceStation][side],carriedSide:mold.floor[station][side]});
      return roots;
    },
    captureEmission(emit,out,from,record,crest,kinds) {
      const materials=captureOrdinaryRoofEmission(emit,out,from,record,crest,kinds,cfg);
      if(materials) {this.materials=materials;record.crest=crest.map(r=>r?.map(p=>p.slice(0,3))??null);}
    },
    prepareSweep(top,floor,rings,stations,minH,anchors) {
      const roots=this.floorOwners(), faces=source.patch(roots.map(q=>q.face),1);
      const record={top,floor,roots,sourceFaces:faces,rings}; this.sweeps.push(record);
      const correction=prepareBottomCorrection(
        ()=>finiteBottomEnvelope(rings,faces.map(f=>source.triangles[f]),{gap:cfg.footGap}),
        envelope=>{
          // Known geometry refusal is explicit; unexpected errors must escape.
          try { if(anchors().length) throw new BottomCorrectionError('active anchor/contact topology'); }
          catch(e) { if(e.name==='AnchorContactError') throw new BottomCorrectionError(e.message); throw e; }
          for(let i=0;i<rings.length;i++) if(stations[i].top-Math.max(envelope.rings[i][0][2],envelope.rings[i][5][2])<minH)
            throw new BottomCorrectionError('insufficient bottom correction headroom');
        });
      record.correction=correction;
      if(correction.envelope) for(let i=0;i<rings.length;i++) {
        rings[i][0][2]=correction.envelope.rings[i][0][2]; rings[i][5][2]=correction.envelope.rings[i][5][2];
        Object.assign(stations[i],{botP:rings[i][0][2],botN:rings[i][5][2],bot:Math.max(rings[i][0][2],rings[i][5][2])});
        stations[i].botTip=Math.max(stations[i].botTip,stations[i].bot);
      }
      // Proofs on final ring interfaces, after both corrections. These do NOT
      // validate cutouts, crest facets, anchors, tines, sidewalls or closed solids.
      record.interfaces=[];
      for(let i=0;i+1<rings.length;i++) for(const [sign,a,b,ids,gap] of [[-1,2,3,this.roof.sourceFaces,cfg.gap],[1,5,0,faces,cfg.footGap]])
        for(const triangle of strip(rings[i],rings[i+1],a,b)) record.interfaces.push({segment:i,sign,triangle,proof:proof(triangle,ids,gap,sign)});
      return record;
    },
  };
  return wall;
}

export function constructRoofProposals(topo, result, rot, opts = {}, supports = null) {
  // Internal only. Caller resolves the ordinary engine configuration first.
  if(opts.mode!=='auto' || opts.traced===false || opts.turning || PROP.tineDir==='vertical' || !(PROP.gap>0) || !(PROP.footGap>0))
    return {eligible:false,reason:'outside-positive-gap-fdm-auto',triangles:[],props:[],sheets:[],rimPlans:[],captures:[]};
  const flat=seatedPartTris(topo,rot,result.offset);
  const source=Array.from({length:flat.length/9},(_,f)=>Array.from({length:3},(_,k)=>Array.from(flat.slice(f*9+k*3,f*9+k*3+3))));
  // seatedPartTris writes f*9 directly from topo.pos[f*9], without filtering or
  // reordering. The analysis mask therefore indexes this exact source array.
  if (flat.length !== topo.nFaces * 9) throw new RangeError('Seated source face count changed');
  const exclusions = result.excludedSupportFaces == null ? null : Array.from(result.excludedSupportFaces);
  const generation=createRoofConstruction(source,exclusions);
  const held=heldCapture(()=>constructTracedRoofProposals(topo,result,rot,{...opts,separateWalls:false},generation),true);
  const capReports=[];
  if(supports) {
    const builder=generation.supportCaps(supports);
    for(const [route,plan] of generation.capPlans.entries()) {
      let accepted=false,attempts=0,reason=builder.reason??'no-generated-root-candidates';
      for(const choice of builder.candidates(plan)) {
        attempts++;
        const cap=builder.build(plan,choice);if(!cap.ok){reason=cap.reason;continue;}
        const proof=createRoofContactValidator(cap.context,supports.capture).validate(cap.candidate,supports.built);
        if(!proof.valid){reason=proof.reason;continue;}
        const start=held.value.triangles.length;
        held.value.triangles.push(...cap.verts);cap.q.triRanges=[[start,held.value.triangles.length]];held.value.props.push(cap.q);
        accepted=true;reason='whole-support-rooted-cap';break;
      }
      capReports.push({route,accepted,attempts,reason});
    }
  }
  return {...held.value,...issueContacts(generation,held.value),eligible:true,source:generation.source,config:generation.config,sheets:generation.sheets,rimPlans:generation.rimPlans,capPlans:generation.capPlans,capReports,captures:held.tines,
    validation:{complete:false,reason:'proposals require independent whole-solid/root/overlap validation'}};
}
