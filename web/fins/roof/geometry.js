/** XYZ-only adapters to the existing runtime geometry kernels. */
import { solidClearance, insidePart } from '../../inside.js';
import { Triangle, Vector3 } from '../../vendor/three/three.core.js';
export { solidClearance, insidePart };
export { ROOF_EPS as E } from './envelope.js';
export const I = Object.freeze([1,0,0,0,1,0,0,0,1]);
export const O = Object.freeze({x:0,y:0,z:0});
export const sub = (a,b) => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const dist = (a,b) => Math.hypot(...sub(a,b));
export const normal = t => { const n=cross(sub(t[1],t[0]),sub(t[2],t[0])),length=Math.hypot(...n); return n.map(v=>v/length); };
export const topology = triangles => ({pos:Float64Array.from(triangles.flat(2)),nFaces:triangles.length});
export function closest(t,p) {
  return new Triangle(...t.map(v=>new Vector3(...v))).closestPointToPoint(new Vector3(...p),new Vector3()).toArray();
}
export function onEdge(p,a,b) {
  const ab=sub(b,a), u=dot(sub(p,a),ab)/dot(ab,ab);
  return u>=-1e-10 && u<=1+1e-10 && dist(p,a.map((v,k)=>v+u*ab[k]))<=1e-7;
}
