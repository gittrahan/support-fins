import {assert, block} from './_util.js';
import {circularBore} from './_bore.js';
import {buildTopology, analyze, IDENTITY3} from '../web/overhangs.js';
import {buildFins} from '../web/fins.js';
import {automaticTargets} from '../web/fins/coverage.js';
import {PROP} from '../web/prop/config.js';
import {seatedPartTris} from '../web/fins/seating.js';
import {createRoofSource, normalZ} from '../web/fins/roof/source.js';
import {createRoofConstruction, constructRoofProposals} from '../web/fins/roof/construction.js';
import {finiteRimEndpoints} from '../web/fins/roof/rim-endpoints.js';
import {closedRoofBoundary} from '../web/fins/roof/boundary.js';
import {planeZ, proveTriangle} from '../web/fins/roof/envelope.js';
import {directionalCoverage} from '../web/fins/roof/directional.js';

const eq=(a,b)=>assert(JSON.stringify(a)===JSON.stringify(b));
const throws=fn=>{let yes=false;try{fn();}catch{yes=true;}assert(yes,'expected refusal');};
const triangles=flat=>Array.from({length:flat.length/9},(_,f)=>Array.from({length:3},(_,i)=>Array.from(flat.slice(f*9+3*i,f*9+3*i+3))));
function boreFixture() {
 // 1-degree tessellation leaves actual downward shoulder faces just outside
 // the 45-degree overhang classification, but inside patch's existing .7 band.
 // These connect directly to the excluded ceiling: a real adjacency leak.
 const pos=Float64Array.from([...circularBore({segments:360}),...block(16,40,-10,10,10,15)]);
 const topo=buildTopology({getAttribute:()=>({array:pos})}),rot=IDENTITY3;
 const analysis=analyze(topo,45,rot),result=automaticTargets(topo,analysis,rot);
 const ts=triangles(seatedPartTris(topo,rot,result.offset)),mask=result.excludedSupportFaces;
 assert(result.smallHoleRegions===1&&mask.some(Boolean)&&result.regions.length>0);
 return {topo,rot,result,ts,mask};
}

Deno.test('roof contact mask: exact bit length, immutable snapshot; positive floor roots unchanged',()=>{
 const down=[[[0,0,10],[1,1,10],[1,0,10]],[[0,0,10],[0,1,10],[1,1,10]]],up=down.map(t=>[t[0],t[2],t[1]]);
 for(const mask of [[],[0],[0,0,0],[0,2],[0,undefined]])throws(()=>createRoofSource(down,mask));
 const mask=new Uint8Array([0,1]),source=createRoofSource(down,mask);mask.fill(0);
 eq(source.patch([0],-1),[0]);eq(source.patch([1],-1),[]);
 assert(source.contactEligible[0]&&!source.contactEligible[1]);throws(()=>{source.contactEligible[1]=true;});
 eq(createRoofSource(down).patch([0],-1).sort(),[0,1]);
 eq(createRoofSource(up,new Uint8Array([1,1])).patch([0],1).sort(),[0,1]);
 assert(source.query(down[1]).includes(1),'exclusion must never filter collision candidates');
 throws(()=>directionalCoverage(source,[{sheet:0,sourceFaces:[1],line:[]}],{fins:[],triangles:[]},{},{gap:.2}));
});

