/** Internal closed-solid/contact validation. No geometry repair,
 * diagnostics, G-code, native tools or caller-issued exemption certificates. */
import {proveRoofMaterialConstituents,proveRoofMaterialCapRoots} from './material-validation.js';
import {closedRoofBoundary,pairContact} from './boundary.js';
import {E,I,O,topology,solidClearance,insidePart,closest,dist} from './geometry.js';
import {roofConstructionRecord,isRoofConstructionContext} from './construction.js';
import {roofPairInterfaces} from './interfaces.js';
import {proveRoofRoots} from './roots.js';
import {createRoofMergeContext} from './support-merges.js';

const no=(reason,witness)=>Object.freeze({valid:false,reason,...(witness?{witness}:{})});
const boundaryFailure=(role,b)=>no(role+'-'+b.reason,b.witness);
function pairEngine(source,gap) {
 const tops=new Map();
 return (part,interfaces=null)=>{
  let tested=0,resolved=0;
  for(let triangle=0;triangle<part.length;triangle++)for(const face of source.query(part[triangle],gap+E)) {
   tested++;
   if(pairContact(part[triangle],source.triangles[face]))return no('source-intersection',{triangle,face});
   let top=tops.get(face);if(!top){top=topology([source.triangles[face]]);tops.set(face,top);}
   // Existing runtime finite triangle/triangle distance, NOT nearest-source-only.
   const h=solidClearance(top,I,O,part[triangle],gap+E,true);
   if(!h)continue; // broadphase pair has no distance within the saved radius
   if(!Number.isFinite(h.d)||!Number.isFinite(h.cosUp))return no('unknown-distance-witness',{triangle,face});
   if(h.d<1e-8)return no('source-intersection',{triangle,face});
   if(h.d>=gap-E)continue;
   const p=[h.x,h.y,h.z],q=closest(source.triangles[face],p);
   if(!p.every(Number.isFinite)||Math.abs(dist(p,q)-h.d)>E||dist(closest(part[triangle],p),p)>E)
    return no('unknown-distance-witness',{triangle,face});
   if(!interfaces?.resolve(h,face,triangle))return no('source-clearance-unproved',{triangle,face,distance:h.d});
   resolved++;
  }
  return Object.freeze({valid:true,tested,resolved});
 };
}
function containment(a,b) {
 const at=topology(a.source.triangles),bt=topology(b.source.triangles);
 for(const c of a.components)if(insidePart(bt,I,O,...c.point))return true;
 for(const c of b.components)if(insidePart(at,I,O,...c.point))return true;
 return false;
}
function supportsClear(candidate,currentBuilt) {
 if(!Array.isArray(currentBuilt))return no('invalid-current-supports');
 for(let support=0;support<currentBuilt.length;support++) {
  const other=closedRoofBoundary(currentBuilt[support]);
  if(!other.valid)return no('support-boundary-unproved',{support,reason:other.reason});
  for(let triangle=0;triangle<candidate.source.triangles.length;triangle++) {
   const t=candidate.source.triangles[triangle];
   for(const face of other.source.query(t,E))if(pairContact(t,other.source.triangles[face]))
    return no('support-merge-unproved',{support,triangle,face});
  }
  if(containment(candidate,other))return no('support-merge-unproved',{support});
 }
 return {valid:true};
}
function geometryProof(sourceBoundary,engine,triangles,currentBuilt,interfaces,merge=null) {
 if(!sourceBoundary.valid)return boundaryFailure('source',sourceBoundary);
 const candidate=closedRoofBoundary(triangles);
 if(!candidate.valid)return boundaryFailure('candidate',candidate);
 const pairs=engine(candidate.source.triangles,interfaces);if(!pairs.valid)return pairs;
 if(containment(sourceBoundary,candidate))return no('source-volume-containment');
 const supports=merge?merge.validate(triangles,currentBuilt):supportsClear(candidate,currentBuilt);if(!supports.valid)return supports;
 return {valid:true,boundary:candidate,pairs,supports};
}
// A material candidate is an authenticated collection of closed positive owners,
// not the concatenation of their intentionally touching/intersecting shells.
function materialGeometryProof(state,record,currentBuilt,interfaces,merge) {
 if(!state.boundary.valid)return boundaryFailure('source',state.boundary);
 if(!interfaces.valid)return interfaces;
 const materials=proveRoofMaterialConstituents(record);if(!materials.valid)return materials;
 let tested=0,resolved=0,overlaps=0;
 for(const p of materials.parts) {
  const local={resolve:(h,face,triangle)=>interfaces.resolve(h,face,p.indices?p.indices[triangle]:p.start+triangle)};
  const result=geometryProof(state.boundary,state.engine,p.triangles,currentBuilt,local,merge);
  if(!result.valid)return result;
  tested+=result.pairs.tested;resolved+=result.pairs.resolved;overlaps+=result.supports.overlaps??0;
 }
 return {valid:true,materials,pairs:{tested,resolved},supports:{overlaps}};
}
/** General positive-solid saved-gap proof. No own-interface exemptions or
 * construction/root acceptance are granted by this geometry-only entry point. */
