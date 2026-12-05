/** Ordinary roots only. Finite ownership is constructor-issued, not a nearest
 * surface, projected hull, or caller-provided acceptance certificate. */
import { E } from './geometry.js';
import { normalZ } from './source.js';
import {rimBoundary} from './rim-body.js';

const refuse = (reason, witness) => Object.freeze({valid:false,reason,...(witness?{witness}:{})});
export function proveRoofRoots(record, boundary, interfaces, materials=null) {
 const c=record.construction;
 if(c.kind==='rim-plate')return proveRimRoot(record,boundary,interfaces,materials);
 if(!c.roof||!c.sweeps?.length)return refuse('ordinary-construction-unproved');
 // Ordinary positive-gap sweep only. Routed feet and added anchor/contact
 // topology need their own root proof, even if some final facet lies on bed.
 if(!c.seat||c.seat.route!==null||c.sweeps.some(r=>
   !r.rings?.length||r.rings.some(ring=>ring.length!==6)||
   r.bodyEnd!==r.triangles?.length))return refuse('ordinary-root-shape-unproved');
 if(materials)return proveOrdinaryMaterialRoots(record,interfaces,materials);
 let bed=0,floor=0,facets=0;
 for(const component of boundary.components) {
  const ids=component.ids,ts=boundary.source.triangles;
  if(ids.some(i=>ts[i].some(p=>p[2]<-E)))return refuse('support-below-bed');
  const underside=ids.filter(i=>normalZ(ts[i])<0);
  if(underside.some(i=>ts[i].every(p=>p[2]===0))) {bed++;continue;}
  if(!underside.length)return refuse('support-root-unproved');
  for(const triangle of underside) {
   const proof=interfaces?.floorRoot(triangle);
   if(!proof?.valid)return refuse('support-root-unproved',{triangle});
   facets++;
  }
  floor++;
 }
 return Object.freeze({valid:true,bed,floor,facets});
}

/** Root actual closed body constituents, never the mixed body/crest aggregate.
 * Every underside facet must have a complete finite floor/plate proof, or a
 * complete attachment to an already rooted body. Cycles cannot create roots.
 * Crests have their own complete attachment proof and need not reach the plate.
 */
function proveOrdinaryMaterialRoots(record,interfaces,materials) {
 const {parts,bodies,attachments}=materials;
 const rooted=new Set(),pending=new Map();let bed=0,floor=0,facets=0;
 for(const body of bodies) {
  const id=parts.indexOf(body),ts=body.boundary.source.triangles;
  if(ts.some(t=>t.some(p=>p[2]<-E)))return refuse('support-below-bed');
  const underside=ts.flatMap((t,i)=>normalZ(t)<-E?[i]:[]);
  if(!underside.length)return refuse('support-root-unproved',{constituent:id});
  let onBed=false,onFloor=false;const missing=[];
  for(const local of underside) {
   const triangle=body.indices[local];
   if(ts[local].every(p=>p[2]===0)){onBed=true;continue;}
   if(interfaces?.floorRoot(triangle)?.valid){onFloor=true;continue;}
   missing.push(triangle);
  }
  pending.set(id,{missing,onBed,onFloor,facets:underside.length});
 }
 while(pending.size) {
  let progress=false;
  for(const [id,p] of pending) {
   if(p.missing.some(triangle=>!attachments.some(a=>a.child===id&&rooted.has(a.owner)&&a.indices?.includes(triangle))))continue;
   rooted.add(id);pending.delete(id);progress=true;
   if(p.onBed)bed++;if(p.onFloor)floor++;facets+=p.facets;
  }
  if(!progress)return refuse('support-root-unproved',{constituents:[...pending.keys()]});
 }
 for(const [id,part] of parts.entries())if(part.role==='interface'&&
    !attachments.some(a=>a.child===id&&rooted.has(a.owner)))
  return refuse('support-interface-root-unproved',{constituent:id});
 return Object.freeze({valid:true,kind:'ordinary',bed,floor,facets,bodies:bodies.length,interfaces:materials.interfaces});
}

