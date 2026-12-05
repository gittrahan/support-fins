import {capFixture,shortCapSlabFixture,box} from './roof_fixtures.js';
import {roofConstructionRecord} from '../web/fins/roof/construction.js';
import {createRoofContactValidator,classifyRoofSourcePairs} from '../web/fins/roof/validation.js';
import {roofPairInterfaces} from '../web/fins/roof/interfaces.js';
import {closedRoofBoundary} from '../web/fins/roof/boundary.js';
import {normalZ} from '../web/fins/roof/source.js';
import {E,I,O,topology,solidClearance} from '../web/fins/roof/geometry.js';

const assert=(p,m='assertion failed')=>{if(!p)throw Error(m);};
const ok=p=>{assert(p.valid,JSON.stringify(p));return p;};
const fixture=options=>capFixture({...options,settings:{iface:false,th:.6,tip:.6,...options?.settings}});
function steepWitness(f,interfaces) {
 const part=f.candidate.triangles,source=f.context.source;
 for(let face=0;face<source.triangles.length;face++) {
  const nz=normalZ(source.triangles[face]);if(!(nz<0&&nz>-.7))continue;
  for(let triangle=0;triangle<part.length;triangle++) {
   const h=solidClearance(topology([source.triangles[face]]),I,O,part[triangle],f.context.config.sideClear+E,true);
   if(!h)continue;
   const resolved=interfaces.resolve(h,face,triangle);
   if(resolved?.reason==='owned-finite-ceiling')return {h,face,triangle,resolved};
  }
 }
 throw Error('fixture did not exercise steep adjacent finite-edge proof');
}

Deno.test('production caps: steep shared edge passes whole proof only through the finite ceiling interface',()=>{
 const f=fixture(),before=JSON.stringify({candidate:f.candidate,built:f.built,source:f.context.source.triangles});
 const proof=ok(createRoofContactValidator(f.context,f.capture).validate(f.candidate,f.built));
 assert(proof.scope==='support-rooted-cap-contact'&&proof.roots.fin===17,JSON.stringify(proof));
 ok(classifyRoofSourcePairs(f.context,f.candidate));ok(closedRoofBoundary(f.candidate.triangles));
 const interfaces=ok(roofPairInterfaces(f.context,f.candidate)),w=steepWitness(f,interfaces);
 const record=ok(roofConstructionRecord(f.context,f.candidate)).record;
 assert(record.supportCap.interfaces(record.triangles).resolve(w.h,w.face,w.triangle)===null,
  'cap-specific ceiling mask must not exempt the steep wall');
 assert(w.resolved.owner!==w.face&&f.context.source.adjacency[w.face].includes(w.resolved.owner));
 assert(interfaces.counts.finite>0&&interfaces.counts.floorQueries===0);
 assert(f.candidate.triangles.every((_,i)=>!interfaces.floorRoot(i).valid),'support root must not invent model floors');
 assert(JSON.stringify({candidate:f.candidate,built:f.built,source:f.context.source.triangles})===before);
});

Deno.test('production caps: equally close steep unrelated neighbor remains an all-source blocker',()=>{
 const obstacle=box([6.15,0,31],[.15,1,1]).map(t=>t.map(p=>[p[0]-.1*(p[2]-30),p[1],p[2]+.1*p[0]]));
 const clear=fixture();ok(createRoofContactValidator(clear.context,clear.capture).validate(clear.candidate,clear.built));
 const f=fixture({obstacles:obstacle});
 const proof=createRoofContactValidator(f.context,f.capture).validate(f.candidate,f.built);
 assert(!proof.valid,JSON.stringify(proof));
 assert(!classifyRoofSourcePairs(f.context,f.candidate).valid,'unowned neighbor must fail source-pair proof');
});

Deno.test('production caps: whole service rejects changed final XYZ and captured top/wall/owner observations',()=>{
 for(const [name,change] of [
  ['XYZ',f=>f.candidate.triangles[0][0][2]+=.001],
  ['top',f=>f.cap.q.construction.sweeps[0].top[0][2]+=.001],
  ['wall',f=>f.cap.q.construction.sweeps[0].rings[0][0][2]+=.001],
  ['owner',f=>f.cap.q.construction.roof.sourceFaces.pop()],
 ]) {
  const f=fixture(),service=createRoofContactValidator(f.context,f.capture);
  ok(service.validate(f.candidate,f.built));change(f);
  const proof=service.validate(f.candidate,f.built);
  assert(!proof.valid&&proof.reason.startsWith('changed-'),`${name}: ${JSON.stringify(proof)}`);
 }
});

