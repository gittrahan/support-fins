// Procedural fixtures only: ownership is issued by the production constructor
// and the normal build's capture, never a test JSON certificate.
import {assert,block,buildTopology,analyze} from './_util.js';
import {buildFins} from '../web/fins.js';
import {PROP} from '../web/prop/config.js';
import {withLevels} from '../web/prop/levels.js';
import {heldCapture} from '../web/fins/heldtines.js';
import {captureRoofSupports,roofSupportOwners} from '../web/fins/roof/support-ownership.js';
import {constructRoofProposals,roofConstructionRecord} from '../web/fins/roof/construction.js';
import {createRoofContactValidator,classifyRoofSourcePairs} from '../web/fins/roof/validation.js';
import {roofPairInterfaces} from '../web/fins/roof/interfaces.js';
import {closedRoofBoundary} from '../web/fins/roof/boundary.js';
import {normalZ} from '../web/fins/roof/source.js';

const rot=[1,0,0,0,1,0,0,0,1],eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ok=p=>{assert(p.valid,JSON.stringify(p));return p;};
const no=(p,reason)=>{assert(!p.valid&&p.reason.includes(reason),JSON.stringify(p));return p;};
// Shared setup always restores configuration/capture state, even on exceptions.
export function rootFixture({bed=false,floor,obstacles=[]}={}) {
 const previous={...PROP};
 try {
  const ceiling=block(-6,6,-6,6,8,10);
  for(let i=0;i<ceiling.length;i+=3)ceiling[i+2]+=.2*ceiling[i];
  const pos=Float32Array.from([...ceiling,...(floor??block(-15,bed?0:15,-15,15,0,2)),...obstacles]);
  const topo=buildTopology({getAttribute:()=>({array:pos})}),result=analyze(topo,50,rot);
  const opts={mode:'auto',traced:true,tallRibs:false,tines:false,bedPad:false,tunables:{contactGap:.2,footGap:.2}};
  const ordinary=heldCapture(()=>buildFins(topo,result,rot,opts),true);
  const measured=heldCapture(()=>captureRoofSupports(()=>buildFins(topo,result,rot,opts)),true);
  const proposals=withLevels(opts.levels,()=>constructRoofProposals(topo,result,rot,opts));
  assert(proposals.eligible&&proposals.candidates.length>=2,'fixture must issue actual candidates');
  assert(eq(ordinary.value,measured.value.value)&&eq(ordinary.tines,measured.tines));
  const {value:built,capture}=measured.value,context=proposals.context;
  return {proposals,context,built,capture,service:createRoofContactValidator(context,capture)};
 } finally {Object.assign(PROP,previous);}
}

Deno.test('roof roots: actual constructor bed and finite source-floor positives preserve all inputs',()=>{
 for(const bed of [true,false]) {
  const beforeConfig=JSON.stringify(PROP),f=rootFixture({bed}),before=JSON.stringify({built:f.built,proposals:f.proposals});
  const c=f.proposals.candidates[0],v=ok(f.service.validate(c,f.built));
  assert(v.roots.bed===(bed?1:0)&&v.roots.floor===(bed?0:1));
  assert(v.overlaps>0&&v.tested>0&&v.resolved>0,'must exercise real captured merge and source interfaces');
  if(!bed) {
   const interfaces=roofPairInterfaces(f.context,c),auth=ok(roofConstructionRecord(f.context,c));
   const down=auth.record.triangles.flatMap((t,i)=>normalZ(t)<0?[i]:[]);
   assert(down.length===26&&v.roots.facets===down.length);
   assert(Object.isFrozen(interfaces));
   for(const triangle of down) {
    const proof=ok(interfaces.floorRoot(triangle));
    assert(Object.isFrozen(proof)&&Object.isFrozen(proof.segments));
    assert(proof.gap===.2&&proof.minGap>=.2-1e-7);
   }
   no(interfaces.floorRoot(-1),'unproved-floor-facet');
  }
  assert(before===JSON.stringify({built:f.built,proposals:f.proposals}));
  assert(beforeConfig===JSON.stringify(PROP));
  const view=ok(roofSupportOwners(f.capture,f.built));
  assert(!view.unknown.length&&view.groups.every(g=>!g.changed));
 }
});

