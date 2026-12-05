/** Private constituent proof for constructor-issued material output. Not a union
 * manifold, caller certificate, or exemption from any source/support pair test. */
import {rimBoundary,clipRoofMaterialInterval} from './material-emission.js';
import {closedRoofBoundary} from './boundary.js';
import {roofCeilingCertificates} from './certificates.js';
import {area,clip,planeZ} from './envelope.js';
import {E,normal,closest,dist,onEdge,cross,sub,dot} from './geometry.js';
import {sharedEdge} from './finite-separation.js';
import {rimFootprint} from './rim-body.js';

const no=(reason,witness)=>({valid:false,reason:'material-'+reason,...(witness?{witness}:{})});
const equal=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&b.every((x,i)=>
 Array.isArray(x)?equal(a[i],x):a[i]===x);
const triangles=v=>Array.from({length:v.length/3},(_,i)=>v.slice(i*3,i*3+3));
const bottom=r=>[[r[0][0],r[1][0],r[1].at(-1)],[r[0][0],r[1].at(-1),r[0].at(-1)]];

/** Entire finite surface between a closed owner's upper/lower envelopes. Clip
 * ALL facet interiors, not only corners or an aggregate-volume intersection. */
function surfaceInOwner(surface,owner) {
 // These are the OUTWARD faces of a closed owner, not downward-facing model
 // ceilings. Steep sides can form part of its envelope too; do not apply the
 // contact-eligibility normal threshold from proveTriangle here.
 for(const sign of [-1,1]) {
  const faces=owner.filter(t=>normal(t)[2]*sign<-E);
  if(!faces.length)return false;
  for(const t of surface) {
   const total=area(t),cells=[];let covered=0;
   if(total<1e-12)return false;
   for(const face of faces) {
    const poly=clip(t,face),a=area(poly);if(a<1e-14)continue;
    for(const p of poly) {
     const z=planeZ(t,p),bound=planeZ(face,p);
     if(z===null||bound===null||!Number.isFinite(z)||!Number.isFinite(bound)||sign*(z-bound)<-E)return false;
    }
    cells.push(face);covered+=a;
   }
   if(Math.abs(covered-total)>E*E+total*1e-10)return false;
   for(let i=0;i<cells.length;i++)for(let j=0;j<i;j++)
    if(area(clip(clip(t,cells[i]),cells[j]))>E*E+total*1e-10)return false;
  }
 }
 return true;
}

/** The issuer already binds modes and saved cut heights. Independently replay
 * the actual finite-edge relationships, interval topology, ranges and seams. */
