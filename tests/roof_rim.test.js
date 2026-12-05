import {holedRoof} from './roof_fixtures.js';
// Procedural closed solids only. No frozen reporter IDs or imported test modules.
import {assert,block,buildTopology,analyze} from './_util.js';
import {buildFins} from '../web/fins.js';
import {PROP} from '../web/prop/config.js';
import {withLevels} from '../web/prop/levels.js';
import {heldCapture} from '../web/fins/heldtines.js';
import {captureRoofSupports,roofSupportOwners} from '../web/fins/roof/support-ownership.js';
import {constructRoofProposals,roofConstructionRecord,createRoofConstruction} from '../web/fins/roof/construction.js';
import {createRoofContactValidator,classifyRoofSourcePairs} from '../web/fins/roof/validation.js';
import {roofPairInterfaces} from '../web/fins/roof/interfaces.js';
import {closedRoofBoundary} from '../web/fins/roof/boundary.js';
import {normalZ} from '../web/fins/roof/source.js';
import {rimPlateBody,rimFootprint} from '../web/fins/roof/rim-body.js';
import {surfaceZsAt} from '../web/prop/surface.js';
import {finiteRimEndpoints} from '../web/fins/roof/rim-endpoints.js';

const rot=[1,0,0,0,1,0,0,0,1],eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ok=p=>{assert(p.valid,JSON.stringify(p));return p;};
const no=(p,reason)=>{assert(!p.valid&&p.reason.includes(reason),JSON.stringify(p));return p;};

// Topology has ordinary-build memoization with self-references. Snapshot the
// warmed graph, including typed arrays and maps, without dropping backreferences.
function snapshot(value) {
 const seen=new Map();
 return JSON.stringify(value,(_key,v)=>{
  if(!v||typeof v!=='object')return v;
  if(seen.has(v))return {$ref:seen.get(v)};
  seen.set(v,seen.size);
  return v instanceof Map?{$map:[...v]}:v instanceof Set?{$set:[...v]}:v;
 });
}

// The production build resolves PROP, then the private constructor observes it.
// Keep the ordinary payload/capture and all caller inputs byte-for-byte intact.
function rimFixture({obstacles=[],floor=[]}={}) {
 const previous={...PROP};
 try {
  const pos=Float32Array.from([...holedRoof(),...block(12,14,-1,1,0,1),...floor,...obstacles]);
  const topo=buildTopology({getAttribute:()=>({array:pos})}),result=analyze(topo,50,rot);
  const opts={mode:'auto',traced:true,tallRibs:false,tines:false,bedPad:false,tunables:{contactGap:.2,footGap:.2}};
  const input=JSON.stringify({pos,result,opts,rot});
  const ordinary=heldCapture(()=>buildFins(topo,result,rot,opts),true);
  const measured=heldCapture(()=>captureRoofSupports(()=>buildFins(topo,result,rot,opts)),true);
  assert(eq(ordinary.value,measured.value.value)&&eq(ordinary.tines,measured.tines),'capture changes ordinary build');
  const resolved=JSON.stringify(PROP),before=JSON.stringify(measured),topology=snapshot(topo);
  const proposals=withLevels(opts.levels,()=>constructRoofProposals(topo,result,rot,opts));
  assert(proposals.eligible,'must exercise eligible production constructor');
  assert(resolved===JSON.stringify(PROP)&&before===JSON.stringify(measured),'constructor changed configuration or ordinary payload');
  assert(input===JSON.stringify({pos,result,opts,rot})&&topology===snapshot(topo),'constructor changed caller inputs');
  const after=heldCapture(()=>buildFins(topo,result,rot,opts),true);
  assert(eq(ordinary,after),'constructor changed subsequent ordinary output or material/capture payload');
  const {value:built,capture}=measured.value,context=proposals.context;
  return {proposals,context,built,capture,offset:result.offset,service:createRoofContactValidator(context,capture),
   rims:proposals.candidates.filter(c=>c.construction.kind==='rim-plate')};
 } finally {Object.assign(PROP,previous);}
}

