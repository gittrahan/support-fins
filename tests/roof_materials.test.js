// Procedural emission tests only. No registering test modules or private models.
import {PROP} from '../web/prop/config.js';
import {crestPart,crestCut,splitInterface} from '../web/prop/crest.js';
import {withLevels,firstLayerLevels} from '../web/prop/levels.js';
import {footFor} from '../web/prop/sweep.js';
import {rimPlateBody} from '../web/fins/roof/rim-body.js';
import {emitRoofMaterialBody,roofMaterialEmissionMatches} from '../web/fins/roof/material-emission.js';
import {emitSupportCapBody,rootBox,createSupportCapBuilder,supportCapRecord} from '../web/fins/roof/support-caps.js';
import {createRoofSource,normalZ} from '../web/fins/roof/source.js';
import {closedRoofBoundary} from '../web/fins/roof/boundary.js';
import {captureRoofSupports,roofSupportOwners} from '../web/fins/roof/support-ownership.js';
import {recordSupportSolid,markSupportRole,moveSupportTriangles} from '../web/support-roles.js';
import {surfaceZsAt} from '../web/prop/surface.js';
import {partitionSupportMaterials} from '../web/support-materials.js';
import {writePlate3MF,readThreeMF,scanXML} from '../web/threemf.js';
import {unzip} from '../web/zip.js';

const assert=(p,m='assertion failed')=>{if(!p)throw Error(m);};
const eq=(a,b)=>assert(JSON.stringify(a)===JSON.stringify(b),'different values');
const near=(a,b,e=1e-10)=>assert(Math.abs(a-b)<e,`${a} != ${b}`);
const xyz=vs=>vs.map(p=>p.slice(0,3));
const tris=vs=>Array.from({length:vs.length/3},(_,i)=>xyz(vs.slice(3*i,3*i+3)));
// Plain XML/topology helpers also used by support_material_export.test.js.
function writtenMeshes(xml) {
  const meshes = []; let current;
  scanXML(xml, (tag, a) => {
    if (tag === 'object') current = { name: a.name, vertices: [], faces: [] };
    if (tag === 'vertex') current.vertices.push(['x', 'y', 'z'].map((k) => Number(a[k])));
    if (tag === 'triangle') current.faces.push(['v1', 'v2', 'v3'].map((k) => Number(a[k])));
  }, (tag) => { if (tag === 'object' && current.faces.length) meshes.push(current); });
  return meshes;
}

function expectedFaces(tris) {
  const result = [];
  for (let i = 0; i < tris.length; i += 3) {
    const face = tris.slice(i, i + 3).map((p) => p.slice(0, 3));
    if (new Set(face.map((p) => p.join(','))).size === 3) result.push(face);
  }
  return result;
}

function assertClosed(faces, indices = null) {
  const edges = new Map(), links = new Map();
  for (let t = 0; t < faces.length; t++) {
    const [a, b, c] = faces[t];
    const u = b.map((v, k) => v - a[k]), v = c.map((v, k) => v - a[k]);
    assert(Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0]) > 0, 'serialized triangle became a line');
    const ps = indices ? indices[t] : [a, b, c].map((p) => p.join(','));
    for (let i = 0; i < 3; i++) {
      const v = ps[i], a = ps[(i + 1) % 3], b = ps[(i + 2) % 3];
      if (!links.has(v)) links.set(v, new Map());
      const link = links.get(v);
      for (const [x, y] of [[a, b], [b, a]]) {
        if (!link.has(x)) link.set(x, new Set());
        link.get(x).add(y);
      }
      const x = ps[i], y = ps[(i + 1) % 3], key = x < y ? `${x}/${y}` : `${y}/${x}`;
      const edge = edges.get(key) ?? { count: 0, direction: 0 };
      edge.count++; edge.direction += x < y ? 1 : -1; edges.set(key, edge);
    }
  }
  assert([...edges.values()].every((e) => e.count === 2 && e.direction === 0), 'serialized part lost closed, consistent topology');
  for (const link of links.values()) {
    assert([...link.values()].every(neighbors => neighbors.size === 2), 'non-manifold vertex link');
    const visited = new Set(), queue = [link.keys().next().value];
    while (queue.length) {
      const v = queue.pop();
      if (visited.has(v)) continue;
      visited.add(v); queue.push(...link.get(v));
    }
    assert(visited.size === link.size, 'distinct touching vertex fans were joined');
  }
}

