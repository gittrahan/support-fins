// Source-owned finite transverse ribbons. Never fill a sheet's polygon or hole.
import {ROOF_EPS as E, clip, area, proveTriangle} from './envelope.js';
export function rimIntervals(context,faces,u,spacing,cfg,emit=()=>{},offsetRows=null) {
 const source=context.triangles;
 const v=[-u[1],u[0]],dot=(p,d)=>p[0]*d[0]+p[1]*d[1];
 const unique=[...new Set(faces)],project=unique.flatMap(f=>source[f].map(p=>dot(p,u)));
 if(!project.length)return [];
 const width=Math.max(cfg.th,cfg.tip),w=width/2,bead=cfg.nominalLineWidth;
 if(!(bead>0&&spacing>0&&width>0))throw Error('invalid rim dimensions');
 const minLen=Math.max(4*bead,2*width),inset=bead/2;
 const lo=Math.min(...project)+w,hi=Math.max(...project)-w;
 if(hi<lo)return [];
 const count=Math.max(1,Math.ceil((hi-lo)/spacing)),step=(hi-lo)/count,out=[];
 const rows=offsetRows??Array.from({length:count},(_,row)=>lo+(row+.5)*step);
 for(const [row,off] of rows.entries()){
  if(!Number.isFinite(off)||off<lo||off>hi)continue;
  const intervals=[];
  for(const f of unique){const t=source[f],hits=[];
   for(let i=0;i<3;i++){const a=t[i],b=t[(i+1)%3],x=dot(a,u)-off,y=dot(b,u)-off;
    if(Math.abs(x)<=E)hits.push(dot(a,v));
    if(x*y<0){const s=x/(x-y);hits.push(dot(a,v)+s*(dot(b,v)-dot(a,v)));}}
   if(hits.length>1){const a=Math.min(...hits),b=Math.max(...hits);if(b-a>E)intervals.push([a,b]);}}
  intervals.sort((a,b)=>a[0]-b[0]);const spans=[];
  for(const [a,b] of intervals){const last=spans.at(-1);if(last&&a<=last[1]+E)last[1]=Math.max(last[1],b);else spans.push([a,b]);}
  for(const [start,end] of spans){const a=start+inset,b=end-inset;
   const note={row,off,interval:[start,end],trim:inset,minLen};
   if(b-a<minLen){emit({...note,reason:'rim-too-narrow'});continue;}
   const at=(s,d=0)=>[(off+d)*u[0]+s*v[0],(off+d)*u[1]+s*v[1]];
   const rect=[at(a,-w),at(b,-w),at(b,w),at(a,w)];
   const ids=unique.filter(f=>area(clip(rect,source[f]))>E*E);
   // Connected finite source patch; disconnected micro-islands cannot certify it.
   const selected=new Set(ids),adj=new Map(ids.map(f=>[f,context.adjacency[f].filter(n=>selected.has(n))]));
   const seen=new Set(),queue=ids.slice(0,1);for(const f of queue){if(seen.has(f))continue;seen.add(f);for(const n of adj.get(f))if(!seen.has(n))queue.push(n);}
   if(!ids.length||seen.size!==ids.length){emit({...note,reason:'rim-disconnected-patch'});continue;}
   const z=Math.min(...ids.flatMap(f=>source[f].map(p=>p[2])))-cfg.gap;
   const r=rect.map(p=>[...p,z]);
   const proof=[[r[0],r[1],r[2]],[r[0],r[2],r[3]]].map(t=>proveTriangle(t,source,ids,cfg.gap,-1));
   if(proof.some(p=>!p.valid)){emit({...note,reason:'rim-finite-strip-uncovered'});continue;}
   const proposal={...note,A:at(a),B:at(b),faces:ids,minLen};
   out.push(proposal);emit({...proposal,reason:'rim-finite-strip-proposal'});
  }
 }
 return out;
}
