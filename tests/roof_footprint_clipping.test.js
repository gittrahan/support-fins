import {rimFootprint} from '../web/fins/roof/rim-body.js';
import {ROOF_EPS as E,clip,area} from '../web/fins/roof/envelope.js';

// Unprepared reference: preserve complete failure witnesses, not just valid.
function referenceFootprint(source,faces) {
 const bounds=faces.map(face=>{
  const t=source[face];
  return {face,lo:[Math.min(t[0][0],t[1][0],t[2][0]),Math.min(t[0][1],t[1][1],t[2][1])],
   hi:[Math.max(t[0][0],t[1][0],t[2][0]),Math.max(t[0][1],t[1][1],t[2][1])]};
 });
 return out=>{
  for(let i=0;i<out.length;i+=3) {
   const t=out.slice(i,i+3),total=area(t);if(total<=E*E)continue;
   const lx=Math.min(t[0][0],t[1][0],t[2][0]),hx=Math.max(t[0][0],t[1][0],t[2][0]),
    ly=Math.min(t[0][1],t[1][1],t[2][1]),hy=Math.max(t[0][1],t[1][1],t[2][1]);
   // Preserve source order and the exact clip/area arithmetic. The broadphase
   // needs four scalar comparisons, not two temporary arrays per source cell.
   const cells=[];
   let covered=0;
   for(const b of bounds)if(b.lo[0]<=hx&&b.hi[0]>=lx&&b.lo[1]<=hy&&b.hi[1]>=ly) {
    const poly=clip(t,source[b.face]);
    if(area(poly)>E*E){cells.push({face:b.face,poly});covered+=area(poly);}
   }
   const tol=E*E+total*1e-10;
   if(Math.abs(covered-total)>tol)return {valid:false,kind:'coverage',total,covered,tol,triangle:t,cells};
   for(let a=0;a<cells.length;a++)for(let b=0;b<a;b++)
    if(area(clip(cells[a].poly,source[cells[b].face]))>tol)return {valid:false,kind:'overlapping-source-cells',triangle:t};
  }
  return {valid:true};
 };
}


const copy=x=>JSON.parse(JSON.stringify(x));
const freeze=x=>{if(Array.isArray(x)){x.forEach(freeze);Object.freeze(x);}return x;};
const equal=(a,b)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(`footprint mismatch: ${JSON.stringify({a,b})}`);};

Deno.test('roof footprint prepared clipping: exact ordered failures and source immutability',()=>{
 const p=(x,y)=>[x,y,3];
 const source=freeze([[p(0,0),p(4,0),p(4,4)],[p(0,0),p(4,4),p(0,4)],
  [p(0,0),p(4,0),p(4,4)],[p(2,0),p(2,4),p(2+1e-12,2)],
  [p(4,4),p(4,0),p(0,0)],[p(-0,0),p(-0,0),p(0,0)]]);
 const before=JSON.stringify(source);let seed=182;
 const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
 for(const faces of [[0,1],[1,0],[0],[0,2],[0,1,2],[4,1],[3],[5],[]]) {
  const actual=rimFootprint(source,faces),expected=referenceFootprint(source,faces);
  for(let n=0;n<250;n++) {
   const out=n<6?copy(source[n]):Array.from({length:6},()=>p(random()*8-2,random()*8-2));
   const beforeOut=JSON.stringify(out);
   equal(actual(out),expected(out));equal(actual(out),expected(out));
   if(JSON.stringify(out)!==beforeOut)throw Error('trial geometry mutated');
   out[0][0]+=.01;out[1][1]-=.02; // Reused mutable trial vertices must be reread.
   equal(actual(out),expected(out));
  }
 }
 if(JSON.stringify(source)!==before)throw Error('source mutated');
});

Deno.test('roof footprint prepared clipping: mutable source and cache boundaries',()=>{
 const triangle=[[0,0,4],[4,0,4],[0,4,4]],trial=[[.1,.1,0],[1,.1,0],[.1,1,0]];
 for(const mode of ['mutable','outer-frozen','triangle-frozen','replace-triangle']) {
  const source=[copy(triangle)];
  if(mode==='outer-frozen')Object.freeze(source);
  if(mode==='triangle-frozen'){Object.freeze(source[0]);Object.freeze(source);}
  if(mode==='replace-triangle')freeze(source[0]);
  const actual=rimFootprint(source,[0]),expected=referenceFootprint(source,[0]);
  equal(actual(trial),{valid:true});
  if(mode==='replace-triangle')source[0]=[[3,3,4],[4,3,4],[3,4,4]];
  else source[0][0][0]=3;
  equal(actual(trial),expected(trial));
  if(actual(trial).valid)throw Error('source mutation was hidden');
 }
 const a=freeze([copy(triangle)]),b=freeze([[[3,3,4],[4,3,4],[3,4,4]]]);
 equal(rimFootprint(a,[0])(trial),{valid:true});
 equal(rimFootprint(b,[0])(trial),referenceFootprint(b,[0])(trial));
 const check=rimFootprint(a,[0]),outside=[[8,8,0],[9,8,0],[8,9,0]];
 const failed=check(outside);failed.cells.push({corrupt:true});failed.triangle[0][2]=9;
 equal(check(outside),referenceFootprint(a,[0])(outside)); // No retained failure object.
 equal(check(trial),{valid:true}); // A refusal cannot poison subsequent geometry.
});
