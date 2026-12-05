/** Finite triangle contact predicates. Shared vertices alone never excuse an
 * intersection. Tolerances are the frozen E=1e-7 predicates, without repair. */
import {E,I,O,sub,dot,cross,dist,normal as triangleNormal,topology,insidePart} from './geometry.js';
import {createRoofSource} from './source.js';
const lerp=(a,b,t)=>a.map((x,i)=>x+t*(b[i]-x));
// Only createRoofSource's owned XYZ snapshots enter this table. Frozen caller
// arrays/getters are not authority. Reuse arithmetic, never contact results:
// every pair and every first-failure witness still follows the original order.
const contactGeometry=new WeakMap();
const length=a=>Math.hypot(...a),triangleArea=t=>length(cross(sub(t[1],t[0]),sub(t[2],t[0])));
const triangleEdges=t=>t.map((p,i)=>[p,t[(i+1)%3]]);
const area=t=>contactGeometry.get(t)?.area??triangleArea(t);
const normal=t=>contactGeometry.get(t)?.normal??triangleNormal(t);
const edges=t=>contactGeometry.get(t)?.edges??triangleEdges(t);
function prepareContactGeometry(triangles) {
 for(const t of triangles)if(!contactGeometry.has(t)) {
  const es=triangleEdges(t);
  contactGeometry.set(t,{area:triangleArea(t),normal:triangleNormal(t),edges:es,
   unique:t.filter((p,i)=>!t.slice(0,i).some(q=>samePoint(p,q))),incident:new Map(),
   edgeData:es.map(([a,b])=>{const d=sub(b,a);return {a,b,d,l:dot(d,d),length:dist(a,b)};}),
   lo:[0,1,2].map(k=>Math.min(t[0][k],t[1][k],t[2][k])),
   hi:[0,1,2].map(k=>Math.max(t[0][k],t[1][k],t[2][k]))});
 }
}
export function edgePoint(p,a,b){const d=sub(b,a);return preparedEdgePoint(p,a,b,d,dot(d,d));}
function preparedEdgePoint(p,a,b,d,l){if(l<1e-24)return dist(p,a)<=E;let u=Math.max(0,Math.min(1,dot(sub(p,a),d)/l));return dist(p,lerp(a,b,u))<=E;}
const boundary=(p,t)=>{
 const g=contactGeometry.get(t);
 return g?g.edgeData.some(({a,b,d,l})=>preparedEdgePoint(p,a,b,d,l)):
  edges(t).some(([a,b])=>edgePoint(p,a,b));
};
function within(p,t){if(area(t)<1e-12)return boundary(p,t);let n=normal(t);return Math.abs(dot(sub(p,t[0]),n))<=E&&(contactGeometry.has(t)?contactGeometry.get(t).edgeData.every(({a,d,length})=>dot(cross(d,sub(p,a)),n)>=-E*length):edges(t).every(([a,b])=>dot(cross(sub(b,a),sub(p,a)),n)>=-E*dist(a,b)));}
function unique(ps){return ps.filter((p,i)=>!ps.slice(0,i).some(q=>dist(p,q)<1e-9));}
function planeCuts(a,b){let n=normal(b),out=[];for(const [p,q] of edges(a)){let x=dot(sub(p,b[0]),n),y=dot(sub(q,b[0]),n);if(Math.abs(x)<=E&&within(p,b))out.push(p);if(x*y<0){let r=lerp(p,q,x/(x-y));if(within(r,b))out.push(r);}}return out;}
function coplanar(a,b){let n=normal(b),poly=a;
 for(const [u,v] of edges(b)){let next=[];const side=p=>dot(cross(sub(v,u),sub(p,u)),n);for(let i=0;i<poly.length;i++){let p=poly[i],q=poly[(i+1)%poly.length],x=side(p),y=side(q);if(x>=-1e-10)next.push(p);if((x>=0)!==(y>=0))next.push(lerp(p,q,x/(x-y)));}poly=unique(next);if(!poly.length)break;}
 let ar=0;for(let i=1;i<poly.length-1;i++)ar+=area([poly[0],poly[i],poly[i+1]])/2;
 return {points:poly,overlapArea:ar};}