export function proveRoofMaterialConstituents(record) {
 const m=record.materials,c=record.construction,r=c.sweeps?.[0],part=record.triangles;
 if(m?.kind==='ordinary')return proveOrdinaryMaterialConstituents(record);
 if(!m||!['rim-plate','support-cap'].includes(m.kind)||m.kind!==c.kind||
    c.sweeps?.length!==1||!r||m.sections.length!==r.rings.length||m.sections.length<2)
  return no('sections-unproved');
 for(const [i,s] of m.sections.entries()) {
  if(!equal(s.original,r.rings[i])||s.ring.length!==6)return no('original-section-unproved',{station:i});
  const ring=s.original.map(p=>p.slice());
  if(s.mode==='flat') {
   const center=ring[2].map((v,k)=>(v+ring[3][k])/2),width=Math.hypot(ring[2][0]-ring[3][0],ring[2][1]-ring[3][1]);
   for(const j of [2,3])ring[j]=[center[0]+(ring[j][0]-center[0])*m.settings.th/width,
    center[1]+(ring[j][1]-center[1])*m.settings.th/width,ring[j][2]];
  }
  if(!equal(ring,s.ring))return no('expanded-section-unproved',{station:i});
  if(!s.mode)continue;
  if(!['flat','slope'].includes(s.mode)||!(Math.max(ring[1][2],ring[4][2])<s.bottom&&s.bottom<s.cut&&s.cut<ring[2][2])||
     s.overlap!==s.cut-s.bottom)return no('finite-cut-unproved',{station:i});
  const cuts=[],low=[];
  for(const [j,[a,b]] of [[1,2],[4,3]].entries()) {
   const side=s.sides[j];if(!equal(side.edge,[ring[a],ring[b]]))return no('finite-edge-unproved');
   for(const [key,z,out] of [['cut',s.cut,cuts],['bottom',s.bottom,low]]) {
    const t=(z-ring[a][2])/(ring[b][2]-ring[a][2]);
    const p=[ring[a][0]+t*(ring[b][0]-ring[a][0]),ring[a][1]+t*(ring[b][1]-ring[a][1]),z];
    if(!(t>0&&t<1)||side[key].t!==t||!equal(side[key].point,p))return no('finite-interpolation-unproved');
    out.push(p);
   }
  }
  if(!equal(s.body,[ring[0],ring[1],...cuts,ring[4],ring[5]])||
     !equal(s.crest,[low[0],ring[2],ring[3],low[1]]))return no('cut-section-unproved');
 }
 const count=m.sections.length-1,active=[];
 for(let i=0;i<count;i++)if(m.sections[i].mode&&m.sections[i+1].mode)active.push(i);
 if(m.constituents.length!==count+active.length||m.seams.length!==active.length)return no('incomplete-constituents');
 const parts=[];let end=0;
 for(const [i,p] of m.constituents.entries()) {
  const body=i<count,station=body?i:active[i-count],a=m.sections[station],b=m.sections[station+1];
  const rings=body?(a.mode&&b.mode?[a.body,b.body]:[a.original,b.original]):[a.crest,b.crest];
  const outer=rimBoundary(a.mode&&b.mode?[a.ring,b.ring]:rings);
  const clipped=a.mode&&b.mode?clipRoofMaterialInterval(outer,[a,b],body?'cut':'bottom',!body):null;
  if(a.mode&&b.mode&&!clipped)return no('cut-contour-unproved',{station});
  const expected=clipped?.verts??outer,[start,stop]=p.vertexRange;
  if(JSON.stringify(p.clip)!==JSON.stringify(clipped?.clip))return no('cut-metadata-unproved');
  if(p.role!==(body?'body':'interface')||!equal(p.stations,[station,station+1])||!equal(p.rings,rings)||
     start!==end||stop!==start+expected.length||!equal(p.triangleRange,[start/3,stop/3])||
     !equal(part.slice(start/3,stop/3).flat(),expected))return no('range-boundary-unproved',{constituent:i});
  const ts=part.slice(start/3,stop/3);
  if(ts.some(t=>!(Math.hypot(...cross(sub(t[1],t[0]),sub(t[2],t[0])))>1e-12)))return no('degenerate-constituent');
  const boundary=closedRoofBoundary(ts);
  if(!boundary.valid||boundary.components.length!==1||boundary.degenerates.length)return no('constituent-boundary-unproved',{constituent:i,reason:boundary.reason});
  let cap=[];
  if(p.clip) {
   const {plane,contour,capStart,facets}=p.clip;
   cap=ts.slice(capStart);
   // Independent geometry checks, not just deterministic replay: every exterior
   // piece lies on its original finite facet, and every closing triangle lies
   // on the actual cut plane. Closed-shell proof above checks all contour edges.
   for(let j=0;j<capStart;j++) {
    const face=outer.slice(3*facets[j],3*facets[j]+3);
    if(ts[j].some(p=>dist(closest(face,p),p)>E)||dot(normal(ts[j]),normal(face))<1-1e-10)
     return no('original-facet-unproved');
   }
   if(contour.length<3||cap.length!==contour.length-2||
      [...contour,...cap.flat()].some(p=>Math.abs(dot(sub(p,plane.origin),plane.normal))>E)||
      cap.some(t=>normal(t)[2]*(body?1:-1)<=0))return no('planar-cut-unproved');
  }
  parts.push({role:p.role,stations:p.stations,rings,triangles:boundary.source.triangles,cap,start:start/3,boundary});end=stop;
 }
 if(end!==part.length*3)return no('partial-ranges');
 for(const [i,station] of active.entries()) {
  const seam=m.seams[i],body=parts[station],crest=parts[count+i],a=m.sections[station],b=m.sections[station+1];
  if(seam.body!==station||seam.interface!==count+i||seam.ownership!=='interface-over-body'||
     !equal(seam.stations,[station,station+1])||!equal(seam.cuts,[a.cut,b.cut])||!equal(seam.bottoms,[a.bottom,b.bottom])||
     !surfaceInOwner(crest.cap,body.triangles))return no('complete-interface-attachment-unproved',{station});
 }
 return {valid:true,parts,bodies:parts.slice(0,count),interfaces:active.length};
}

/** Finite source coverage includes expanded tops, sidewalls, endcaps and cuts.
 * This is only pair ownership: the caller MUST test all source pairs/containment. */
export function roofMaterialInterfaces(context,record) {
 const {source,config:cfg}=context,part=record.triangles,m=record.materials,faces=m.sourceFaces;
 if(!faces.length||faces.some(f=>!source.contactEligible[f]))return no('ineligible-ceiling-owner');
 const certificate=roofCeilingCertificates(source).certify(part,faces,cfg.gap);
 if(!certificate.valid)return no('finite-ceiling-'+certificate.reason);
 const owners=new Set(certificate.owners),rim=m.kind==='rim-plate'&&rimFootprint(source.triangles,faces)(part.flat()).valid;
 return {valid:true,rimFootprint:rim,floorRoot:()=>no('no-model-root'),resolve(h,face,triangle) {
  const p=[h.x,h.y,h.z],q=closest(source.triangles[face],p);
  if(!(h.cosUp>0)||h.d<1e-8||(h.cosUp>.7?h.d<cfg.gap*.675:h.d<.205)||
     ![...p,...q,h.d,h.cosUp].every(Number.isFinite)||dist(closest(part[triangle],p),p)>E||Math.abs(dist(p,q)-h.d)>E)return null;
  const owner=owners.has(face)?face:source.adjacency[face].find(f=>{
   const edge=sharedEdge(source,face,f);return owners.has(f)&&edge&&onEdge(q,...edge);
  });
  return owner===undefined?null:{reason:'owned-material-finite-ceiling',owner};
 }};
}

