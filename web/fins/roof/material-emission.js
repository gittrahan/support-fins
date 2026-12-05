/** Construction only, NOT whole-roof acceptance. Each finite station interval
 * emits independently closed constituents. Their shared end faces and the crest
 * overlap are not a single manifold; the next-phase validator must establish
 * ownership, the complete exterior, source clearance and existing roots.
 *
 * Off uses the original six-corner boundary byte for byte. On, cut heights come
 * from the real crest/layer context. Both cuts clip the SAME original outer
 * facets, including their diagonals (a short cap grows from a compact root).
 * A flat crest expands the top width, deliberately changing the exterior.
 */
import {PROP} from '../../prop/config.js';
import {captureRoofSupports,roofSupportOwners,recordRoofSupportEmission} from './support-ownership.js';
import {crestKinds,crestCut,markInterface} from '../../prop/crest.js';
import {recordSupportSolid,markSupportRole} from '../../support-roles.js';
import {closedRoofBoundary} from './boundary.js';
import {cross,sub,dot} from './geometry.js';

export function rimBoundary(wall) {
 const out=[],tri=(a,b,c)=>out.push(a,c,b);
 for(let i=0;i+1<wall.length;i++)for(let j=0;j<6;j++) {
  const k=(j+1)%6;tri(wall[i][j],wall[i][k],wall[i+1][k]);tri(wall[i][j],wall[i+1][k],wall[i+1][j]);
 }
 // Two height bands, not a fan through re-entrant shoulders.
 for(const [a,b,c] of [[0,1,4],[0,4,5],[1,2,3],[1,3,4]]) {
  out.push(wall[0][a],wall[0][b],wall[0][c]);
  const end=wall.at(-1);out.push(end[a],end[c],end[b]);
 }
 return out;
}

const issued=new WeakMap();
const xyz=p=>[p[0],p[1],p[2]];
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const triangles=verts=>Array.from({length:verts.length/3},(_,i)=>verts.slice(3*i,3*i+3).map(xyz));
const no=(reason,station)=>({ok:false,reason:'roof-material-'+reason,...(station===undefined?{}:{station})});
const finite=p=>p?.length>=3&&xyz(p).every(Number.isFinite);
const midpoint=(a,b)=>a.map((x,k)=>(x+b[k])/2);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const atHeight=(a,b,z)=>{
 const t=(z-a[2])/(b[2]-a[2]);
 return {t,point:[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),z]};
};
// Raw, unrecorded four-corner boundary. Do not capture/tag anything until ALL
// requested sections have succeeded; there is no partial-body fallback.
export function roofMaterialBandBoundary(rings) {
 const out=[],tri=(a,b,c)=>out.push(a,c,b);
 for(let j=0;j<4;j++) {const k=(j+1)%4;
  tri(rings[0][j],rings[0][k],rings[1][k]);tri(rings[0][j],rings[1][k],rings[1][j]);}
 for(let j=1;j<3;j++) {tri(rings[0][0],rings[0][j+1],rings[0][j]);tri(rings[1][0],rings[1][j],rings[1][j+1]);}
 return out;
}
function nonzero(verts) {
 for(let i=0;i<verts.length;i+=3) {
  const [a,b,c]=verts.slice(i,i+3),u=b.map((x,k)=>x-a[k]),v=c.map((x,k)=>x-a[k]);
  if(!(Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])>1e-12))return false;
 }
 return true;
}