const box=(c,h)=>rootBox([0,0,0],[1,0],2).map(t=>t.map(p=>p.map((v,k)=>c[k]+v*h[k])));
const pose=(angle=0,tx=0,ty=0)=>p=>[Math.cos(angle)*p[0]-Math.sin(angle)*p[1]+tx,
 Math.sin(angle)*p[0]+Math.cos(angle)*p[1]+ty,p[2]];
function context(settings,source,run,{layer=.2,levels=null}={}) {
 const old={...PROP};
 Object.assign(PROP,{iface:'all',ifaceLayers:2,ifaceFlatDeg:10,th:1,tip:.6,gap:.2,baseH:.6,tipH:1.5,
  separateTines:false,tineDir:'horizontal',nominalLineWidth:.42},settings);
 crestPart(source.flat(2),layer);
 try{return withLevels(levels,run);}finally{Object.assign(PROP,old);crestPart(null,PROP.tineH);}
}
// Plain procedural reference for the pre-material six-corner boundary. No call
// to the new emitter (or its boundary helper) can make the off comparison pass.
function oldBoundary(wall) {
 const out=[];
 for(let i=0;i+1<wall.length;i++)for(let j=0;j<6;j++) {
  const k=(j+1)%6;out.push(wall[i][j],wall[i+1][k],wall[i][k],wall[i][j],wall[i+1][j],wall[i+1][k]);
 }
 for(const [a,b,c] of [[0,1,4],[0,4,5],[1,2,3],[1,3,4]]) {
  out.push(wall[0][a],wall[0][b],wall[0][c],wall.at(-1)[a],wall.at(-1)[c],wall.at(-1)[b]);
 }
 return out;
}
function bytesEqual(a,b) {
 const bytes=x=>new Uint8Array(Float64Array.from(xyz(x).flat()).buffer);
 const aa=bytes(a),bb=bytes(b);assert(aa.length===bb.length&&aa.every((v,i)=>v===bb[i]),'XYZ bytes/order changed');
}
function fixture(kind,{slope=0,transform=pose(),xs=[-2,0,2],height=10,rootZ=4,tip=.6}={}) {
 const roof=box([0,0,height+1.2],[20,20,1]).map(t=>t.map(p=>transform([p[0],p[1],p[2]+slope*p[0]])));
 const contacts=xs.map(x=>transform([x,0,height+.2+slope*x]));
 const wall=xs.map((x,i)=>{
  const cap=kind==='support-cap',rx=cap?-.21+i*.42/(xs.length-1):x;
  const base=cap?rootZ:0,shoulder=cap?rootZ+.42:.6,half=cap?.21:.5,foot=cap?.21:footFor(height+slope*x);
  return [[rx,-foot,base],[rx,-half,shoulder],[x,-tip/2,height+slope*x],
   [x,tip/2,height+slope*x],[rx,half,shoulder],[rx,foot,base]].map(transform);
 });
 return {roof,contacts,wall};
}
function emit(kind,f) {
 return kind==='support-cap'?emitSupportCapBody(f.wall,PROP,{contacts:f.contacts,sourceFaces:[0,1]}):
  emitRoofMaterialBody(f.wall,PROP,{kind,contacts:f.contacts,sourceFaces:[0,1],root:{kind:'bed',z:0}});
}
function check(result,kind) {
 assert(result.ok,result.reason);
 const {verts,materials:m}=result;
 assert(m&&Object.isFrozen(m)&&Object.isFrozen(m.sections[0].original[0]));
 assert(roofMaterialEmissionMatches(m,verts));
 assert(!roofMaterialEmissionMatches(structuredClone(m),verts),'copied metadata issued authority');
 assert(m.validation==='construction-only'&&m.kind===kind);
 eq(m.vertices,xyz(verts));
 let end=0;
 for(const c of m.constituents) {
  const [a,b]=c.vertexRange;assert(a===end&&b>a&&a%3===0&&b%3===0);end=b;
  eq(c.triangleRange,[a/3,b/3]);
  const part=tris(verts.slice(a,b)),p=closedRoofBoundary(part);
  assert(p.valid,JSON.stringify(p));assert(p.components.length===1&&p.components[0].volume>0);
  for(const [a,b,c] of part) {
   const u=b.map((x,k)=>x-a[k]),v=c.map((x,k)=>x-a[k]);
   assert(Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])>1e-12,'zero facet');
  }
  const vs=verts.slice(a,b);
  assert(vs.every(p=>(p[3]===1)===(c.role==='interface')));
  if(PROP.separateTines)assert(new Set(vs.map(p=>p[4])).size===1&&vs[0][4].role===c.role);
  for(const ring of c.rings)for(const p of ring)assert(vs.some(v=>v.slice(0,3).every((x,k)=>x===p[k])),'ring not actually emitted');
 }
 assert(end===verts.length);
 for(const s of m.sections)if(s.mode) {
  near(s.cut-s.bottom,.01);
  for(const side of s.sides)for(const at of [side.cut,side.bottom]) {
   assert(at.t>0&&at.t<1);
   at.point.forEach((x,k)=>near(x,side.edge[0][k]+at.t*(side.edge[1][k]-side.edge[0][k])));
  }
  for(const j of [0,1,4,5])eq(s.body[j],s.original[j]);
  for(const j of [2,3])near(s.ring[j][2],s.original[j][2]);
 }
 for(const seam of m.seams) {
  assert(m.constituents[seam.body].role==='body'&&m.constituents[seam.interface].role==='interface');
  eq(m.constituents[seam.body].stations,m.constituents[seam.interface].stations);
  assert(seam.ownership==='interface-over-body');
 }
 return m;
}