export function proveRoofMaterialCapRoots(record,proof,capture,built) {
 const cap=record.supportCap;
 if(!cap)return no('missing-cap-root');
 const root=cap.root(capture,built);if(!root.valid)return root;
 // The compact root is authenticated by the cap constructor and checked against
 // the retained closed fin on EVERY call. Each interval's entire base, not one
 // incident vertex, must lie in that same root. No model-root substitution.
 const rb=closedRoofBoundary(cap.materialRoot);
 if(!rb.valid)return no('cap-root-boundary-unproved');
 for(const body of proof.bodies)if(!surfaceInOwner(bottom(body.rings),rb.source.triangles))
  return no('complete-cap-root-unproved',{stations:body.stations});
 return {valid:true,kind:'support-cap',fin:root.fin,bodies:proof.bodies.length,interfaces:proof.interfaces};
}

/** Captured production primitives, not an aggregate union or a tag partition.
 * Every emitted facet belongs to exactly one closed positive constituent. */
function proveOrdinaryMaterialConstituents(record) {
 const {materials:m,construction:c,triangles:ts}=record,r=c.sweeps?.[0];
 if(c.sweeps?.length!==1||!r||m.unknown||!equal(m.bodyRings,r.rings)||
    !equal(m.sections,r.crest)||m.sections.length!==r.rings.length)
  return no('ordinary-sections-unproved');
 const used=new Set(),parts=[];
 for(const p of m.constituents) {
  if(!p.indices.length||p.indices.some(i=>!Number.isInteger(i)||i<0||i>=ts.length||used.has(i)))
   return no('ordinary-ranges-unproved');
  p.indices.forEach(i=>used.add(i));
  const triangles=p.indices.map(i=>ts[i]),boundary=closedRoofBoundary(triangles);
  if(!boundary.valid||boundary.components.length!==1||boundary.degenerates.length)
   return no('ordinary-constituent-boundary-unproved',{constituent:parts.length,reason:boundary.reason});
  parts.push({...p,triangles:boundary.source.triangles,boundary,start:p.indices[0]});
 }
 if(used.size!==ts.length)return no('ordinary-partial-ranges');
 const bodies=parts.filter(p=>p.role==='body'),crests=parts.filter(p=>p.role==='interface');
 if(!bodies.length||crests.length!==m.runs.length)return no('ordinary-owners-unproved');
 const active=[];
 for(let i=0;i<m.sections.length;) {
  let j=i;while(j<m.sections.length&&m.sections[j])j++;
  if(j-i>=2)active.push([i,j]);i=j+1;
 }
 if(active.length!==m.runs.length)return no('ordinary-missing-contact');
 const attachments=[];
 for(const [index,run] of m.runs.entries()) {
  const [first,end]=active[index],crest=crests.find(p=>p.run===index);
  if(!crest||first!==run.first||!equal(run.sections,m.sections.slice(first,end))||
     !equal(crest.indices,Array.from({length:(run.vertexRange[1]-run.vertexRange[0])/3},(_,i)=>run.vertexRange[0]/3+i)))
   return no('ordinary-run-unproved');
  // Bind the real .01 overlap, the final crest top and the unmodified body cut.
  for(let i=first;i<end;i++) {
   const a=m.sections[i],b=r.rings[i];
   if(a.length!==4||b.length!==6||!['flat','slope'].includes(m.modes[i])||
      Math.abs(b[2][2]-a[0][2]-.01)>E||Math.abs(b[3][2]-a[3][2]-.01)>E||
      a[1][2]!==r.top[i][2]-c.config.gap||a[2][2]!==a[1][2])
    return no('ordinary-cut-unproved',{station:i});
  }
  const bottom=crest.triangles.filter(t=>normal(t)[2]<-E);
  const owner=bodies.find(p=>bottom.length&&surfaceInOwner(bottom,p.triangles));
  if(!owner)return no('ordinary-complete-interface-attachment-unproved',{run:index});
  attachments.push({child:parts.indexOf(crest),owner:parts.indexOf(owner),surface:bottom});
 }
 // Cutout rails/posts/cells also need actual finite attachment, not aggregate
 // volume or touching tags. Retain the actual facet indices; roots must account
 // for EVERY underside facet and cannot derive authority from an attachment cycle.
 for(const body of bodies)for(const owner of bodies)if(body!==owner) {
  const local=body.triangles.flatMap((t,i)=>normal(t)[2]<-E&&surfaceInOwner([t],owner.triangles)?[i]:[]);
  if(local.length)attachments.push({child:parts.indexOf(body),owner:parts.indexOf(owner),
   surface:local.map(i=>body.triangles[i]),indices:local.map(i=>body.indices[i])});
 }
 return {valid:true,parts,bodies,interfaces:crests.length,attachments};
}
