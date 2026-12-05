/** Append-only benefit preflight. This is NOT solid validation,
 * material-interface handling, a deposition proof, or publication of geometry.
 * A later transaction must validate the candidate, append atomically, then
 * explicitly commit this scoring ticket. Refusal/discard is entirely read-only.
 */
import {PROP} from '../../prop/config.js';
import {createBareMeasureSampler, FILL} from '../fill.js';
import {classify, reachOf} from '../coverage.js';
import {E} from './geometry.js';
import {benefitSettings, benefitLine, benefitVertices, directionalCoverage} from './directional.js';

const freeze = value => {
 if(value && typeof value === 'object') {Object.values(value).forEach(freeze);Object.freeze(value);}
 return value;
};
const measureCopy = m => freeze({...m,regionBare:Array.from(m.regionBare),regionTotal:Array.from(m.regionTotal)});
const finiteMeasure = m => [m.area,m.total,...m.regionBare,...m.regionTotal].every(Number.isFinite);

export function createRoofBenefit({source,proposals,topo,result,rot,built,options={},config=PROP}) {
 const settings=benefitSettings(options,config);
 // bareMeasure uses these existing engine settings. Never temporarily install
 // globals to score: if its sampling/reach configuration changes, start a new
 // session. Gap itself is captured and all directional trials are pure.
 const sampling=[FILL.sample,FILL.denseReach,PROP.maxUnsupportedSpan];
 if(!sampling.every(v=>Number.isFinite(v)&&v>0))throw new RangeError('Invalid roof sampling settings');
 const settingsUnchanged=()=>sampling.every((v,i)=>v===[FILL.sample,FILL.denseReach,PROP.maxUnsupportedSpan][i]);
 const n=topo.nFaces, validFace=f=>Number.isInteger(f)&&f>=0&&f<n;
 if(!Number.isInteger(n)||n<0||(source.triangles??source).length!==n||topo.pos.length!==n*9||topo.area.length!==n||
    result.over.length!==n||rot.length!==9||!Array.from(rot).every(Number.isFinite)||
    !['x','y','z'].every(k=>Number.isFinite(result.offset[k]))||
    !Array.from(topo.pos).every(Number.isFinite)||!Array.from(topo.area).every(a=>Number.isFinite(a)&&a>=0)||
    result.regions.some(r=>!Array.from(r.faces).every(validFace)))throw new RangeError('Invalid roof measurement source');
 // Classify exactly once using the ordinary engine, then own its scratch data.
 // No classifier or source metric is reimplemented here.
 const classes=Array.from(classify(topo,result,rot));
 if(classes.length!==n||!classes.every(c=>c===0||c===1||c===2))throw new RangeError('Invalid coverage classes');
 const topology={nFaces:n,pos:Float64Array.from(topo.pos),area:Float64Array.from(topo.area)};
 const analysis={offset:{...result.offset},over:Array.from(result.over),coverageClasses:classes,
  regions:result.regions.map(r=>({faces:Array.from(r.faces)}))};
 const rotation=Array.from(rot), opts={coverage:settings.coverage};
 let direction=directionalCoverage(source,proposals,built,opts,settings);
 let current={fins:built.fins.map(f=>({kind:f.kind,line:benefitLine(f.line)}))};
 const sample=createBareMeasureSampler(topology,analysis,rotation,opts);
 const measure=b=>measureCopy(sample(b));
 let measurement=measure(current), version=0;
 if(!finiteMeasure(measurement))throw new RangeError('Invalid initial roof measurement');
 const tickets=new WeakMap();
 return Object.freeze({
  measure:()=>({bare:measurement,directional:direction.measure(),version}),
  propose(wall,vertices) {
   if(!settingsUnchanged())return Object.freeze({accepted:false,reason:'changed-metric-settings'});
   // Validate even an area-only trial. Invalid IDs/XYZ cannot bypass the finite
   // directional preflight by claiming point-sampled bare-area improvement.
   const verts=benefitVertices(vertices), line=benefitLine(wall.line);
   const trial=direction.propose(wall,verts);
   const proposed={fins:[...current.fins,{kind:wall.kind??'prop',line}]}, next=measure(proposed);
   const regionalLoss=next.regionBare.some((b,i)=>b>measurement.regionBare[i]+E);
   const by=reachOf(proposed.fins.flatMap(f=>f.line),settings.reach);
   const contactLoss=current.fins.some(f=>f.line.some(([x,y,z])=>!by(x,y,z+settings.gap)));
   const bareGain=next.area<measurement.area-E, directionalGain=trial.metrics.improved;
   const cap=wall.kind==='support-cap'||wall.construction?.kind==='support-cap';
   const nonworsening=finiteMeasure(next)&&!regionalLoss&&!contactLoss&&next.area<=measurement.area+E&&
    trial.metrics.after.score<=trial.metrics.before.score+E;
   const accepted=verts.length>0&&line.length>=2&&nonworsening&&(cap?directionalGain:bareGain||directionalGain);
   const ticket=freeze({accepted,reason:accepted?'source-benefit':cap&&!directionalGain?'cap-needs-directional-gain':'no-area-or-directional-dominance',
    bare:{before:measurement,after:next,improved:bareGain},directional:trial.metrics,regionalLoss,contactLoss});
   if(accepted)tickets.set(ticket,{version,current:proposed,measurement:next,direction:trial.next});
   return ticket;
  },
  commit(ticket) {
   const staged=tickets.get(ticket);
   if(!staged||staged.version!==version||!settingsUnchanged())throw new Error('Refused, stale or foreign roof benefit ticket');
   current=staged.current;measurement=staged.measurement;direction=staged.direction;
   tickets.delete(ticket);version++;
   return {bare:measurement,directional:direction.measure(),version};
  },
 });
}
