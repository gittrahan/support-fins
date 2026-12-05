import {proveTriangle,area,clip,planeZ,ROOF_EPS} from '../web/fins/roof/envelope.js';
import {rimFootprint} from '../web/fins/roof/rim-body.js';
import {triangleMembership} from '../web/fins/roof/membership.js';
import {createRoofSource,xyzTriangle,triangleBounds,normalZ,sourceFacetMetrics,roofFacetSnapshot} from '../web/fins/roof/source.js';
import {eachCandidate,triIndex} from '../web/triindex.js';
import {assert,block} from './_util.js';
import {closedRoofBoundary,roofBoundarySnapshot} from '../web/fins/roof/boundary.js';
import {ordinaryMaterialFixture} from './roof_fixtures.js';
import {PROP} from '../web/prop/config.js';
import {roofConstructionRecord} from '../web/fins/roof/construction.js';
import {classifyRoofSourcePairs,createRoofContactValidator} from '../web/fins/roof/validation.js';
import {roofPairInterfaces} from '../web/fins/roof/interfaces.js';
import {E,I,O,topology,solidClearance} from '../web/fins/roof/geometry.js';

Deno.test('roof observations: issued sparse arrays retain indices and enumerable proof metadata',()=>{
 const metadata=new Array(7);
 metadata[2]=[[{value:2}]];
 metadata[65536]={value:3}; // A real index beyond the small dense portion.
 for(const key of ['moldedGap','00','-1','-0','1.5','1e2','4294967295','9007199254740992'])
  metadata[key]=[{value:key}];
 metadata.callback=()=>{};
 const key='roofObservationMetadata',previous=Object.getOwnPropertyDescriptor(PROP,key);
 try {
  // The ordinary constructor carries its resolved configuration into the real
  // issued wall. No public or test-only issuance/authentication seam is added.
  const f=ordinaryMaterialFixture({settings:{iface:false,[key]:metadata}});
  const c=f.proposals.candidates[0],auth=roofConstructionRecord(f.context,c);
  assert(auth.valid,auth.reason);
  assert(c.construction.config[key]===metadata);
  const saved=auth.record.construction.config[key];
  assert(saved!==metadata&&Object.isFrozen(saved)&&Object.isFrozen(saved[2][0][0]));
  assert(saved.length===metadata.length&&!Object.hasOwn(saved,0)&&!Object.hasOwn(saved,6));
  assert(JSON.stringify(Object.keys(saved))===JSON.stringify(Object.keys(metadata).filter(k=>k!=='callback')));
  const check=(change,restore)=>{
   change();
   const result=roofConstructionRecord(f.context,c);
   assert(!result.valid&&result.reason==='changed-construction',JSON.stringify(result));
   restore();assert(roofConstructionRecord(f.context,c).valid,'restoring observations must restore authority');
  };
  check(()=>metadata[2][0][0].value++,()=>metadata[2][0][0].value--);
  check(()=>metadata[65536].value++,()=>metadata[65536].value--);
  check(()=>metadata[0]=undefined,()=>delete metadata[0]);
  const indexed=metadata[2];check(()=>delete metadata[2],()=>metadata[2]=indexed);
  for(const name of ['moldedGap','00','-1','-0','1.5','1e2','4294967295','9007199254740992']) {
   const original=metadata[name][0].value;
   check(()=>metadata[name][0].value='changed',()=>metadata[name][0].value=original);
   const property=metadata[name];check(()=>delete metadata[name],()=>metadata[name]=property);
  }
  // Exercise the actual molded floor metadata as well as custom nested arrays.
  const floor=c.construction.mold.floor,gap=floor.moldedGap;
  assert(Object.hasOwn(floor,'moldedGap'));
  check(()=>floor.moldedGap=gap+.001,()=>floor.moldedGap=gap);
 } finally {
  if(previous)Object.defineProperty(PROP,key,previous);else delete PROP[key];
 }
});

