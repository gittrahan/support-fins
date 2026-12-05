/** Internal finite plate-rooted rim. No hull, cavity fill or second foot shell. */
import {PROP} from '../../prop/config.js';
import {footFor} from '../../prop/sweep.js';
import {surfaceZsAt} from '../../prop/surface.js';
import {rimBoundary,emitRoofMaterialBody} from './material-emission.js';
export {rimBoundary} from './material-emission.js';
import {ROOF_EPS as E,clip,area} from './envelope.js';
import {normalZ} from './source.js';

// Equivalent Sutherland-Hodgman clip for an immutable source triangle. Source
// edge arithmetic is invariant across foot-width trials. Fully retained edges
// reuse their input array; crossing edges preserve clip()'s operation/order.
function footprintClipper(t) {
 const sign=Math.sign((t[1][0]-t[0][0])*(t[2][1]-t[0][1])-(t[1][1]-t[0][1])*(t[2][0]-t[0][0]));
 const edges=t.map((a,k)=>{const b=t[(k+1)%3];return [a[0],a[1],b[0]-a[0],b[1]-a[1]];});
 return subject=>{
  let out=subject.map(p=>p.slice(0,2));
  if(!sign)return [];
  for(let k=0;k<3&&out.length;k++) {
   const [ax,ay,dx,dy]=edges[k],input=out;let changed=null;
   for(let i=0;i<input.length;i++) {
    const p=input[i],q=input[(i+1)%input.length],
     u=sign*(dx*(p[1]-ay)-dy*(p[0]-ax)),v=sign*(dx*(q[1]-ay)-dy*(q[0]-ax));
    // Until the first omitted point/crossing, the output is the input prefix.
    if(!changed&&(!(u>=0)||((u<0&&v>0)||(u>0&&v<0))))changed=input.slice(0,i);
    if(changed) {
     if(u>=0)changed.push(p);
     if((u<0&&v>0)||(u>0&&v<0)) {
      const f=u/(u-v);changed.push([p[0]+f*(q[0]-p[0]),p[1]+f*(q[1]-p[1])]);
     }
    }
   }
   out=changed??input;
  }
  return out;
 };
}

/** Full boundary projection into finite, non-overlapping nominated source cells.
 * Shared by construction and read-only final verification, not a certificate. */
export function rimFootprint(source,faces) {
 const bounds=faces.map(face=>{
  const t=source[face];
  return {face,lo:[Math.min(t[0][0],t[1][0],t[2][0]),Math.min(t[0][1],t[1][1],t[2][1])],
   hi:[Math.max(t[0][0],t[1][0],t[2][0]),Math.max(t[0][1],t[1][1],t[2][1])]};
 });
 // Mutable/public sources retain the live clip path. No prepared arithmetic
 // may outlive the immutable coordinates it was computed from.
 const clippers=new Map(bounds.map(({face})=>[face,
  Object.isFrozen(source)&&Object.isFrozen(source[face])&&source[face].every(p=>Object.isFrozen(p))
   ?footprintClipper(source[face]):poly=>clip(poly,source[face])]));
 return out=>{
  for(let i=0;i<out.length;i+=3) {
   const t=out.slice(i,i+3),total=area(t);if(total<=E*E)continue;
   const lx=Math.min(t[0][0],t[1][0],t[2][0]),hx=Math.max(t[0][0],t[1][0],t[2][0]),
    ly=Math.min(t[0][1],t[1][1],t[2][1]),hy=Math.max(t[0][1],t[1][1],t[2][1]);
   // Preserve source order and the exact clip/area arithmetic. The broadphase
   // needs four scalar comparisons, not two temporary arrays per source cell.
   const cells=[];
   let covered=0;
   for(const b of bounds)if(b.lo[0]<=hx&&b.hi[0]>=lx&&b.lo[1]<=hy&&b.hi[1]>=ly) {
    const poly=clippers.get(b.face)(t);
    if(area(poly)>E*E){cells.push({face:b.face,poly});covered+=area(poly);}
   }
   const tol=E*E+total*1e-10;
   if(Math.abs(covered-total)>tol)return {valid:false,kind:'coverage',total,covered,tol,triangle:t,cells};
   for(let a=0;a<cells.length;a++)for(let b=0;b<a;b++)
    if(area(clippers.get(cells[b].face)(cells[a].poly))>tol)return {valid:false,kind:'overlapping-source-cells',triangle:t};
  }
  return {valid:true};
 };
}

