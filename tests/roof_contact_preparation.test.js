import {closedRoofBoundary,pairContact,roofBoundarySnapshot} from '../web/fins/roof/boundary.js';
import {createRoofSource} from '../web/fins/roof/source.js';
import {assert} from './_util.js';
const copy=x=>x.map(t=>t.map(p=>p.slice()));
function exact(a,b) {
 if(Object.is(a,b))return true;
 if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
 const ak=Object.keys(a),bk=Object.keys(b);
 return ak.length===bk.length&&ak.every((k,i)=>k===bk[i]&&exact(a[k],b[k]));
}
function box(offset=[0,0,0],skew=0) {
 const ps=[[0,0,0],[2,0,0],[2,3,0],[0,3,0],[0,0,4],[2,0,4],[2,3,4],[0,3,4]]
  .map(([x,y,z])=>[x+skew*y+offset[0],y+skew*z+offset[1],z+skew*x+offset[2]]);
 return [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],
  [1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]].map(f=>f.map(i=>ps[i].slice()));
}
Deno.test('prepared contact arithmetic equals live arithmetic, including every witness',()=>{
 const owned=[],raw=[];
 for(const [o,s] of [[[0,0,0],0],[[.37,.29,.41],0],[[0,0,0],.25],[[.37,.29,.41],.25],[[1e6,-1e6,0],.125],[[-0,0,-0],0]]) {
  const input=box(o,s),proof=closedRoofBoundary(input);assert(proof.valid,'fixture must prove closed');
  owned.push(...proof.source.triangles);raw.push(...copy(proof.source.triangles));
 }
 for(let i=0;i<owned.length;i++)for(let j=0;j<owned.length;j++) {
  assert(exact(pairContact(owned[i],owned[j]),pairContact(raw[i],raw[j])),`pair ${i},${j}`);
  assert(exact(pairContact(owned[i],raw[j]),pairContact(raw[i],raw[j])),`mixed pair ${i},${j}`);
 }
});
Deno.test('prepared contact witnesses cannot mutate later proof arithmetic',()=>{
 const ts=closedRoofBoundary(box([0,0,0],.25)).source.triangles;let planes=0;
 for(const a of ts)for(const b of ts) {
  const before=pairContact(a,b);
  if(before?.finiteBoundaryProof?.normal){planes++;before.finiteBoundaryProof.normal.fill(1e99);}
  if(before){before.points.length=0;before.kind='mutated';}
  assert(exact(pairContact(a,b),pairContact(copy([a])[0],copy([b])[0])),'witness escaped preparation');
 }
 assert(planes>0,'exercise cached incident normals');
});
Deno.test('owned preparation never authenticates mutable or caller-frozen getter coordinates',()=>{
 const input=box(),snapshot=roofBoundarySnapshot(input),before=closedRoofBoundary(snapshot);
 assert(before.valid);input[0][0][0]=99;
 assert(closedRoofBoundary(snapshot)===before,'owned snapshot remains stable');
 assert(!closedRoofBoundary(input).valid,'mutable boundary must be reproved');
 let shift=0;
 const hostile=Object.freeze(box().map(t=>Object.freeze(t.map(p=>Object.freeze([
  {get value(){return p[0]+shift;}},p[1],p[2]
 ]).map((v,k)=>k===0?v:v)))));
 // Use accessor properties on otherwise frozen, ordinary XYZ arrays.
 const getterBox=Object.freeze(hostile.map(t=>Object.freeze(t.map(p=>{
  const q=[0,p[1],p[2]];Object.defineProperty(q,'0',{get:()=>p[0].value});return Object.freeze(q);
 }))));
 const frozenProof=closedRoofBoundary(getterBox);assert(frozenProof.valid);shift=9;
 const after=closedRoofBoundary(getterBox);assert(after.valid&&after.source.triangles[0][0][0]===9);
 assert(frozenProof.source.triangles[0][0][0]===0,'caller getters cannot change owned coordinates');
 for(let i=0;i<12;i++)assert(exact(pairContact(getterBox[0],getterBox[i]),pairContact(copy(getterBox)[0],copy(getterBox)[i])));
});
Deno.test('preparation preserves tested pair counters and first interior failure',()=>{
 const good=box(),proof=closedRoofBoundary(good);let tested=0;
 for(let i=0;i<good.length;i++)for(const j of proof.source.query(good[i],1e-7))if(j<i)tested++;
 assert(proof.tested===tested,'every original pair counted');
 const bad=[...box(),...box([.37,.29,.41])],source=createRoofSource(bad);let first=null;
 outer:for(let i=0;i<bad.length;i++)for(const j of source.query(bad[i],1e-7))if(j<i) {
  const c=pairContact(bad[i],bad[j]);if(c&&c.kind!=='shared-geometric-boundary'){first=[i,j];break outer;}
 }
 const result=closedRoofBoundary(bad);assert(first!==null&&!result.valid&&result.reason==='self-intersection');
 assert(exact(result.witness.faces,first),'same first failing pair');
});