Deno.test('roof interfaces: repeated complete-facet queries retain exact witnesses and reject changed issuance',()=>{
 const f=ordinaryMaterialFixture({settings:{iface:false}}),c=f.proposals.candidates[0];
 const auth=roofConstructionRecord(f.context,c);assert(auth.valid);
 const interfaces=roofPairInterfaces(f.context,c);assert(interfaces.valid&&interfaces.counts.complete>0);
 const source=f.context.source,part=auth.record.triangles,witnesses=[];
 const tops=new Map();
 for(let triangle=0;triangle<part.length;triangle++)for(const face of source.query(part[triangle],f.context.config.sideClear+E)) {
  let top=tops.get(face);if(!top){top=topology([source.triangles[face]]);tops.set(face,top);}
  const h=solidClearance(top,I,O,part[triangle],f.context.config.sideClear+E,true);
  if(!h)continue;
  const resolved=interfaces.resolve(h,face,triangle);
  if(resolved?.reason==='owned-complete-floor'||resolved?.reason==='owned-complete-ceiling')
   witnesses.push({h,face,triangle,resolved});
 }
 assert(witnesses.length>1,'real complete-facet resolution must exercise the lazy part grids');
 const before=JSON.stringify({part,source:source.triangles});
 for(let pass=0;pass<3;pass++)for(const w of witnesses.slice().reverse()) {
  assert(JSON.stringify(interfaces.resolve(w.h,w.face,w.triangle))===JSON.stringify(w.resolved));
  assert(interfaces.resolve({...w.h,d:w.h.d+.01},w.face,w.triangle)===null,'bad distance must not acquire cached permission');
 }
 assert(JSON.stringify({part,source:source.triangles})===before);
 const z=c.triangles[0][0][2];c.triangles[0][0][2]+=.001;
 assert(roofPairInterfaces(f.context,c).reason==='changed-final-xyz','new use must authenticate before caching');
 c.triangles[0][0][2]=z;
 assert(roofPairInterfaces(f.context,c).valid);
});

Deno.test('roof source query: allocation-free bounds retain exact order, errors, signed zeros and isolation',()=>{
 const bounds=t=>[0,1,2].flatMap(k=>[Math.min(t[0][k],t[1][k],t[2][k]),Math.max(t[0][k],t[1][k],t[2][k])]);
 const input=[[[0,-0,0],[2,0,0],[0,2,0]],[[0,0,1],[0,2,1],[2,0,1]],
  [[-2,-2,-1],[-2,2,-1],[2,-2,-1]],[[2,0,0],[2,2,0],[2,0,2]],
  [[-0,0,-0],[0,-0,0],[0,0,-0]]];
 const source=createRoofSource(input),flat=source.flat,index=triIndex(flat),boxes=source.triangles.map(bounds);
 const reference=(t,r=0)=>{
  if(!Number.isFinite(r)||r<0)throw new RangeError('Invalid query radius');
  const b=bounds(xyzTriangle(t)),found=[];
  eachCandidate(index,b[0]-r,b[1]+r,b[2]-r,b[3]+r,f=>{
   if([0,2,4].every(k=>boxes[f][k]<=b[k+1]+r&&boxes[f][k+1]>=b[k]-r))found.push(f);
  });
  return found.sort((a,b)=>a-b);
 };
 const snapshot=JSON.stringify(input);
 for(const t of input) {
  const actual=triangleBounds(t),expected=bounds(t);
  assert(actual.every((v,i)=>Object.is(v,expected[i])),'signed-zero bounds changed');
  for(const r of [0,-0,Number.MIN_VALUE,.001,1,Number.MAX_VALUE])
   assert(JSON.stringify(source.query(t,r))===JSON.stringify(reference(t,r)));
 }
 const error=run=>{try {run();return null;}catch(e){return [e.constructor.name,e.message];}};
 const sparse=new Array(3);sparse[2]=[NaN,0,0];
 for(const t of [null,[],[input[0][0]],new Array(3),sparse,[null,[],[]],
  [[0,0],[0,1,0],[1,0,0]],[[0,0,NaN],[0,1,0],[1,0,0]],
  [[0,0,0],[Infinity,1,0],[1,0,0]],[[0,0,0],[0,1,0],['0',0,0]]])
  for(const r of [0,-1,NaN,Infinity])
   assert(JSON.stringify(error(()=>source.query(t,r)))===JSON.stringify(error(()=>reference(t,r))));
 // Snapshot getter reads in the same order as xyzTriangle, including its reads
 // after validation, rather than interleaving bound calculations with vertices.
 const reads=[],observed=input[0].map((p,i)=>p.map((_,k)=>k));
 observed.forEach((p,i)=>p.forEach((_,k)=>Object.defineProperty(p,k,{get(){reads.push([i,k]);return input[0][i][k];}})));
 const expected=reference(observed),order=JSON.stringify(reads);reads.length=0;
 assert(JSON.stringify(source.query(observed))===JSON.stringify(expected)&&JSON.stringify(reads)===order);
 assert(JSON.stringify(input)===snapshot&&!Object.isFrozen(input[0][0]));
 const q=input[0].map(p=>p.slice()),before=source.query(q);q.forEach(p=>p[2]+=100);
 assert(source.query(q).length===0&&before.length>0&&source.flat===flat);
 const patches=[-1,1].map(sign=>source.patch([0,1,2,3,4],sign));
 for(let pass=0;pass<3;pass++)for(const sign of [-1,1]) {
  const seen=new Set(),todo=[0,1,2,3,4];
  while(todo.length){const f=todo.pop();if(seen.has(f)||!(normalZ(source.triangles[f])*sign>.7))continue;
   seen.add(f);todo.push(...source.adjacency[f].filter(n=>!seen.has(n)));}
  assert(JSON.stringify(source.patch([0,1,2,3,4],sign))===JSON.stringify([...seen]));
 }
 input[0][0][2]=100;
 assert(JSON.stringify([-1,1].map(sign=>source.patch([0,1,2,3,4],sign)))===JSON.stringify(patches));
});

