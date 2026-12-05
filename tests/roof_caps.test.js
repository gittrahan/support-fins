// Procedural cap/root regressions. No frozen geometry or test-module imports.
import {createRoofSource,normalZ} from '../web/fins/roof/source.js';
import {createSupportCapBuilder,rootBox,shortRoofRoutes,supportCapRecord,emitSupportCapBody} from '../web/fins/roof/support-caps.js';
import {createSupportRootContext,proveSupportRoot} from '../web/fins/roof/support-root.js';
import {captureRoofSupports} from '../web/fins/roof/support-ownership.js';
import {recordSupportSolid} from '../web/support-roles.js';
import {closedRoofBoundary} from '../web/fins/roof/boundary.js';
import {E,I,O,topology,insidePart} from '../web/fins/roof/geometry.js';
const assert=(x,m='assertion failed')=>{if(!x)throw Error(m);};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const cfg={th:.6,tip:.6,nominalLineWidth:.42,gap:.2,footGap:.2,sideClear:.35,minSpanShort:4,maxShortAspect:6};
const box=(c,h)=>rootBox([0,0,0],[1,0],2).map(t=>t.map(p=>p.map((v,k)=>c[k]+v*h[k])));
function fixture({typed=false,config=cfg}={}) {
 const triangles=box([3,0,31],[3,2,1]).map(t=>t.map(p=>[p[0],p[1],p[2]+.1*p[0]]));
 const source=createRoofSource(triangles),owner=box([2.5,0,15],[.4,4,14]);
 const {value:built,capture}=captureRoofSupports(()=>{
  const vertices=owner.flat().map(p=>typed?Float64Array.from(p):p);
  recordSupportSolid(vertices);
  return {triangles:vertices,padTriangles:[],fins:[{id:17,line:[typed?Float64Array.from([2.5,0,28]):[2.5,0,28]],triRanges:[[0,vertices.length]]}]};
 });
 const route={A:[.5,0],B:[5,0],span:4.5,faces:triangles.flatMap((t,i)=>normalZ(t)<-.7?[i]:[]),sheet:0};
 const builder=createSupportCapBuilder(source,built,capture,config,8);
 assert(builder.valid,builder.reason);
 const token=builder.candidates(route)[0]?.owner;assert(token,'actual captured owner required');
 const choice={fin:17,owner:token,center:[2.5,0,26]};
 return {source,built,capture,route,builder,choice,owner};
}
Deno.test('caps: actual builder emits closed positive cap with authenticated root, finite ceiling and real sweep',()=>{
 const f=fixture(),before=JSON.stringify(f.built),cap=f.builder.build(f.route,f.choice);
 assert(cap.ok,cap.reason);
 const part=Array.from({length:cap.verts.length/3},(_,i)=>cap.verts.slice(i*3,i*3+3));
 const boundary=closedRoofBoundary(part);assert(boundary.valid,JSON.stringify(boundary));
 assert(boundary.components.length===1&&boundary.components[0].volume>0);
 const record=supportCapRecord(cap.q.construction);assert(record.root(f.capture,f.built).valid);
 assert(record.interfaces(part).valid);assert(eq(cap.q.dependsOn,[17]));
 assert(cap.q.construction.sweeps.length===1&&cap.q.construction.floorOwners().length===0);
 const sweep=cap.q.construction.sweeps[0];
 assert(sweep.rings.every(r=>r.length===6&&r.every(p=>cap.verts.some(v=>eq(p,v)))));
 assert(eq(sweep.sourceFaces,f.route.faces)&&eq(cap.q.construction.roof.sourceFaces,f.route.faces));
 assert(sweep.top.every((p,i)=>eq(cap.q.line[i],[p[0],p[1],p[2]-cfg.gap])));
 assert(cap.q.construction.growth.every(g=>g.horizontal<=g.rise+E));
 assert(JSON.stringify(f.built)===before,'builder mutated existing supports');
 part[0][0]=part[0][0].map((v,k)=>v+(k===2?.01:0));
 assert(!record.interfaces(part).valid,'ceiling must bind all exact final triangles');
});
Deno.test('caps: typed XYZ and line snapshots are frozen copies, and owner mutation refuses',()=>{
 const f=fixture({typed:true}),roots=createSupportRootContext(f.capture,f.built);
 assert(roots.valid);assert(Array.isArray(roots.fins[0].line[0])&&Object.isFrozen(roots.fins[0].line[0]));
 const root=rootBox(f.choice.center,[1,0],cfg.nominalLineWidth),handle=roots.fins[0].owners[0];
 assert(roots.validate(root,handle,f.built).valid);
 f.built.triangles[0][0]+=.01;
 assert(!roots.validate(root,handle,f.built).valid);
 assert(roots.plan(root,handle).valid,'private XYZ snapshot must not alias typed owner');
});
Deno.test('caps: opaque actual owner controls dependency IDs, not mutable choice.fin or copied token',()=>{
 const f=fixture();
 assert(f.builder.build(f.route,{...f.choice,fin:999}).reason==='wrong-root-fin');
 assert(!f.builder.build(f.route,{...f.choice,owner:{}}).ok);
 const cap=f.builder.build(f.route,f.choice);assert(cap.ok);
 f.choice.fin=999;assert(eq(cap.q.dependsOn,[17]));
 f.built.fins[0].id=999;
 assert(supportCapRecord(cap.q.construction).root(f.capture,f.built).reason==='changed-root-fin');
});
Deno.test('caps: root reauthentication rejects changed line/ranges, foreign captures and copies',()=>{
 for(const change of [f=>f.built.fins[0].line[0][2]+=.1,f=>f.built.fins[0].triRanges[0][1]-=3]) {
  const f=fixture(),cap=f.builder.build(f.route,f.choice);assert(cap.ok);change(f);
  assert(!supportCapRecord(cap.q.construction).root(f.capture,f.built).valid);
 }
 const f=fixture(),cap=f.builder.build(f.route,f.choice),record=supportCapRecord(cap.q.construction);
 assert(!record.root({},f.built).valid);assert(!record.root(f.capture,structuredClone(f.built)).valid);
});
Deno.test('caps: complete root containment rejects escaping facets and enclosed cavity despite inside corners',()=>{
 const f=fixture();assert(proveSupportRoot(rootBox(f.choice.center,[1,0],.42),f.owner).valid);
 assert(!proveSupportRoot(rootBox([2.85,0,26],[1,0],.42),f.owner).valid);
 const root=rootBox([0,0,0],[1,0],.42),owner=[...box([0,0,0],[1,1,1]),...box([0,0,0],[.1,.1,.1]).map(t=>[t[0],t[2],t[1]])];
 assert(root.flat().every(p=>insidePart(topology(owner),I,O,...p)));
 assert(!proveSupportRoot(root,owner).valid,'corner containment cannot hide an enclosed boundary');
});
Deno.test('caps: finite ceiling hole, saved larger gap and invalid growth/width refuse',()=>{
 const f=fixture();assert(!f.builder.build({...f.route,faces:f.route.faces.slice(0,1)},f.choice).ok);
 assert(!f.builder.build(f.route,{...f.choice,center:[2.5,0,28.7]}).ok);
 const gap=fixture({config:{...cfg,gap:4}});assert(!gap.builder.build(gap.route,gap.choice).ok);
 const width=fixture({config:{...cfg,tip:.2}});assert(!width.builder.build(width.route,width.choice).ok);
});
Deno.test('caps: no ordinary route proposals, no invented floors or crest setting override',()=>{
 const f=fixture(),sheet={id:0,kind:'area',faces:f.route.faces,heading:{u:[0,1],coherence:1,slope:.1}};
 assert(shortRoofRoutes(f.source,[sheet],cfg,{coherent:.5,level:.05,minPiece:4},8).length===0);
 for(const iface of ['flat','all']) {
  const config={...cfg,iface,ifaceLayers:2},before=JSON.stringify(config);
  const invalid=emitSupportCapBody([],config);
  assert(!invalid.ok&&invalid.reason==='roof-material-invalid-sections'&&!invalid.verts&&!invalid.materials);
  const cap=f.builder.build(f.route,f.choice);assert(cap.ok,cap.reason);
  const wall=cap.q.construction.sweeps[0].rings,missing=emitSupportCapBody(wall,config);
  assert(!missing.ok&&missing.reason==='roof-material-missing-source-contacts'&&!missing.verts&&!missing.materials,
   'missing contacts must not emit an untagged fallback');
  assert(JSON.stringify(config)===before);
 }
});