// Clip the ORIGINAL facets, not new quads between interpolated station rings.
// Coordinate IDs and a canonical edge cache make both incident triangles use
// the very same binary64 intersection. No welding, snapping or mesh repair.
export function clipRoofMaterialInterval(outer,sections,key,above) {
 const points=sections.flatMap(s=>s.sides.map(side=>side[key].point));
 const origin=points[0],raw=cross(sub(points[1],origin),sub(points[2],origin));
 if(!Number.isFinite(raw[2])||Math.abs(raw[2])<1e-12)return null;
 const normal=raw.map(x=>x/raw[2]),value=p=>dot(sub(p,origin),normal);
 const roundoff=p=>64*Number.EPSILON*normal.reduce((s,x,k)=>s+Math.abs(x)*(Math.abs(p[k])+Math.abs(origin[k])),0);
 if(points.some(p=>Math.abs(value(p))>roundoff(p)))return null;
 // Only a single upper cut is allowed: strictly above every shoulder and below
 // every top. A plane through an original vertex needs a different topology.
 for(const s of sections)for(let j=0;j<6;j++)
  if(!((j===2||j===3)?value(s.ring[j])>0:value(s.ring[j])<0))return null;
 const vertices=[],ids=new Map(),id=p=>{
  const key=p.join(',');if(!ids.has(key)){ids.set(key,vertices.length);vertices.push(p);}return ids.get(key);
 };
 outer.forEach(id);
 const edge=(a,b)=>a<b?a+':'+b:b+':'+a,intersections=new Map();
 // Retain the saved finite station cuts exactly (including their Z), rather
 // than recomputing them with the opposite edge order or a second formula.
 for(const s of sections)for(const side of s.sides)
  intersections.set(edge(id(side.edge[0]),id(side.edge[1])),side[key].point);
 const intersect=(p,q)=>{
  let a=id(p),b=id(q);if(a>b)[a,b]=[b,a];const k=edge(a,b);
  if(!intersections.has(k)) {
   const u=vertices[a],v=vertices[b],x=value(u),y=value(v),t=x/(x-y);
   if(!(t>0&&t<1))return null;
   intersections.set(k,u.map((x,k)=>x+t*(v[k]-x)));
  }
  return intersections.get(k);
 };
 const verts=[],facets=[],next=new Map(),incoming=new Set();
 for(let f=0;f<outer.length/3;f++) {
  const t=outer.slice(3*f,3*f+3),poly=[],on=new Set();
  for(let j=0;j<3;j++) {
   const p=t[j],q=t[(j+1)%3],a=above?value(p)>0:value(p)<0,b=above?value(q)>0:value(q)<0;
   if(a)poly.push(p);
   if(a!==b){const r=intersect(p,q);if(!r)return null;poly.push(r);on.add(r);}
  }
  for(let j=1;j+1<poly.length;j++){verts.push(poly[0],poly[j],poly[j+1]);facets.push(f);}
  for(let j=0;j<poly.length;j++) {
   const a=poly[j],b=poly[(j+1)%poly.length];
   if(on.has(a)&&on.has(b)) {
    // Reverse the side boundary to obtain the outward cap boundary.
    if(next.has(b)||incoming.has(a))return null;
    next.set(b,a);incoming.add(a);
   }
  }
 }
 if(next.size<3)return null;
 const contour=[],first=next.keys().next().value;let p=first;
 do {if(!p||contour.includes(p))return null;contour.push(p);p=next.get(p);}while(p!==first);
 if(contour.length!==next.size)return null; // multiple loops / holes are not supported
 const orient=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const between=(a,b,p)=>p[0]>=Math.min(a[0],b[0])&&p[0]<=Math.max(a[0],b[0])&&p[1]>=Math.min(a[1],b[1])&&p[1]<=Math.max(a[1],b[1]);
 for(let i=0;i<contour.length;i++)for(let j=0;j<i;j++) {
  if(i===j+1||(i===contour.length-1&&j===0))continue;
  const a=contour[i],b=contour[(i+1)%contour.length],c=contour[j],d=contour[(j+1)%contour.length];
  const x=orient(a,b,c),y=orient(a,b,d),u=orient(c,d,a),v=orient(c,d,b);
  if((x*y<0&&u*v<0)||(!x&&between(a,b,c))||(!y&&between(a,b,d))||(!u&&between(c,d,a))||(!v&&between(c,d,b)))return null;
 }
 // Ear clipping retains even collinear contour vertices: removing them would
 // leave a T junction against the split original facet. Refuse uncertain ears.
 const capStart=verts.length/3,remaining=contour.slice(),sign=above?-1:1;
 while(remaining.length>3) {
  let found=false;
  for(let i=0;i<remaining.length;i++) {
   const a=remaining[(i+remaining.length-1)%remaining.length],b=remaining[i],c=remaining[(i+1)%remaining.length];
   if(sign*orient(a,b,c)<=1e-12)continue;
   if(remaining.some(p=>p!==a&&p!==b&&p!==c&&
    [orient(a,b,p),orient(b,c,p),orient(c,a,p)].every(x=>sign*x>=-1e-14)))continue;
   verts.push(a,b,c);remaining.splice(i,1);found=true;break;
  }
  if(!found)return null;
 }
 if(sign*orient(...remaining)<=1e-12)return null;
 verts.push(...remaining);
 if(!nonzero(verts))return null;
 return {verts,clip:{plane:{origin,normal},contour,capStart,facets}};
}