Deno.test('roof rim: closed holed source issues outward plate-only solids with finite whole footprints',()=>{
 const config=JSON.stringify(PROP),f=rimFixture();
 ok(closedRoofBoundary(f.context.source.triangles));
 assert(f.proposals.sheets.some(s=>s.holed||s.ring),'must exercise holed-sheet rim planning');
 assert(f.rims.length>0,'fixture must issue actual rim solids');
 const before=JSON.stringify({proposals:f.proposals,built:f.built});
 for(const c of f.rims) {
  const auth=ok(roofConstructionRecord(f.context,c)),r=c.construction;
  const boundary=ok(closedRoofBoundary(c.triangles));
  assert(boundary.components.length===1);
  assert(eq(r.sourceFaces,r.footprint.sourceFaces)&&eq(r.sourceFaces,r.sweeps[0].sourceFaces),'rim source metadata must name the actual owned patch');
  assert(r.sourceFaces.every(face=>normalZ(f.context.source.triangles[face])<-.7));
  ok(rimFootprint(f.context.source.triangles,r.sourceFaces)(c.triangles.flat()));
  assert(roofPairInterfaces(f.context,c).rimFootprint);
  assert(r.floor.every(p=>p.slice(2).every(z=>z===0))&&r.seat.route===null);
  assert(r.feet.every(foot=>foot.halfWidth>=r.footprint.minimumHalfWidth&&foot.halfWidth<=foot.requestedHalfWidth));
  assert(auth.record.construction.kind==='rim-plate');
  ok(classifyRoofSourcePairs(f.context,c));
  const proof=ok(f.service.validate(c,f.built));
  assert(proof.roots.kind==='rim-plate'&&proof.roots.bed===1&&proof.roots.floor===0&&proof.roots.facets>0);
 }
 assert(before===JSON.stringify({proposals:f.proposals,built:f.built})&&config===JSON.stringify(PROP));
 const owners=ok(roofSupportOwners(f.capture,f.built));
 assert(!owners.unknown.length&&owners.groups.every(g=>!g.changed));
});

Deno.test('roof rim: finite endpoint trials still require final source pairs and whole validation',()=>{
 const f=rimFixture();assert(f.rims.length>0);
 for(const c of f.rims) {
  const p=c.construction.endpointProof;
  assert(p.sourceOnly&&p.checks>2&&p.seed.length===2&&p.ends.length===2);
  assert([...p.ends.flat(),...p.finiteSpan.flat()].every(Number.isFinite));
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  assert(distance(...p.ends)>=distance(...p.seed),'endpoints should extend the safe seed');
  assert(distance(...p.ends)<=distance(...p.finiteSpan),'endpoints must stay on finite source span');
  const ends=[c.construction.sweeps[0].top[0],c.construction.sweeps[0].top.at(-1)];
  for(const q of ends)assert(p.ends.some(end=>distance(end,q)<1e-5),'final constructor must use the searched endpoints');
  ok(classifyRoofSourcePairs(f.context,c));
  ok(f.service.validate(c,f.built));
 }
});

// Unit refusals use the real envelope/body and source-pair endpoint constructor,
// not a test callback claiming that arbitrary geometry is certified.
function withRimBody(run,extra=[]) {
 const previous={...PROP};
 try {
  Object.assign(PROP,{th:.6,tip:.6,gap:.2,footGap:.2,sideClear:.35});
  const flat=[...holedRoof(),...extra],triangles=Array.from({length:flat.length/9},(_,i)=>
   Array.from({length:3},(_,j)=>flat.slice(9*i+3*j,9*i+3*j+3)));
  const g=createRoofConstruction(triangles);g.config=Object.freeze({...PROP});
  // Only the annulus's downward faces, not a nearby obstacle's underside.
  const faces=g.source.triangles.flatMap((t,i)=>i<32&&normalZ(t)<-.7?[i]:[]);
  const wall=()=>g.wall({id:0,faces});
  const line=(y=4.5)=>Array.from({length:5},(_,i)=>[i-2,y,8+.15*(i-2)]);
  const body=(points=line(),floor=points.map(p=>[p[0],p[1],0]),owned=faces)=>{
   const construction=wall(),before=JSON.stringify({points,floor,owned,source:g.source.triangles});
   const result=rimPlateBody(points,floor,g.source,construction,0,owned);
   assert(before===JSON.stringify({points,floor,owned,source:g.source.triangles}),'body mutated inputs');
   return {...result,construction};
  };
  return run({g,faces,line,body});
 } finally {Object.assign(PROP,previous);}
}

