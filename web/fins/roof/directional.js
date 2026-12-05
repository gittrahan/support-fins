// Source-only finite directional preflight, NOT a slicer-path/deposition proof.
import {E, normal} from './geometry.js';
import {xyzTriangle} from './source.js';
import {clip, area, planeZ} from './envelope.js';
import {fillReach} from '../fill.js';
import {PROP} from '../../prop/config.js';
// Frozen printing-resolution selection proxy only; E and all clearance proofs stay unchanged.
const CONTACT_RESOLUTION = 0.01; // mm, not a minimum-clearance tolerance or slicing proof
const dot=(p,u,o)=> (p[0]-o[0])*u[0]+(p[1]-o[1])*u[1];
const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
const unique=a=>a.sort((a,b)=>a-b).filter((x,i,s)=>!i||x-s[i-1]>E);
export function union(a) {
 const out=[];
 for(const r of a.map(r=>r.slice()).sort((a,b)=>a[0]-b[0]||a[1]-b[1])) {
  if(r[1]-r[0]<=E)continue;
  const last=out.at(-1);if(last&&r[0]<=last[1]+E)last[1]=Math.max(last[1],r[1]);else out.push(r);
 }return out;
}
function gaps(roof,contacts) {
 const out=[];
 for(const [lo,hi] of roof) {let at=lo;
  for(const [a,b] of contacts) {if(b<=at||a>=hi)continue;if(a>at+E)out.push([at,Math.min(a,hi)]);at=Math.max(at,Math.min(b,hi));}
  if(hi>at+E)out.push([at,hi]);
 }return out;
}
// Finite intersection with a convex projected source/contact cell. Triangles are
// unioned only after clipping: holes and disconnected roof intervals stay holes.
function interval(poly,row) {
 const ts=[];
 for(let i=0;i<poly.length;i++) {
  const p=poly[i],q=poly[(i+1)%poly.length],a=dot(p,row.v,row.o)-row.s,b=dot(q,row.v,row.o)-row.s;
  if(Math.abs(a)<=E)ts.push(dot(p,row.u,row.o));
  if(a*b<0){const f=a/(a-b);ts.push(dot([p[0]+f*(q[0]-p[0]),p[1]+f*(q[1]-p[1])],row.u,row.o));}
 }return ts.length?[Math.min(...ts),Math.max(...ts)]:null;
}
function affineClip(poly,value) {
 const out=[];
 for(let i=0;i<poly.length;i++) {const p=poly[i],q=poly[(i+1)%poly.length],a=value(p),b=value(q);
  if(a>=0)out.push(p);if(a*b<0){const f=a/(a-b);out.push(p.map((x,k)=>x+f*(q[k]-x)));}
 }return out;
}
const bounds=t=>[Math.min(...t.map(p=>p[0])),Math.max(...t.map(p=>p[0])),Math.min(...t.map(p=>p[1])),Math.max(...t.map(p=>p[1]))];
function cells(source,faces,verts,gapSetting) {
 const out=[],roofs=faces.map(face=>({face,t:source[face],b:bounds(source[face])}));
 for(let i=0;i<verts.length;i+=3) {
  const t=verts.slice(i,i+3);
  if(!(normal(t)[2]>E))continue;
  const b=bounds(t);
  for(const roof of roofs) {
   const r=roof.b;if(b[1]<r[0]||r[1]<b[0]||b[3]<r[2]||r[3]<b[2])continue;
   let poly=clip(t,roof.t);if(area(poly)<=E*E)continue;
   const gap=p=>planeZ(roof.t,p)-planeZ(t,p);
   // Use the existing reachOf vertical upper window (1.5 mm), NOT a new
   // material/bridge gap threshold. Also preserve the actual configured gap.
   poly=affineClip(poly,p=>gap(p)-gapSetting+E);
   poly=affineClip(poly,p=>1.5-gap(p));
   if(area(poly)>E*E)out.push({poly,t,face:roof.face,roof:roof.t});
  }
 }return out;
}
function crosses(line,row) {
 const out=[];
 for(let i=1;i<line.length;i++) {
  const a=line[i-1],b=line[i],d=[b[0]-a[0],b[1]-a[1]],L=Math.hypot(...d);
  if(L<=E||Math.abs(cross(row.u,d))/L<=E)continue; // no parallel proximity contact
  const x=dot(a,row.v,row.o),y=dot(b,row.v,row.o),raw=(row.s-x)/(y-x);
  // Inclusive finite endpoints use the existing geometric E, in millimeters.
  if(raw*L < -E || (raw-1)*L > E)continue;
  const f=Math.max(0,Math.min(1,raw));
  const p=a.map((x,k)=>x+f*(b[k]-x));out.push({p,t:dot(p,row.u,row.o)});
 }return out;
}
function contacts(wall,cs,row,gapSetting) {
 const xs=crosses(wall.line??[],row);if(!xs.length)return [];
 const out=[];
 for(const c of cs) {const span=interval(c.poly,row);if(!span||span[1]-span[0]<=E)continue;
  // Cross the actual finite upward top cell, not merely the coarse reach window.
  // Source-derived finite-width trimming can lower a top below its recorded line
  // by sub-resolution amounts. Compare those heights at printing resolution,
  // but permit only the band ABOVE the saved gap (lower bound still uses E).
  if(xs.some(x=>{
   if(x.t<span[0]-E||x.t>span[1]+E)return false;
   const top=planeZ(c.t,x.p),gap=planeZ(c.roof,x.p)-top;
   return Math.abs(top-x.p[2])<=CONTACT_RESOLUTION &&
    gap>=gapSetting-E && gap<=gapSetting+CONTACT_RESOLUTION;
  }))out.push(span);
 }return union(out);
}
function directions(source,faces,walls) {
 const dirs=[],edges=new Map();
 const add=d=>{const l=Math.hypot(...d);if(l<=E)return;let u=d.map(x=>x/l);if(u[0]<-E||(Math.abs(u[0])<=E&&u[1]<0))u=u.map(x=>-x);
  if(!dirs.some(v=>Math.abs(cross(u,v))<=E))dirs.push(u);};
 for(const id of faces) {const t=source[id];for(let i=0;i<3;i++) {const a=t[i],b=t[(i+1)%3],key=[JSON.stringify(a),JSON.stringify(b)].sort().join('|'),e=edges.get(key);if(e)e.n++;else edges.set(key,{a,b,n:1});}}
 // Actual finite sheet boundary extents, not triangulation diagonals or world axes.
 for(const {a,b,n} of edges.values())if(n===1)add([b[0]-a[0],b[1]-a[1]]);
 for(const w of walls)for(let i=1;i<(w.line?.length??0);i++) {const a=w.line[i-1],b=w.line[i];add([a[1]-b[1],b[0]-a[0]]);}
 return dirs.sort((a,b)=>Math.atan2(a[1],a[0])-Math.atan2(b[1],b[0]));
}
const stats=(rows,span)=>{
 let score=0,maxGap=0,excessRuns=0;
 for(const row of rows)for(const [a,b] of gaps(row.roof,row.contacts)) {const len=b-a,excess=Math.max(0,len-span);score+=excess*excess;maxGap=Math.max(maxGap,len);if(excess>E)excessRuns++;}
 return {score,maxGap,excessRuns,traverses:rows.length,allowedSpan:span};
};
/** Resolve once, before any trial. Invalid settings never silently grant gain. */
export function benefitSettings(opts = {}, config = PROP) {
 const coverage=opts.coverage ?? .5, gap=config.gap;
 if(!Number.isFinite(coverage)||coverage<0||coverage>1||!Number.isFinite(gap)||gap<=0)
  throw new RangeError('Invalid roof benefit settings');
 const reach=fillReach(coverage);
 if(!Number.isFinite(PROP.maxUnsupportedSpan)||PROP.maxUnsupportedSpan<=0||!Number.isFinite(reach)||reach<=0)
  throw new RangeError('Invalid roof reach settings');
 return Object.freeze({coverage,gap,reach});
}
const freeze=value=> {
 if(value && typeof value==='object') {Object.values(value).forEach(freeze);Object.freeze(value);}
 return value;
};
export function benefitVertices(verts) {
 if(!Array.isArray(verts)||verts.length%3)throw new TypeError('Expected triangle vertices');
 const out=[];
 for(let i=0;i<verts.length;i+=3)out.push(...xyzTriangle(verts.slice(i,i+3)));
 return Object.freeze(out);
}
export function benefitLine(line=[]) {
 if(!Array.isArray(line))throw new TypeError('Expected contact line');
 return Object.freeze(line.map(p=>xyzTriangle([p,p,p])[0]));
}