export function rimPlateBody(line,floor,source,construction,zBed=0,roofFaces=[]) {
 const cfg=PROP,refuse=(reason,witness)=>({ok:false,reason,...(witness?{witness}:{})});
 if(!line||line.length<2||floor.length!==line.length||zBed!==0||
    floor.some(p=>p.length<3||p.slice(2).some(z=>!Number.isFinite(z)||Math.abs(z-zBed)>E)))
  return refuse('rim plate construction requires a plate-only floor');
 const owned=[...new Set(roofFaces)];
 if(!owned.length||owned.some(f=>!source.triangles[f]||!source.contactEligible[f]||!(normalZ(source.triangles[f])<-.7)))
  return refuse('rim foot requires a connected nominated finite roof patch');
 const seen=new Set(),queue=[owned[0]],selected=new Set(owned);
 for(const f of queue)if(!seen.has(f)){seen.add(f);queue.push(...source.adjacency[f].filter(n=>selected.has(n)&&!seen.has(n)));}
 if(seen.size!==owned.length)return refuse('rim foot requires a connected nominated finite roof patch');
 const contacts=[];
 for(const p of line) {
  const zs=owned.flatMap(f=>surfaceZsAt(source.flatFace(f),p[0],p[1])).filter(Number.isFinite);
  if(!zs.length)return refuse('rim station has no finite source seat');
  contacts.push([p[0],p[1],Math.min(...zs)]);
 }
 const top=construction.envelopeTop(contacts),wall=[],feet=[];
 for(let i=0;i<top.length;i++) {
  const p=top[i],a=top[Math.max(0,i-1)],b=top[Math.min(top.length-1,i+1)];
  const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy),z=p[2]-cfg.gap;
  const h=z-zBed,base=cfg.baseH,body=cfg.th/2,tip=cfg.tip/2,foot=footFor(h);
  if(!(len>E&&base>0&&h>base+cfg.tipH&&body>0&&tip>0&&foot>Math.max(body,tip)))
   return refuse('rim plate construction has no finite foot/body seat');
  const P=(w,z)=>[p[0]+dy/len*w,p[1]-dx/len*w,z];
  wall.push([P(foot,zBed),P(body,zBed+base),P(tip,z),P(-tip,z),P(-body,zBed+base),P(-foot,zBed)]);
  feet.push({height:h,halfWidth:foot,shoulderZ:zBed+base,bodyHalfWidth:body,tipHalfWidth:tip,requestedHalfWidth:foot});
 }
 const coverage=rimFootprint(source.triangles,owned),minimumHalfWidth=Math.max(cfg.th,cfg.tip)/2+cfg.th/2;
 const capped=cap=>wall.map((ring,i)=>ring.map((p,j)=>{
  if(j!==0&&j!==5)return p;
  const w=Math.min(feet[i].requestedHalfWidth,cap),c=top[i],scale=w/feet[i].requestedHalfWidth;
  return [c[0]+(p[0]-c[0])*scale,c[1]+(p[1]-c[1])*scale,p[2]];
 }));
 let cap=Math.max(...feet.map(f=>f.requestedHalfWidth)),out=rimBoundary(wall);
 if(feet.some(f=>f.requestedHalfWidth<minimumHalfWidth))return refuse('rim foot below usable nozzle-scaled width');
 if(!coverage(out).valid) {
  const minimum=coverage(rimBoundary(capped(minimumHalfWidth)));
  if(!minimum.valid)return refuse('rim foot has insufficient finite source footprint',minimum);
  let lo=minimumHalfWidth,hi=cap;
  for(let i=0;i<32;i++){const mid=(lo+hi)/2;if(coverage(rimBoundary(capped(mid))).valid)lo=mid;else hi=mid;}
  cap=Math.max(minimumHalfWidth,lo-4*E);
  const limited=capped(cap);wall.splice(0,wall.length,...limited);out=rimBoundary(wall);
  const final=coverage(out);if(!final.valid)return refuse('rim foot finite footprint verification failed',final);
 }
 for(const f of feet)f.halfWidth=Math.min(f.requestedHalfWidth,cap);
 const footprint={sourceFaces:owned,minimumHalfWidth,cap,wholeBoundaryProjection:true};
 const emitted=emitRoofMaterialBody(wall,cfg,{kind:'rim-plate',contacts,sourceFaces:owned,root:{kind:'bed',z:zBed}});
 if(!emitted.ok)return emitted;
 out=emitted.verts;
 Object.assign(construction,{kind:'rim-plate',sourceFaces:owned,floor,feet,footprint,sourceContacts:contacts,
  ...(emitted.materials?{materials:emitted.materials}:{}),
  seat:{route:null},sweeps:[{top,floor,rings:wall,sourceFaces:owned,triangles:out,bodyEnd:out.length}]});
 return {ok:true,tris:out,...(emitted.materials?{materials:emitted.materials}:{}),top,floors:top.map(()=>zBed),height:Math.max(...feet.map(f=>f.height)),
  length:top.slice(1).reduce((s,p,i)=>s+Math.hypot(p[0]-top[i][0],p[1]-top[i][1]),0),partAttached:false,tines:0};
}