// Snapshot only the semantic fields consumed by material partition/placement,
// once per shared record. Never freeze caller-owned vertices or role records.
const roleSnapshot=r=>({role:r.role,contact:r.contact?{
 direction:r.contact.direction.slice(),footprint:r.contact.footprint.map(xyz),
}:r.contact});
const sameArray=(a,b)=>Array.isArray(a)&&a.length===b.length&&b.every((x,i)=>
 Array.isArray(x)?sameArray(a[i],x):a[i]===x);
const sameRole=(r,s)=>r.role===s.role&&(s.contact?
 !!r.contact&&sameArray(r.contact.direction,s.contact.direction)&&sameArray(r.contact.footprint,s.contact.footprint):
 r.contact===s.contact);

/** Exact emission binding, not a clearance/root/manifold certificate. A copied
 * metadata object cannot issue a binding; moving final vertices invalidates it.
 * Flags, record identities AND mutable role/contact values must still match.
 */
export function roofMaterialEmissionMatches(materials,verts) {
 const r=issued.get(materials);
 return !!r&&r.out===verts&&verts.length===r.vertices.length&&verts.every((p,i)=>
  p===r.vertices[i]&&materials.vertices[i].every((x,k)=>p[k]===x)&&p[3]===r.flags[i]&&p[4]===r.roles[i])&&
  [...r.records].every(([record,snapshot])=>sameRole(record,snapshot));
}

/** Issuance copies the outer array. Authenticate that copy independently, while
 * retaining/rechecking the original private emission on EVERY validation call. */
export function roofMaterialCandidateMatches(materials,verts) {
 const r=issued.get(materials);
 return !!r&&roofMaterialEmissionMatches(materials,r.out)&&verts.length===r.vertices.length&&
  verts.every((p,i)=>p===r.vertices[i]);
}

/** cfg must be the build's resolved settings; crestPart and withLevels are set
 * by its caller just as for ordinary sweeps. Never override global material
 * settings to manufacture a requested crest. contacts are SOURCE contacts, not
 * the gap-lowered top. root/source observations remain non-authoritative data.
 */