Deno.test('roof interface reuse: authenticate each acquisition and still revalidate whole final supports',()=>{
 const f=ordinaryMaterialFixture({settings:{iface:false}}),c=f.proposals.candidates[0],context=f.context;
 const proof=roofPairInterfaces(context,c);assert(proof.valid&&Object.isFrozen(proof));
 const validator=createRoofContactValidator(context,f.capture),pairs=classifyRoofSourcePairs(context,c);
 assert(pairs.valid,JSON.stringify(pairs));
 const whole=validator.validate(c,f.built);assert(whole.valid,JSON.stringify(whole));
 for(let i=0;i<3;i++) {
  assert(JSON.stringify(roofPairInterfaces(context,c).counts)===JSON.stringify(proof.counts));
  assert(JSON.stringify(classifyRoofSourcePairs(context,c))===JSON.stringify(pairs));
  assert(JSON.stringify(validator.validate(c,f.built))===JSON.stringify(whole));
 }
 const changed=(change,restore,reason)=>{
  change();
  for(const result of [roofPairInterfaces(context,c),classifyRoofSourcePairs(context,c),validator.validate(c,f.built)])
   assert(!result.valid&&result.reason===reason,JSON.stringify(result));
  restore();assert(roofPairInterfaces(context,c).valid);
 };
 const z=c.triangles[0][0][2];
 changed(()=>c.triangles[0][0][2]=z+.001,()=>c.triangles[0][0][2]=z,'changed-final-xyz');
 const floor=c.construction.mold.floor,gap=floor.moldedGap;
 changed(()=>floor.moldedGap=gap+.001,()=>floor.moldedGap=gap,'changed-construction');
 assert(roofPairInterfaces(context,{...c}).reason==='unissued-construction');
 assert(roofPairInterfaces({...context},c).reason==='unissued-construction');
 // A finite-interface proof is not a final candidate/support verdict.
 const changedBuilt=structuredClone(f.built);changedBuilt.triangles[0][2]+=.001;
 const invalid=validator.validate(c,changedBuilt);assert(!invalid.valid,'retained support mutation must be revalidated');
 assert(validator.validate(c,f.built).valid);
 const other=ordinaryMaterialFixture({settings:{iface:false}});
 const independent=roofPairInterfaces(other.context,other.proposals.candidates[0]);
 assert(independent.valid&&independent!==proof,'generation isolation');
 assert(JSON.stringify(independent.counts)===JSON.stringify(proof.counts));
});

