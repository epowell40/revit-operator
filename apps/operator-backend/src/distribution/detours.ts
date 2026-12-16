// Contrast the same served points on the two trees. This is a relative
// horizontal length screen, never a limit on pressure, sizing or travel.
type Path={id:string,end:number,pathFt:number,approachOffsetIn?:number};
type Branch={id:number,from:number,points:number};
interface Layout{destinations:Path[];runs:Branch[]}
type Example={target:string,pathFt:number,alternateFt:number,extraFt:number};
type Count={matches:number,worst:Example};
const difference=(a:number,b:number)=>Math.round((a-b)*100)/100;

export function detours(plan:Layout,other:Layout){
  const alternative=new Map(other.destinations.map(p=>[p.id,p]));
  const byEnd=new Map<number,Count>();
  const add=(id:number,v:Count)=>{
    const old=byEnd.get(id);
    byEnd.set(id,{matches:(old?.matches??0)+v.matches,
      worst:old&&old.worst.extraFt>=v.worst.extraFt?old.worst:v.worst});
  };
  const comparable:number[]=[];
  const takeoffs=new Map<number,Example>();
  // Round to the hundredth of a foot used for the path report before
  // testing equality. A different approach point requires separate review.
  for(const p of plan.destinations){
    const alt=alternative.get(p.id);
    if(!alt||p.approachOffsetIn!==alt.approachOffsetIn)continue;
    comparable.push(p.pathFt);
    const extraFt=difference(p.pathFt,alt.pathFt);
    if(extraFt<50||2*Math.round(p.pathFt*100)<3*Math.round(alt.pathFt*100))continue;
    const worst={target:p.id,pathFt:p.pathFt,alternateFt:alt.pathFt,extraFt};
    takeoffs.set(p.end,worst);
    add(p.end,{matches:1,worst});
  }
  // report() emits parent runs first. Count an outlet on an intermediate
  // junction as well as each terminal. Never group a mixed or unpaired run.
  const complete=new Set<number>();
  for(let i=plan.runs.length-1;i>=0;i--){
    const run=plan.runs[i],c=byEnd.get(run.id);
    if(!c)continue;
    if(c.matches===run.points)complete.add(run.id);
    if(run.from)add(run.from,c);
  }
  const groups=[];
  for(const run of plan.runs){
    if(complete.has(run.id)&&!complete.has(run.from)){
      const c=byEnd.get(run.id)!;
      groups.push({run:run.id,from:run.from,points:c.matches,...c.worst});
    }
  }
  // A terminal directly on a mixed junction has no exclusive upstream
  // segment. Surface the individual takeoff without blaming the whole run.
  for(const [end,example] of takeoffs){
    if(!complete.has(end))groups.push({takeoffAt:end,points:1,...example});
  }
  groups.sort((a,b)=>b.points-a.points||b.extraFt-a.extraFt);
  comparable.sort((a,b)=>a-b);
  const summary={paired:comparable.length,unpaired:plan.destinations.length-comparable.length,
    p95Ft:comparable[Math.ceil(.95*comparable.length)-1]??null,detoured:takeoffs.size,groups:groups.length};
  return {groups,summary};
}