// Exact finite supporting faces, not a shared-vertex exemption. A convex
// triangle meets a supporting plane only in its on-plane vertices/edge.
const samePoint=(p,q)=>p.every((x,k)=>x===q[k]);
function finiteBoundary(a,b,points,proof){
 return {kind:'shared-geometric-boundary',points,overlapArea:0,
  degenerate:area(a)<1e-12||area(b)<1e-12,finiteBoundaryProof:proof};
}
function strictSide(p,o,n){
 // n is a proposed, stored binary64 plane normal (rounding its construction
 // is harmless). Bound all subtraction/product/sum error in n dot (p-o).
 // 8*epsilon is conservative for these operations; the subnormal floor is
 // arithmetic error, NOT a spatial tolerance. Uncertain/overflow => no proof.
 const value=dot(sub(p,o),n);
 const magnitude=n.reduce((s,x,k)=>s+Math.abs(x)*(Math.abs(p[k])+Math.abs(o[k])),0);
 const error=8*Number.EPSILON*magnitude+16*Number.MIN_VALUE;
 return Number.isFinite(value)&&Number.isFinite(error)&&Math.abs(value)>error?Math.sign(value):0;
}
// Lazy incident-plane self evaluations depend on one owned triangle only.
// Other-triangle evaluations still run for every pair in the original order.
function incidentGeometry(t,o) {
 const g=contactGeometry.get(t);
 if(!g)return null;
 const vertex=t.find(p=>p.every((x,k)=>Object.is(x,o[k])));
 if(!vertex)return null; // Preserve signed-zero arithmetic of the pair's origin.
 if(!g.incident.has(vertex)) {
  const points=t.filter(p=>!samePoint(p,o));
  g.incident.set(vertex,{points,planes:points.map(p=>{
   const n=sub(p,o);return {n,sides:points.map(q=>strictSide(q,o,n))};
  })});
 }
 return g.incident.get(vertex);
}
function finiteContact(a,b){
 const ag=contactGeometry.get(a),bg=contactGeometry.get(b);
 for(let k=0;k<3;k++){
  const amin=ag?ag.lo[k]:Math.min(a[0][k],a[1][k],a[2][k]),amax=ag?ag.hi[k]:Math.max(a[0][k],a[1][k],a[2][k]);
  const bmin=bg?bg.lo[k]:Math.min(b[0][k],b[1][k],b[2][k]),bmax=bg?bg.hi[k]:Math.max(b[0][k],b[1][k],b[2][k]);
  if(!Number.isFinite(amin)||!Number.isFinite(amax)||!Number.isFinite(bmin)||!Number.isFinite(bmax))continue;
  if(amax<bmin||bmax<amin)return null;
  // A triangle lying in the plane needs the full algorithm.
  if(amin===amax||bmin===bmax)continue;
  const plane=amax===bmin?amax:bmax===amin?bmax:undefined;
  if(plane===undefined)continue;
  const af=a.filter(p=>p[k]===plane),bf=b.filter(p=>p[k]===plane);
  if(af.length===1&&bf.length===1){
   if(!samePoint(af[0],bf[0]))return null;
   return finiteBoundary(a,b,af,{kind:'exact-coordinate-plane',axis:k});
  }
  // Only an identical full edge is supported here, never guessed polygons
  // or approximate collinearity / point-in-edge tests.
  if(af.length===2&&bf.length===2&&af.every(p=>bf.some(q=>samePoint(p,q))))
   return finiteBoundary(a,b,af,{kind:'exact-coordinate-plane',axis:k});
 }
 const shared=ag?ag.unique.filter(p=>b.some(q=>samePoint(p,q))):
  a.filter((p,i)=>!a.slice(0,i).some(q=>samePoint(p,q))&&b.some(q=>samePoint(p,q)));
 if(shared.length===1){
  const o=shared[0],ai=incidentGeometry(a,o),bi=incidentGeometry(b,o),
   aa=ai?ai.points:a.filter(p=>!samePoint(p,o)),bb=bi?bi.points:b.filter(p=>!samePoint(p,o));
  if(aa.length===2&&bb.length===2)for(let k=0;k<4;k++){
   const own=k<2?ai:bi,plane=own?.planes[k%2],n=plane?plane.n:sub(k<2?aa[k]:bb[k-2],o),
    sa=k<2&&plane?plane.sides:aa.map(q=>strictSide(q,o,n)),
    sb=k>=2&&plane?plane.sides:bb.map(q=>strictSide(q,o,n));
   if(sa[0]!==0&&sa.every(s=>s===sa[0])&&sb.every(s=>s===-sa[0]))
    return finiteBoundary(a,b,[o],{kind:'strict-incident-halfspaces',normal:n.slice()});
  }
 }
 return undefined; // No sufficient proof; retain the full intersection test.
}
export function pairContact(a,b){
 const finite=finiteContact(a,b);if(finite!==undefined)return finite;
 let da=area(a)<1e-12,db=area(b)<1e-12,points=[],overlapArea=0;
 if(da||db){let d=da?a:b,t=da?b:a;points=d.filter(p=>within(p,t));if(!db||!da){if(d.every(p=>Math.abs(dot(sub(p,t[0]),normal(t)))<=E))points.push(...coplanar(d,t).points);else points.push(...planeCuts(d,t));for(const p of t)if(boundary(p,d))points.push(p);} }
 else if(length(cross(normal(a),normal(b)))<1e-10){if(Math.abs(dot(sub(a[0],b[0]),normal(b)))>E)return null;({points,overlapArea}=coplanar(a,b));}
 else points=[...planeCuts(a,b),...planeCuts(b,a)];
 points=unique(points);if(!points.length)return null;
 const probes=[...points];for(let i=0;i<points.length;i++)for(let j=0;j<i;j++)probes.push(lerp(points[i],points[j],.5));
 const interior=overlapArea>1e-10||probes.some(p=>(!da&&!boundary(p,a))||(!db&&!boundary(p,b)));
 return {kind:interior?'interior-crossing-or-overlap':'shared-geometric-boundary',points,overlapArea,degenerate:da||db};
}

