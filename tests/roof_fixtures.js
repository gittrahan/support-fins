// Plain procedural helpers: no test registration, private issuer, or model files.
import {buildTopology,analyze,block} from './_util.js';
import {buildFins} from '../web/fins.js';
import {heldCapture} from '../web/fins/heldtines.js';
import {CUT} from '../web/cutout.js';
import {PROP} from '../web/prop/config.js';
import {crestPart} from '../web/prop/crest.js';
import {withLevels} from '../web/prop/levels.js';
import {constructRoofProposals,createRoofConstruction} from '../web/fins/roof/construction.js';
import {seatedPartTris} from '../web/fins/seating.js';
import {normalZ} from '../web/fins/roof/source.js';
import {rootBox} from '../web/fins/roof/support-caps.js';
import {captureRoofSupports} from '../web/fins/roof/support-ownership.js';
import {recordSupportSolid} from '../web/support-roles.js';

export const rotation=[1,0,0,0,1,0,0,0,1];
export const box=(c,h)=>rootBox([0,0,0],[1,0],2).map(t=>t.map(p=>p.map((v,k)=>c[k]+v*h[k])));
export const materialConfig={th:1,tip:.6,nominalLineWidth:.42,gap:.2,footGap:.2,sideClear:.35,
 minSpanShort:4,maxShortAspect:6,iface:'all',ifaceLayers:2,ifaceFlatDeg:10,separateTines:true,
 tineDir:'horizontal',baseH:.6,tipH:1.5};
export function materialContext(source,settings,run) {
 const old={...PROP};Object.assign(PROP,materialConfig,settings);
 crestPart(source.flat(2),.2);
 try{return withLevels(null,run);}finally{Object.assign(PROP,old);crestPart(null,PROP.tineH);}
}
export function capturedCapRoot({center=[2.5,0,15],half=[.4,4,14],line=[[2.5,0,28]]}={}) {
 return captureRoofSupports(()=>{
  const triangles=box(center,half).flat();recordSupportSolid(triangles);
  return {triangles,padTriangles:[],fins:[{id:17,line,triRanges:[[0,triangles.length]]}]};
 });
}
export function capFixture({obstacles=[],settings={},slope=.1}={}) {
 const ceiling=box([3,0,31],[3,2,1]).map(t=>t.map(p=>[p[0]+.1*(p[2]-30),p[1],p[2]+slope*p[0]]));
 const source=[...ceiling,...obstacles];
 return materialContext(source,settings,()=>{
  const generation=createRoofConstruction(source);generation.config={...PROP};
  const {value:built,capture}=capturedCapRoot();
  const route={A:[.5,0],B:[5.95,0],span:5.45,faces:ceiling.flatMap((t,i)=>normalZ(t)<-.7?[i]:[]),sheet:0};
  const builder=generation.supportCaps({built,capture});
  const choice={...builder.candidates(route)[0],center:[2.5,0,26]};
  const cap=builder.build(route,choice);if(!cap.ok)throw Error(cap.reason);
  return {generation,built,capture,route,builder,cap,context:cap.context,candidate:cap.candidate};
 });
}

// Four non-overlapping trapezoids extruded into an annulus. Unlike overlapping
// boxes (or unsplit strip T-junctions), every boundary edge has two opposite uses.
export function holedRoof({xyScale=1}={}) {
 const outer=[[-6,-6],[6,-6],[6,6],[-6,6]],inner=[[-3,-3],[3,-3],[3,3],[-3,3]],out=[];
 const at=(p,z)=>[p[0]*xyScale,p[1]*xyScale,z+.15*p[0]],quad=(a,b,c,d)=>out.push(a,b,c,a,c,d);
 for(let i=0;i<4;i++) {
  const j=(i+1)%4,a=at(outer[i],8),b=at(outer[j],8),c=at(inner[j],8),d=at(inner[i],8);
  const A=at(outer[i],10),B=at(outer[j],10),C=at(inner[j],10),D=at(inner[i],10);
  quad(a,d,c,b);quad(A,B,C,D);quad(a,b,B,A);quad(d,D,C,c);
 }
 return out.flat();
}

// buildFins clears crestPart on return. Re-establish the real source/layer
// context for the detached production constructor, without changing its modes.
export function materialRimFixture({settings={}}={}) {
 const old={...PROP};
 try {
  const pos=Float32Array.from([...holedRoof(),...block(12,14,-1,1,0,1)]);
  const topo=buildTopology({getAttribute:()=>({array:pos})}),result=analyze(topo,50,rotation);
  const opts={mode:'auto',traced:true,tallRibs:false,tines:false,bedPad:false,layerHeight:.2,
   tunables:{contactGap:.2,footGap:.2,iface:'all',separateTines:true,...settings}};
  const {value:built,capture}=captureRoofSupports(()=>buildFins(topo,result,rotation,opts));
  crestPart(seatedPartTris(topo,rotation,result.offset),opts.layerHeight);
  const proposals=withLevels(null,()=>constructRoofProposals(topo,result,rotation,opts));
  return {proposals,context:proposals.context,built,capture,
   rims:proposals.candidates.filter(c=>c.construction.kind==='rim-plate')};
 } finally {Object.assign(PROP,old);crestPart(null,PROP.tineH);}
}

