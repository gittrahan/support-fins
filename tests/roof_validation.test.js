import { assert } from './_util.js';
import { closedRoofBoundary } from '../web/fins/roof/boundary.js';

export function box(lo=[0,0,0],hi=[1,1,1]) {
 const p=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]].map(p=>p.map((v,k)=>v?hi[k]:lo[k]));
 return [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]].map(t=>t.map(i=>p[i].slice()));
}
Deno.test('roof boundary: closed positive, transformed material payload, immutable index',()=>{
 const ts=box().map(t=>t.map(([x,y,z])=>[y+12,z+20,x-30,{material:7}]));
 const before=JSON.stringify(ts),b=closedRoofBoundary(ts);
 assert(b.valid,JSON.stringify(b));assert(b.components.length===1);assert(Math.abs(b.components[0].volume-1)<1e-14);
 assert(JSON.stringify(ts)===before);ts[0][0][0]+=10;
 assert(b.source.triangles[0][0][0]===12);assert(b.tested>0&&b.tested<=66);
});
Deno.test('roof boundary: open, inverted, degenerate and duplicate faces refuse',()=>{
 const ts=box();assert(!closedRoofBoundary(ts.slice(1)).valid);
 assert(closedRoofBoundary(ts.map(t=>[t[0],t[2],t[1]])).reason==='nonpositive-boundary');
 assert(closedRoofBoundary([...ts,[[0,0,0],[0,0,0],[1,1,1]]]).reason==='uncovered-degenerate-boundary');
 assert(!closedRoofBoundary([...ts,ts[0]]).valid);
 assert(!closedRoofBoundary([[[NaN,0,0],[1,0,0],[0,1,0]]]).valid);
});
Deno.test('roof boundary: disconnected disjoint solids pass, crossing/touching/nested solids refuse',()=>{
 assert(closedRoofBoundary([...box(),...box([2,0,0],[3,1,1])]).valid);
 assert(!closedRoofBoundary([...box(),...box([.5,.5,.5],[1.5,1.5,1.5])]).valid);
 assert(!closedRoofBoundary([...box(),...box([1,1,1],[2,2,2])]).valid);
 assert(closedRoofBoundary([...box([0,0,0],[3,3,3]),...box([1,1,1],[2,2,2])]).reason==='nested-components');
});
Deno.test('roof boundary: planar shell and changed winding refuse without repair',()=>{
 const ts=box();ts[0].reverse();assert(!closedRoofBoundary(ts).valid);
 assert(!closedRoofBoundary(box([0,0,0],[1,1,0])).valid);
});

