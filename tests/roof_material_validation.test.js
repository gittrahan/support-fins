import {capFixture,materialRimFixture,box} from './roof_fixtures.js';
import {roofConstructionRecord} from '../web/fins/roof/construction.js';
import {createRoofContactValidator,classifyRoofSourcePairs} from '../web/fins/roof/validation.js';
import {proveRoofMaterialConstituents} from '../web/fins/roof/material-validation.js';
import {roofPairInterfaces} from '../web/fins/roof/interfaces.js';
import {closedRoofBoundary} from '../web/fins/roof/boundary.js';

const assert=(p,m='assertion failed')=>{if(!p)throw Error(m);};
const ok=p=>{assert(p.valid,JSON.stringify(p));return p;};
const eq=(a,b)=>assert(JSON.stringify(a)===JSON.stringify(b),'different values');
function whole(f,candidate) {
 const before=JSON.stringify({candidate,built:f.built});
 const record=ok(roofConstructionRecord(f.context,candidate)).record,m=record.materials;
 assert(m&&m.settings.iface===f.context.config.iface,'material mode must not fall back');
 const constituents=ok(proveRoofMaterialConstituents(record));
 assert(constituents.interfaces>0&&constituents.bodies.length>0,'must emit actual split interface');
 const verts=candidate.triangles.flat();let end=0;
 for(const c of m.constituents) {
  const [a,b]=c.vertexRange;assert(a===end);end=b;
  const boundary=ok(closedRoofBoundary(candidate.triangles.slice(...c.triangleRange)));
  assert(boundary.components.length===1&&boundary.components[0].volume>0&&boundary.degenerates.length===0);
  assert(verts.slice(a,b).every(v=>v[4]?.role===c.role&&(v[3]===1)===(c.role==='interface')),'retained role/flag payload');
  if(c.role==='interface')assert(verts.slice(a,b).every(v=>v[4].contact?.footprint.length>0&&v[4].contact.direction.length===3));
 }
 assert(end===verts.length);assert(m.seams.length===constituents.interfaces);
 ok(roofPairInterfaces(f.context,candidate));ok(classifyRoofSourcePairs(f.context,candidate));
 const service=createRoofContactValidator(f.context,f.capture),proof=ok(service.validate(candidate,f.built));
 assert(proof.tested>0&&proof.tested<=candidate.triangles.length*f.context.source.triangles.length,
  'bounded query tests every potentially nearby source pair, not distant faces');
 assert(proof.resolved>0&&proof.roots.kind===m.kind);
 if(m.kind==='support-cap') {
  assert(Object.isFrozen(record.supportCap.materialRoot));ok(closedRoofBoundary(record.supportCap.materialRoot));
  assert(proof.roots.fin===17&&proof.roots.bodies===constituents.bodies.length&&proof.roots.interfaces===constituents.interfaces);
 } else assert(proof.roots.bed>0&&proof.roots.floor===0&&proof.roots.facets>0);
 eq(service.validate(candidate,f.built),proof);
 assert(JSON.stringify({candidate,built:f.built})===before,'whole proof mutated geometry or payload');
 return proof;
}
for(const iface of ['flat','all']) {
 Deno.test(`material whole proof: ${iface} actual cap retains roles, complete roots and closed positive constituents`,()=>{
  const f=capFixture({settings:{iface}});whole(f,f.candidate);
 });
 Deno.test(`material whole proof: ${iface} production rims retain roles, complete roots and closed positive constituents`,()=>{
  const f=materialRimFixture({settings:{iface}});assert(f.proposals.eligible&&f.rims.length>0);
  for(const c of f.rims)whole(f,c);
 });
}

