import { z } from "zod";
import { rectFeet, minFeet, ductRuns } from "./rectangular_runs.js";
import { rigidSectionRaw } from "./runout.js";

import {coversRoute,wallLines,wallCheck} from "./wall_pass.js";

class GuideError extends Error {}
const id=z.string().trim().min(1).max(32);
const ft=z.number().min(-1e6).max(1e6);
const point=z.tuple([ft,ft]);
const dim=z.number().min(1).max(240);
const profile=z.tuple([dim,dim]);
const demand=z.number().positive().max(1e6).multipleOf(.01);
const input=z.strictObject({
  unmeasured:z.array(id).max(64).default([]).describe("Requested pickups with incomplete measurements. Preserve these IDs. Prevent sizing until reconciled."),
  source:z.string().trim().min(1).max(140).describe("Basis of the outlet list, service group and independent peak."),
  duty:z.enum(["return","exhaust","supply"]),
  root:id, totalCfm:demand,
  guidesFt:z.array(z.tuple([ft,ft,ft,ft])).min(1).max(24)
    .describe("Fan side first. [x0,y0,x1,y1] in plan feet. Each line starts on an earlier line. No loops."),
  pickups:z.array(z.strictObject({id,xy:point,cfm:demand,neckIn:profile.optional()})).min(1).max(64)
    .describe("One compatible group. Distinct grille IDs and plan locations with design CFM. No subtotals."),
  tapProjectionIn:z.number().min(0).max(60).optional().describe("Extra reach of side takeoffs beyond the main face. Omit if unknown."),
  wallsFt:wallLines.optional(),wallAreaFt:z.tuple([ft,ft,ft,ft]).optional(),
  adjustFt:z.number().min(0).max(10).default(0).describe("Optional 0–10 ft shift per plan axis to compare fewer fittings and short pieces. 0 locks the guides. Keep the source fixed."),
  avoidFt:z.array(z.tuple([ft,ft,ft,ft])).max(32).default([])
    .describe("Forbidden centerline rectangles [minX,minY,maxX,maxY], including required clearance."),
  pattern:z.enum(["individual","shared"]).default("shared"),
  profilesIn:z.array(profile).min(1).max(160).optional()
    .describe("Available inside rectangular sizes [width,height]. Otherwise test even 6 to 60 by 6 to 24 inches up to 4:1."),
  transitionFt:z.number().min(0).max(40).default(4)
    .describe("Compare keeping one size against the sheet area of this many extra feet per inline change. Planning weight only."),
  maxFriction:z.number().positive().max(1).default(.1),maxFpm:z.number().positive().max(12000).optional()
});
type Input=z.output<typeof input>;
type Pt=[number,number];
type Segment={a:Pt;b:Pt;main:boolean};
type Candidate={at:Pt;path:Pt[];cost:number};
const diff=(a:Pt,b:Pt)=>Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1]);
const equal=(a:Pt,b:Pt)=>a[0]===b[0]&&a[1]===b[1];
const key=(p:Pt)=>p.join(",");
const pair=(a:number,b:number):Pt=>[a,b];
const between=(x:number,a:number,b:number)=>x>=Math.min(a,b)&&x<=Math.max(a,b);
const contains=({a,b}:Segment,p:Pt)=>between(p[0],a[0],b[0])&&between(p[1],a[1],b[1]);
const blocks=(p:Pt,r:Pt,avoid:Input["avoidFt"])=>avoid.some(([l,b,u,t])=>
  Math.min(p[0],r[0])<=u&&Math.max(p[0],r[0])>=l&&Math.min(p[1],r[1])<=t&&Math.max(p[1],r[1])>=b);

