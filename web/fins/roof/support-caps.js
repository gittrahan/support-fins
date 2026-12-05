/** Separate short-contact construction. No ordinary span/aspect relaxation,
 * model floor, repaired mesh, frozen geometry, or caller-issued proof bypass.
 */
import {rimIntervals} from './rim.js';
import {emitRoofMaterialBody} from './material-emission.js';
import {roofCeilingCertificates} from './certificates.js';
import {createSupportRootContext} from './support-root.js';
import {proveTriangle} from './envelope.js';
import {surfaceZsAt} from '../../prop/surface.js';
import {E,closest,dist,onEdge} from './geometry.js';
import {normalZ} from './source.js';
import {sharedEdge} from './finite-separation.js';

const issued=new WeakMap(),distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const no=reason=>({ok:false,reason});
const zAt=(source,face,p)=>surfaceZsAt(source.flatFace(face),p[0],p[1])[0]??null;
export const supportCapRecord=construction=>issued.get(construction);

export function shortRoofRoutes(source,sheets,cfg,rules,spacing) {
 const routes=[];
 for(const s of sheets) {
  if(s.kind!=='area'||s.ring||s.holed||s.heading.coherence<rules.coherent||s.heading.slope<rules.level)continue;
  const u=[-s.heading.u[1],s.heading.u[0]];
  for(const r of rimIntervals(source,s.faces,u,spacing,cfg)) {
   const span=distance(r.A,r.B);let height=-Infinity;
   for(const f of r.faces)for(const p of source.triangles[f])height=Math.max(height,p[2]-cfg.gap);
   if(span>=rules.minPiece||span<Math.max(cfg.minSpanShort,4*cfg.nominalLineWidth,2*Math.max(cfg.th,cfg.tip))||span>=height/cfg.maxShortAspect)continue;
   routes.push({...r,span,sheet:s.id,fullHeightRequiredSpan:height/cfg.maxShortAspect});
  }
 }
 return routes;
}
export function rootBox(center,u,width) {
 const v=[u[1],-u[0]],p=(x,y,z)=>[center[0]+x*u[0]+y*v[0],center[1]+x*u[1]+y*v[1],center[2]+z],h=width/2;
 const rings=[-h,h].map(x=>[p(x,h,-h),p(x,h,h),p(x,-h,h),p(x,-h,-h)]),out=[];
 for(let j=0;j<4;j++){const k=(j+1)%4;out.push([rings[0][j],rings[1][k],rings[0][k]],[rings[0][j],rings[1][j],rings[1][k]]);}
 out.push([rings[0][0],rings[0][1],rings[0][2]],[rings[0][0],rings[0][2],rings[0][3]],[rings[1][0],rings[1][2],rings[1][1]],[rings[1][0],rings[1][3],rings[1][2]]);
 return out;
}
/** Material emission is construction only. The finite ceiling certificate below
 * still checks the final emitted surfaces; whole constituent/root integration is
 * deliberately not an aggregate-shell acceptance path. */