// Source-only procedural slab, plus a remote bed-level box to retain its height
// after analysis seating. No normal build activation or fabricated issuance.
export function shortCapSlabFixture({width=4.5,depth=4.5,height=40,slope=.1,settings={},root='captured'}={}) {
 const slab=block(-width/2,width/2,-depth/2,depth/2,height,height+2);
 for(let i=2;i<slab.length;i+=3)slab[i]+=slope*slab[i-2];
 const pos=Float32Array.from([...slab,...block(20,21,-1,1,0,1)]);
 const topo=buildTopology({getAttribute:()=>({array:pos})}),result=analyze(topo,50,rotation);
 const source=Array.from({length:pos.length/9},(_,i)=>Array.from({length:3},(_,j)=>Array.from(pos.slice(9*i+3*j,9*i+3*j+3))));
 return materialContext(source,{iface:false,...settings},()=>{
  const opts={mode:'auto',traced:true,tallRibs:false,tines:false,bedPad:false,layerHeight:.2};
  const {x,y,z}=result.offset,rootTop=height-2;
  let {value:built,capture}=capturedCapRoot({center:[x,y,z+rootTop/2],half:[.4,depth,rootTop/2],line:[[x,y,z+rootTop]]});
  if(root==='missing')({value:built,capture}=captureRoofSupports(()=>({triangles:[],padTriangles:[],fins:[]})));
  else if(root==='uncaptured'){built=structuredClone(built);capture=undefined;}
  else if(root!=='captured')throw Error('unknown root input');
  const before={built:structuredClone(built),source:structuredClone(source),pos:Array.from(pos)};
  const ordinary=constructRoofProposals(topo,result,rotation,opts);
  const proposals=constructRoofProposals(topo,result,rotation,opts,{built,capture});
  return {ordinary,proposals,built,capture,context:proposals.context,source,pos,before};
 });
}

// Actual ordinary sweepBetween/cutWall + emitCrest, with the same real crest
// source/layer context as buildFins. Deliberately not imported from a test file.
export function ordinaryMaterialFixture({bed=false,floor,obstacles=[],settings={},span=12,height=8,cutout='none',slope=.1,tines=false}={}) {
 const old={...PROP},oldCut={...CUT};
 try {
  Object.assign(PROP,materialConfig,{ifaceFlatDeg:15},settings);
  const ceiling=block(-span/2,span/2,-6,6,height,height+2);
  for(let i=0;i<ceiling.length;i+=3)ceiling[i+2]+=slope*ceiling[i];
  const pos=Float32Array.from([...ceiling,...(floor??block(-30,bed?0:30,-15,15,0,2)),...obstacles]);
  const topo=buildTopology({getAttribute:()=>({array:pos})}),result=analyze(topo,50,rotation);
  const opts={mode:'auto',traced:true,tallRibs:false,tines,bedPad:false,layerHeight:.2,
   tunables:{propGap:PROP.gap,bottomGap:PROP.footGap,iface:PROP.iface,separateTines:PROP.separateTines,cutout}};
  const before={opts:structuredClone(opts),pos:Array.from(pos)};
  const ordinary=heldCapture(()=>buildFins(topo,result,rotation,opts),true);
  const measured=heldCapture(()=>captureRoofSupports(()=>buildFins(topo,result,rotation,opts)),true);
  if(JSON.stringify(ordinary.value)!==JSON.stringify(measured.value.value)||JSON.stringify(ordinary.tines)!==JSON.stringify(measured.tines))
   throw Error('ordinary emission changed by observation');
  // buildFins owns its own context lifetime; detached construction needs its own.
  crestPart(seatedPartTris(topo,rotation,result.offset),opts.layerHeight);
  const proposals=withLevels(null,()=>constructRoofProposals(topo,result,rotation,opts));
  if(!proposals.eligible||!proposals.candidates.length)throw Error('ordinary material candidates required');
  const {value:built,capture}=measured.value;
  return {proposals,context:proposals.context,built,capture,source:proposals.context.source.triangles,
   ordinary:ordinary.value,ordinaryTines:ordinary.tines,tines:measured.tines,opts,pos,before};
 } finally {Object.assign(PROP,old);Object.assign(CUT,oldCut);crestPart(null,PROP.tineH);}
}