Deno.test('production caps: saved gap survives caller config changes; dependency ID and issuance cannot be forged',()=>{
 const settings={iface:false,th:.6,tip:.6,gap:.2},f=fixture({settings});
 const service=createRoofContactValidator(f.context,f.capture),before=ok(service.validate(f.candidate,f.built));
 settings.gap=.4;f.generation.config.gap=.4;
 const proof=ok(service.validate(f.candidate,f.built));
 assert(JSON.stringify(proof)===JSON.stringify(before)&&proof.roots.fin===17);
 assert(JSON.stringify(f.cap.q.dependsOn)==='[17]','dependency must name the authenticated fin, not a guessed index');
 const record=ok(roofConstructionRecord(f.context,f.candidate)).record;
 const changedGap=record.supportCap.interfaces(record.triangles,.4);
 assert(!changedGap.valid&&changedGap.reason==='changed-cap-ceiling',JSON.stringify(changedGap));
 ok(service.validate(f.candidate,f.built));
 assert(!service.validate(structuredClone({triangles:f.candidate.triangles,construction:{kind:'support-cap'}}),f.built).valid,
  'a copied candidate has no construction authority');
 f.built.fins[0].id=99;
 const changedRoot=service.validate(f.candidate,f.built);
 assert(!changedRoot.valid,JSON.stringify(changedRoot));
});

Deno.test('production caps: zero ordinary proposals still yields one closed, wholly valid cap on actual root 17',()=>{
 const f=shortCapSlabFixture();
 assert(f.ordinary.eligible&&f.ordinary.candidates.length===0,'area slab must have zero ordinary proposals');
 assert(f.proposals.eligible&&f.proposals.candidates.length===1,'actual construction must emit exactly one cap');
 const [candidate]=f.proposals.candidates;
 assert(candidate.construction.kind==='support-cap');
 assert(f.proposals.props.length===1&&JSON.stringify(f.proposals.props[0].dependsOn)==='[17]',
  'the actual appended proposal must depend on the real root fin');
 assert(f.proposals.capReports.length===1);
 const [report]=f.proposals.capReports;
 assert(report.accepted&&report.attempts===1&&report.reason==='whole-support-rooted-cap',JSON.stringify(report));
 const before=JSON.stringify({candidate,source:f.context.source.triangles});
 const record=ok(roofConstructionRecord(f.context,candidate)).record;
 const service=createRoofContactValidator(f.context,f.capture),proof=ok(service.validate(candidate,f.built));
 assert(proof.scope==='support-rooted-cap-contact'&&proof.roots.fin===17,JSON.stringify(proof));
 assert(proof.tested>0&&proof.resolved>0);
 ok(record.supportCap.root(f.capture,f.built));
 const boundary=ok(closedRoofBoundary(candidate.triangles));
 assert(boundary.components.length===1&&boundary.components[0].volume>0&&boundary.degenerates.length===0);
 assert(JSON.stringify(service.validate(candidate,f.built))===JSON.stringify(proof));
 assert(JSON.stringify({candidate,source:f.context.source.triangles})===before,'validation changed candidate or source');
 assert(JSON.stringify({built:f.built,source:f.source,pos:Array.from(f.pos)})===JSON.stringify(f.before),
  'proposal generation or validation changed base/source geometry');
});

Deno.test('production caps: the same zero-ordinary slab refuses real missing and uncaptured root inputs',()=>{
 for(const root of ['missing','uncaptured']) {
  const f=shortCapSlabFixture({root});
  assert(f.ordinary.eligible&&f.ordinary.candidates.length===0);
  assert(f.proposals.eligible&&f.proposals.candidates.length===0,`${root}: cap invented a root`);
  assert(f.proposals.capPlans.length>0,'control must still have a short-cap route');
  assert(f.proposals.capReports.length>0&&f.proposals.capReports.every(r=>!r.accepted),`${root}: root control was accepted`);
  assert(JSON.stringify({built:f.built,source:f.source,pos:Array.from(f.pos)})===JSON.stringify(f.before));
 }
});
