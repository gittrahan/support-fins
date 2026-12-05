import {assert} from './_util.js';
import {PROP} from '../web/prop/config.js';
import {E} from '../web/fins/roof/geometry.js';
import {fillReach, bareMeasure} from '../web/fins/fill.js';
import {directionalCoverage} from '../web/fins/roof/directional.js';
import {createRoofBenefit} from '../web/fins/roof/benefit.js';

const eq=(a,b)=>assert(JSON.stringify(a)===JSON.stringify(b),`${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const throws=fn=>{let yes=false;try{fn();}catch{yes=true;}assert(yes,'expected refusal');};
const empty=()=>({triangles:[],fins:[]});
function quad(x0,x1,y0,y1,z=10,down=true) {
 const [a,b,c,d]=[[x0,y0,z],[x1,y0,z],[x1,y1,z],[x0,y1,z]];
 return down?[[a,c,b],[a,d,c]]:[[a,b,c],[a,c,d]];
}
const vertical=(x,y0=0,y1=4,z=9.8)=>({sheet:0,sourceFaces:[0,1],line:[[x,y0,z],[x,y1,z]]});
const strip=(x,y0=0,y1=4,z=9.8)=>quad(x-.2,x+.2,y0,y1,z,false).flat();
const settings={gap:.2};
function fixture(source=quad(0,40,0,4),proposals=[vertical(10),vertical(30)],built=empty(),config=settings) {
 const topo={nFaces:source.length,pos:source.flat(2),area:source.map(t=>Math.abs((t[1][0]-t[0][0])*(t[2][1]-t[0][1])-(t[1][1]-t[0][1])*(t[2][0]-t[0][0]))/2)};
 const result={offset:{x:0,y:0,z:0},over:source.map(()=>1),coverageClasses:source.map(()=>0),regions:source.map((_,f)=>({faces:[f]}))};
 const rot=[1,0,0,0,1,0,0,0,1],options={coverage:.5};
 return {source,proposals,topo,result,rot,built,options,config};
}

Deno.test('roof directional: parallel proximity is not crossing; perpendicular finite top gains',()=>{
 const source=quad(0,40,0,4),q=vertical(20);
 const base=directionalCoverage(source,[q],empty(),{},settings),before=base.measure();
 const parallel={...q,line:[[0,.001,9.8],[40,.001,9.8]]};
 const no=base.propose(parallel,quad(0,40,0,.2,9.8,false).flat());
 assert(!no.metrics.improved);eq(no.metrics.before,no.metrics.after);
 const yes=base.propose(q,strip(20));
 assert(yes.metrics.improved&&yes.metrics.changedTraverses>0);
 assert(yes.metrics.after.score<before.score);eq(base.measure(),before);
 eq(base.propose(q,strip(20)).metrics,yes.metrics);
 assert(!yes.next.propose(q,strip(20)).metrics.improved,'a contact cannot earn gain twice');
});

Deno.test('roof directional: finite holes and disjoint traverses are never convexified',()=>{
 for(const source of [
  [...quad(0,8,0,4),...quad(32,40,0,4)],
  [...quad(0,8,0,4),...quad(32,40,0,4),...quad(8,32,0,.5),...quad(8,32,3.5,4)],
 ]) {
  const q={...vertical(4),sourceFaces:source.map((_,i)=>i)};
  const base=directionalCoverage(source,[q],empty(),{},settings);
  const hole={...q,line:[[20,1,9.8],[20,3,9.8]]};
  assert(!base.propose(hole,strip(20,1,3)).metrics.improved,'empty hole cannot make contact');
  if(source.length===4)assert(base.measure().score===0,'two 8mm finite traverses are not a 40mm gap');
  else {
   const gained=base.propose({...q,line:[[20,0,9.8],[20,.5,9.8]]},strip(20,0,.5));
   assert(gained.metrics.improved);assert(gained.metrics.witness.roof.length===1);
   assert(gained.metrics.witness.offset!==2,'middle traverse has two already-short intervals');
  }
 }
});

Deno.test('roof directional: frozen .01mm proxy is one-sided; clearance epsilon stays 1e-7',()=>{
 const source=quad(0,40,0,4),q=vertical(20),base=directionalCoverage(source,[q],empty(),{},settings);
 assert(E===1e-7);
 assert(base.propose(q,strip(20,0,4,9.795)).metrics.improved);
 assert(!base.propose(q,strip(20,0,4,9.78)).metrics.improved);
 assert(!base.propose(q,strip(20,0,4,9.805)).metrics.improved,'never permit a top above configured gap');
 const short={...q,line:[[20,5,9.8],[20,6,9.8]]};
 assert(!base.propose(short,strip(20)).metrics.improved,'no infinite line extension');
});

Deno.test('roof directional: source, generated contacts, settings and proposal directions are snapshots',()=>{
 const source=quad(0,40,0,4),q=vertical(20),built={triangles:strip(5),fins:[{line:vertical(5).line,triRanges:[[0,6]]}]};
 const opts={coverage:.5},config={gap:.2},base=directionalCoverage(source,[q],built,opts,config);
 const expected=base.propose(q,strip(20)).metrics,trial=vertical(20),previous=PROP.maxUnsupportedSpan;
 source[0][0][0]=1000;q.line[0][0]=1000;built.triangles[0][2]=0;built.fins[0].line[0][0]=1000;opts.coverage=1;config.gap=2;
 try {PROP.maxUnsupportedSpan=2;eq(base.propose(trial,strip(20)).metrics,expected);}
 finally {PROP.maxUnsupportedSpan=previous;}
});

Deno.test('roof benefit: rejection and discarded trials never commit; accepted sequence is deterministic',()=>{
 const input=fixture(),initial=JSON.stringify(input),a=createRoofBenefit(input),b=createRoofBenefit(fixture());
 const before=a.measure(),refused=a.propose({...vertical(20),line:[[50,0,9.8],[50,4,9.8]]},strip(50));
 assert(!refused.accepted);throws(()=>a.commit(refused));eq(a.measure(),before);
 const stale=a.propose(vertical(30),strip(30));
 for(const x of [10,30]) {
  const trial=a.propose(vertical(x),strip(x)),control=b.propose(vertical(x),strip(x));
  assert(trial.accepted,JSON.stringify(trial));eq(trial,control);
  eq(a.measure().version,x===10?0:1);
  assert(!trial.regionalLoss&&!trial.contactLoss);
  assert(trial.bare.after.regionBare.every((n,i)=>n<=trial.bare.before.regionBare[i]+E));
  eq(a.commit(trial),b.commit(control));throws(()=>a.commit(trial));
 }
 throws(()=>a.commit(stale));throws(()=>b.commit(stale));eq(JSON.stringify(input),initial);
 const duplicate=a.propose(vertical(30),strip(30));assert(!duplicate.accepted);throws(()=>a.commit(duplicate));
});

Deno.test('roof benefit: ordinary area-only gain is allowed, caps specifically need directional gain',()=>{
 const q={sheet:0,sourceFaces:[0,1],line:[[0,.1,9.8],[40,.1,9.8]]},verts=quad(0,40,0,.2,9.8,false).flat();
 const session=createRoofBenefit(fixture(undefined,[q])),before=session.measure();
 const area=session.propose(q,verts);assert(area.accepted&&area.bare.improved&&!area.directional.improved);
 const cap=session.propose({...q,construction:{kind:'support-cap'}},verts);
 assert(!cap.accepted&&cap.reason==='cap-needs-directional-gain');throws(()=>session.commit(cap));eq(session.measure(),before);
 const useful=session.propose({...vertical(20),kind:'support-cap'},strip(20));assert(useful.accepted&&useful.directional.improved);
});

Deno.test('roof benefit: old contacts and all regions must be nonworsening; reuse engine measurement',()=>{
 const built={triangles:strip(3),fins:[{line:vertical(3).line,triRanges:[[0,6]]}]},input=fixture(undefined,undefined,built);
 const session=createRoofBenefit(input),expected=bareMeasure(input.topo,input.result,input.rot,input.options,built);
 eq(session.measure().bare.area,expected.area);eq(session.measure().bare.regionBare,Array.from(expected.regionBare));
 const yes=session.propose(vertical(30),strip(30));assert(yes.accepted&&!yes.contactLoss&&!yes.regionalLoss);
 // reachOf's real 1.5mm upper window cannot preserve old contacts at a 2mm gap.
 const loss=createRoofBenefit({...input,config:{gap:2}}),q=vertical(30,0,4,8),no=loss.propose(q,strip(30,0,4,8));
 assert(no.contactLoss&&!no.accepted);throws(()=>loss.commit(no));
});

Deno.test('roof benefit: mutable caller analysis is snapshotted; changed engine metric settings refuse',()=>{
 const input=fixture(),a=createRoofBenefit(input),b=createRoofBenefit(fixture());
 input.topo.pos.fill(100);input.topo.area.fill(0);input.result.offset.z=50;input.result.over.fill(0);input.result.regions[0].faces=[];input.rot.fill(0);input.options.coverage=1;
 eq(a.propose(vertical(10),strip(10)),b.propose(vertical(10),strip(10)));
 const ticket=a.propose(vertical(10),strip(10)),before=a.measure(),old=PROP.maxUnsupportedSpan;
 try {PROP.maxUnsupportedSpan=old+1;assert(!a.propose(vertical(10),strip(10)).accepted);throws(()=>a.commit(ticket));eq(a.measure(),before);}
 finally {PROP.maxUnsupportedSpan=old;}
});

Deno.test('roof benefit: malformed settings, IDs, ranges and XYZ never grant gain',()=>{
 const source=quad(0,40,0,4),q=vertical(20);
 for(const coverage of [NaN,Infinity,-1,2,'0.5'])throws(()=>directionalCoverage(source,[q],empty(),{coverage},settings));
 for(const gap of [NaN,Infinity,0,-.2,'0.2'])throws(()=>createRoofBenefit({...fixture(),config:{gap}}));
 const a=createRoofBenefit(fixture()),before=a.measure();
 for(const faces of [[],[-1],[2],[0.5],['0'],[NaN],[0,99]])throws(()=>a.propose({...q,sourceFaces:faces},strip(20)));
 throws(()=>a.propose({...q,sheet:99},strip(20)));
 throws(()=>a.propose({...q,line:[[NaN,0,9.8],[20,4,9.8]]},strip(20)));
 throws(()=>a.propose(q,[[0,0,NaN],[1,0,0],[0,1,0]]));
 throws(()=>directionalCoverage(source,[q],{triangles:strip(1),fins:[{line:q.line,triRanges:[[0,99]]}]},{},settings));
 const up=quad(0,40,0,4,10,false);throws(()=>directionalCoverage(up,[q],empty(),{},settings));
 eq(a.measure(),before);assert(fillReach(.5)>0);
});