export function createRoofClearanceContext(triangles,sideGap) {
 if(!(sideGap>0)||!Number.isFinite(sideGap))throw new RangeError('Expected positive saved side gap');
 const boundary=closedRoofBoundary(triangles),engine=boundary.valid?pairEngine(boundary.source,sideGap):null;
 return Object.freeze({valid:boundary.valid,reason:boundary.reason,validate(part,currentBuilt=[]) {
  const result=geometryProof(boundary,engine,part,currentBuilt,null);
  return result.valid?Object.freeze({valid:true,scope:'closed-solid-clearance',...result.pairs}):result;
 }});
}
const generations=new WeakMap(), sourcePairEngines=new WeakMap();
function sourcePairEngine(context) {
 let engine=sourcePairEngines.get(context);
 if(!engine){engine=pairEngine(context.source,context.config.sideClear);sourcePairEngines.set(context,engine);}
 return engine;
}
/** Ordinary whole-contact service. Boundary proof/index once per authenticated
 * source generation; final XYZ and observations authenticated on EVERY call.
 * Unknown root/cap/merge ownership remains an explicit refusal. */
export function createRoofContactValidator(context,capture) {
 if(!isRoofConstructionContext(context))return Object.freeze({valid:false,reason:'unissued-generation',validate:()=>no('unissued-generation')});
 let state=generations.get(context);
 if(!state) {
  const boundary=closedRoofBoundary(context.source.triangles);
  state={boundary,engine:sourcePairEngine(context),candidates:new WeakMap()};
  generations.set(context,state);
 }
 // Accepted constituents are private to this validation batch, not caller
 // verdicts and not a union mesh (intentional constituent overlaps are allowed).
 // Nothing is appended here. The real captured build remains the exact input.
 const merge=capture===undefined?null:createRoofMergeContext(capture),accepted=new Map();
 const sameXYZ=(a,b)=>a.length===b.length&&a.every((t,i)=>t.every((p,j)=>p.every((v,k)=>v===b[i][j][k])));
 return Object.freeze({valid:state.boundary.valid,reason:state.boundary.reason,validate(candidate,currentBuilt=[]) {
  const auth=roofConstructionRecord(context,candidate);if(!auth.valid)return no(auth.reason);
  for(const previous of accepted.keys()) {
   const check=roofConstructionRecord(context,previous);
   if(!check.valid)return no('accepted-'+check.reason);
  }
  let interfaces=state.candidates.get(auth.record);
  if(!interfaces){interfaces=roofPairInterfaces(context,candidate);state.candidates.set(auth.record,interfaces);}
  if(!interfaces.valid)return interfaces;
  const result=auth.record.materials?materialGeometryProof(state,auth.record,currentBuilt,interfaces,merge):
   geometryProof(state.boundary,state.engine,auth.record.triangles,currentBuilt,interfaces,merge);
  if(!result.valid)return result;
  const roots=auth.record.materials&&auth.record.supportCap?proveRoofMaterialCapRoots(auth.record,result.materials,capture,currentBuilt):
   auth.record.supportCap?auth.record.supportCap.root(capture,currentBuilt):proveRoofRoots(auth.record,result.boundary,interfaces,result.materials);
  if(!roots.valid)return roots;
  if(![...accepted.values()].some(record=>sameXYZ(record.triangles,auth.record.triangles)))
   accepted.set(candidate,auth.record);
  return Object.freeze({valid:true,scope:auth.record.supportCap?'support-rooted-cap-contact':auth.record.construction.kind==='rim-plate'?'rim-plate-rooted-contact':'ordinary-rooted-contact',tested:result.pairs.tested,
   resolved:result.pairs.resolved,roots,overlaps:result.supports.overlaps??0,accepted:accepted.size});
 }});
}
/** Source-pair proof only, for endpoint diagnostics. It is intentionally NOT a
 * whole-candidate verdict; callers must still use the closed-solid validator. */
export function classifyRoofSourcePairs(context,candidate) {
 const auth=roofConstructionRecord(context,candidate);if(!auth.valid)return no(auth.reason);
 const interfaces=roofPairInterfaces(context,candidate);if(!interfaces.valid)return interfaces;
 const result=sourcePairEngine(context)(auth.record.triangles,interfaces);
 return Object.freeze({...result,scope:'source-pairs-only'});
}
