import {assert} from './_util.js';
import {bareMeasure, createBareMeasureSampler, FILL} from '../web/fins/fill.js';
import {PLATE_Z, MUST, HOLE} from '../web/fins/coverage.js';
import {PROP} from '../web/prop/config.js';
import {createRoofBenefit} from '../web/fins/roof/benefit.js';

// No tolerances or JSON number coercion: preserve every accumulated double.
function exact(actual, expected) {
 for(const key of ['area','total','tops']) assert(Object.is(actual[key],expected[key]),`${key}: ${actual[key]} != ${expected[key]}`);
 for(const key of ['regionTotal','regionBare']) {
  assert(actual[key].length===expected[key].length,key);
  expected[key].forEach((v,i)=>assert(Object.is(actual[key][i],v),`${key}[${i}]: ${actual[key][i]} != ${v}`));
 }
}
const triangle=(x,w,h,z=10)=>[[x,0,z],[x+w,0,z],[x,h,z]];
function fixture(source=[triangle(0,8,3),triangle(40,13,7),triangle(80,3,1),triangle(120,4,2),triangle(160,4,2)]) {
 const topo={nFaces:source.length,pos:Float64Array.from(source.flat(2)),area:Float64Array.from(source.map(t=>
  Math.abs((t[1][0]-t[0][0])*(t[2][1]-t[0][1])-(t[1][1]-t[0][1])*(t[2][0]-t[0][0]))/2))};
 const result={offset:{x:0,y:0,z:0},over:new Uint8Array(source.length).fill(1),coverageClasses:new Uint8Array(source.length).fill(MUST),
  regions:source.map((_,i)=>({faces:[i]}))};
 return {topo,result,rot:[1,0,0,0,1,0,0,0,1],opts:{coverage:.5}};
}
const reference=(f,b)=>bareMeasure(f.topo,f.result,f.rot,f.opts,b);
const sampler=(f,limit)=>createBareMeasureSampler(f.topo,f.result,f.rot,f.opts,limit);
const line=x=>({kind:'prop',line:[[x,1,9.8],[x+2,1,9.8]]});
const check=(sample,f,fins)=>{const b={fins},m=sample(b);exact(m,reference(f,b));return m;};

Deno.test('roof sampler: rejected/discarded trials, changed prefixes, removals, order and sway match ordinary measurement exactly',()=>{
 const f=fixture();
 f.result.regions=[{faces:[0,0]},{faces:[0,1]},{faces:[1]}, {faces:[]}]; // first owner, unequal sizes, unowned face 2
 f.result.coverageClasses[3]=HOLE;f.result.over[4]=0;
 const sample=sampler(f),a=line(1),b=line(43),c=line(80),base=check(sample,f,[]);
 assert(base.regionTotal[1]>base.regionTotal[0]&&base.regionTotal[2]===0&&base.regionTotal[3]===0);
 assert(base.total>base.regionTotal[0]+base.regionTotal[1],'unowned MUST face must still contribute');
 check(sample,f,[a]);
 const discarded=check(sample,f,[a,b]);
 const next=check(sample,f,[a,c]);
 assert(discarded.regionBare[1]<base.regionBare[1]);
 assert(Object.is(next.regionBare[1],base.regionBare[1]),'discarded reach must not contaminate another trial');
 for(const fins of [[a,c,b],[b,a,c],[{...a,line:[[200,1,9.8],a.line[1]]},c],[a],[],[a,b]])check(sample,f,fins);
 b.kind='sway';check(sample,f,[a,b]);b.kind='prop';check(sample,f,[a,b]);
 b.line[0][0]=240;check(sample,f,[a,b]);b.line.pop();check(sample,f,[a,b]);
 check(sample,f,[{kind:'sway',line:a.line},{kind:'prop'},c]);
 exact(sample({}),reference(f,{}));
});