import { createRoofClearanceContext, createRoofContactValidator } from '../web/fins/roof/validation.js';
import { finiteSeparation } from '../web/fins/roof/interfaces.js';
import { createRoofSource } from '../web/fins/roof/source.js';
Deno.test('roof clearance: accepted positive solid, complete all-pair checks and material invariance',()=>{
 const source=box([2,0,0],[3,2,3]),context=createRoofClearanceContext(source,.35),part=box();
 const before=JSON.stringify(part),proof=context.validate(part);
 assert(proof.valid&&proof.scope==='closed-solid-clearance',JSON.stringify(proof));
 assert(context.validate(part.map(t=>t.map(p=>[...p,'material']))).valid);
 assert(JSON.stringify(part)===before);source[0][0][0]=-100;assert(context.validate(part).valid);
 assert(!context.validate(box([1,0,0],[1.8,1,1])).valid);
 assert(context.validate(box([2.4,.4,.4],[2.6,.6,.6])).reason==='source-volume-containment');
 assert(context.validate(box([-2,-2,-2],[5,5,5])).reason==='source-volume-containment');
});
Deno.test('roof clearance: all-neighbor sidewall/ceiling, inside volume, open source and candidates refuse',()=>{
 const part=box();
 for(const source of [box([0,0,1.2],[1,1,2]),box([1.2,0,0],[2,1,1]),box([0,1.2,0],[1,2,1])])
  assert(createRoofClearanceContext(source,.35).validate(part).reason==='source-clearance-unproved');
 assert(createRoofClearanceContext(box([.5,.5,.5],[2,2,2]),.35).validate(part).reason==='source-intersection');
 assert(!createRoofClearanceContext(box().slice(1),.35).validate(part).valid);
 assert(!createRoofClearanceContext(box([3,0,0],[4,1,1]),.35).validate(part.slice(1)).valid);
 const ctx=createRoofClearanceContext([...box([0,0,2],[1,1,3]),...box([1.2,0,0],[2,1,1])],.35);
 assert(!ctx.validate(part).valid,'unrelated near face must not be hidden by another source face');
});
Deno.test('roof clearance: fin merge is not a model-gap exemption',()=>{
 const ctx=createRoofClearanceContext(box([3,0,0],[4,1,1]),.35),part=box();
 assert(ctx.validate(part,[box([1.1,0,0],[2,1,1])]).valid,'separate supports do not need model side gap');
 assert(ctx.validate(part,[box([.5,0,0],[1.5,1,1])]).reason==='support-merge-unproved');
 assert(ctx.validate(box([0,0,0],[2,2,2]),[box([.5,.5,.5],[1,1,1])]).reason==='support-merge-unproved');
 assert(!createRoofContactValidator({source:ctx}).validate({triangles:part}).valid);
});
Deno.test('roof interface: only actual closest shared edge and whole finite halfspace suffice',()=>{
 const roof=[[0,0,2],[0,2,2],[2,0,2]],wall=[[0,0,2],[2,0,2],[0,0,3]];
 const source=createRoofSource([roof,wall]),part=[[.1,.1,1.8],[.5,.1,1.8],[.1,.5,1.8]];
 assert(finiteSeparation(part,source,0,0,-1,.2,[.1,.1,2]));
 assert(finiteSeparation(part,source,0,1,-1,.2,[1,0,2]));
 assert(!finiteSeparation(part,source,0,1,-1,.2,[0,0,2.5]));
 const straddle=createRoofSource([roof,[[0,0,2],[2,0,2],[0,0,1.9]]]);
 assert(!finiteSeparation(part,straddle,0,1,-1,.2,[1,0,2]));
 const unrelated=createRoofSource([roof,[[0,0,2],[1,0,2],[0,0,3]]]);
 assert(!finiteSeparation(part,unrelated,0,1,-1,.2,[.5,0,2]));
 assert(!finiteSeparation([[.1,.1,1.9],...part.slice(1)],source,0,0,-1,.2,[.1,.1,2]));
});

Deno.test('roof boundary: covered redundant facets retain exact closed representation',()=>{
 const ts=box(),[a,b,c]=ts.shift(),m=a.map((x,k)=>(x+b[k])/2);
 ts.push([a,m,c],[m,b,c],[a,b,m]);
 const before=JSON.stringify(ts),proof=closedRoofBoundary(ts);
 assert(proof.valid,JSON.stringify(proof));assert(proof.degenerates.length===1);
 assert(proof.source.triangles.length===14&&JSON.stringify(ts)===before);
 assert(Math.abs(proof.components[0].volume-1)<1e-14);
 // Omitting the covered facet cracks the exact edge incidence; coverage alone
 // does not license deleting it or welding the split edge.
 assert(closedRoofBoundary(ts.slice(0,-1)).reason==='open-or-nonmanifold-boundary');
 const dangling=[...box(),[[0,0,0],[.5,.5,.5],[1,1,1]]];
 assert(closedRoofBoundary(dangling).reason==='uncovered-degenerate-boundary');
 const crack=structuredClone(ts);crack[0][0][0]+=1e-10;
 assert(!closedRoofBoundary(crack).valid);
 // Thin nonzero solids are retained, not filtered out as redundant geometry.
 const thin=closedRoofBoundary(box([0,0,0],[1,1,1e-10]));
 assert(thin.valid&&thin.source.triangles.length===12&&thin.components[0].volume>0);
});
