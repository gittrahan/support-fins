// Actual ordinary sweepBetween/cutWall + emitCrest, not rim/cap substitutes.
import {ordinaryMaterialFixture} from './roof_fixtures.js';
import {PROP} from '../web/prop/config.js';
import {CUT} from '../web/cutout.js';
import {roofConstructionRecord} from '../web/fins/roof/construction.js';
import {createRoofContactValidator,classifyRoofSourcePairs} from '../web/fins/roof/validation.js';
import {proveRoofMaterialConstituents} from '../web/fins/roof/material-validation.js';
import {roofPairInterfaces} from '../web/fins/roof/interfaces.js';
import {proveRoofRoots} from '../web/fins/roof/roots.js';
import {closedRoofBoundary} from '../web/fins/roof/boundary.js';
import {normalZ} from '../web/fins/roof/source.js';
import {roofSupportOwners} from '../web/fins/roof/support-ownership.js';

const assert=(p,m='assertion failed')=>{if(!p)throw Error(m);};
const eq=(a,b,m='different values')=>assert(JSON.stringify(a)===JSON.stringify(b),m);
const ok=(p,m='proof')=>{assert(p.valid,`${m}: ${p.reason} ${JSON.stringify(p.witness??{})}`);return p;};
const no=(p,reason)=>{assert(!p.valid&&p.reason===reason,`expected ${reason}, got ${p.reason}, valid=${p.valid}`);return p;};
const first=f=>f.proposals.candidates[0];
const record=f=>ok(roofConstructionRecord(f.context,first(f)),'issued ordinary candidate').record;
const state=f=>JSON.stringify({built:f.built,proposals:f.proposals,opts:f.opts,pos:Array.from(f.pos),tines:f.tines});

function whole(f) {
 const c=first(f),before=state(f),r=record(f),m=r.materials;
 assert(m?.kind==='ordinary'&&m.settings.iface===f.opts.tunables.iface,'must retain ordinary material mode');
 assert(m.settings.separateTines===f.opts.tunables.separateTines);
 assert(Object.isFrozen(m)&&Object.isFrozen(m.constituents)&&m.constituents.every(p=>Object.isFrozen(p.indices)));
 assert(m.unknown===0&&m.runs.length>0,'complete observed body and actual crest required');
 eq(c.triangles.flat().map(p=>p.slice(0,3)),m.vertices,'observation must bind actual final XYZ');
 const material=ok(proveRoofMaterialConstituents(r),'actual constituents'),used=new Set();
 assert(material.bodies.length>0&&material.interfaces===m.runs.length);
 for(const p of m.constituents) {
  const ts=p.indices.map(i=>{
   assert(Number.isInteger(i)&&i>=0&&i<c.triangles.length&&!used.has(i),'one actual primitive owner per facet');
   used.add(i);return c.triangles[i];
  });
  const boundary=ok(closedRoofBoundary(ts),'actual primitive boundary');
  assert(boundary.components.length===1&&boundary.components[0].volume>0&&boundary.degenerates.length===0);
  for(const v of ts.flat()) {
   assert((v[3]===1)===(p.role==='interface'),'retain legacy interface flag');
   if(m.settings.separateTines) {
    assert(v[4]?.role===p.role,'retain semantic role');
    if(p.role==='interface') {
     const run=m.runs[p.run];
     eq(v[4].contact.direction,[0,0,1]);
     eq(v[4].contact.footprint,[...run.sections.map(s=>s[1]),...run.sections.toReversed().map(s=>s[2])]
      .map(p=>[p[0],p[1],p[2]+m.settings.gap]),'retain original contact footprint');
    }
   } else assert(v[4]===undefined,'do not enable semantic role export when user disabled it');
  }
 }
 assert(used.size===c.triangles.length,'account for every actually emitted facet');
 const interfaces=ok(roofPairInterfaces(f.context,c),'actual crest upper band');
 ok(classifyRoofSourcePairs(f.context,c),'source interfaces');
 const underside=material.bodies.flatMap(p=>p.indices.filter(i=>normalZ(r.triangles[i])<-1e-7));
 assert(underside.length>0&&material.bodies.every(p=>p.triangles.flat().every(v=>v[2]>0)),'finite floor, not bed fallback');
 for(const i of underside) {
  const root=ok(interfaces.floorRoot(i),'every actual body underside');
  assert(Object.isFrozen(root)&&Object.isFrozen(root.segments)&&root.segments.length>0);
  assert(root.gap===f.context.config.footGap&&root.minGap>=root.gap-1e-7);
 }
 const service=createRoofContactValidator(f.context,f.capture),proof=ok(service.validate(c,f.built),'whole ordinary material');
 assert(proof.tested>0&&proof.tested<=c.triangles.length*f.source.length&&proof.resolved>0&&proof.overlaps>0);
 eq(proof.roots,{valid:true,kind:'ordinary',bed:0,floor:material.bodies.length,facets:underside.length,
  bodies:material.bodies.length,interfaces:material.interfaces},'complete finite-floor roots');
 eq(service.validate(c,f.built),proof,'repeat validation must not register twice');
 assert(state(f)===before,'proof must not mutate source, geometry, options, payload or held tines');
 eq(f.built,f.ordinary,'observation must not change original build geometry or payload');
 eq(f.tines,f.ordinaryTines,'observation must not change original held tines');
 eq(f.opts,f.before.opts,'options must not change');eq(Array.from(f.pos),f.before.pos,'source must not change');
 const owners=ok(roofSupportOwners(f.capture,f.built),'original build capture');
 assert(!owners.unknown.length&&owners.groups.every(g=>!g.changed));
 return {r,material,interfaces,service,proof,underside};
}