/** Pure finite source-only proxy, NOT a slicer prediction or clearance proof.
 * source is a triangle array or createRoofSource context. Proposal descriptors
 * use {sourceFaces, sheet, line}. built.triangles is a vertex array and fin
 * triRanges are vertex offsets, just as in the engine. Inputs are snapshotted.
 * propose() returns a new state; it NEVER installs it, even when improved.
 */
export function directionalCoverage(input,proposals,built,opts={},config=PROP) {
 const settings=benefitSettings(opts,config), source=(input.triangles??input).map(t=>xyzTriangle(t));
 const eligible=input.contactEligible?.slice();
 if(eligible && eligible.length!==source.length)throw new RangeError('Invalid contact mask');
 const wallCopy=q=> {
  if(!Array.isArray(q.sourceFaces)||!q.sourceFaces.length||q.sourceFaces.some(f=>
   !Number.isInteger(f)||f<0||f>=source.length||!(normal(source[f])[2]<-E)||eligible?.[f]===false))
   throw new RangeError('Invalid directional source faces');
  if(q.sheet!=null && typeof q.sheet!=='string' && !Number.isFinite(q.sheet))throw new TypeError('Invalid sheet');
  return {sheet:q.sheet??JSON.stringify(q.sourceFaces),sourceFaces:[...new Set(q.sourceFaces)].sort((a,b)=>a-b),line:benefitLine(q.line)};
 };
 const sheets=new Map();
 for(const proposal of proposals) {
  const q=wallCopy(proposal),key=q.sheet,s=sheets.get(key)??{key,faces:new Set(),walls:[]};
  for(const f of q.sourceFaces)s.faces.add(f);
  s.walls.push(q);sheets.set(key,s);
 }
 const vertices=benefitVertices(built.triangles), fins=built.fins.map(fin=> {
  const verts=[];
  for(const range of fin.triRanges??[]) {
   if(!Array.isArray(range)||range.length!==2||!range.every(Number.isInteger)||
      range[0]<0||range[1]<range[0]||range[1]>vertices.length||range.some(n=>n%3))
    throw new RangeError('Invalid fin triangle range');
   verts.push(...vertices.slice(...range));
  }
  return {line:benefitLine(fin.line),verts};
 });
 let rows=[];const sheetRows=[];
 for(const sheet of sheets.values()) {
  const faces=[...sheet.faces].sort((a,b)=>a-b);
  const o=source[faces[0]][0],vertices=faces.flatMap(f=>source[f]),local=[];
  for(const u of directions(source,faces,sheet.walls)) {
   const v=[-u[1],u[0]],critical=unique(vertices.map(p=>dot(p,v,o))),positions=unique([...critical,...critical.slice(1).map((x,i)=>(x+critical[i])/2)]);
   for(const s of positions) {const row={sheet:sheet.key,faces,u,v,o,s,contacts:[]};row.roof=union(faces.map(f=>interval(source[f],row)).filter(Boolean));if(row.roof.length)local.push(row);}
  }
  for(const fin of fins) {
   const cs=cells(source,faces,fin.verts,settings.gap);
   for(const row of local)row.contacts=union([...row.contacts,...contacts(fin,cs,row,settings.gap)]);
  }
  rows.push(...local);sheetRows.push({sheet:sheet.key,faces});
 }
 const span=2*settings.reach;
 function state(rows) {
  return Object.freeze({
   measure:()=>stats(rows,span),
   propose(proposal,vertices) {
    const wall=wallCopy(proposal),sheet=sheets.get(wall.sheet),verts=benefitVertices(vertices);
    if(!sheet||wall.sourceFaces.some(f=>!sheet.faces.has(f)))throw new RangeError('Unregistered directional sheet');
    const cs=new Map(sheetRows.map(s=>[s.sheet,cells(source,s.faces,verts,settings.gap)]));
    const next=rows.map(row=>({...row,contacts:union([...row.contacts,...contacts(wall,cs.get(row.sheet),row,settings.gap)])}));
    const before=stats(rows,span),after=stats(next,span),changed=[];
    for(let i=0;i<rows.length;i++) {const a=stats([rows[i]],span),b=stats([next[i]],span);if(b.score<a.score-E)changed.push({sheet:rows[i].sheet,faces:rows[i].faces,origin:rows[i].o,direction:rows[i].u,offset:rows[i].s,roof:rows[i].roof,before:gaps(rows[i].roof,rows[i].contacts),after:gaps(next[i].roof,next[i].contacts)});}
    return Object.freeze({metrics:freeze({before,after,improved:after.score<before.score-E,changedTraverses:changed.length,witness:changed[0]??null}),next:state(next)});
   }
  });
 }
 return state(rows);
}