for(const kind of ['rim-plate','support-cap'])for(const [mode,slope] of [['flat',0],['all',0],['all',.3]]) {
 Deno.test(`roof materials: ${kind} ${mode}/${slope} emits actual bounded closed constituents`,()=>{
  const f=fixture(kind,{slope}),input=JSON.stringify(f);
  context({iface:mode},f.roof,()=>{
   const r=emit(kind,f),m=check(r,kind);assert(m.seams.length===2);
   assert(JSON.stringify(f)===input,'mutated input');
   for(const [i,s] of m.sections.entries()) {
    const expected=crestCut(f.wall[i][2][2],f.wall[i][1][2],f.wall[i][1][2],s.mode,PROP.th,PROP.tip);
    near(s.cut,expected.cut);
    for(const j of [2,3]) {
     const p=s.ring[j],zs=surfaceZsAt(f.roof.flat(2),p[0],p[1]);
     near(Math.min(...zs)-p[2],PROP.gap); // Actual finite source and surface, not tags/volume.
    }
    near(Math.hypot(s.ring[2][0]-s.ring[3][0],s.ring[2][1]-s.ring[3][1]),slope?PROP.tip:PROP.th);
    if(slope) {eq(s.ring[2],s.original[2]);eq(s.ring[3],s.original[3]);}
    if(kind==='support-cap'&&i===0)assert(s.body[2][0]>s.ring[2][0]&&s.body[2][0]<s.ring[1][0], 'cut lost finite cap growth');
   }
   const split=splitInterface(structuredClone(r.verts));assert(split.body.length&&split.iface.length);
   assert(!closedRoofBoundary(tris(r.verts)).valid,'overlapping constituents must not masquerade as one manifold');
  });
 });
}

