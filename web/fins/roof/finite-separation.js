import {E,normal,onEdge} from './geometry.js';
import {planeZ} from './envelope.js';
const pointEqual=(a,b)=>a.slice(0,3).every((v,k)=>v===b[k]);
export const sharedEdge=(source,face,owner)=>{
 if(!source.adjacency[face].includes(owner))return null;
 const shared=source.triangles[face].filter(p=>source.triangles[owner].some(q=>pointEqual(p,q)));
 return shared.length===2?shared:null;
};
/** Frozen finite-affine separation, on the entire pair facets. */
export function finiteSeparation(t,source,owner,face,sign,gap,q) {
 const plane=source.triangles[owner];
 if(!plane||!(normal(plane)[2]*sign>.7))return false;
 const bounds=t.map(v=>sign*(v[2]-planeZ(plane,v)));
 if(!bounds.every(Number.isFinite)||Math.min(...bounds)<gap-E)return false;
 const edge=face===owner?null:sharedEdge(source,face,owner);
 if(face!==owner&&(!edge||!onEdge(q,...edge)))return false;
 const sides=source.triangles[face].map(v=>sign*(v[2]-planeZ(plane,v)));
 return sides.every(Number.isFinite)&&Math.max(...sides)<=E;
}