Deno.test('roof sampler: immutable source/options and fresh returned arrays, including exact fallback',()=>{
 for(const limit of [0,10000]) {
  const f=fixture(),saved=structuredClone(f),sample=sampler(f,limit),a=line(1),b={fins:[a]};
  f.topo.pos.fill(1000);f.topo.area.fill(0);f.topo.nFaces=0;f.result.over.fill(0);f.result.coverageClasses.fill(HOLE);
  f.result.offset.z=500;f.result.regions[0].faces.length=0;f.result.regions.reverse();f.rot.fill(0);f.opts.coverage=1;
  const first=sample(b);exact(first,reference(saved,b));
  first.regionTotal.fill(-123);first.regionBare.fill(-456);first.area=-1;
  const second=sample(b);exact(second,reference(saved,b));
  assert(first.regionTotal!==second.regionTotal&&first.regionBare!==second.regionBare);
  // Previous coordinates must be copied, not retained through the caller's line.
  a.line[0][0]=300;a.line[1][0]=302;exact(sample(b),reference(saved,b));
  a.line[0][0]=1;a.line[1][0]=3;exact(sample(b),reference(saved,b));
 }
});

Deno.test('roof sampler: coverage snapshots and FILL/PROP changes then restoration preserve exact ordinary output',()=>{
 const settings=[FILL.sample,FILL.denseReach,PROP.maxUnsupportedSpan];
 try {
  for(const coverage of [undefined,0,.25,.5,1]) {
   const f=fixture();f.opts.coverage=coverage;
   const saved=structuredClone(f),sample=sampler(f);f.opts.coverage=coverage===1?0:1;
   check(sample,saved,[line(1)]);
   for(const [object,key,value] of [[FILL,'sample',.7],[FILL,'denseReach',1],[PROP,'maxUnsupportedSpan',2]]) {
    const old=object[key];
    try {object[key]=value;check(sample,saved,[line(43)]);check(sample,saved,[]);}
    finally {object[key]=old;}
    // Resume the cached configuration after fallback with a different prefix.
    check(sample,saved,[line(80)]);check(sample,saved,[line(80),line(1)]);
   }
   f.opts.coverage=coverage;check(sample,saved,[line(1)]);
  }
 } finally {[FILL.sample,FILL.denseReach,PROP.maxUnsupportedSpan]=settings;}
});

Deno.test('roof sampler: PLATE_Z boundaries, crossing faces and nonidentity placement use original samples',()=>{
 const zs=[PLATE_Z-Number.EPSILON,PLATE_Z,PLATE_Z+Number.EPSILON];
 const f=fixture(zs.map((z,i)=>triangle(i*10,.1,.1,z)));
 // n=1: below is omitted; at/above remain, with the same barycentric roundoff.
 const cross=fixture([[[0,0,PLATE_Z-.4],[5,0,PLATE_Z+.4],[0,2,PLATE_Z+.2]]]);
 for(const input of [f,cross]) for(const limit of [0,1,1000]) {
  const sample=sampler(input,limit),m=check(sample,input,[]);
  assert(m.total>0);check(sample,input,[{line:[[0,0,PLATE_Z-.2],[10,0,PLATE_Z-.2]]}]);
 }
 const m=reference(f,{fins:[]});assert(m.regionTotal[0]===0&&m.regionTotal[1]>0&&m.regionTotal[2]>0);
 const placed=fixture();placed.rot=[0,1,0,-1,0,0,0,0,1];placed.result.offset={x:17,y:-13,z:.125};
 const sample=sampler(placed);check(sample,placed,[]);check(sample,placed,[{line:[[16,-12,9.925],[16,-10,9.925]]}]);
});