for(const kind of ['rim-plate','support-cap'])Deno.test(`roof materials: ${kind} saved layer cuts, rotations, roots and short sections`,()=>{
 for(const [layer,first,layers] of [[.2,.2,2],[.2,.3,2],[.12,.24,3]])for(const angle of [0,.61]) {
  const f=fixture(kind,{transform:pose(angle,31,-17)});
  context({iface:'flat',ifaceLayers:layers},f.roof,()=>{
   const m=check(emit(kind,f),kind),s=m.sections[0];
   if(layer===.2)near(s.cut,first===.3?9.7:9.6);
   assert(s.bottom>s.original[1][2]&&s.cut<s.ring[2][2]);
  },{layer,levels:firstLayerLevels(layer,first)});
 }
 const f=fixture(kind,{height:kind==='support-cap'?4.5:.7,rootZ:4,xs:[-.21,.21],tip:kind==='support-cap'?.42:.6});
 context({ifaceLayers:8,...(kind==='support-cap'?{th:.42,tip:.42}:{})},f.roof,()=>{
  const m=check(emit(kind,f),kind);
  for(const s of m.sections)near(s.cut,(s.original[1][2]+s.ring[2][2])/2);
 });
});

for(const kind of ['rim-plate','support-cap'])Deno.test(`roof materials: ${kind} mixed flat/sloped stations remain bounded and closed`,()=>{
 const xs=[-3,-1,1,3],f=fixture(kind,{xs});
 const z=x=>10+Math.max(0,x)*.3;
 f.roof=[...box([-10,0,11.2],[10,20,1]),...box([10,0,11.2],[10,20,1]).map(t=>t.map(p=>[p[0],p[1],p[2]+.3*p[0]]))];
 f.contacts=xs.map(x=>[x,0,z(x)+.2]);f.wall.forEach((r,i)=>{r[2][2]=r[3][2]=z(xs[i]);});
 for(const iface of ['flat','all'])context({iface},f.roof,()=>{
  const m=check(emit(kind,f),kind);
  eq(m.sections.map(s=>s.mode),iface==='flat'?['flat','flat',null,null]:['flat','flat','slope','slope']);
  assert(m.seams.length===(iface==='flat'?1:3));
  if(iface==='flat')for(const c of m.constituents.filter(c=>c.role==='body'&&c.stations[0]>0))
   eq(c.rings,c.stations.map(i=>f.wall[i]));
 });
});

Deno.test('roof materials: rim public constructor retains real bed/foot and source observations',()=>{
 const f=fixture('rim-plate'),source=createRoofSource(f.roof),faces=f.roof.flatMap((t,i)=>normalZ(t)<-.7?[i]:[]);
 context({iface:'flat'},f.roof,()=>{
  const construction={envelopeTop:pts=>pts.map(p=>p.slice())},floor=f.contacts.map(p=>[p[0],p[1],0,0]);
  const r=rimPlateBody(f.contacts,floor,source,construction,0,faces);assert(r.ok,r.reason);
  check({verts:r.tris,materials:r.materials,ok:r.ok},'rim-plate');
  assert(r.materials===construction.materials);eq(r.materials.sourceFaces,faces);eq(r.materials.contacts,f.contacts);
  eq(r.materials.root,{kind:'bed',z:0});eq(construction.floor,floor);
  assert(construction.feet.every(f=>f.halfWidth>PROP.th/2));
 });
});

