import type {XY} from "./fire_alarm.js";

export type CorridorRun={id:string; a:XY; b:XY; width:number};
export type CorridorPoint=XY & {id:string; penalty:number};
export type CorridorCriteria={width:number; end:number; gap:number; step:number};
const distance=(a:XY,b:XY)=>Math.hypot(a.x-b.x,a.y-b.y);
const valid=(q:XY)=>Number.isFinite(q.x)&&Number.isFinite(q.y);

// A bounded study on supplied straight, uninterrupted runs in feet.
// The caller supplies project criteria, envelope/obstruction tests and
// coordinated mounting choices. End stations are independent obligations.
// Never route a ray around a turn or assume shared membership from proximity.
export function corridorStudy<T extends CorridorPoint>(
  runs:CorridorRun[], points:T[], rule:CorridorCriteria,
  visible:(p:T,target:XY,run:CorridorRun)=>boolean,
  conflict:(a:T,b:T)=>boolean, limit=100
){
  if(![rule.width,rule.end,rule.gap,rule.step].every(v=>Number.isFinite(v)&&v>0)||
      rule.step>=rule.gap||!Number.isSafeInteger(limit)||limit<1||limit>500)
    throw Error("invalid corridor study bounds");
  for(const list of [runs,points]){
    if(new Set(list.map(q=>q.id)).size!==list.length||list.some(q=>!q.id.trim()))throw Error("missing or repeated identity");
  }
  if(points.some(p=>!valid(p)||!Number.isFinite(p.penalty)))throw Error("invalid candidate");
  const wide:string[]=[],stations:{q:XY;run:CorridorRun;end:boolean;radius:number}[]=[];
  for(const run of runs){
    const {a,b,width}=run, length=distance(a,b);
    if(!valid(a)||!valid(b)||!Number.isFinite(length)||length<1e-5||!Number.isFinite(width)||width<=0)
      throw Error("invalid corridor");
    if(width>rule.width){wide.push(run.id);continue}
    const n=Math.ceil(length/rule.step);
    if(stations.length+n>20000)throw Error("subdivide corridor study");
    for(let j=0;j<=n;j++){
      const end=j===0||j===n;
      // Reserve half a sample pitch so discrete sampling does not relax spacing.
      const radius=Math.min(end?rule.end:Infinity,(rule.gap-length/n)/2);
      stations.push({q:{x:a.x+(b.x-a.x)*j/n,y:a.y+(b.y-a.y)*j/n},run,end,radius});
    }
  }
  if(points.length*stations.length>8_000_000)throw Error("subdivide candidate pool");
  const pool=points.map(p=>{
    const hits:number[]=[];
    stations.forEach(({q,run,radius},i)=>{
      if(distance(p,q)>radius)return;
      const {a,b,width}=run,len=distance(a,b);
      const lateral=Math.abs((p.x-a.x)*(b.y-a.y)-(p.y-a.y)*(b.x-a.x))/len;
      if(lateral<=width/2&&visible(p,q,run))hits.push(i);
    });
    return {p,hits};
  }).filter(o=>o.hits.length).sort((a,b)=>a.p.penalty-b.p.penalty||a.p.id.localeCompare(b.p.id));
  const freq=new Int32Array(stations.length);
  for(const o of pool)for(const i of o.hits)freq[i]++;
  const count=new Int32Array(stations.length);
  const selected:typeof pool=[];
  while(selected.length<limit){
    let best:typeof pool[number]|undefined,score=0;
    for(const o of pool){
      let gain=0;
      for(const i of o.hits)if(!count[i])gain+=(stations[i].end?8:1)/Math.sqrt(freq[i]);
      if(gain>score&&!selected.some(s=>conflict(o.p,s.p))){score=gain;best=o}
    }
    if(!best)break;
    selected.push(best);
    for(const i of best.hits)count[i]++;
  }
  for(let j=selected.length-1;j>=0;j--){
    const o=selected[j];
    if(o.hits.every(i=>count[i]>1)){
      for(const i of o.hits)count[i]--;
      selected.splice(j,1);
    }
  }
  return {
    selected:selected.map(({p,hits})=>({point:p,runs:[...new Set(hits.map(i=>stations[i].run.id))]})),
    wide,stations:stations.length,missing:stations.flatMap(({q,run,end},i)=>count[i]?[]:[{...q,run:run.id,end}])
  };
}