Deno.test('roof sampler: zero, exact and overflow cache bounds select exact fallback without time assertions',()=>{
 const f=fixture([triangle(0,1,1)]),original=Math.hypot;
 let calls=0;Math.hypot=(...args)=>{calls++;return original(...args);};
 try {
  for(const limit of [0,3,4,5,262144]) {
   calls=0;const sample=sampler(f,limit);
   assert(calls===(limit===0?0:3),'zero must skip collection; nonzero visits this one face');
   calls=0;const actual=sample({fins:[line(0)]});
   assert(calls===(limit<4?3:0),'exact n*n=4 fits; overflow uses ordinary measurement');
   exact(actual,reference(f,{fins:[line(0)]}));
   check(sample,f,[]);
  }
  const large=fixture([triangle(0,80,80),triangle(200,80,80)]);
  calls=0;const fallback=sampler(large,16);
  assert(calls===3,'overflow must stop the ORIGINAL iterator before scanning later faces');
  for(const fins of [[],[line(1)],[line(203)],[line(1),line(203)]])check(fallback,large,fins);
  const empty=fixture([]);exact(sampler(empty,0)({fins:[]}),reference(empty,{fins:[]}));
  for(const limit of [-1,1.5,262145,NaN]) {
   let error;try {sampler(f,limit);}catch(e){error=e;}assert(error instanceof RangeError);
  }
 } finally {Math.hypot=original;}
});

Deno.test('roof sampler integration: benefit tickets remain exactly ordinary measurements across discard, refusal and commit',()=>{
 const source=[[[0,0,10],[40,4,10],[40,0,10]],[[0,0,10],[0,4,10],[40,4,10]]],f=fixture(source);
 const wall=x=>({sheet:0,sourceFaces:[0,1],line:[[x,0,9.8],[x,4,9.8]]});
 const vertices=x=>[[x-.2,0,9.8],[x+.2,0,9.8],[x+.2,4,9.8],[x-.2,0,9.8],[x+.2,4,9.8],[x-.2,4,9.8]];
 const session=createRoofBenefit({...f,source,proposals:[wall(10),wall(30)],options:f.opts,built:{fins:[],triangles:[]},config:{gap:.2}});
 // Commit an older accepted ticket after another trial has replaced the cache.
 const delayed=createRoofBenefit({...f,source,proposals:[wall(10),wall(30)],options:f.opts,built:{fins:[],triangles:[]},config:{gap:.2}});
 const pending=delayed.propose(wall(10),vertices(10));assert(pending.accepted);
 delayed.propose(wall(30),vertices(30));delayed.commit(pending);
 exact(delayed.propose(wall(30),vertices(30)).bare.after,reference(f,{fins:[wall(10),wall(30)]}));
 let fins=[];
 for(const [x,commit] of [[30,false],[100,false],[10,true],[30,true],[30,false]]) {
  const ticket=session.propose(wall(x),vertices(x));
  exact(ticket.bare.before,reference(f,{fins}));exact(ticket.bare.after,reference(f,{fins:[...fins,wall(x)]}));
  if(commit) {assert(ticket.accepted);fins.push(wall(x));session.commit(ticket);}
  if(x===100)assert(!ticket.accepted);
  exact(session.measure().bare,reference(f,{fins}));
 }
});

Deno.test('roof sampler: chunk tails and the hard 262144-sample ceiling retain every sample',()=>{
 const original=Math.hypot;let calls=0;
 Math.hypot=(...args)=>{calls++;return original(...args);};
 try {
  for(const n of [65,512]) {
   // Longest edge is exactly n: n*n samples, including chunk tails for 65.
   const f=fixture([[[0,0,10],[n,0,10],[n/2,1,10]]]);
   for(const limit of [n*n-1,n*n]) {
    const sample=sampler(f,limit);
    for(const fins of [[],[line(1)],[line(1),line(n/2)],[line(n/2)]]) {
     calls=0;const actual=sample({fins});
     assert(calls===(limit<n*n?3:0),'bounded fallback versus complete cache');
     exact(actual,reference(f,{fins}));
    }
   }
  }
 } finally {Math.hypot=original;}
});

Deno.test('roof sampler: overflow sentinel does not swallow unrelated iterator errors',()=>{
 const f=fixture(),original=Math.hypot,expected=new Error('test sampling failure');let actual;
 try {Math.hypot=()=>{throw expected;};try {sampler(f,4);}catch(error){actual=error;}}
 finally {Math.hypot=original;}
 assert(actual===expected);
});