for(const iface of ['flat','all']) {
 Deno.test(`material whole proof: ${iface} real unrelated neighbor blocks an otherwise valid cap`,()=>{
  const clear=capFixture({settings:{iface}});whole(clear,clear.candidate);
  const obstacles=box([6.15,0,31],[.15,1,1]).map(t=>t.map(p=>[p[0]-.1*(p[2]-30),p[1],p[2]+.1*p[0]]));
  const f=capFixture({settings:{iface},obstacles});
  ok(roofConstructionRecord(f.context,f.candidate));
  ok(proveRoofMaterialConstituents(roofConstructionRecord(f.context,f.candidate).record));
  const proof=createRoofContactValidator(f.context,f.capture).validate(f.candidate,f.built);
  assert(!proof.valid,JSON.stringify(proof));
  assert(!classifyRoofSourcePairs(f.context,f.candidate).valid,'real neighbor is not an owned source contact');
 });
 Deno.test(`material whole proof: ${iface} changed XYZ, role, contact, metadata and partial geometry refuse`,()=>{
  const interfaceVertex=f=>f.candidate.triangles.flat().find(v=>v[4]?.role==='interface');
  for(const [name,change] of [
   ['XYZ',f=>f.candidate.triangles[0][0][2]+=.001],
   ['role',f=>interfaceVertex(f)[4].role='body'],
   ['contact direction',f=>interfaceVertex(f)[4].contact.direction[2]+=.001],
   ['contact footprint',f=>interfaceVertex(f)[4].contact.footprint[0][0]+=.001],
   ['metadata copy',f=>f.candidate.construction.materials={...f.candidate.construction.materials}],
   ['metadata range',f=>{
    const metadata=structuredClone(f.candidate.construction.materials);
    metadata.constituents[0].vertexRange[1]-=3;
    metadata.constituents[0].triangleRange[1]-=1;
    f.candidate.construction.materials=metadata;
   }],
   ['partial geometry',f=>f.candidate.triangles.pop()],
   ['owner observations',f=>f.cap.q.construction.roof.sourceFaces.pop()],
  ]) {
   const f=capFixture({settings:{iface}}),service=createRoofContactValidator(f.context,f.capture);
   whole(f,f.candidate);change(f);
   const proof=service.validate(f.candidate,f.built);
   assert(!proof.valid&&proof.reason.startsWith('changed-'),`${name}: ${JSON.stringify(proof)}`);
  }
 });
 Deno.test(`material whole proof: ${iface} missing, changed and partial-range roots refuse`,()=>{
  for(const [name,change] of [
   ['missing',f=>f.built.fins.length=0],
   ['XYZ',f=>f.built.triangles[0][2]+=.001],
   ['line',f=>f.built.fins[0].line[0][2]+=.001],
   ['partial range',f=>f.built.fins[0].triRanges[0][1]-=3],
   ['dependency ID',f=>f.built.fins[0].id=99],
  ]) {
   const f=capFixture({settings:{iface}}),service=createRoofContactValidator(f.context,f.capture);
   whole(f,f.candidate);change(f);
   const proof=service.validate(f.candidate,f.built);
   assert(!proof.valid,`${name}: ${JSON.stringify(proof)}`);
  }
  const f=capFixture({settings:{iface}});whole(f,f.candidate);
  assert(!createRoofContactValidator(f.context).validate(f.candidate,f.built).valid,'no capture means no authenticated material root');
 });
}

for(const iface of ['flat','all'])Deno.test(`material whole proof: ${iface} production rim rechecks payload and complete emitted ranges`,()=>{
 const f=materialRimFixture({settings:{iface}}),candidate=f.rims[0];
 assert(candidate,'production rim required');whole(f,candidate);
 const service=createRoofContactValidator(f.context,f.capture),proof=ok(service.validate(candidate,f.built));
 const vertex=candidate.triangles.flat().find(v=>v[4]?.role==='interface'),materials=candidate.construction.materials;
 const check=(name,mutate,restore)=>{
  mutate();
  const refused=service.validate(candidate,f.built);
  assert(!refused.valid&&refused.reason.startsWith('changed-'),`${name}: ${JSON.stringify(refused)}`);
  restore();eq(ok(service.validate(candidate,f.built)),proof);
 };
 const xyz=vertex[2],role=vertex[4].role,direction=vertex[4].contact.direction[2];
 check('XYZ',()=>vertex[2]+=.001,()=>vertex[2]=xyz);
 check('role',()=>vertex[4].role='body',()=>vertex[4].role=role);
 check('contact',()=>vertex[4].contact.direction[2]+=.001,()=>vertex[4].contact.direction[2]=direction);
 check('metadata',()=>candidate.construction.materials={...materials},()=>candidate.construction.materials=materials);
 let last;
 check('partial range',()=>last=candidate.triangles.pop(),()=>candidate.triangles.push(last));
});
