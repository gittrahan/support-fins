/** Finite connected-source endpoint search. Trials are private constructor-issued
 * observations; a successful search is never a whole-solid acceptance. */
import {ROOF_EPS as E} from './envelope.js';
import {normalZ} from './source.js';

export function finiteRimEndpoints(source,rim,cfg,check,emit=()=>{}) {
 if(!rim?.faces?.length||![...rim.A,...rim.B].every(Number.isFinite)||!(rim.minLen>0))return null;
 if(rim.faces.some(f=>!source.triangles[f]||!(normalZ(source.triangles[f])<-.7)))return null;
 const faces=source.patch(rim.faces,-1).sort((a,b)=>a-b),connected=new Set(source.patch([rim.faces[0]],-1));
 if(faces.some(f=>!connected.has(f)))return null;
 const dx=rim.B[0]-rim.A[0],dy=rim.B[1]-rim.A[1],length=Math.hypot(dx,dy);
 if(!(length>E))return null;
 const v=[dx/length,dy/length],at=s=>[rim.A[0]+s*v[0],rim.A[1]+s*v[1]],intervals=[];
 for(const f of faces) {
  const hits=[],t=source.triangles[f];
  for(let i=0;i<3;i++) {
   const a=t[i],b=t[(i+1)%3],cross=p=>(p[0]-rim.A[0])*v[1]-(p[1]-rim.A[1])*v[0];
   const x=cross(a),y=cross(b),dot=p=>(p[0]-rim.A[0])*v[0]+(p[1]-rim.A[1])*v[1];
   if(Math.abs(x)<=E)hits.push(dot(a));if(x*y<0)hits.push(dot(a)+x/(x-y)*(dot(b)-dot(a)));
  }
  if(hits.length>1)intervals.push([Math.min(...hits),Math.max(...hits)]);
 }
 intervals.sort((a,b)=>a[0]-b[0]);const spans=[];
 for(const [a,b] of intervals){const last=spans.at(-1);if(last&&a<=last[1]+E)last[1]=Math.max(last[1],b);else spans.push([a,b]);}
 const span=spans.find(([a,b])=>a<=E&&b>=length-E);if(!span)return null;
 let checks=0,lastFailure=null;
 const trial=(a,b)=>{
  checks++;const n=Math.max(1,Math.ceil((b-a)/.6));
  const result=check(Array.from({length:n+1},(_,i)=>at(a+(b-a)*i/n)),faces);
  if(!result.ok){lastFailure={reason:result.reason,a,b,...(result.witness?{witness:result.witness}:{})};return null;}
  return result;
 };
 let a=cfg.sideClear,b=length-cfg.sideClear;
 if(b-a<rim.minLen||!trial(a,b)){emit({reason:'rim-endpoint-seed-rejected',failure:lastFailure});return null;}
 const seed=[a,b],maximize=(end,target)=>{
  const valid=x=>end===0?trial(x,b):trial(a,x);let good=end===0?a:b,bad=target;
  if(valid(target))return target;
  for(let i=0;i<24;i++){const mid=(good+bad)/2;if(valid(mid))good=mid;else bad=mid;}
  return good;
 };
 a=maximize(0,span[0]);b=maximize(1,span[1]);
 a+=64*E;b-=64*E;
 const proof=b-a>=rim.minLen?trial(a,b):null;
 if(!proof){emit({reason:'rim-endpoint-final-rejected',failure:lastFailure});return null;}
 const result={...rim,A:at(a),B:at(b),faces,endpointProof:{seed:seed.map(at),finiteSpan:span.map(at),ends:[at(a),at(b)],checks,
  extendedFaces:faces.filter(f=>!rim.faces.includes(f)),lastRejected:lastFailure,top:proof.top,footprint:proof.footprint,sourceOnly:true}};
 emit({reason:'rim-source-endpoints',...result.endpointProof});return result;
}