Deno.test('roof materials: iface false keeps previous rim/cap XYZ byte exact, also with role capture',()=>{
 for(const kind of ['rim-plate','support-cap'])for(const slope of [0,.3])for(const separateTines of [false,true]) {
  const f=fixture(kind,{slope,transform:pose(.61,31,-17)});
  context({iface:false,separateTines},f.roof,()=>{
   const r=emit(kind,f);assert(r.ok&&!r.materials);bytesEqual(r.verts,oldBoundary(f.wall));
   if(kind==='rim-plate') {
    const source=createRoofSource(f.roof),faces=f.roof.flatMap((t,i)=>normalZ(t)<-.7?[i]:[]);
    const construction={envelopeTop:pts=>pts.map(p=>p.slice())},floor=f.contacts.map(p=>[p[0],p[1],0,0]);
    const rim=rimPlateBody(f.contacts,floor,source,construction,0,faces);assert(rim.ok,rim.reason);
    // Independently reconstruct the original finite rim's arithmetic/order.
    const wall=rim.top.map((p,i)=>{
     const a=rim.top[Math.max(0,i-1)],b=rim.top[Math.min(rim.top.length-1,i+1)],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy),z=p[2]-PROP.gap;
     const P=(w,z)=>[p[0]+dy/len*w,p[1]-dx/len*w,z],foot=footFor(z);
     return [P(foot,0),P(PROP.th/2,PROP.baseH),P(PROP.tip/2,z),P(-PROP.tip/2,z),P(-PROP.th/2,PROP.baseH),P(-foot,0)];
    });
    bytesEqual(rim.tris,oldBoundary(wall));assert(!construction.materials);
   }
  });
 }
});

Deno.test('roof materials: invalid finite splits refuse atomically without role/capture leakage',()=>{
 const f=fixture('support-cap');
 context({iface:'all',separateTines:true},f.roof,()=>{
  const before=JSON.stringify(PROP),cases=[
   [()=>emitSupportCapBody(f.wall,PROP),'missing-source-contacts'],
   [()=>emitSupportCapBody(f.wall,{...PROP,ifaceLayers:3},{contacts:f.contacts}),'crest-context-mismatch'],
   [()=>emitSupportCapBody(f.wall.map((r,i)=>i===2?r.map((p,j)=>j===2?[p[0],p[1],NaN]:p):r),PROP,{contacts:f.contacts}),'invalid-sections'],
   [()=>{const q=fixture('support-cap',{height:4.43,xs:[-.21,.21],tip:.42});return emitSupportCapBody(q.wall,{...PROP,th:.42,tip:.42},{contacts:q.contacts});},'insufficient-finite-split'],
   [()=>{const q=fixture('support-cap',{height:5});return emit('support-cap',q);},'cap-growth-over-45-degrees'],
  ];
  for(const [run,reason] of cases) {
   const {value,capture}=captureRoofSupports(()=>{const r=run();assert(!r.ok&&r.reason.includes(reason),JSON.stringify(r));assert(!r.verts&&!r.materials);return {triangles:[],padTriangles:[]};});
   const owners=roofSupportOwners(capture,value);assert(owners.valid&&!owners.groups.length&&!owners.unknown.length);
  }
  assert(JSON.stringify(PROP)===before);
  check(emit('support-cap',f),'support-cap'); // A failed attempt must not contaminate the next one.
 });
});

Deno.test('roof materials: primitive capture and role records bind separate real closed constituents',()=>{
 const f=fixture('support-cap');
 for(const separateTines of [false,true])context({iface:'all',separateTines},f.roof,()=>{
  let r;
  const {value,capture}=captureRoofSupports(()=>{r=emit('support-cap',f);check(r,'support-cap');return {triangles:r.verts,padTriangles:[]};});
  const owners=roofSupportOwners(capture,value);assert(owners.valid&&!owners.unknown.length);
  assert(owners.groups.length===r.materials.constituents.length);
  for(const group of owners.groups)assert(!group.changed&&closedRoofBoundary(group.triangles).valid);
  if(separateTines)assert(new Set(r.verts.map(p=>p[4])).size===r.materials.constituents.length);
  const cloned=structuredClone(r.verts);bytesEqual(cloned,r.verts);
  if(separateTines)eq(cloned.map(p=>p[4]?.role),r.verts.map(p=>p[4]?.role));
  assert(!roofMaterialEmissionMatches(r.materials,cloned));
  r.verts[0][0]+=.001;assert(!roofMaterialEmissionMatches(r.materials,r.verts));
 });
});