export function emitSupportCapBody(wall,cfg,observations={}) {
 return emitRoofMaterialBody(wall,cfg,{...observations,kind:'support-cap'});
}
function finiteTop(source,contacts,faces,cfg) {
 const w=Math.max(cfg.th,cfg.tip)/2,drops=contacts.map(()=>0);
 const edges=contacts.map((p,i)=>{const a=contacts[Math.max(0,i-1)],b=contacts[Math.min(contacts.length-1,i+1)],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
  return [-1,1].map(s=>[p[0]+s*w*dy/len,p[1]-s*w*dx/len,p[2]-cfg.gap]);});
 for(let i=0;i+1<contacts.length;i++)for(const t of [[edges[i][0],edges[i][1],edges[i+1][1]],[edges[i][0],edges[i+1][1],edges[i+1][0]]]) {
  const p=proveTriangle(t,source.triangles,faces,cfg.gap,-1);
  if(p.reason==='uncovered-interface'||p.reason==='overlapping-source-projections'||!Number.isFinite(p.minGap))return null;
  const d=Math.max(0,cfg.gap-p.minGap);drops[i]=Math.max(drops[i],d);drops[i+1]=Math.max(drops[i+1],d);
 }
 return contacts.map((p,i)=>[p[0],p[1],p[2]-drops[i]]);
}
export function createSupportCapBuilder(source,built,capture,cfg,spacing) {
 // Certificates and weld checks use construction-time settings, never a live caller object.
 cfg=Object.freeze({...cfg});
 const roots=createSupportRootContext(capture,built),ceilings=roofCeilingCertificates(source);
 return Object.freeze({valid:roots.valid,reason:roots.reason,
 candidates(route) {
  if(!roots.valid)return [];
  const {A,B,span}=route,u=[(B[0]-A[0])/span,(B[1]-A[1])/span],v=[-u[1],u[0]],out=[],seen=new Set();
  const minTop=Math.min(...[A,B].map(p=>Math.min(...route.faces.map(f=>zAt(source,f,p)).filter(z=>z!==null))))-cfg.gap;
  for(const f of roots.fins)for(const a of f.line) {
   const along=(a[0]-A[0])*u[0]+(a[1]-A[1])*u[1],across=(a[0]-A[0])*v[0]+(a[1]-A[1])*v[1];
   if(along<cfg.nominalLineWidth/2||along>span-cfg.nominalLineWidth/2||Math.abs(across)>spacing/2)continue;
   const xy=[A[0]+along*u[0],A[1]+along*u[1]],reach=Math.max(along,span-along),high=Math.min(a[2]-cfg.nominalLineWidth,minTop-reach-cfg.nominalLineWidth);
   for(const z of [high,high-cfg.nominalLineWidth,high-2*cfg.nominalLineWidth,minTop-span]) {
    if(span<(minTop-z)/cfg.maxShortAspect)continue;
    const center=[...xy,z],key=f.id+':'+center.map(x=>Math.round(x/E)).join(',');if(seen.has(key))continue;seen.add(key);
    for(const owner of f.owners)out.push({fin:f.id,center,owner,volume:span*cfg.tip*(minTop-z)});
   }
  }
  return out.sort((a,b)=>b.center[2]-a.center[2]||a.volume-b.volume||a.fin-b.fin||a.center[0]-b.center[0]||a.center[1]-b.center[1]);
 },
 build(route,choice) {
  if(!route.faces?.length||route.faces.some(f=>!source.contactEligible[f]))return no('ineligible-ceiling-owner');
  const {A,B,faces}=route,span=distance(A,B),u=[(B[0]-A[0])/span,(B[1]-A[1])/span],v=[u[1],-u[0]],bead=cfg.nominalLineWidth,{center,owner}=choice;
  if(!(bead>0&&cfg.th>=bead&&cfg.tip>=bead))return no('nonprintable-cap-width');
  const root=rootBox(center,u,bead),proof=roots.plan(root,owner);if(!proof.valid)return no(proof.reason);
  if(choice.fin!==proof.fin)return no('wrong-root-fin');
  const count=Math.max(2,Math.ceil(span/(cfg.stationStep??1))),positions=Array.from({length:count+1},(_,i)=>i/count);
  for(const face of faces)for(let j=0;j<3;j++) {
   const a=source.triangles[face][j],b=source.triangles[face][(j+1)%3],da=(a[0]-A[0])*v[0]+(a[1]-A[1])*v[1],db=(b[0]-A[0])*v[0]+(b[1]-A[1])*v[1];
   if(da*db<0){const t=da/(da-db),s=((a[0]+t*(b[0]-a[0])-A[0])*u[0]+(a[1]+t*(b[1]-a[1])-A[1])*u[1])/span;if(s>E&&s<1-E)positions.push(s);}
  }
  positions.sort((a,b)=>a-b);const stations=positions.filter((s,i)=>!i||(s-positions[i-1])*span>E);
  const contacts=stations.map(s=>[A[0]+s*(B[0]-A[0]),A[1]+s*(B[1]-A[1])]).map(p=>{
   const zs=faces.filter(f=>normalZ(source.triangles[f])<-.7).map(f=>zAt(source,f,p)).filter(z=>z!==null);return [...p,Math.min(...zs)];});
  if(contacts.some(p=>!Number.isFinite(p[2])))return no('missing-finite-ceiling-query');
  const top=finiteTop(source,contacts,faces,cfg);if(!top)return no('finite-top-footprint-unproved');
  const half=bead/2,base=center[2]-half,shoulder=center[2]+half;
  const wall=top.map((p,i)=>{
   const r=[center[0]+(stations[i]*bead-half)*u[0],center[1]+(stations[i]*bead-half)*u[1]],P=(xy,w,z)=>[xy[0]+w*v[0],xy[1]+w*v[1],z],z=p[2]-cfg.gap;
   return [P(r,half,base),P(r,half,shoulder),P(p,cfg.tip/2,z),P(p,-cfg.tip/2,z),P(r,-half,shoulder),P(r,-half,base)];
  });
  const growth=wall.flatMap(r=>[[r[1],r[2]],[r[4],r[3]]]).map(([a,b])=>({horizontal:distance(a,b),rise:b[2]-a[2]}));
  if(growth.some(g=>g.rise<=0||g.horizontal>g.rise+E))return no('cap-growth-over-45-degrees');
  const height=Math.max(...top.map(p=>p[2]-cfg.gap))-base;
  if(span<cfg.minSpanShort||span<height/cfg.maxShortAspect)return no('short-cap-aspect');
  const emitted=emitSupportCapBody(wall,cfg,{contacts,sourceFaces:faces,
   root:{kind:'existing-support',center,width:bead,triangles:root,fin:proof.fin}});if(!emitted.ok)return emitted;
  const {verts}=emitted,part=Array.from({length:verts.length/3},(_,i)=>verts.slice(i*3,i*3+3)),certificate=ceilings.certify(part,faces,cfg.gap);
  if(!certificate.valid)return no('cap-ceiling-'+certificate.reason);
  // Actual emitted rings and finite source queries, not a reconstructed floor.
  // Contact issuance snapshots these observations and every final triangle.
  const construction={kind:'support-cap',sheet:route.sheet,sourceFaces:faces.slice(),center:center.slice(),growth,rootWidth:bead,
   ...(emitted.materials?{materials:emitted.materials}:{}),
   roof:{sourceFaces:faces.slice()},sweeps:[{rings:wall,top,sourceFaces:faces.slice()}],floorOwners:()=>[]};
  issued.set(construction,Object.freeze({
   materialRoot:Object.freeze(root.map(t=>Object.freeze(t.map(p=>Object.freeze(p.slice()))))),
   root(capture,currentBuilt) {return roots.matchesCapture(capture)?roots.validate(root,owner,currentBuilt):{valid:false,reason:'wrong-root-generation'};},
   interfaces(triangles,gap=cfg.gap) {
    if(!ceilings.matches(certificate,triangles,gap))return {valid:false,reason:'changed-cap-ceiling'};
    const owners=new Set(certificate.owners);
    return Object.freeze({valid:true,resolve(h,face,triangle) {
     if(h.d<1e-8||(h.cosUp>.7?h.d<cfg.gap*.675:h.d<.205)||!(normalZ(source.triangles[face])<-.7))return null;
     const p=[h.x,h.y,h.z],q=closest(source.triangles[face],p);
     if(dist(closest(triangles[triangle],p),p)>E||Math.abs(dist(p,q)-h.d)>E)return null;
     const owner=owners.has(face)?face:source.adjacency[face].find(f=>{const edge=sharedEdge(source,face,f);return owners.has(f)&&edge&&onEdge(q,...edge);});
     return owner===undefined?null:{reason:'owned-complete-finite-cap-ceiling',owner};
    }});
   },
  }));
  const q={line:top.map(p=>[p[0],p[1],p[2]-cfg.gap]),span,height,traced:'support-cap',tines:0,partAttached:false,dependsOn:[proof.fin],construction};
  return {ok:true,verts,q};
 },
 });
}
