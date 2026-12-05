/** Read-only finite proof adapter. Ownership comes only from the constructor's
 * generation-local record, never caller JSON, diagnostics or a nearest face. */
import {roofFacetSnapshot} from './source.js';
import {triangleMembership} from './membership.js';
import {roofMaterialInterfaces} from './material-validation.js';
import {roofConstructionRecord} from './construction.js';
import {surfaceZsAt} from '../../prop/surface.js';
import {carryFloorEnvelope} from '../../prop/mold.js';
import {finiteBottomEnvelope} from './finite-bottom.js';
import {proveTriangle} from './envelope.js';
import {rimFootprint} from './rim-body.js';
import {E,normal,closest,dist,onEdge} from './geometry.js';

const exact=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const strips=rings=>({
 '-1':rings.slice(1).flatMap((v,i)=>{const u=rings[i];return [[u[2],u[3],v[3]],[u[2],v[3],v[2]]];}),
 '1':rings.slice(1).flatMap((v,i)=>{const u=rings[i];return [[u[5],u[0],v[0]],[u[5],v[0],v[5]]];}),
});
import {finiteSeparation,sharedEdge} from './finite-separation.js';
import {proveLedgePatch} from './ledge-patch.js';
export {finiteSeparation} from './finite-separation.js';
function ownerAt(source,face,ids,q) {
 if(ids.includes(face))return face;
 return source.adjacency[face].find(owner=>ids.includes(owner)&&(()=>{const edge=sharedEdge(source,face,owner);return edge&&onEdge(q,...edge);})());
}