// Frozen boundary-representation proof: every degenerate segment is covered
// along its WHOLE extent by existing nondegenerate edges. The index only prunes
// disjoint bounds. Facets remain in incidence, volume, contact and source checks;
// this is not mesh repair, facet deletion, or a shared-vertex exemption.
function boundaryCovered(t,source) {
 const [a,b]=edges(t).slice().sort((a,b)=>dist(...b)-dist(...a))[0];
 const d=sub(b,a),l=dot(d,d),ranges=[];
 const nearby=source.query(t,E).map(i=>source.triangles[i]);
 if(l<1e-24)return nearby.some(t=>area(t)>1e-12&&boundary(a,t));
 for(const tri of nearby)if(area(tri)>1e-12)for(const [u,v] of edges(tri)) {
  const x=dot(sub(u,a),d)/l,y=dot(sub(v,a),d)/l;
  if(dist(u,lerp(a,b,x))<=E&&dist(v,lerp(a,b,y))<=E)
   ranges.push([Math.max(0,Math.min(x,y)),Math.min(1,Math.max(x,y))]);
 }
 ranges.sort((a,b)=>a[0]-b[0]);let end=0;
 for(const [x,y] of ranges){if(x>end+1e-10)break;end=Math.max(end,y);}
 return end>=1-1e-10;
}

/** Closed, oriented, positive components, with exact edge incidence. The index
 * is built on an immutable XYZ snapshot, never on mutable caller arrays. No
 * boundary repair, vertex welding or all-source-pairs matrix is used. */