// One touch at the upstream station is allowed. Reject crossings, retracing
// any existing edge and returning to a different point on the same tree.
function crosses(edges:Segment[],p:Pt,r:Pt,allowStart:boolean){
  return edges.some(({a,b})=>{
    const l=Math.max(Math.min(a[0],b[0]),Math.min(p[0],r[0]));
    const u=Math.min(Math.max(a[0],b[0]),Math.max(p[0],r[0]));
    if(u<l)return false;
    const d=Math.max(Math.min(a[1],b[1]),Math.min(p[1],r[1]));
    const t=Math.min(Math.max(a[1],b[1]),Math.max(p[1],r[1]));
    return d<=t&&!(allowStart&&l===u&&d===t&&l===p[0]&&d===p[1]);
  });
}
function attach(edges:Segment[],at:Pt,path:Pt[],main:boolean){
  const parent=edges.find(e=>contains(e,at)&&!equal(at,e.a)&&!equal(at,e.b));
  if(parent){edges.push({...parent,a:at});parent.b=at;}
  for(const p of path){edges.push({a:at,b:p,main});at=p;}
}
function project({a,b}:Segment,p:Pt):Pt{
  const clamp=(n:number,l:number,r:number)=>Math.max(Math.min(l,r),Math.min(Math.max(l,r),n));
  return [clamp(p[0],a[0],b[0]),clamp(p[1],a[1],b[1])];
}
function candidate(edges:Segment[],q:Input,p:Pt){
  const options:Candidate[]=[];
  const start=edges[0].a;
  for(const e of edges){
    if(!e.main&&q.pattern==="individual")continue;
    const at=project(e,p);
    const len=diff(at,p);
    if(!len)return {at,path:[],cost:0};
    if(equal(at,start))continue;
    const bends=at[0]!==p[0]&&at[1]!==p[1];
    const cut=Math.min(diff(e.a,at),diff(e.b,at));
    const smallTurn=bends&&Math.min(Math.abs(at[0]-p[0]),Math.abs(at[1]-p[1]))<rectFeet;
    const cost=len+(bends?4:0)+(e.main?0:2)+(cut>0&&cut<2?3:0)+(smallTurn?4:0);
    if(bends){
      const along=equal(at,e.b);
      options.push({at,path:[[at[0],p[1]],p],cost:cost+(along&&e.a[1]===e.b[1]?4:0)},
        {at,path:[[p[0],at[1]],p],cost:cost+(along&&e.a[0]===e.b[0]?4:0)});
    }
    else options.push({at,path:[p],cost});
  }
  return options.sort((a,b)=>a.cost-b.cost).find(o=>o.path.every((end,i)=>{
    const before=i?o.path[i-1]:o.at;
    return !blocks(before,end,q.avoidFt)&&!crosses(edges,before,end,i===0);
  }));
}

function route(q:Input){
  if(q.avoidFt.some(([l,b,r,t])=>l>r||b>t))throw Error("Order the avoidance rectangles.");
  const owners=new Set([q.root]);
  const edges:Segment[]=[];
  for(const [x,y,X,Y] of q.guidesFt){
    const a=pair(x,y),b=pair(X,Y);
    if((x===X)===(y===Y)||edges.length&&!edges.some(e=>contains(e,a))||crosses(edges,a,b,true))
      throw new GuideError("Use an ordered, connected, non-crossing tree of horizontal and vertical guides.");
    if(blocks(a,b,q.avoidFt))throw new GuideError("Move a guide clear of a forbidden area before sizing.");
    attach(edges,a,[b],true);
  }
  const root=edges[0].a;
  if(edges.filter(e=>equal(e.a,root)).length!==1)
    throw new GuideError("Start with one leg at the root. Split downstream of the port.");
  const ordered=q.pickups.map(p=>{
    if(owners.has(p.id))throw Error("Use each grille once and keep root and load IDs distinct.");
    owners.add(p.id);
    return {p,d:Math.min(...edges.map(e=>diff(project(e,p.xy),p.xy)))};
  }).sort((a,b)=>a.d-b.d||b.p.cfm-a.p.cfm||(a.p.id<b.p.id?-1:1));
  const held=[...q.unmeasured];
  for(const id of held){
    if(owners.has(id))throw Error("Measured and held pickups must be unique and distinct from the root.");
    owners.add(id);
  }
  const assigned=new Map<string,Input["pickups"]>();
  for(const {p} of ordered){
    const option=candidate(edges,q,p.xy);
    if(!option||equal(root,p.xy)||blocks(p.xy,p.xy,q.avoidFt)){held.push(p.id);continue;}
    attach(edges,option.at,option.path,false);
    const k=key(p.xy),a=assigned.get(k)??[];
    a.push(p);assigned.set(k,a);
  }
  return {edges,held,assigned,root};
}