Deno.test('roof exact membership: duplicate vertices/facets and one-ULP differences retain every ordered witness',()=>{
 const p=[1,2,3],near=[1+Number.EPSILON,2,3],zero=[0,-0,0],negative=[-0,0,-0],q=[4,5,6];
 const part=Object.freeze([[p,zero,q],[near,zero,q],[p,p,p],[zero,negative,zero],
  [p,zero,q],[q,p,near]].map(t=>Object.freeze(t.map(p=>Object.freeze(p.slice())))));
 const members=triangleMembership(part),reference=vertices=>part.flatMap((t,i)=>
  t.every(v=>vertices.some(w=>v[0]===w[0]&&v[1]===w[1]&&v[2]===w[2]))?[i]:[]);
 const choices=[p,near,zero,negative,q,[NaN,2,3],[1,2,Infinity],['1',2,3]];
 for(let mask=0;mask<1<<choices.length;mask++) {
  const vertices=choices.filter((_,i)=>mask&(1<<i)),expected=reference(vertices);
  for(const actual of [vertices,vertices.slice().reverse(),vertices.flatMap(p=>[p,p,p])])
   assert(JSON.stringify(members(actual))===JSON.stringify(expected),JSON.stringify({mask,expected}));
 }
 // This is an index, not rounded/welded geometry. Payload entries beyond XYZ
 // have no bearing, and the witness retains both identical source facets.
 assert(JSON.stringify(members([p,zero,q]))===JSON.stringify([0,2,3,4]));
 assert(JSON.stringify(members([[1,2,3,'material'],zero,q]))===JSON.stringify([0,2,3,4]));
});

Deno.test('roof facet metrics: exact ordered envelope witnesses, strict bounds and mutable-input isolation',()=>{
 const reference=(t,source,ids,gap,sign)=>{
  if(!Number.isFinite(gap)||gap<0||(sign!==-1&&sign!==1))throw new RangeError('Invalid interface gap/sign');
  xyzTriangle(t);
  if(!ids.length||new Set(ids).size!==ids.length||ids.some(f=>!Number.isInteger(f)||!source[f]||!(normalZ(source[f])*sign>.7)))
   return {valid:false,reason:'invalid-interface-owners'};
  const total=area(t),cells=[],polygons=[];
  if(total<1e-12)return {valid:false,reason:'vertical-or-degenerate-interface'};
  let covered=0,min=Infinity;
  for(const face of ids){
   const poly=clip(t,source[face]),a=area(poly);if(a<1e-14)continue;
   covered+=a;
   const readings=poly.map(p=>({p,sourceZ:planeZ(source[face],p),supportZ:planeZ(t,p)}));
   polygons.push(poly);
   const g=Math.min(...readings.map(q=>sign*(q.supportZ-q.sourceZ)));
   min=Math.min(min,g);cells.push({face,area:a,minGap:g,vertices:readings});
  }
  const coverage=Math.abs(covered-total)<=ROOF_EPS**2+total*1e-10;
  let overlap=false;
  for(let i=0;i<cells.length;i++)for(let j=0;j<i;j++)
   if(area(clip(polygons[i],source[cells[j].face]))>ROOF_EPS**2+total*1e-10)overlap=true;
  return {valid:coverage&&!overlap&&min>=gap-ROOF_EPS,
   reason:!coverage?'uncovered-interface':overlap?'overlapping-source-projections':min<gap-ROOF_EPS?'below-required-gap':'complete-triangle-envelope',
   total,covered,minGap:min,cells};
 };
 const equal=(a,b)=>assert(JSON.stringify(a)===JSON.stringify(b));
 for(const shift of [0,1e6,-17])for(const sign of [-1,1]) {
  const point=(x,y,z=0)=>[x+shift,y-shift,z+.1*x+.03*y];
  const facets=[];
  for(let x=-2;x<=3;x++)for(let y=-2;y<=3;y++) {
   const a=point(x,y),b=point(x+1,y),c=point(x+1,y+1),d=point(x,y+1);
   for(const t of [[a,b,c],[a,c,d]])facets.push(sign===1?t:t.slice().reverse());
  }
  // Duplicate projection and a remote owner of the wrong orientation cannot be
  // hidden by pruning. Include shared edges and one-ULP-disjoint projections.
  facets.push(facets[0].map(p=>p.slice()),facets.at(-1).slice().reverse());
  const source=createRoofSource(facets),ids=facets.map((_,i)=>i);
  const metric=sourceFacetMetrics(source.triangles[0]);
  assert(Object.isFrozen(metric)&&Object.isFrozen(metric.plane)&&Object.isFrozen(metric.bounds));
  assert(sourceFacetMetrics(facets[0])===null);
  assert(sourceFacetMetrics(Object.freeze(facets[0].slice()))===null);
  for(const x of [-3,-2,-1,0,1,4,4+Number.EPSILON*4]) {
   const t=[point(x,0,.2*sign),point(x+.8,0,.2*sign),point(x,.8,.2*sign)];
   for(const owners of [ids,ids.slice(0,-1),ids.slice(0,-2),ids.slice(0,-2).reverse(),[0,0],[]]) {
    const expected=reference(t,facets,owners,.2,sign);
    equal(proveTriangle(t,source.triangles,owners,.2,sign),expected);
    equal(proveTriangle(t,facets,owners,.2,sign),expected);
   }
   t[0][2]+=.01;equal(proveTriangle(t,source.triangles,ids.slice(0,-2),.2,sign),reference(t,facets,ids.slice(0,-2),.2,sign));
  }
  const saved=JSON.stringify(metric);facets[0][0][2]+=2;
  assert(sourceFacetMetrics(source.triangles[0])===metric&&JSON.stringify(metric)===saved);
  assert(sourceFacetMetrics(createRoofSource(facets).triangles[0])!==metric);
 }
});