for(const iface of ['flat','all'])for(const separateTines of [true,false]) {
 // A true user flag remains true even when this ordinary fixture needs no extra contacts.
 const tines=iface==='all'&&separateTines;
 Deno.test(`ordinary material: ${iface}, separateTines=${separateTines}, tines=${tines} preserves actual emission and finite roots`,()=>{
  const config=JSON.stringify({PROP,CUT}),settings={iface,separateTines},saved={...settings};
  const f=ordinaryMaterialFixture({settings,tines});whole(f);
  assert(f.opts.tines===tines,'do not silently disable user tines');
  assert(f.context.config.iface===iface&&f.context.config.separateTines===separateTines);
  eq(settings,saved);assert(JSON.stringify({PROP,CUT})===config,'restore engine configuration');
 });
}

Deno.test('ordinary material: final XYZ, mutable role/contact, frozen metadata injection and incomplete emission refuse',()=>{
 const f=ordinaryMaterialFixture(),c=first(f),{service,proof,r}=whole(f);
 const v=c.triangles.flat().find(p=>p[4]?.role==='interface'),m=r.materials;
 assert(v&&!Object.isFrozen(v[4])&&!Object.isFrozen(v[4].contact),'exercise mutable exported payload');
 const check=(mutate,restore,reason)=>{
  mutate();try{no(service.validate(c,f.built),reason);}finally{restore();}
  eq(ok(service.validate(c,f.built)),proof,'restored original must still validate');
 };
 const z=v[2],flag=v[3],role=v[4].role,direction=v[4].contact.direction[2],footprint=v[4].contact.footprint[0][0];
 check(()=>v[2]+=.001,()=>v[2]=z,'changed-final-xyz');
 check(()=>v[3]=0,()=>v[3]=flag,'changed-final-material');
 check(()=>v[4].role='body',()=>v[4].role=role,'changed-final-material');
 check(()=>v[4].contact.direction[2]+=.001,()=>v[4].contact.direction[2]=direction,'changed-final-material');
 check(()=>v[4].contact.footprint[0][0]+=.001,()=>v[4].contact.footprint[0][0]=footprint,'changed-final-material');
 check(()=>c.construction.materials={...m},()=>c.construction.materials=m,'changed-final-material');
 // Metadata is frozen: inject a copy, never mutate it or structuredClone construction functions.
 const partial={...m,constituents:m.constituents.filter(p=>p.role!=='interface')};
 no(proveRoofMaterialConstituents({...r,materials:partial}),'material-ordinary-partial-ranges');
 check(()=>c.construction.materials=partial,()=>c.construction.materials=m,'changed-final-material');
 let last;
 check(()=>last=c.triangles.pop(),()=>c.triangles.push(last),'changed-final-xyz');
 no(service.validate({...c,valid:true,roots:proof.roots},f.built),'unissued-construction');
});