Deno.test('roof roots: private accepted constituents reauthenticate and duplicate validation does not register twice',()=>{
 const f=rootFixture(),[a,b]=f.proposals.candidates;
 assert(ok(f.service.validate(a,f.built)).accepted===1);
 assert(ok(f.service.validate(a,f.built)).accepted===1);
 assert(ok(f.service.validate(b,f.built)).accepted===2);
 // A separate validation batch does not inherit another batch's acceptances.
 const independent=createRoofContactValidator(f.context,f.capture);
 assert(ok(independent.validate(b,f.built)).accepted===1);
 const x=a.triangles[0][0][0];a.triangles[0][0][0]+=.01;
 no(f.service.validate(b,f.built),'accepted-changed-final-xyz');
 a.triangles[0][0][0]=x;
 assert(ok(f.service.validate(b,f.built)).accepted===2);
 const route=a.construction.seat.route;a.construction.seat.route={valid:true};
 no(f.service.validate(b,f.built),'accepted-changed-construction');
 a.construction.seat.route=route;
 ok(f.service.validate(b,f.built));
});

Deno.test('roof roots: changed XYZ, copied candidate/record, generation and injected verdicts are not authority',()=>{
 const f=rootFixture(),c=f.proposals.candidates[0];
 ok(f.service.validate(c,f.built));
 for(const copy of [{...c},{...c,valid:true},ok(roofConstructionRecord(f.context,c)).record])
  no(f.service.validate(copy,f.built),'unissued-construction');
 no(createRoofContactValidator({...f.context},f.capture).validate(c,f.built),'unissued-generation');
 const other=rootFixture();
 no(other.service.validate(c,other.built),'unissued-construction');
 c.triangles[0][0][2]+=.01;
 no(f.service.validate(c,f.built),'changed-final-xyz');
});

Deno.test('roof roots: actual base arrays, current owner XYZ and unknown append are rechecked',()=>{
 const f=rootFixture(),c=f.proposals.candidates[0];
 ok(f.service.validate(c,f.built));
 no(f.service.validate(c,{...f.built,triangles:f.built.triangles.slice()}),'changed-support-generation');
 no(createRoofContactValidator(f.context,{}).validate(c,f.built),'unissued-support-capture');
 const p=f.built.triangles[0],x=p[0];p[0]+=.01;
 no(f.service.validate(c,f.built),'changed generated support');p[0]=x;
 const length=f.built.triangles.length;
 f.built.triangles.push(...c.triangles.flat().map(p=>p.slice()));
 no(f.service.validate(c,f.built),'unknown geometry');
 f.built.triangles.length=length;ok(f.service.validate(c,f.built));
});

Deno.test('roof roots: unknown/caller-issued roots and geometry-only contact objects refuse',()=>{
 const f=rootFixture(),c=f.proposals.candidates[0];
 ok(f.service.validate(c,f.built));
 no(f.service.validate({triangles:c.triangles,construction:c.construction,valid:true,roots:{bed:1}},f.built),'unissued-construction');
 // Real source obstacles are not waived by an already accepted merge or floor.
 const bad=f.proposals.candidates.at(-1);
 no(classifyRoofSourcePairs(f.context,bad),'source-clearance-unproved');
 no(f.service.validate(bad,f.built),'source-clearance-unproved');
});

Deno.test('roof roots: constructor and capture cleanup preserve absent and nested held-tine state',()=>{
 const desc=Object.getOwnPropertyDescriptor(globalThis,'__TINECAP'),config=JSON.stringify(PROP);
 try {
  delete globalThis.__TINECAP;
  const f=rootFixture();ok(f.service.validate(f.proposals.candidates[0],f.built));
  assert(!Object.hasOwn(globalThis,'__TINECAP'));
  const outer=globalThis.__TINECAP=['held-prefix'];
  const nested=rootFixture({bed:true});ok(nested.service.validate(nested.proposals.candidates[0],nested.built));
  assert(globalThis.__TINECAP===outer&&eq(outer,['held-prefix']));
  try {heldCapture(()=>captureRoofSupports(()=>{throw Error('cleanup');}),true);}catch(e){assert(e.message==='cleanup');}
  assert(globalThis.__TINECAP===outer&&eq(outer,['held-prefix']));
  assert(JSON.stringify(PROP)===config);
 } finally {if(desc)Object.defineProperty(globalThis,'__TINECAP',desc);else delete globalThis.__TINECAP;}
});