Deno.test('roof boundary reuse: owned deep snapshots only, immutable failures and mutable isolation',()=>{
 const flat=Array.from(block(0,2,0,2,0,2));
 const cube=Array.from({length:flat.length/9},(_,i)=>Array.from({length:3},(_,j)=>flat.slice(i*9+j*3,i*9+j*3+3)));
 const saved=roofBoundarySnapshot(cube),proof=closedRoofBoundary(saved);
 assert(proof.valid&&Object.isFrozen(saved)&&Object.isFrozen(saved[0])&&Object.isFrozen(saved[0][0]));
 assert(roofBoundarySnapshot(saved)===saved&&closedRoofBoundary(saved)===proof);
 assert(closedRoofBoundary(proof.source.triangles)===proof);
 const clone=structuredClone(saved),other=closedRoofBoundary(clone);
 assert(JSON.stringify(other)===JSON.stringify(proof)&&other!==proof);
 assert(closedRoofBoundary(clone)!==other,'mutable input must never acquire a proof cache');
 const frozen=Object.freeze(clone.map(t=>Object.freeze(t.map(p=>Object.freeze(p.slice())))));
 assert(closedRoofBoundary(frozen)!==closedRoofBoundary(frozen),'arbitrary frozen input is not owned provenance');
 cube[0][0][0]+=1;clone[0][0][0]+=1;
 assert(closedRoofBoundary(saved)===proof&&closedRoofBoundary(saved).valid);
 assert(!closedRoofBoundary(clone).valid);
 for(const bad of [[],saved.slice(1),saved.map(t=>t.slice().reverse()),[[[NaN,0,0],[0,1,0],[1,0,0]]]]) {
  const snapshot=roofBoundarySnapshot(bad),failure=closedRoofBoundary(snapshot);
  assert(!failure.valid&&failure===closedRoofBoundary(snapshot));
  assert(JSON.stringify(failure)===JSON.stringify(closedRoofBoundary(bad)));
  if(failure.witness){assert(Object.isFrozen(failure.witness));for(const v of Object.values(failure.witness))if(Array.isArray(v))assert(Object.isFrozen(v));}
 }
});