Deno.test('roof materials: binding checks mutable roles/contacts without freezing public records',()=>{
 const f=fixture('support-cap');
 context({iface:'all',separateTines:true},f.roof,()=>{
  for(const mutate of [
   r=>{r.verts[0][4].role='interface';},
   r=>{r.verts.find(p=>p[4].contact)[4].contact.footprint[0][0]+=.001;},
   r=>{r.verts.find(p=>p[4].contact)[4].contact.direction[2]=-1;},
   r=>{r.verts.find(p=>p[4].contact)[4].contact.footprint.pop();},
   r=>{delete r.verts.find(p=>p[4].contact)[4].contact;},
   r=>{r.verts[0][4].contact={direction:[0,0,1],footprint:[[0,0,0]]};},
   r=>{r.verts[0][3]=1;},
   r=>{r.verts[0]=r.verts[0].slice();},
   r=>{r.verts[0][4]=structuredClone(r.verts[0][4]);},
  ]) {
   const r=emit('support-cap',f);assert(r.ok,r.reason);
   assert(roofMaterialEmissionMatches(r.materials,r.verts));
   assert(!Object.isFrozen(r.verts)&&!Object.isFrozen(r.verts[0])&&!Object.isFrozen(r.verts[0][4]));
   const contact=r.verts.find(p=>p[4].contact)[4].contact;
   assert(!Object.isFrozen(contact)&&!Object.isFrozen(contact.footprint[0]));
   mutate(r);assert(!roofMaterialEmissionMatches(r.materials,r.verts),'stale emission binding');
  }
  const r=emit('support-cap',f);
  assert(!roofMaterialEmissionMatches(r.materials,r.verts.slice()),'replaced output array accepted');
  for(const forged of [{...r.materials},structuredClone(r.materials)])
   assert(!roofMaterialEmissionMatches(forged,r.verts),'copied metadata issued authority');
  assert(roofMaterialEmissionMatches(r.materials,r.verts),'unchanged binding lost');
 });
});

Deno.test('roof materials: public cap builder refuses saved material settings after build context ends',()=>{
 const roof=box([3,0,31],[3,2,1]).map(t=>t.map(p=>[p[0],p[1],p[2]+.1*p[0]])),source=createRoofSource(roof);
 let builder,route,choice;
 context({iface:'all',th:.6,tip:.6,minSpanShort:4,maxShortAspect:6},roof,()=>{
  const {value:built,capture}=captureRoofSupports(()=>{
   const vertices=box([2.5,0,15],[.4,4,14]).flat();recordSupportSolid(vertices);
   return {triangles:vertices,padTriangles:[],fins:[{id:17,line:[[2.5,0,28]],triRanges:[[0,vertices.length]]}]};
  });
  route={A:[.5,0],B:[5,0],span:4.5,faces:roof.flatMap((t,i)=>normalZ(t)<-.7?[i]:[]),sheet:0};
  builder=createSupportCapBuilder(source,built,capture,PROP,8);assert(builder.valid,builder.reason);
  choice={fin:17,owner:builder.candidates(route)[0]?.owner,center:[2.5,0,26]};assert(choice.owner);
  const cap=builder.build(route,choice);assert(cap.ok,cap.reason);
  check({ok:true,verts:cap.verts,materials:cap.q.construction.materials},'support-cap');
  assert(supportCapRecord(cap.q.construction).root(capture,built).valid);
 });
 const refused=builder.build(route,choice);
 assert(!refused.ok&&refused.reason==='roof-material-crest-context-mismatch',JSON.stringify(refused));
 assert(!refused.verts&&!refused.q,'cleared context emitted partial/untagged fallback');
});

