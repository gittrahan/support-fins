/** Whole compact positive roots in retained, generation-owned constituents.
 * Geometry verdicts alone are not authority. The service binds choices to the
 * real output arrays, final XYZ, fin IDs/ranges and immutable owner snapshots.
 */
import {roofSupportOwners} from './support-ownership.js';
import {closedRoofBoundary,pairContact} from './boundary.js';
import {E,I,O,topology,insidePart,solidClearance} from './geometry.js';

const no=reason=>Object.freeze({valid:false,reason});
const freeze=ts=>Object.freeze(ts.map(t=>Object.freeze(t.map(p=>Object.freeze(Array.from(p).slice(0,3))))));
function bounds(ts) {
 const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(const t of ts)for(const p of t)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],p[k]);hi[k]=Math.max(hi[k],p[k]);}
 return {lo,hi};
}
function ownerProof(ts) {
 const triangles=freeze(ts),box=bounds(triangles);
 return {triangles,box,proof:null,top:null};
}
function prove(root,owner) {
 if(!root.length||!owner.triangles.length)return no('missing-root-or-owner');
 const rb=bounds(root),ob=owner.box;
 if(rb.lo.some((v,k)=>v<=ob.lo[k]+E||rb.hi[k]>=ob.hi[k]-E))return no('root-outside-owner-bounds');
 const r=closedRoofBoundary(root);owner.proof??=closedRoofBoundary(owner.triangles);
 if(!r.valid||r.components.length!==1)return no('root-boundary-unproved');
 if(!owner.proof.valid||owner.proof.components.length!==1)return no('owner-boundary-unproved');
 owner.top??=topology(owner.triangles);
 // ALL root facets against the complete owner boundary, not corners or the
 // nearest source surface. Crossing facets need the explicit finite contact test.
 for(const t of r.source.triangles) {
  for(const f of owner.proof.source.query(t,E))if(pairContact(t,owner.triangles[f]))
   return no('root-owner-boundary-not-separated');
  const h=solidClearance(owner.top,I,O,t,E,true);
  if(h&&(!Number.isFinite(h.d)||h.d<=E))return no('root-owner-boundary-not-separated');
 }
 const point=[0,0,0];
 for(const t of root)for(const p of t)for(let k=0;k<3;k++)point[k]+=p[k]/(root.length*3);
 if(!insidePart(owner.top,I,O,...point))return no('root-outside-owner');
 const rt=topology(r.source.triangles);
 if(owner.triangles.some(t=>insidePart(rt,I,O,...t[0])))return no('owner-boundary-enclosed-by-root');
 return Object.freeze({valid:true,reason:'whole-compact-root-contained',positiveIntersectionVolume:r.components[0].volume,boundarySeparation:E});
}
/** Diagnostic geometry helper, deliberately cannot issue a generation token. */
export function proveSupportRoot(root,owner) {return prove(root,ownerProof(owner));}

export function createSupportRootContext(capture,built) {
 const initial=roofSupportOwners(capture,built),choices=new WeakMap(),owners=new WeakMap();
 if(!initial.valid||initial.groups.some(g=>g.changed))return Object.freeze({valid:false,reason:initial.reason??'changed generated support',fins:[],validate:()=>no('unproved-support-generation')});
 // Index actual final triangle references once. Complete retained constituents
 // must belong to a fin's real ranges; a subset cannot borrow a discarded shell.
 const first=new Map();
 for(let i=0;i<built.triangles.length;i+=3){const p=built.triangles[i];if(!first.has(p))first.set(p,[]);first.get(p).push(i);}
 const groups=initial.groups.map(g=>({group:g,slots:g.triangles.map(t=>(first.get(t[0])??[]).find(i=>t.every((p,j)=>built.triangles[i+j]===p)))}));
 const fins=[],seen=new Set();
 for(const fin of built.fins??[]) {
  if(!Number.isInteger(fin.id)||seen.has(fin.id))return Object.freeze({valid:false,reason:'invalid-fin-ids',fins:[],validate:()=>no('invalid-fin-ids')});
  seen.add(fin.id);
  const ranges=fin.triRanges??[],slots=new Set();
  if(!ranges.length||ranges.some(([a,b])=>!Number.isInteger(a)||!Number.isInteger(b)||a<0||b>built.triangles.length||a%3||b%3||b<=a))continue;
  for(const [a,b] of ranges)for(let i=a;i<b;i+=3)slots.add(i);
  const line=(fin.line??[]).map(p=>Object.freeze(Array.from(p).slice(0,3)));
  if(!line.length||line.some(p=>p.length!==3||!p.every(Number.isFinite)))continue;
  const handles=[];
  for(const {group,slots:gs} of groups)if(gs.length&&gs.every(i=>slots.has(i))) {
   let owner=owners.get(group.owner);if(!owner){owner=ownerProof(group.triangles);owners.set(group.owner,owner);}
   // Lazy boundary proof: most constituents never get a root inside their bounds.
   const handle=Object.freeze({});handles.push(handle);
   choices.set(handle,{owner,fin,id:fin.id,line,ranges:ranges.map(r=>r.slice())});
  }
  if(handles.length)fins.push(Object.freeze({id:fin.id,line:Object.freeze(line),owners:Object.freeze(handles)}));
 }
 function current(currentBuilt) {
  const state=roofSupportOwners(capture,currentBuilt);
  if(!state.valid)return no('ownership: '+state.reason);
  if(state.groups.some(g=>g.changed))return no('changed generated support');
  return {valid:true};
 }
 return Object.freeze({valid:true,fins:Object.freeze(fins),
  // Planning checks once; validation must reauthenticate on every use.
  plan(root,handle) {
   const c=choices.get(handle);if(!c)return no('unknown-support-owner');
   const proof=prove(root,c.owner);
   return proof.valid?Object.freeze({...proof,fin:c.id}):proof;
  },
  validate(root,handle,currentBuilt) {
   const live=current(currentBuilt);if(!live.valid)return live;
   const c=choices.get(handle);if(!c)return no('unknown-support-owner');
   const f=c.fin;
   if(!currentBuilt.fins?.includes(f)||f.id!==c.id||f.triRanges?.length!==c.ranges.length||
     c.ranges.some((r,i)=>r.length!==f.triRanges[i]?.length||r.some((v,k)=>v!==f.triRanges[i][k]))||
     f.line?.length!==c.line.length||c.line.some((p,i)=>p.some((v,k)=>v!==f.line[i]?.[k])))return no('changed-root-fin');
   const proof=prove(root,c.owner);
   return proof.valid?Object.freeze({...proof,fin:c.id}):proof;
  },matchesCapture:other=>capture===other,
 });
}