export function roofPairInterfaces(context,candidate) {
 const auth=roofConstructionRecord(context,candidate);
 if(!auth.valid)return auth;
 const {record}=auth,{construction:c,triangles:part}=record,source=context.source,cfg=context.config;
 if(record.materials&&record.materials.kind!=='ordinary')return roofMaterialInterfaces(context,record);
 // Cap ceilings supplement, never replace, the ordinary finite sweep proof.
 // Their certificate remains private and exact-final-XYZ bound by issuance.
 const cap=record.supportCap?.interfaces(part,cfg.gap);
 if(cap&&!cap.valid)return cap;
 // Issued part XYZ is immutable. Keep each exact flat coordinate/order array
 // stable so repeated source-pair queries reuse the surface reader's grid.
 const partFlats=[];
 const flatPart=triangle=>partFlats[triangle]??=Object.freeze(part[triangle].flat());
 const finite=[],complete=[],members=triangleMembership(part);
 const actualZ=(face,p)=>surfaceZsAt(source.flatFace(face),p[0],p[1]);
 // Check captured actual source XY readings and the original carry operation.
 // Issuance binds them to the constructor; replay here is read-only, not repair.
 const mold=c.mold,reading=mold?.reading,carry=mold?.floorCarry;
 let floors=[];
 if(reading&&carry&&reading.queries.every(q=>exact(q.readings,surfaceZsAt(source.flat,...q.point)))) {
  const replay=carryFloorEnvelope(carry.sampled);
  if(exact(replay.floor,mold.floor)&&exact(replay.contributors,carry.contributors))
   floors=record.floorOwners.filter(q=>actualZ(q.face,q.point).some(z=>z===q.point[2]));
 }
 for(let sweep=0;sweep<(c.sweeps?.length??0);sweep++) {
  const r=c.sweeps[sweep];if(!r.rings?.length||r.rings.some(r=>r.length!==6))continue;
  const envelope=r.correction?.envelope;
  if(envelope) {
   let replay;try {replay=finiteBottomEnvelope(envelope.original,r.sourceFaces.map(f=>source.triangles[f]),{gap:cfg.footGap});}catch {continue;}
   if(!exact(replay.rings,r.rings)||!exact(replay.lifts,envelope.lifts))continue;
  }
  const band=strips(r.rings);
  // The original body still owns the floor. Where a crest was actually emitted,
  // its upper sections, not the recessed body cut, own the ceiling interface.
  const upper=record.materials?.kind==='ordinary'?record.materials.sections:null;
  if(upper)band[-1]=r.rings.slice(1).flatMap((v,i)=>{
   const u=r.rings[i],a=upper[i],b=upper[i+1];
   return a&&b?[[a[1],a[2],b[2]],[a[1],b[2],b[1]]]:
    [[u[2],u[3],v[3]],[u[2],v[3],v[2]]];
  });
  for(const sign of [-1,1]) {
   const seeds=sign===1?floors.map(q=>q.face):(c.roof?.sourceFaces??[]);
   const patches=[],used=new Set();
   for(const f of seeds)if(!used.has(f)){const ids=source.patch([f],sign);ids.forEach(f=>used.add(f));if(ids.length)patches.push(ids);}
   const gap=sign===1?cfg.footGap:cfg.gap;
   const queries=segment=>sign===1?floors.filter(q=>q.station===segment||q.station===segment+1):
    [segment,segment+1].flatMap(station=>seeds.flatMap(face=>actualZ(face,r.top[station]).filter(z=>z-r.top[station][2]>=-E).map(z=>({station,face,point:[...r.top[station].slice(0,2),z]}))));
   for(let segment=0;segment+1<r.rings.length;segment++) {
    const vertices=[...r.rings[segment],...r.rings[segment+1],
     ...(sign===-1&&upper?[...(upper[segment]??[]),...(upper[segment+1]??[])]:[])],qs=queries(segment);
    // Exact final coordinates, not nearby ring samples or projected witnesses.
    const triangles=members(vertices);
    for(const ids of patches.filter(ids=>qs.some(q=>ids.includes(q.face))))
     if(triangles.length)finite.push({triangles,ids,sign,gap,sweep,segment});
   }
   // Repeated complete-facet checks share the exact private band snapshot.
   // This caches arithmetic/bounds, never caller observations or a verdict.
   const proofBand=roofFacetSnapshot(band[sign]),bandIds=proofBand.map((_,i)=>i);
   for(let triangle=0;triangle<part.length;triangle++) {
    const t=part[triangle];if(!(normal(t)[2]*sign<-.7))continue;
    const cover=proveTriangle(t,proofBand,bandIds,0,1);
    if(!cover.valid||!cover.cells.every(c=>c.vertices.every(p=>Math.abs(p.supportZ-p.sourceZ)<=E)))continue;
    const segments=[...new Set(cover.cells.map(c=>Math.floor(c.face/2)))],qs=segments.flatMap(queries);
    for(const ids of patches.filter(ids=>qs.some(q=>ids.includes(q.face)))) {
     const proof=proveTriangle(t,source.triangles,ids,gap,sign);
     if(proof.valid)complete.push({triangle,ids,sign,gap,sweep,segments,minGap:proof.minGap});
    }
   }
  }
 }
 // Complete underside evidence stays private. A root requires the actual final
 // facet, exact recorded sweep-strip coverage AND full finite source coverage;
 // the local pair resolver alone is deliberately insufficient for attachment.
 const floorRoots=new Map();
 for(const proof of complete)if(proof.sign===1&&!floorRoots.has(proof.triangle))
  floorRoots.set(proof.triangle,Object.freeze({valid:true,sweep:proof.sweep,
   segments:Object.freeze(proof.segments.slice()),gap:proof.gap,minGap:proof.minGap}));
 const rim=c.kind==='rim-plate'&&c.footprint?.sourceFaces?.length
  ? rimFootprint(source.triangles,c.footprint.sourceFaces)(part.flat()).valid : false;
 return Object.freeze({valid:true,rimFootprint:rim,floorRoot(triangle) {
  return floorRoots.get(triangle)??Object.freeze({valid:false,reason:'unproved-floor-facet'});
 },resolve(h,face,triangle) {
  const p=[h.x,h.y,h.z],q=closest(source.triangles[face],p);
  if(![...p,...q,h.d,h.cosUp].every(Number.isFinite)||Math.abs(dist(p,q)-h.d)>E||dist(closest(part[triangle],p),p)>E)return null;
  const weldFails=h.cosUp>.7?h.d<cfg.gap*.675:h.d<.205;
  const direction=c=>c.sign===1?h.cosUp<0:h.cosUp>0&&!weldFails;
  for(const c of complete) {
   if(!direction(c)||(c.sign===-1&&h.cosUp<=.7))continue;
   const z=surfaceZsAt(flatPart(c.triangle),p[0],p[1]);
   if(!z.some(z=>c.sign*(p[2]-z)>=-E))continue;
   const owner=ownerAt(source,face,c.ids,q);
   if(owner!==undefined)return {reason:c.sign===1?'owned-complete-floor':'owned-complete-ceiling',owner};
  }
  for(const c of finite) {
   if(!c.triangles.includes(triangle)||!direction(c))continue;
   const owners=c.ids.includes(face)?[face]:source.adjacency[face].filter(owner=>{
    const edge=sharedEdge(source,face,owner);return c.ids.includes(owner)&&edge&&onEdge(q,...edge);
   });
   if(c.sign===1)for(const owner of c.ids)if(!owners.includes(owner))owners.push(owner);
   for(const owner of owners) {
    if(finiteSeparation(part[triangle],source,owner,face,c.sign,c.gap,q))
     return {reason:c.sign===1?'owned-finite-floor':'owned-finite-ceiling',owner};
    if(c.sign===1&&proveLedgePatch(part[triangle],source,owner,face,c.gap,q,p).valid)
     return {reason:'owned-finite-ledge',owner};
   }
  }
  return cap?.resolve(h,face,triangle)??null;
 },counts:Object.freeze({complete:complete.length,finite:finite.length,floorQueries:floors.length})});
}