export function emitRoofMaterialBody(wall,cfg,{kind,contacts=[],sourceFaces=[],root=null}={}) {
 const enabled=['flat','all'].includes(cfg.iface)&&cfg.ifaceLayers>0;
 if(!enabled) {
  const verts=rimBoundary(wall);recordSupportSolid(verts,0);
  return {ok:true,verts};
 }
 if(!['rim-plate','support-cap'].includes(kind))return no('unknown-section-kind');
 if(!Array.isArray(wall)||wall.length<2||wall.some(r=>r.length!==6||r.some(p=>!finite(p))))return no('invalid-sections');
 if(contacts.length!==wall.length||contacts.some(p=>!finite(p)))return no('missing-source-contacts');
 for(const key of ['iface','ifaceLayers','ifaceFlatDeg'])
  if(cfg[key]!==PROP[key])return no('crest-context-mismatch');
 if(!(cfg.th>0&&cfg.tip>0&&Number.isFinite(cfg.gap)))return no('invalid-settings');
 const kinds=crestKinds(contacts),sections=[];
 for(let i=0;i<wall.length;i++) {
  const original=wall[i].map(xyz),ring=original.map(p=>p.slice()),mode=kinds?.[i];
  const floor=Math.max(ring[1][2],ring[4][2]),top=ring[2][2];
  if(!(top>floor&&ring[3][2]===top&&ring[0][2]<ring[1][2]&&ring[5][2]<ring[4][2]))return no('invalid-section-heights',i);
  if(mode==='flat') {
   const center=midpoint(ring[2],ring[3]),width=distance(ring[2],ring[3]);
   if(!(width>0&&Number.isFinite(width)))return no('invalid-top-width',i);
   for(const j of [2,3])ring[j]=[center[0]+(ring[j][0]-center[0])*cfg.th/width,
    center[1]+(ring[j][1]-center[1])*cfg.th/width,top];
  }
  if(kind==='support-cap'&&[[1,2],[4,3]].some(([a,b])=>distance(ring[a],ring[b])>ring[b][2]-ring[a][2]+1e-7))
   return no('cap-growth-over-45-degrees',i);
  if(!mode){sections.push({original,ring,mode:null});continue;}
  // Use the upstream cut and overlap exactly, but NOT its taper relocation.
  const c=crestCut(top,floor,floor,mode,cfg.th,cfg.tip),bottom=c.ring((_w,z)=>z)[0];
  if(!(floor<bottom&&bottom<c.cut&&c.cut<top))return no('insufficient-finite-split',i);
  const sides=[[1,2],[4,3]].map(([a,b])=>({edge:[ring[a],ring[b]],
   cut:atHeight(ring[a],ring[b],c.cut),bottom:atHeight(ring[a],ring[b],bottom)}));
  if(sides.some(s=>![s.cut.t,s.bottom.t].every(t=>Number.isFinite(t)&&t>0&&t<1)))return no('nonfinite-edge-cut',i);
  const [p,n]=sides;
  sections.push({original,ring,mode,cut:c.cut,bottom,overlap:c.cut-bottom,sides,
   body:[ring[0],ring[1],p.cut.point,n.cut.point,ring[4],ring[5]],
   crest:[p.bottom.point,ring[2],ring[3],n.bottom.point]});
 }
 const bodies=[],crests=[],seams=[];
 // Bound mode transitions to their actual station interval. A full neighbouring
 // section must not taper down to a crest cut with no crest above it. Separate
 // closed intervals also avoid inventing zero-area transition/end-cap facets.
 for(let i=0;i+1<wall.length;i++) {
  const a=sections[i],b=sections[i+1],active=!!(a.mode&&b.mode);
  // An inactive interval retains its original geometry, including at a mode
  // boundary. The active neighbour owns its expanded flat top, not this body.
  const rings=active?[a.body,b.body]:[a.original,b.original];
  const outer=rimBoundary(active?[a.ring,b.ring]:rings);
  const body=active?clipRoofMaterialInterval(outer,[a,b],'cut',false):{verts:outer};
  if(!body)return no('invalid-cut-contour',i);
  bodies.push({role:'body',stations:[i,i+1],rings,...body});
  if(active) {
   const crest=clipRoofMaterialInterval(outer,[a,b],'bottom',true);
   if(!crest)return no('invalid-bottom-contour',i);
   crests.push({role:'interface',stations:[i,i+1],rings:[a.crest,b.crest],...crest});
   seams.push({body:i,interface:bodies.length /* assigned below */,stations:[i,i+1],
    cuts:[a.cut,b.cut],bottoms:[a.bottom,b.bottom],ownership:'interface-over-body'});
  }
 }
 const parts=[...bodies,...crests];
 for(let i=0;i<seams.length;i++)seams[i].interface=bodies.length+i;
 for(const p of parts) {
  if(!nonzero(p.verts))return no('degenerate-constituent',p.stations[0]);
  const boundary=closedRoofBoundary(triangles(p.verts));
  if(!boundary.valid)return no('invalid-constituent-'+boundary.reason,p.stations[0]);
 }
 const verts=[],constituents=[];
 for(const p of parts) {
  // Every constituent gets its OWN arrays and record/capture owner. In
  // particular never record the mixed body + already-tagged crest batch.
  const local=p.verts.map(xyz),start=verts.length;
  recordSupportSolid(local,0);
  if(p.role==='interface') {
   markSupportRole(local,0,'interface',{direction:[0,0,1],footprint:
    [p.rings[0][1],p.rings[1][1],p.rings[1][2],p.rings[0][2]].map(p=>[p[0],p[1],p[2]+cfg.gap])});
   markInterface(local);
  }
  verts.push(...local);
  constituents.push({role:p.role,stations:p.stations,vertexRange:[start,verts.length],
   triangleRange:[start/3,verts.length/3],rings:p.rings,...(p.clip?{clip:p.clip}:{})});
 }
 const materials=freeze({version:1,kind,validation:'construction-only',rangeUnit:'vertex',
  settings:{iface:cfg.iface,ifaceLayers:cfg.ifaceLayers,ifaceFlatDeg:cfg.ifaceFlatDeg,th:cfg.th,tip:cfg.tip,gap:cfg.gap},
  contacts:contacts.map(xyz),sourceFaces:[...sourceFaces],root:root===null?null:structuredClone(root),
  sections,constituents,seams,vertices:verts.map(xyz)});
 const roles=verts.map(p=>p[4]),records=new Map([...new Set(roles.filter(Boolean))].map(r=>[r,roleSnapshot(r)]));
 issued.set(materials,{out:verts,vertices:verts.slice(),flags:verts.map(p=>p[3]),roles,records});
 return {ok:true,verts,materials};
}