Deno.test('roof contact mask: real bore exclusions block connected patch and endpoint extension, not collisions',()=>{
 const {ts,mask}=boreFixture(),source=createRoofSource(ts,mask),unmasked=createRoofSource(ts);
 const seed=ts.findIndex((t,f)=>!mask[f]&&normalZ(t)<-.7&&unmasked.patch([f],-1).some(g=>mask[g]));
 assert(seed>=0,'must reproduce a real eligible shoulder adjacent to the excluded bore ceiling');
 const before=unmasked.patch([seed],-1),after=source.patch([seed],-1);
 assert(before.some(f=>mask[f])&&after.length>0&&after.every(f=>!mask[f]));
 assert(source.triangles.length===ts.length);
 for(let f=0;f<mask.length;f++)if(mask[f])assert(source.query(ts[f]).includes(f),`collision index lost excluded face ${f}`);
 const closed=closedRoofBoundary(source.triangles);assert(closed.valid,closed.reason);
 assert(closed.source.triangles.length===ts.length,'closed-source proof must see every face');
 const t=ts[seed],ys=t.map(p=>p[1]),lo=Math.min(...ys),hi=Math.max(...ys),x=(t[0][0]+t[1][0]+t[2][0])/3;
 const A=[x,lo+(hi-lo)*.3],B=[x,lo+(hi-lo)*.7],rim={faces:[seed],A,B,minLen:.001};
 const cfg={sideClear:.0001},check=(points,faces)=>({ok:true,top:points,footprint:faces});
 const old=finiteRimEndpoints(unmasked,rim,cfg,check),safe=finiteRimEndpoints(source,rim,cfg,check);
 assert(old&&safe,'both finite endpoint searches must be exercised');
 assert(old.endpointProof.extendedFaces.some(f=>mask[f]),'unmasked endpoint search used excluded adjacency');
 assert(safe.faces.every(f=>!mask[f]));
 assert(Math.abs(safe.B[1]-safe.A[1])<Math.abs(old.B[1]-old.A[1]),'protected shoulder cannot extend across bore');
 const excluded=before.find(f=>mask[f]);
 assert(finiteRimEndpoints(source,{...rim,faces:[excluded]},cfg,check)===null);
 const generation=createRoofConstruction(ts,mask);generation.config={th:.001,tip:.001,gap:.2};
 const wall=generation.wall({id:0,faces:[seed]});
 wall.envelopeTop([A,B].map(p=>[...p,planeZ(t,p)]));
 assert(wall.roof.sourceFaces.length>0&&wall.roof.sourceFaces.every(f=>!mask[f]));
 // Even an explicit seed on the excluded ceiling cannot acquire ownership.
 const e=ts[excluded],center=[0,1,2].map(k=>e.reduce((s,p)=>s+p[k],0)/3);
 const line=[[-1,center[1],center[2]],[1,center[1],center[2]]];
 wall.envelopeTop(line);eq(wall.roof.sourceFaces,[]);
 const facet=e.map(p=>[p[0],p[1],p[2]-.2]);
 assert(!proveTriangle(facet,source.triangles,wall.roof.sourceFaces,.2,-1).valid);
});

Deno.test('roof contact mask: real constructor passes copied analysis mask in seated face order; ordinary output exact',()=>{
 const old={...PROP};
 try {
  // Smaller procedural bore suffices here; adjacency/endpoint leak has its own
  // high-resolution witness above. Non-identity rotation tests ID alignment.
  const pos=Float64Array.from([...circularBore({segments:64}),...block(16,40,-10,10,10,15)]);
  const topo=buildTopology({getAttribute:()=>({array:pos})}),rot=[0,1,0,-1,0,0,0,0,1];
  const raw=analyze(topo,45,rot),result=automaticTargets(topo,raw,rot);
  const opts={mode:'auto',traced:true,tallRibs:false,tines:false,bedPad:false,tunables:{contactGap:.2,footGap:.2}};
  const ordinary=buildFins(topo,raw,rot,opts),before=JSON.stringify({ordinary,result});
  const generated=constructRoofProposals(topo,result,rot,opts);
  assert(generated.eligible&&generated.source,'exercise the production constructor');
  const flat=seatedPartTris(topo,rot,result.offset),source=generated.source;
  assert(source.triangles.length===topo.nFaces);
  for(let f=0;f<topo.nFaces;f++) {
   eq(source.triangles[f].flat(),Array.from(flat.slice(f*9,f*9+9)));
   assert(source.contactEligible[f]===!result.excludedSupportFaces[f],`misaligned face ${f}`);
  }
  for(const sheet of generated.sheets)assert(sheet.faces.every(f=>source.contactEligible[f]));
  for(const q of generated.props)assert(q.construction.roof.sourceFaces.every(f=>source.contactEligible[f]));
  assert(JSON.stringify({ordinary,result})===before,'constructor changed caller data');
  eq(buildFins(topo,raw,rot,opts),ordinary);
  const excluded=Array.from(result.excludedSupportFaces).findIndex(Boolean);assert(excluded>=0);
  result.excludedSupportFaces.fill(0);assert(!source.contactEligible[excluded]);
  throws(()=>constructRoofProposals(topo,{...result,excludedSupportFaces:new Uint8Array(topo.nFaces-1)},rot,opts));
 } finally {Object.assign(PROP,old);}
});
