export class BottomCorrectionError extends Error { constructor(message) { super(message); this.name = "BottomCorrectionError"; } }
// Pure finite-foot solver. Only explicit source-query owners may supply cells.
import { area, clip, ROOF_EPS as E } from './envelope.js';
const cross = (a,b,c) => (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
function zAt(t,p){const d=cross(...t);if(Math.abs(d)<1e-14)throw new BottomCorrectionError('vertical floor cell');return (cross(p,t[1],t[2])*t[0][2]+cross(t[0],p,t[2])*t[1][2]+cross(t[0],t[1],p)*t[2][2])/d;}
export function proveFoot(t,cells,gap){
 if(!Number.isFinite(gap)||gap<=0)throw new BottomCorrectionError("invalid bottom gap");
 const total=area(t);if(total<=1e-14)throw new BottomCorrectionError('degenerate foot');
 const pieces=[];let covered=0,deficit=0,minGap=Infinity;
 for(const cell of cells){if(cross(...cell)<=1e-14)throw new BottomCorrectionError('non-upward floor');const p=clip(t,cell),a=area(p);if(a<=1e-14)continue;
  for(const old of pieces){const overlap=clip(p,old.cell);if(area(overlap)>(E * E + total * 1e-10))throw new BottomCorrectionError('overlapping floor coverage');}
  covered+=a;pieces.push({cell,polygon:p});
  for(const v of p){const d=zAt(t,v)-zAt(cell,v);minGap=Math.min(minGap,d);if(d < -E)throw new BottomCorrectionError('floor above foot');deficit=Math.max(deficit,gap-d);}
 }
 if(Math.abs(covered-total)>(E * E + total * 1e-10))throw new BottomCorrectionError('incomplete floor coverage');
 return {deficit:Math.max(0,deficit),minGap,area:total,covered,pieces};
}
export function finiteBottomEnvelope(original,cells,{gap,bed=original.map(r=>r[0][2]===0&&r[5][2]===0),anchored=false,maxPasses=8}={}){
 if(!Number.isFinite(gap)||gap <= 0)throw new BottomCorrectionError('invalid bottom gap');
 const rings=original.map(r=>r.map(p=>p.slice())),lifts=rings.map(()=>0),proofs=[];
 const triangles=(u,v)=>[[u[5],v[0],u[0]],[u[5],v[5],v[0]]];
 for(let pass=0;pass<maxPasses;pass++){
  const need=rings.map(()=>0);let changed=false;proofs.length=0;
  for(let i=0;i+1<rings.length;i++){
   if(bed[i]&&bed[i+1])continue;
   if(bed[i]||bed[i+1])throw new BottomCorrectionError('mixed bed/model foot');
   const ps=triangles(rings[i],rings[i+1]).map(t=>proveFoot(t,cells,gap));proofs.push({segment:i,triangles:ps});
   const d=Math.max(...ps.map(p=>p.deficit));if(d>E){need[i]=Math.max(need[i],d);need[i+1]=Math.max(need[i+1],d);changed=true;}
  }
  if(!changed)return {original:Object.freeze(original.map(r=>Object.freeze(r.map(p=>Object.freeze(p.slice()))))),rings,lifts,proofs};
  if(anchored)throw new BottomCorrectionError('active anchor/contact topology');
  for(let i=0;i<rings.length;i++)if(need[i]){
   const r=rings[i],d=need[i];if(r[0][2]+d>=r[1][2]-E||r[5][2]+d>=r[4][2]-E)throw new BottomCorrectionError('closed section / overlapping tapers');
   r[0][2]+=d;r[5][2]+=d;lifts[i]+=d;
  }
 }throw new BottomCorrectionError('bottom envelope did not converge');
}

export function prepareBottomCorrection(solve, validate = () => {}) {
 try {
  const envelope = solve();
  if (!envelope) return {envelope:null, reason:'inapplicable'};
  if (!envelope.lifts.some(d => d > 0)) return {envelope:null, reason:'no correction needed'};
  validate(envelope);
  return {envelope, reason:null};
 } catch (error) {
  if (!(error instanceof BottomCorrectionError)) throw error;
  return {envelope:null, reason:error.message};
 }
}