Deno.test('roof rim: foot cap is finite and void, partial footprint and nonplate floors refuse',()=>withRimBody(({g,faces,line,body})=>{
 // Nominate only the connected north strip, not all faces inherited from the sheet.
 const owned=faces.filter(f=>g.source.triangles[f].every(p=>p[1]>=3));
 assert(owned.length>0&&owned.length<faces.length);
 const valid=body(line(),undefined,owned);assert(valid.ok,valid.reason);
 ok(closedRoofBoundary(Array.from({length:valid.tris.length/3},(_,i)=>valid.tris.slice(i*3,i*3+3))));
 const c=valid.construction;
 assert(eq(c.sourceFaces,owned)&&eq(c.footprint.sourceFaces,owned)&&eq(c.sweeps[0].sourceFaces,owned),
  'rim body must replace inherited sheet source metadata with its nominated finite patch');
 assert(c.feet.some(f=>f.halfWidth<f.requestedHalfWidth),'must exercise finite footprint width capping');
 assert(c.feet.every(f=>f.halfWidth>=c.footprint.minimumHalfWidth));
 ok(rimFootprint(g.source.triangles,faces)(valid.tris));
 const refuse=(r,reason)=>assert(!r.ok&&r.reason.includes(reason)&&!r.tris,JSON.stringify(r));
 refuse(body(line(0)),'no finite source seat');
 const partial=body(line(3.3));
 refuse(partial,'insufficient finite source footprint');
 assert(partial.witness.kind==='coverage'&&partial.witness.covered<partial.witness.total);
 // Every centre station is on real source; only the full usable foot fails.
 assert(line(3.3).every(p=>faces.some(f=>surfaceZsAt(g.source.triangles[f].flat(),p[0],p[1]).length)));
 for(const z of [1,NaN,Infinity])refuse(body(line(),line().map(p=>[p[0],p[1],0,z,0])),'plate-only floor');
 refuse(body(line(),[]),'plate-only floor');
 refuse(body(line(),undefined,[]),'connected nominated finite roof patch');
 const up=g.source.triangles.findIndex(t=>normalZ(t)>.7);
 refuse(body(line(),undefined,[up]),'connected nominated finite roof patch');
}));

Deno.test('roof rim: an infinite roof plane or endpoints across a hole cannot authorize a finite span',()=>withRimBody(({g,faces})=>{
 const plan={A:[-2,4.5],B:[2,4.5],minLen:1,faces,sheet:0};
 let calls=0;
 const optimistic=points=>{
  calls++;
  assert(points.every(p=>faces.some(f=>surfaceZsAt(g.source.triangles[f].flat(),...p).length)));
  return {ok:true};
 };
 const success=finiteRimEndpoints(g.source,plan,g.config,optimistic);
 assert(success&&calls>2&&success.A[0]>-6&&success.B[0]<6);
 // Each plane extends to these XYs, but its finite triangles do not.
 for(const [A,B] of [[[-10,4.5],[-8,4.5]],[[-2,0],[2,0]],[[-5,0],[5,0]]]) {
  calls=0;
  assert(finiteRimEndpoints(g.source,{...plan,A,B},g.config,optimistic)===null&&calls===0);
 }
 const events=[];
 const rejected=finiteRimEndpoints(g.source,plan,g.config,()=>({ok:false,reason:'deliberate unsafe seed'}),e=>events.push(e));
 assert(rejected===null&&events.length===1&&events[0].reason==='rim-endpoint-seed-rejected');
 assert(events[0].failure.reason==='deliberate unsafe seed');
 // A source-only search result is not a constructor-issued candidate.
 const f=rimFixture();
 no(f.service.validate(success,f.built),'unissued-construction');
}));

Deno.test('roof rim: real source-pair endpoint search refuses a nearby obstacle and nonplate seed',()=>{
 const planFor=faces=>({A:[-2,4.5],B:[2,4.5],minLen:1,faces,sheet:0});
 withRimBody(({g,faces})=>assert(g.rimEndpoints(planFor(faces))!==null));
 // The obstacle is outside the floor sampler and body, but inside sideClear.
 withRimBody(({g,faces})=>{
  const events=[];
  assert(g.rimEndpoints(planFor(faces),e=>events.push(e))===null);
  assert(events[0].reason==='rim-endpoint-seed-rejected');
  assert(events[0].failure.reason==='source-clearance-unproved',JSON.stringify(events));
 },block(-.3,.3,5.1,5.3,2,3));
 withRimBody(({g,faces})=>{
  const events=[];
  assert(g.rimEndpoints(planFor(faces),e=>events.push(e))===null);
  assert(events[0].reason==='rim-endpoint-seed-rejected'&&events[0].failure.reason.includes('plate-only floor'));
 },block(-7,7,-7,7,0,2));
 // Also exercise the complete constructor on a closed holed roof over a floor.
 const nonplate=rimFixture({floor:block(-7,7,-7,7,0,2)});
 ok(closedRoofBoundary(nonplate.context.source.triangles));
 assert(nonplate.proposals.rimPlans.length>0&&nonplate.rims.length===0,'nonplate roots must not issue rims');
});