const hundredths=(n:number)=>Math.round(100*n);
const rounded=(n:number)=>Math.round(n*1e5)/1e5;
function catalog(q:Input){
  const options:Pt[]=q.profilesIn?[...q.profilesIn]:[];
  if(!q.profilesIn)for(let h=6;h<=24;h+=2)for(let w=h;w<=Math.min(60,h*4);w+=2)options.push([w,h]);
  return options.sort(([w,h],[a,b])=>w*h-a*b||Math.max(w/h,h/w)-Math.max(a/b,b/a));
}
// Coalesce inline reductions. A longer uniform piece can be a better trade
// than a series of transitions. Never change the outlet duty or profile set.
function simplify(rows:number[][],q:Input){
  const links=rows.map(()=>[] as number[]);
  const heading=(i:number)=>{const [j,x,y]=rows[i];return Math.sign(x-rows[j][1])+2*Math.sign(y-rows[j][2]);};
  for(let i=1;i<rows.length;i++)links[rows[i][0]].push(i);
  const continuation=rows.map((_,i)=>i?links[i].find(j=>heading(i)===heading(j)):undefined);
  const heads=new Set(continuation);
  const leaf=new Set<number>();
  for(let i=1;i<rows.length;i++)if(!links[i].length)leaf.add(i);
  for(let i=1;i<rows.length;i++){
    if(heads.has(i))continue;
    const chain:number[]=[];
    for(let j:number|undefined=i;j!==undefined;j=continuation[j])chain.push(j);
    // Select the least bare sheet area plus the stated transition
    // allowance along this straight run. Every group keeps its first size.
    const count=chain.length,score=Array(count+1).fill(Infinity),end=Array(count);
    const shorts=Array(count+1).fill(Infinity);
    score[count]=0;shorts[count]=0;
    for(let k=count-1;k>=0;k--){
      const [, , , , ,w,h]=rows[chain[k]];
      const per=(w+h)/6;
      let feet=0;
      for(let m=k;m<count;m++){
        const ix=chain[m],row=rows[ix],prev=rows[row[0]];
        if(row[5]>w||row[6]>h||leaf.has(ix)&&row[4]===0&&(row[5]!==w||row[6]!==h))break;
        const fpm=144*row[3]/(w*h);
        const rate=rigidSectionRaw(fpm,2*w*h/(w+h)).frictionInWgPer100Ft;
        if(rate===null||rate>q.maxFriction)break;
        feet+=Math.abs(row[1]-prev[1])+Math.abs(row[2]-prev[2]);
        const cost=per*(feet+(m+1<count?q.transitionFt:0))+score[m+1];
        const short=shorts[m+1]+Number(feet<rectFeet-1e-7);
        if(short<shorts[k]||short===shorts[k]&&cost<=score[k]){
          shorts[k]=short;score[k]=cost;end[k]=m+1;
        }
      }
    }
    for(let k=0;k<count;k=end[k]){
      if(!(end[k]>k))throw Error("Check profile limits before grouping.");
      const w=rows[chain[k]][5],h=rows[chain[k]][6];
      for(let m=k+1;m<end[k];m++){
        const row=rows[chain[m]],v=144*row[3]/(w*h);
        row.splice(5,4,w,h,rounded(v),rounded(rigidSectionRaw(v,2*w*h/(w+h)).frictionInWgPer100Ft!));
      }
    }
  }
}