/** Separate plate-only branch. Ordinary routed/anchor refusals above are intact.
 * Match the complete emitted boundary, not merely one incidental facet on bed. */
function proveRimRoot(record,boundary,interfaces,materials) {
 const c=record.construction,r=c.sweeps?.[0],cfg=c.config;
 if(c.sweeps?.length!==1||!r?.rings?.length||r.rings.length<2||
    r.rings.some(r=>r.length!==6)||!c.seat||c.seat.route!==null||
    r.bodyEnd!==r.triangles?.length||!interfaces?.rimFootprint||
    c.floor?.length!==r.rings.length||c.floor.some(p=>p.slice(2).some(z=>!Number.isFinite(z)||Math.abs(z)>E)))
  return refuse('rim-root-shape-unproved');
 if(!materials) {
  const expected=rimBoundary(r.rings),actual=record.triangles.flat();
  if(expected.length!==actual.length||expected.some((p,i)=>p.some((v,k)=>v!==actual[i][k])))
   return refuse('rim-root-boundary-unproved');
 }
 // Material bodies were already replayed against cuts of their exact original
 // finite facets by proveRoofMaterialConstituents. A new ribbon between the cut
 // station corners triangulates those facets differently. Root the validated
 // bodies themselves below, retaining the original bounded-foot checks.
 const minimum=Math.max(cfg.th,cfg.tip)/2+cfg.th/2;
 if(c.feet?.length!==r.rings.length||r.rings.some((ring,i)=>{
  const f=c.feet[i],p=r.top[i];
  return ring[0][2]!==0||ring[5][2]!==0||ring[1][2]!==cfg.baseH||ring[4][2]!==cfg.baseH||
   ring[2][2]!==p[2]-cfg.gap||ring[3][2]!==p[2]-cfg.gap||
   !(f.halfWidth>=minimum&&f.halfWidth<=f.requestedHalfWidth&&f.height>cfg.baseH+cfg.tipH);
 }))return refuse('rim-plate-foot-unproved');
 // Replay bounded physical feet, not just the recorded requested widths. The
 // material section replay has already tied each interval to these exact rings.
 if(materials&&r.rings.some((ring,i)=>{
  const p=r.top[i],a=r.top[Math.max(0,i-1)],b=r.top[Math.min(r.top.length-1,i+1)],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
  const f=c.feet[i],P=(w,z)=>[p[0]+dy/len*w,p[1]-dx/len*w,z];
  const expected=[P(f.halfWidth,0),P(cfg.th/2,cfg.baseH),P(cfg.tip/2,p[2]-cfg.gap),
   P(-cfg.tip/2,p[2]-cfg.gap),P(-cfg.th/2,cfg.baseH),P(-f.halfWidth,0)];
  return !(len>E)||ring.some((q,j)=>q.some((v,k)=>Math.abs(v-expected[j][k])>E));
 }))return refuse('rim-actual-foot-unproved');
 let facets=0,bed=0;
 for(const solid of materials?materials.bodies.map(p=>p.boundary):[boundary])for(const component of solid.components) {
  bed++;
  const ts=solid.source.triangles;
  if(component.ids.some(i=>ts[i].some(p=>p[2]<0)))return refuse('support-below-bed');
  // Authenticated vertical end caps can acquire sub-ulp negative Z normals
  // from the line's XY arithmetic. Only a finite downward normal is underside;
  // exact boundary replay and the plate coordinates above remain mandatory.
  const underside=component.ids.filter(i=>normalZ(ts[i])<-E);
  if(!underside.length||underside.some(i=>ts[i].some(p=>p[2]!==0)))return refuse('rim-plate-root-unproved');
  facets+=underside.length;
 }
 return Object.freeze({valid:true,bed,floor:0,facets,kind:'rim-plate',...(materials?{interfaces:materials.interfaces}:{})});
}