Deno.test('ordinary material: every finite body root is required and a bodyless crest cannot borrow attachment authority',()=>{
 const f=ordinaryMaterialFixture(),c=first(f),{r,material,interfaces,service,proof,underside}=whole(f);
 // Remove each individual finite floor proof: retaining all the other roots is insufficient.
 for(const missing of underside) {
  const without={...interfaces,floorRoot:i=>i===missing?{valid:false}:interfaces.floorRoot(i)};
  no(proveRoofRoots(r,null,without,material),'support-root-unproved');
 }
 no(proveRoofRoots(r,null,{floorRoot:()=>({valid:false})},material),'support-root-unproved');
 // An injected cyclic/self attachment cannot supply missing bed/floor authority either.
 const cyclic={...material,attachments:[...material.attachments,...material.bodies.map(body=>({
  child:material.parts.indexOf(body),owner:material.parts.indexOf(body),indices:body.indices,
 }))]};
 no(proveRoofRoots(r,null,{floorRoot:()=>({valid:false})},cyclic),'support-root-unproved');
 const triangles=c.triangles.slice(),body=new Set(material.bodies.flatMap(p=>p.indices));
 c.triangles.splice(0,c.triangles.length,...triangles.filter((_,i)=>!body.has(i)));
 try{no(service.validate(c,f.built),'changed-final-xyz');}
 finally{c.triangles.splice(0,c.triangles.length,...triangles);}
 eq(ok(service.validate(c,f.built)),proof);
});

Deno.test('ordinary material: these honeycomb/lattice cutouts retain actual closed bodies but refuse an unowned complete crest bottom',()=>{
 // Specific multi-body variants, not a claim that every cutout is unsupported.
 for(const cutout of ['honeycomb','lattice']) {
  const f=ordinaryMaterialFixture({span:24,height:25,cutout}),c=first(f),r=record(f),before=state(f),m=r.materials;
  assert(f.opts.tunables.cutout===cutout&&m.kind==='ordinary'&&m.unknown===0);
  assert(m.constituents.filter(p=>p.role==='body').length>1,'must actually emit the requested cutout, not a solid replacement');
  for(const p of m.constituents) {
   const boundary=ok(closedRoofBoundary(p.indices.map(i=>c.triangles[i])),'cutout primitive');
   assert(boundary.components.length===1&&boundary.components[0].volume>0&&!boundary.degenerates.length);
  }
  no(proveRoofMaterialConstituents(r),'material-ordinary-complete-interface-attachment-unproved');
  no(createRoofContactValidator(f.context,f.capture).validate(c,f.built),'material-ordinary-complete-interface-attachment-unproved');
  eq(f.built,f.ordinary);eq(f.tines,f.ordinaryTines);eq(f.opts,f.before.opts);
  assert(state(f)===before,'refusal must not repair/drop cutout geometry or rewrite options');
 }
});

Deno.test('ordinary material: slope .2 above the 10-degree flat threshold retains and refuses upstream degenerate end faces',()=>{
 const f=ordinaryMaterialFixture({slope:.2,settings:{ifaceFlatDeg:10}}),c=first(f),r=record(f),before=state(f);
 const bodies=r.materials.constituents.filter(p=>p.role==='body');
 const boundaries=bodies.map(p=>ok(closedRoofBoundary(p.indices.map(i=>c.triangles[i])),'upstream body boundary'));
 assert(boundaries.some(b=>b.degenerates.length>0),'exercise actual upstream degeneracy despite valid closed boundary');
 no(proveRoofMaterialConstituents(r),'material-ordinary-constituent-boundary-unproved');
 no(createRoofContactValidator(f.context,f.capture).validate(c,f.built),'material-ordinary-constituent-boundary-unproved');
 eq(f.built,f.ordinary);eq(f.tines,f.ordinaryTines);eq(f.opts,f.before.opts);
 assert(state(f)===before,'refusal must not repair or discard upstream faces');
});