/** Observe the original sweepBetween emission, including cutWall primitives.
 * Never re-emit a substitute body, change settings, or infer owners from tags.
 * The callback is used only by the detached ordinary proposal constructor. */
export function captureOrdinaryRoofEmission(emit,out,from,sweep,sections,kinds,cfg) {
 if(!kinds){emit();return null;}
 const runs=[];
 const {value,capture}=captureRoofSupports(()=>{
  emit(run=>runs.push({first:run.first,sections:run.sections.map(r=>r.map(xyz)),
   vertexRange:[run.start-from,run.end-from]}));
  return {triangles:out.slice(from),padTriangles:[]};
 });
 const owners=roofSupportOwners(capture,value),verts=value.triangles;
 // Restore the same primitive ownership to an enclosing optional build capture.
 // Nested capture is observation, not permission to leave its output unknown.
 for(const group of owners.groups)recordRoofSupportEmission(group.triangles.flat());
 const ids=new Map(),key=t=>t.map(p=>{
  if(!ids.has(p))ids.set(p,ids.size);return ids.get(p);
 }).join(',');
 // Keep vertex identity here: the geometry helper deliberately copies XYZ.
 const indices=new Map();
 for(let i=0;i<verts.length;i+=3) {
  const k=key(verts.slice(i,i+3));
  if(!indices.has(k))indices.set(k,[]);
  indices.get(k).push(i/3);
 }
 const constituents=owners.groups.map(group=>{
  const faces=group.triangles.map(t=>indices.get(key(t))?.shift());
  const run=runs.find(r=>faces.every(i=>3*i>=r.vertexRange[0]&&3*i<r.vertexRange[1]));
  return {role:run?'interface':'body',indices:faces,...(run?{run:runs.indexOf(run)}:{})};
 });
 const materials=freeze({version:1,kind:'ordinary',validation:'construction-only',
  settings:{iface:cfg.iface,ifaceLayers:cfg.ifaceLayers,gap:cfg.gap,separateTines:cfg.separateTines},
  bodyRings:sweep.rings.map(r=>r.map(xyz)),sections:sections.map(r=>r?.map(xyz)??null),
  modes:kinds.slice(),runs,constituents,unknown:owners.unknown.length,vertices:verts.map(xyz)});
 const roles=verts.map(p=>p[4]),records=new Map([...new Set(roles.filter(Boolean))].map(r=>[r,roleSnapshot(r)]));
 issued.set(materials,{out:verts,vertices:verts.slice(),flags:verts.map(p=>p[3]),roles,records});
 return materials;
}
