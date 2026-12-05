// Clearance, not seating: a connected original side patch and its actual
// external boundary own the captured floor. No normal chaining or model IDs.
import {E,normal,dist,sub,dot,onEdge,closest} from './geometry.js';
import {pairContact} from './boundary.js';
import {planeZ} from './envelope.js';
import {finiteSeparation} from './finite-separation.js';
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const length=a=>Math.hypot(...a),unit=a=>a.map(x=>x/length(a));
const edges=t=>t.map((a,i)=>[a,t[(i+1)%3]]);
const area=t=>length(cross(sub(t[1],t[0]),sub(t[2],t[0])));
function covers(intervals,lo,hi,tol){
 intervals.sort((a,b)=>a[0]-b[0]);let end=lo;
 for(const [a,b] of intervals){if(b<end)continue;if(a>end+tol)return false;end=Math.max(end,b);if(end>=hi-tol)return true;}return false;
}
// Split ONLY original finite collinear edges. Coordinates are not welded.
const key=p=>p.join(',');
const lerp=(a,b,t)=>a.map((x,i)=>x+t*(b[i]-x));
function collinear(a,b,p){
 const d=sub(b,a),w=sub(p,a);
 // Floating arithmetic error bound, not an ownership/proximity tolerance.
 return length(cross(d,w))<=32*Number.EPSILON*Math.max(1,length(d)*length(w));
}
function overlap(a,b,c,d){
 if(!collinear(a,b,c)||!collinear(a,b,d))return null;
 const v=sub(b,a),l=dot(v,v);if(!l)return null;
 const x=dot(sub(c,a),v)/l,y=dot(sub(d,a),v)/l;
 const lo=Math.max(0,Math.min(x,y)),hi=Math.min(1,Math.max(x,y));
 return hi>lo?[lo,hi]:null;
}
export function finitePatchBoundary(context,ids){
 const source=context.triangles;
 const es=ids.flatMap(f=>edges(source[f]).filter(([a,b])=>dist(a,b)>0).map(([a,b])=>({a,b,f,cuts:[{t:0,p:a},{t:1,p:b}]})));
 const adjacency=new Map(ids.map(f=>[f,new Set()]));
 const byFace=new Map(ids.map(f=>[f,[]]));
 es.forEach((e,i)=>byFace.get(e.f).push(i));
 // Only original finite collinear edges are compared. The broadphase pad
 // bounds the collinear predicate's arithmetic error, not a new tolerance.
 let extent=0;for(const t of source)for(const p of t)extent=Math.max(extent,Math.hypot(...p));
 for(let i=0;i<es.length;i++) {
  const a=es[i],pad=Math.max(E,32*Number.EPSILON*Math.max(1/dist(a.a,a.b),2*extent));
  if(!Number.isFinite(pad))return {valid:false,reason:'unbounded-edge-query',adjacency};
  for(const f of context.query([a.a,a.b,a.b],pad))for(const j of byFace.get(f)??[]){
  if(j>=i)continue;const b=es[j];if(a.f===b.f||!overlap(a.a,a.b,b.a,b.b))continue;
  adjacency.get(a.f).add(b.f);adjacency.get(b.f).add(a.f);
  for(const [x,y] of [[a,b],[b,a]])for(const p of [y.a,y.b]){
   const d=sub(x.b,x.a),t=dot(sub(p,x.a),d)/dot(d,d);
   if(t>0&&t<1)x.cuts.push({t,p});
  }
 }
 }
 const atoms=new Map();
 for(const e of es){e.cuts.sort((a,b)=>a.t-b.t);
  for(let i=1;i<e.cuts.length;i++){
   const a=e.cuts[i-1].p,b=e.cuts[i].p,ka=key(a),kb=key(b);if(ka===kb)continue;
   const id=ka<kb?ka+'|'+kb:kb+'|'+ka;
   if(!atoms.has(id))atoms.set(id,[]);atoms.get(id).push({a,b,face:e.f,sign:ka<kb?1:-1});
  }
 }
 const boundary=[];
 for(const group of atoms.values()){
  if(group.length===1)boundary.push(group[0]);
  else if(group.length!==2||group[0].sign===group[1].sign)return {valid:false,reason:'nonmanifold-or-inconsistent-patch-winding',adjacency};
 }
 const outgoing=new Map(),incoming=new Map();
 for(const e of boundary){const a=key(e.a),b=key(e.b);if(outgoing.has(a)||incoming.has(b))return {valid:false,reason:'branched-patch-boundary',adjacency};outgoing.set(a,e);incoming.set(b,e);}
 const unused=new Set(boundary),loops=[];
 while(unused.size){const first=unused.values().next().value,loop=[];let e=first;
  do{if(!e||!unused.delete(e))return {valid:false,reason:'open-patch-boundary',adjacency};loop.push(e);e=outgoing.get(key(e.b));}while(e!==first);
  loops.push(loop);
 }
 const n=normal(source[ids[0]]),areas=loops.map(loop=>loop.reduce((s,e)=>s+dot(cross(sub(e.a,source[ids[0]][0]),sub(e.b,source[ids[0]][0])),n)/2,0));
 return {valid:true,boundary,loops,areas,adjacency,holes:areas.filter(a=>a<0).length};
}
// Source-only preparation is shared across every candidate, owner and finite
// nearby pair in one immutable source generation. Never cache query witnesses.
const preparations=new WeakMap();
function preparePatch(context,face){
 const source=context.triangles;
 const fail=reason=>({valid:false,reason});
 if(!source[face]||!area(source[face]))return fail('singular-side-seed');
 const n=normal(source[face]),origin=source[face][0];
 for(let f=0;f<source.length;f++)if(f!==face&&area(source[f])&&source[f].every(p=>Math.abs(dot(sub(p,origin),n))<=E)&&dot(normal(source[f]),n)<0&&(pairContact(source[face],source[f])?.overlapArea??0)>0)return fail('opposed-overlapping-source-facets');
 if(Math.abs(n[2])>.7)return fail('not-side-patch');
 const possible=source.map((_,f)=>f).filter(f=>source[f].every(p=>Math.abs(dot(sub(p,origin),n))<=E)&&(!area(source[f])||dist(normal(source[f]),n)<=E));
 const real=possible.filter(f=>area(source[f])>0);
 const u=unit(sub(source[face][1],origin)),v=cross(n,u),xy=p=>[dot(sub(p,origin),u),dot(sub(p,origin),v)];
 const orient=(a,b,p)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
 function covered(a,b){
  const aa=xy(a),bb=xy(b),intervals=[];
  for(const f of real){const r=source[f].map(xy),s=Math.sign(orient(...r));let lo=0,hi=1;
   for(let i=0;i<3;i++){const x=r[i],y=r[(i+1)%3],tol=E*Math.hypot(y[0]-x[0],y[1]-x[1]),fa=s*orient(x,y,aa)+tol,fb=s*orient(x,y,bb)+tol;
    if(fa<0&&fb<0){hi=-1;break;}if(fa<0)lo=Math.max(lo,fa/(fa-fb));if(fb<0)hi=Math.min(hi,fa/(fa-fb));}
   if(lo<=hi)intervals.push([lo,hi]);
  }return covers(intervals,0,1,0);
 }
 const allowed=new Set(possible.filter(f=>area(source[f])||edges(source[f]).every(([a,b])=>covered(a,b))));
 const all=finitePatchBoundary(context,real);
 const graph=f=>[...(all.adjacency.get(f)??[]),...context.adjacency[f]].filter(f=>allowed.has(f));
 const component=(seed,predicate)=>{const set=new Set([seed]),queue=[seed];while(queue.length)for(const f of graph(queue.pop()))if(!set.has(f)&&predicate(f)){set.add(f);queue.push(f);}return set;};
 const patch=component(face,()=>true),ids=[...patch].filter(f=>area(source[f]));
 // An uncovered original zero-area facet touching this patch is not a bridge
 // and cannot silently be dropped from its provenance.
 for(const f of possible)if(!area(source[f])&&!allowed.has(f)&&(context.adjacency[f].some(a=>patch.has(a))||ids.some(i=>edges(source[i]).some(([a,b])=>edges(source[f]).some(([c,d])=>overlap(a,b,c,d))))))return fail('uncovered-degenerate-connector');
 for(let f=0;f<source.length;f++)if(area(source[f])&&dot(normal(source[f]),n)<0&&source[f].every(p=>Math.abs(dot(sub(p,origin),n))<=E)&&ids.some(i=>edges(source[i]).some(([a,b])=>edges(source[f]).some(([c,d])=>overlap(a,b,c,d)))))return fail('opposed-source-patch-winding');
 const boundary=finitePatchBoundary(context,ids);if(!boundary.valid)return fail(boundary.reason);
 if(boundary.holes||boundary.loops.length!==1)return fail('hole-or-disconnected-patch-boundary');
 return {valid:true,patch,ids,boundary,component,owners:new Map()};
}
export function proveLedgePatch(t,context,owner,face,gap,q,supportPoint){
 const source=context.triangles,fail=reason=>({valid:false,reason});
 if(!supportPoint||dist(closest(t,supportPoint),supportPoint)>E)return fail('wrong-support-query');
 const base={valid:finiteSeparation(t,context,owner,owner,1,gap,q)};
 if(!base.valid)return fail('finite-owner-separation-unproved');
 let cache=preparations.get(context);
 if(!cache){cache=new Map();preparations.set(context,cache);}
 let prepared=cache.get(face);
 if(!prepared){prepared=preparePatch(context,face);cache.set(face,prepared);}
 if(!prepared.valid)return prepared;
 const {patch,ids,boundary,component,owners}=prepared;
 const below=f=>source[f].every(p=>p[2]-planeZ(source[owner],p)<=E);
 if(!below(face))return fail('source-patch-straddles-owner-plane');
 let ownedPatch=owners.get(owner);
 if(!ownedPatch){
  const local=component(face,below),external=boundary.boundary.filter(e=>local.has(e.face));
  ownedPatch={local,external};owners.set(owner,ownedPatch);
 }
 const {local,external}=ownedPatch;
 const nearest=ids.map(f=>{const point=closest(source[f],supportPoint);return {face:f,point,distance:dist(point,supportPoint)};}).sort((a,b)=>a.distance-b.distance);
 if(!nearest.length||!Number.isFinite(nearest[0].distance))return fail('no-finite-patch-witness');
 q=nearest[0].point;
 const starts=external.filter(e=>onEdge(q,e.a,e.b));
 if(!starts.length)return {...fail('closest-point-not-external-boundary'),nearest:nearest[0],sourcePatch:[...patch]};
 // Walk finite original exterior portions in the locally below-floor patch.
 // Recessed ledges need not share an infinite supporting line.
 const reached=new Set(starts),todo=[...starts];
 while(todo.length){const e=todo.pop();for(const b of external)if(!reached.has(b)&&[e.a,e.b].some(p=>[b.a,b.b].some(q=>key(p)===key(q)))){reached.add(b);todo.push(b);}}
 const owned=[...reached].find(e=>edges(source[owner]).some(([a,b])=>overlap(e.a,e.b,a,b)));
 if(!owned)return fail('no-connected-owned-external-boundary');
 const sourceBounds=[...local].flatMap(f=>source[f].map(p=>p[2]-planeZ(source[owner],p))),maxSourceSide=Math.max(...sourceBounds);
 if(!Number.isFinite(maxSourceSide)||maxSourceSide>E)return fail('source-patch-straddles-owner-plane');
 return {...base,reason:'finite-owned-external-ledge-patch',face,sourcePatch:[...local],wholePatch:[...patch],coveredDegenerates:[...local].filter(f=>!area(source[f])),edge:[owned.a,owned.b],nearest:nearest[0],maxSourceSide,sourceBounds,boundaryLoops:boundary.loops.length,seatingProved:false};
}
