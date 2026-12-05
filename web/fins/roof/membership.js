/** Exact finite-XYZ membership for one immutable issued part. This is only an
 * index, not an ownership certificate. Each occurrence is retained: duplicate
 * vertices/facets count just as in triangle.every(vertex => vertices.some(...)).
 * Numeric Map keys use the same +/-0 equality as ===; no string/rounded keys.
 */
export function triangleMembership(part) {
 const xs=new Map();
 for(let triangle=0;triangle<part.length;triangle++)for(const p of part[triangle]) {
  let ys=xs.get(p[0]);if(!ys){ys=new Map();xs.set(p[0],ys);}
  let zs=ys.get(p[1]);if(!zs){zs=new Map();ys.set(p[1],zs);}
  let occurrences=zs.get(p[2]);if(!occurrences){occurrences=[];zs.set(p[2],occurrences);}
  occurrences.push(triangle);
 }
 return vertices=>{
  const seen=new Set(),counts=new Map(),triangles=[];
  for(const p of vertices) {
   const occurrences=xs.get(p[0])?.get(p[1])?.get(p[2]);
   if(!occurrences||seen.has(occurrences))continue;
   seen.add(occurrences);
   for(const triangle of occurrences) {
    const count=(counts.get(triangle)??0)+1;counts.set(triangle,count);
    if(count===3)triangles.push(triangle);
   }
  }
  // Part order, including duplicate facets, is part of the finite witness order.
  return triangles.sort((a,b)=>a-b);
 };
}