Deno.test('roof materials: legacy flags, body/tine/interface roles survive clone, placement and material export',async()=>{
 const f=fixture('support-cap');let all;
 context({iface:'flat',separateTines:true},f.roof,()=>{
  const r=emit('support-cap',f);check(r,'support-cap');
  const tine=box([0,0,10.05],[.2,.8,.15]).flat();recordSupportSolid(tine,0);
  markSupportRole(tine,0,'tine',{direction:[0,1,0],footprint:[[0,0,10]]});
  all=[...r.verts,...tine];assert(new Set(all.map(p=>p[4].role)).size===3);
 });
 const clone=structuredClone(all),before=JSON.stringify(clone),moved=moveSupportTriangles(clone,20,-7);
 assert(JSON.stringify(clone)===before);assert(splitInterface(moved).iface.length===splitInterface(all).iface.length);
 for(let i=0;i<all.length;i++) {
  near(moved[i][0],all[i][0]+20);near(moved[i][1],all[i][1]-7);
  assert(moved[i][3]===all[i][3]&&moved[i][4].role===all[i][4].role);
  const c=all[i][4].contact,m=moved[i][4].contact;
  if(c) {eq(m.direction,c.direction);eq(m.footprint,c.footprint.map(([x,y,z])=>[x+20,y-7,z]));}
 }
 const partition=await partitionSupportMaterials(moved);
 eq(partition.parts.map(p=>p.role),['body','tine','interface']);
 assert(partition.residual.missingVolume<=partition.residual.roundoff&&partition.residual.extraVolume<=partition.residual.roundoff);
 const source=box([20,-7,11.2],[4,2,1]).flat(),parts=partition.parts;
 const inputs=JSON.stringify({source,parts,moved}),expected=parts.map(p=>expectedFaces(p.triangles));
 expected.forEach((faces,i)=>assertClosed(faces,Array.from({length:parts[i].vertexIds.length/3},(_,k)=>parts[i].vertexIds.slice(3*k,3*k+3))));
 const labels=['support bodies','tines','top interfaces'].map(n=>`roof-emission ${n} supports on part`);
 for(const materialFormat of ['components','prusa2']) {
  const blob=await writePlate3MF([{name:'roof-emission',partTris:source,finTris:[],materialFormat,materialParts:parts}],{separate:true,bed:{x:200,y:200}});
  const bytes=new Uint8Array(await blob.arrayBuffer()),files=await unzip(bytes);
  const xml=new TextDecoder().decode(files.get('3D/3dmodel.model')),meshes=writtenMeshes(xml);
  const config=new TextDecoder().decode(files.get(materialFormat==='prusa2'?'Metadata/Slic3r_PE_model.config':'Metadata/model_settings.config'));
  for(const label of labels)assert(config.includes(label),'material name lost');
  const actual=meshes.map(m=>m.faces.map(f=>f.map(i=>m.vertices[i])));
  if(materialFormat==='components') {
   eq(meshes.map(m=>m.name),['roof-emission',...labels]);
   eq(actual,[expectedFaces(source),...expected]);
   actual.forEach((faces,i)=>assertClosed(faces,meshes[i].faces));
   // All role meshes have the same default colour (no per-role palette).
   // They must nevertheless remain three distinct semantic resources.
   assert(!xml.includes('<basematerials')&&!xml.includes('<m:colorgroup'));
  } else {
   assert(meshes.length===1);
   eq(actual[0],[expectedFaces(source),...expected].flat());
   const ranges=[...config.matchAll(/firstid="(\d+)" lastid="(\d+)"/g)].map(m=>m.slice(1).map(Number));
   assert(ranges.length===4,'source/material volume ranges lost');
   ranges.forEach(([first,last],i)=>{
    const faces=actual[0].slice(first,last+1);
    eq(faces,i===0?expectedFaces(source):expected[i-1]);
    assertClosed(faces,meshes[0].faces.slice(first,last+1));
   });
  }
  const read=await readThreeMF(bytes);
  assert(read.objects.length===1&&read.objects[0].name==='roof-emission');
  // The explicit 200 mm bed translates print-space XY by its 100 mm centre.
  eq(Array.from(read.objects[0].positions),Array.from(Float32Array.from(source.flatMap(([x,y,z])=>[x+100,y+100,z]))));
  eq(Array.from(read.positions),Array.from(read.objects[0].positions));
  assert(read.objects[0].extras.length===0&&read.objects[0].tris===source.length/3,
   'reimport treated generated support roles as source model geometry');
  assert(JSON.stringify({source,parts,moved})===inputs,'export mutated validated inputs');
 }
});