Deno.test('roof sweep-band snapshots: exact witnesses and caller mutation never become cached authority',()=>{
 for(const shift of [0,1e6,-17])for(const slope of [0,.125,-.3]) {
  const point=(x,y)=>[x+shift,y-shift,slope*x+.03*y];
  const band=[];
  for(let x=-3;x<4;x++) {
   const a=point(x,0),b=point(x+1,0),c=point(x+1,1),d=point(x,1);
   band.push([a,b,c],[a,c,d]);
  }
  const snapshot=roofFacetSnapshot(band),ids=band.map((_,i)=>i);
  assert(Object.isFrozen(snapshot)&&Object.isFrozen(snapshot[0])&&Object.isFrozen(snapshot[0][0]));
  assert(sourceFacetMetrics(snapshot[0])!==null&&sourceFacetMetrics(band[0])===null);
  for(const x of [-4,-3,-2.5,0,3,4,4+4*Number.EPSILON]) {
   const t=[point(x,.1),point(x+.8,.1),point(x,.9)];
   for(const owners of [ids,ids.slice().reverse(),[0,0],[],[0,band.length],ids.slice(1)])
    for(const gap of [0,.1])for(const sign of [-1,1])
     assert(JSON.stringify(proveTriangle(t,snapshot,owners,gap,sign))===JSON.stringify(proveTriangle(t,band,owners,gap,sign)));
  }
  const t=band[0].map(p=>p.slice()),before=proveTriangle(t,snapshot,ids,0,1);
  assert(before.valid,JSON.stringify(before));
  t[0][2]-=.01;assert(!proveTriangle(t,snapshot,ids,0,1).valid,'mutable query must be reread');
  const saved=JSON.stringify(snapshot);band[0][0][2]-=1;
  assert(JSON.stringify(snapshot)===saved&&JSON.stringify(roofFacetSnapshot(band))!==saved);
 }
 const f=ordinaryMaterialFixture({settings:{iface:false}}),c=f.proposals.candidates[0];
 const validator=createRoofContactValidator(f.context,f.capture);
 assert(validator.validate(c,f.built).valid);
 const ring=c.construction.sweeps[0].rings[0],z=ring[2][2];
 ring[2][2]+=.01;
 for(const p of [roofPairInterfaces(f.context,c),classifyRoofSourcePairs(f.context,c),validator.validate(c,f.built)])
  assert(!p.valid,'changed ring must be refused even after proof reuse');
 ring[2][2]=z;
 assert(roofPairInterfaces(f.context,c).valid&&validator.validate(c,f.built).valid);
});

Deno.test('roof footprint scalar broadphase: ordered exact coverage/refusal witnesses and mutable input',()=>{
 // Frozen reference implementation: preserve candidate/source order, clipping,
 // accumulation, full overlap checks and first-refusal witnesses.
 const reference=(source,faces)=>{
  const bounds=faces.map(face=>({face,lo:[0,1].map(k=>Math.min(...source[face].map(p=>p[k]))),
   hi:[0,1].map(k=>Math.max(...source[face].map(p=>p[k])))}));
  return out=>{
   for(let i=0;i<out.length;i+=3) {
    const t=out.slice(i,i+3),total=area(t);if(total<=ROOF_EPS*ROOF_EPS)continue;
    const lo=[0,1].map(k=>Math.min(...t.map(p=>p[k]))),hi=[0,1].map(k=>Math.max(...t.map(p=>p[k])));
    const cells=bounds.filter(b=>[0,1].every(k=>b.lo[k]<=hi[k]&&b.hi[k]>=lo[k]))
     .map(b=>({face:b.face,poly:clip(t,source[b.face])})).filter(c=>area(c.poly)>ROOF_EPS*ROOF_EPS);
    const covered=cells.reduce((s,c)=>s+area(c.poly),0),tol=ROOF_EPS*ROOF_EPS+total*1e-10;
    if(Math.abs(covered-total)>tol)return {valid:false,kind:'coverage',total,covered,tol,triangle:t,cells};
    for(let a=0;a<cells.length;a++)for(let b=0;b<a;b++)
     if(area(clip(cells[a].poly,source[cells[b].face]))>tol)return {valid:false,kind:'overlapping-source-cells',triangle:t};
   }
   return {valid:true};
  };
 };
 for(const shift of [0,-0,1e6,-17]) {
  const p=(x,y,z=0)=>[x+shift,y-shift,z];
  const source=[[p(0,0),p(2,0),p(2,2)],[p(0,0),p(2,2),p(0,2)],
   [p(0,0),p(2,0),p(2,2)],[p(7,7),p(8,7),p(8,8)]];
  for(const faces of [[0,1],[1,0],[0],[0,2],[0,1,2],[],[3,0,1]]) {
   const actual=rimFootprint(source,faces),expected=reference(source,faces);
   for(const x of [-1,0,1e-7,1,2,2+2*Number.EPSILON,7]) {
    const out=[p(x,0),p(x+1,0),p(x,1),p(x,0,1),p(x,0,2),p(x,0,3)];
    for(let pass=0;pass<3;pass++) {
     assert(JSON.stringify(actual(out))===JSON.stringify(expected(out)));
     out[0][0]+=.01; // Every invocation must observe changed caller geometry.
    }
   }
   source[0][0][0]+=.25;
   assert(JSON.stringify(actual(source[1]))===JSON.stringify(expected(source[1])));
   source[0][0][0]-=.25;
  }
 }
});