// Only snapshots allocated here (or by the successful proof's source index)
// are reusable. Object.freeze on an arbitrary caller, including getters, is NOT
// provenance. No mutable input or construction/support authority is cached.
const boundarySnapshots = new WeakMap();
export function roofBoundarySnapshot(triangles) {
 if(boundarySnapshots.has(triangles))return triangles;
 const snapshot=Object.freeze(triangles.map(t=>
  Object.freeze(t.map(p=>Object.freeze([p[0],p[1],p[2]])))));
 boundarySnapshots.set(snapshot,{proof:null});
 return snapshot;
}
export function closedRoofBoundary(triangles) {
 const entry=boundarySnapshots.get(triangles);
 if(entry?.proof)return entry.proof;
 const proof=proveClosedRoofBoundary(triangles);
 if(entry)entry.proof=proof;
 if(proof.valid)boundarySnapshots.set(proof.source.triangles,{proof});
 return proof;
}
function proveClosedRoofBoundary(triangles) {
 // Cached refusals must be just as immutable as successful proof snapshots.
 const no=(reason,witness)=>{
  if(witness){for(const value of Object.values(witness))if(Array.isArray(value))Object.freeze(value);Object.freeze(witness);}
  return Object.freeze({valid:false,reason,...(witness?{witness}:{})});
 };
 let source;try {source=createRoofSource(triangles);} catch {return no('invalid-xyz');}
 const ts=source.triangles;
 prepareContactGeometry(ts);
 if(!ts.length)return no('empty-boundary');
 const edges=new Map(),parent=ts.map((_,i)=>i),degenerates=[];
 const root=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
 for(let i=0;i<ts.length;i++) {
  if(area(ts[i])<1e-12) {
    if(!boundaryCovered(ts[i],source))return no('uncovered-degenerate-boundary',{face:i});
    degenerates.push(i);
   }
  for(let k=0;k<3;k++){
   const a=ts[i][k].join(','),b=ts[i][(k+1)%3].join(','),key=a<b?a+'|'+b:b+'|'+a;
   if(!edges.has(key))edges.set(key,[]);
   edges.get(key).push({face:i,sign:a<b?1:-1});
  }
 }
 for(const incidences of edges.values()) {
  if(incidences.length!==2||incidences[0].sign===incidences[1].sign)
   return no('open-or-nonmanifold-boundary',{faces:incidences.map(e=>e.face)});
  parent[root(incidences[0].face)]=root(incidences[1].face);
 }
 const groups=new Map();
 ts.forEach((_,i)=>{const r=root(i);if(!groups.has(r))groups.set(r,[]);groups.get(r).push(i);});
 const components=[];
 for(const ids of groups.values()) {
  // Translation-local volume avoids cancellation from world-coordinate offsets.
  const origin=ts[ids[0]][0];let volume=0;
  for(const i of ids)volume+=dot(sub(ts[i][0],origin),cross(sub(ts[i][1],origin),sub(ts[i][2],origin)))/6;
  if(!(volume>0)||!Number.isFinite(volume))return no('nonpositive-boundary',{face:ids[0]});
  components.push(Object.freeze({ids:Object.freeze(ids),point:origin,volume}));
 }
 let tested=0;
 for(let i=0;i<ts.length;i++)for(const j of source.query(ts[i],E))if(j<i) {
  tested++;const contact=pairContact(ts[i],ts[j]);if(!contact)continue;
  if(contact.kind!=='shared-geometric-boundary')return no('self-intersection',{faces:[i,j]});
  // Even boundary-only contact between different shells is not closed ownership.
  if(root(i)!==root(j))return no('touching-components',{faces:[i,j]});
  // pairContact proves the finite intersection lies on BOTH geometric
  // boundaries. Exact combinatorial shared vertices are not required (a
  // covered zero-area facet may span several existing boundary edges).
 }
 // Intersection-free boundaries can still enclose each other. Positive nested
 // shells are overlapping solids, not holes; negative shells were refused above.
 const tops=components.map(c=>topology(c.ids.map(i=>ts[i])));
 for(let i=0;i<components.length;i++)for(let j=0;j<i;j++)
  if(insidePart(tops[i],I,O,...components[j].point)||insidePart(tops[j],I,O,...components[i].point))
   return no('nested-components',{components:[i,j]});
 return Object.freeze({valid:true,source,components:Object.freeze(components),degenerates:Object.freeze(degenerates),tested});
}