Deno.test('roof rim: full constructor drops the obstructed rim, not the finite neighboring rims',()=>{
 const base=rimFixture(),c=base.rims[0];assert(c);
 const top=c.construction.sweeps[0].top,a=top[0],b=top.at(-1);
 const x=(a[0]+b[0])/2-base.offset.x,y=(a[1]+b[1])/2-base.offset.y;
 assert(Math.abs(a[0]-b[0])<1e-7,'fixture needs a Y-directed rim');
 const side=base.context.config.th/2+base.context.config.sideClear*.85;
 const blocked=rimFixture({obstacles:block(x+side,x+side+.15,y-.3,y+.3,2,3)});
 ok(closedRoofBoundary(blocked.context.source.triangles));
 assert(blocked.proposals.rimPlans.length>=base.proposals.rimPlans.length);
 assert(blocked.rims.length>0&&blocked.rims.length<base.rims.length,'unsafe seed must remove an actual rim');
 for(const q of blocked.rims) {
  ok(classifyRoofSourcePairs(blocked.context,q));
  ok(blocked.service.validate(q,blocked.built));
 }
});

Deno.test('roof rim: forged records and altered final geometry, ownership, feet or endpoint observations refuse',()=>{
 const f=rimFixture(),[c,other]=f.rims;assert(c&&other);
 assert(ok(f.service.validate(c,f.built)).accepted===1);
 assert(ok(f.service.validate(c,f.built)).accepted===1);
 const auth=ok(roofConstructionRecord(f.context,c));
 for(const copy of [{...c},{...c,valid:true,roots:{bed:1}},auth.record,structuredClone(auth.record)])
  no(f.service.validate(copy,f.built),'unissued-construction');
 no(createRoofContactValidator({...f.context},f.capture).validate(c,f.built),'unissued-generation');
 const alter=(object,key,value,reason)=>{
  const prior=object[key];
  try {
   object[key]=value;
   no(f.service.validate(c,f.built),reason);
   no(f.service.validate(other,f.built),'accepted-'+reason);
  } finally {object[key]=prior;}
  ok(f.service.validate(c,f.built));
 };
 alter(c.triangles[0][0],2,c.triangles[0][0][2]+.01,'changed-final-xyz');
 alter(c.construction,'sourceFaces',[],'changed-construction');
 alter(c.construction.footprint,'sourceFaces',[],'changed-construction');
 alter(c.construction.feet[0],'halfWidth',0,'changed-construction');
 alter(c.construction.floor[0],2,1,'changed-construction');
 alter(c.construction.seat,'route',{valid:true},'changed-construction');
 alter(c.construction.endpointProof,'sourceOnly',false,'changed-construction');
 assert(ok(f.service.validate(other,f.built)).accepted===2);
});

Deno.test('roof rim: ordinary material payload, configuration and absent/nested captures survive construction',()=>{
 const desc=Object.getOwnPropertyDescriptor(globalThis,'__TINECAP'),config=JSON.stringify(PROP);
 try {
  delete globalThis.__TINECAP;
  const absent=rimFixture();assert(absent.rims.length>0&&!Object.hasOwn(globalThis,'__TINECAP'));
  const outer=globalThis.__TINECAP=['outer material/capture prefix'];
  const nested=rimFixture();assert(nested.rims.length>0);
  ok(nested.service.validate(nested.rims[0],nested.built));
  assert(globalThis.__TINECAP===outer&&eq(outer,['outer material/capture prefix']));
  let threw=false;
  try {heldCapture(()=>captureRoofSupports(()=>{throw Error('rim cleanup');}),true);}
  catch(e){threw=true;assert(e.message==='rim cleanup');}
  assert(threw&&globalThis.__TINECAP===outer&&eq(outer,['outer material/capture prefix']));
  assert(config===JSON.stringify(PROP));
 } finally {if(desc)Object.defineProperty(globalThis,'__TINECAP',desc);else delete globalThis.__TINECAP;}
});