function sketchOnce(q:Input){
  if(q.wallAreaFt){
    const [x,y,X,Y]=q.wallAreaFt;
    const outside=(a:number,b:number)=>a<x||a>X||b<y||b>Y;
    if(!q.wallsFt||!(x<X&&y<Y))throw Error("Check surveyed wall area and axes.");
    if(q.guidesFt.some(([a,b,c,d])=>outside(a,b)||outside(c,d))||q.pickups.some(p=>outside(...p.xy)))
      throw new GuideError("Keep the full sketch within the measured wall area or widen the survey.");
  }
  const {edges,held,assigned,root}=route(q);
  const children=new Map<string,Segment[]>();
  for(const e of edges){const k=key(e.a),v=children.get(k)??[];v.push(e);children.set(k,v);}
  const total=q.pickups.reduce((s,p)=>s+hundredths(p.cfm),0);
  const canSize=!held.length&&total===hundredths(q.totalCfm);
  const profiles=catalog(q);
  const flags:[number,string][]=[];
  const rows:number[][]=[],at=new Map<string,number>();
  let length=0,unsized=0,turns=0,changes=0,skin=0;
  const walk=(p:Pt,parent:number,e?:Segment):{load:number;w:number;h:number}=>{
    const k=key(p),node=rows.length;
    const loads=assigned.get(k)??[];
    const item=[parent,...p];
    rows.push(item);at.set(k,node);
    let load=loads.reduce((s,p)=>s+hundredths(p.cfm),0);
    const next:{e:Segment;w:number;h:number}[]=[];
    for(const child of children.get(k)??[]){
      const r=walk(child.b,node,child);
      if(r.load){load+=r.load;next.push({e:child,w:r.w,h:r.h});}
    }
    if(!load&&e){rows.pop();at.delete(k);return {load,w:0,h:0};}
    const cfm=load/100;
    item.push(cfm);
    if(!e)return {load,w:0,h:0};
    const ft=diff(e.a,e.b);
    length+=ft;
    const warn=(s:string)=>flags.push([node,s]);
    if(ft<minFeet)warn(loads.length&&!next.length?"drop":"spacing");
    if(loads.length>1||next.length+loads.length>2)warn("junction");
    if(next.length===1&&!loads.length&&((e.a[0]===e.b[0])!==(next[0].e.a[0]===next[0].e.b[0])))turns++;
    item.push(e.main?1:0);
    if(!canSize)return {load,w:0,h:0};
    const needed=Math.max(0,...next.map(n=>n.w*n.h));
    // Match a measured terminal neck along its last run if it carries
    // the flow. A neck never overrides the friction or velocity limits.
    const neck=loads.length===1&&!next.length?loads[0].neckIn:undefined;
    const match=neck&&profiles.find(([a,b])=>a===neck[0]&&b===neck[1]);
    for(const [w,h] of (match?[match,...profiles]:profiles)){
      if(w*h<needed||next.some(n=>!n.w||h<n.h||
          (e.a[0]===e.b[0])===(n.e.a[0]===n.e.b[0])&&w<n.w))continue;
      const fpm=144*cfm/(w*h);
      if(fpm>(q.maxFpm??12000))continue;
      const friction=rigidSectionRaw(fpm,2*w*h/(w+h)).frictionInWgPer100Ft;
      if(friction===null||friction>q.maxFriction)continue;
      item.push(w,h,rounded(fpm),rounded(friction));
      return {load,w,h};
    }
    unsized++;warn("fit");return {load,w:0,h:0};
  };
  const sum=walk(root,-1).load;
  if(canSize&&!unsized){
    simplify(rows,q);
    for(let i=1;i<rows.length;i++){
      const [from,x,y,,,w,h]=rows[i],src=rows[from];
      skin+=(Math.abs(src[1]-x)+Math.abs(src[2]-y))*(w+h)/6;
      const loads=assigned.get(key([x,y]))??[];
      if(loads.some(u=>u.neckIn&&(u.neckIn[0]!==w||u.neckIn[1]!==h)))flags.push([i,"neck"]);
      if(!from)continue;
      if((src[1]===x)===(rows[src[0]][1]===src[1])&&(w!==src[5]||h!==src[6]))changes++;
    }
  }
  const legs=canSize&&!unsized?rows.slice(1).map(([parent,x,y,,,w,h],i)=>({
    id:i+1,parent,pickup:assigned.has(key([x,y])),a:rows[parent].slice(1,3),b:[x,y],size:[w,h]
  })):undefined;
  if(q.wallAreaFt&&legs?.some(e=>!coversRoute([e.a,e.b],e.size[0]/24,q.wallAreaFt)))
    throw new GuideError("Widen the wall survey to cover each sized duct, including the full width at stations.");
  const runs=legs?ductRuns(legs,{endDrops:true,tapProjectionIn:q.tapProjectionIn}):undefined;
  const walls=legs&&runs?wallCheck(q.wallsFt,legs,runs.fabrication.elbows,runs.reserves):undefined;
  const pickups=q.pickups.map(o=>[o.id,o.cfm,held.includes(o.id)?-1:at.get(key(o.xy))!]);
  return {source:q.source,root:q.root,duty:q.duty,pattern:q.pattern,
    state:!canSize?"reconcile":unsized?"check_profiles":"sketch",
    listedCfm:total/100,routedCfm:sum/100,designCfm:q.totalCfm,
    missingCfm:(hundredths(q.totalCfm)-sum)/100,held,
    sizing:{transitionFt:q.transitionFt,maxFriction:q.maxFriction,maxFpm:q.maxFpm??null,catalog:q.profilesIn?"provided":"example"},
    planFt:rounded(length),turns,changes:canSize&&!unsized?changes:null,
    surfaceSf:canSize&&!unsized?rounded(skin):null,
    rows,pickups,flags,...(runs?{fabrication:runs.fabrication,rectangular:runs.rectangular}:{}),...(walls?{walls}:{}),
    key:"rows [parent index,x,y,downstream CFM,guide flag,inside W,H inches,FPM,in.w.g./100ft]. Row 0 is root. pickups [id,CFM,row] with -1 held. flags [row,spacing or drop under 1 ft between stations/junction/neck transition/fit].",
    limits:"Proposed single lines only. Check group compatibility, root, transitions, access, vertical drops, fittings, insulation, offsets and actual geometry. Length and bare rectangular skin exclude verticals and fittings. No physical connections verified."};
}
// Compare sketches. Keep the same grilles, sizing limits, fixed fan-side
// connection and guide directions. The weights rank alternatives, not bids.
type Sketch=ReturnType<typeof sketchOnce>;
function merit(r:Sketch){
  if(r.state!=="sketch"||!r.fabrication||!r.rectangular)return Infinity;
  const first=r.rows[1],start=r.rows[0];
  const lead=Math.hypot(first[1]-start[1],first[2]-start[2]);
  const tightStations=r.flags.filter(a=>a[1]==="spacing"||a[1]==="drop").length;
  const necks=r.flags.filter(a=>a[1]==="neck").length;
  const material=(r.surfaceSf!/4+r.planFt)/2;
  return material+8*(r.turns+r.changes!)+10*necks+2*r.fabrication.junctions+
    440*r.fabrication.tight.length+6*r.rectangular.short.length+
    8*r.fabrication.review.length+30*Math.max(0,rectFeet-lead)+7*tightStations+
    5*(r.walls?.square??0)+50*(r.walls?.issues??0)+
    480*(r.walls?.alongOrSkew??0);
}
export function sketchDuct(q:Input){
  const initial=sketchOnce(q);
  const range=q.adjustFt;
  if(!range||initial.state!=="sketch")return initial;
  let best=initial,score=merit(best),lines=q.guidesFt,tries=0;
  for(let pass=0;pass<3&&tries<400;pass++){
    const prev=score;
    for(const axis of [0,1]){
      const values=new Set(lines.flatMap(l=>[l[axis],l[axis+2]]));
      values.delete(lines[0][axis]);
      for(const v of values){
        const source=lines;
        const nearby=[...new Set(q.pickups.map(p=>p.xy[axis]).filter(x=>x!==v&&Math.abs(x-v)<=range))].sort((x,y)=>Math.abs(x-v)-Math.abs(y-v)).slice(0,2);
        for(const loc of (pass===0?[range/4,-range/4,range/2,-range/2,3*range/4,-3*range/4,range,-range]:pass===1?[range/16,-range/16,range/8,-range/8]:[range/32,-range/32,range/4,-range/4,range/2,-range/2]).map(d=>v+d).concat(pass?nearby:[])){
          if(tries>=400)break;
          // Move aligned guide ends together. Forbid a reversal, a
          // zero-length line or a cumulative drift beyond the request.
          const guidesFt=source.map(line=>line.map((x,j)=>
            j%2===axis&&x===v?loc:x) as Input["guidesFt"][number]);
          if(guidesFt.some((g,i)=>g.some((x,j)=>Math.abs(x-q.guidesFt[i][j])>range+1e-7||
            j<2&&Math.sign(x-g[j+2])!==Math.sign(q.guidesFt[i][j]-q.guidesFt[i][j+2]))))continue;
          tries++;
          let r:Sketch;
          try{r=sketchOnce({...q,guidesFt});}
          catch(e){if(e instanceof GuideError)continue;throw e;}
          const value=merit(r);
          if(value<score){
            best=r;score=value;lines=guidesFt;
          }
        }
      }
    }
    if(pass>0&&prev===score&&score<Infinity&&!best.walls?.issues&&!best.fabrication?.tight.length)break;
  }
  return {...best,comparison:{tries,adjustFt:range,guidesFt:lines,
    changed:best!==initial,original:{planFt:initial.planFt,surfaceSf:initial.surfaceSf,
      turns:initial.turns,changes:initial.changes,tight:initial.fabrication?.tight.length,
      short:initial.rectangular?.short.length,wallIssues:initial.walls?.issues},
    basis:"Planning preference for fewer fittings, short pieces, wall conflicts and less bare sheet. Verify each moved line. No installed prices or coordination proof."}};
}
export const ductSketchStudy={input,single:true,calculate:sketchDuct,
  note:"Draw one compatible low pressure tree in plan before editing. Use ordered centerlines from the source. Attach each outlet, roll its peak CFM up once and suggest inside sizes, preserving upstream area. Favor at least 5 ft per continuous rectangular size across taps, 12 in minimum straight for all shapes after takeouts and 1.5W radius elbows. Prefer fewer fittings. Use adjustFt to test nearby guide positions before drafting. For partition checks use readOperationIds [duct_sketch,duct_walls,...] measured together, one to seven regions covering one rectangle. Cross full-height and partial walls squarely. Compare individual runs with shared branches. For one survey duct_sketch readOperationId use shared for the sketch inputs except duty, pickups and unmeasured. Reuse it before editing. Reconcile demand before sizing. Verify every group and tie-in separately."};
