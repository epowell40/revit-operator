import { shape,type Point,type Shape } from "../thermal/geometry.js";
import { classify,type Request } from "./schema.js";

type Band={id:string,kind:string,s:Shape};
type Span=[number,number];
type Region={id:string,kind:string,spans:Span[]};
const eps=1e-6;
export type Link={
  a:number,b:number,axis:number,feet:number,
  passage:number,tile:number,hard:number,barriers:string[]
};
const sort=(a:number,b:number)=>a-b;

function merge(spans:Span[]){
  const ordered=spans.sort((a,b)=>a[0]-b[0]);
  const result:Span[]=[];
  for(const pair of ordered){
    const prev=result.at(-1);
    if(prev&&pair[0]<=prev[1]+eps)prev[1]=Math.max(prev[1],pair[1]);
    else result.push(pair);
  }
  return result;
}

// Exact cuts at polygon edges for one horizontal or vertical sweep. Include
// the entire swept rack section with square corners at excluded boundaries.
// Intersect every edge, including thin strips lying between grid stations.
function slice(s:Shape,k:number,v:number,pad:number){
  const j=1-k,inside:number[]=[],sides:Span[]=[];
  if(v<s.bounds[j]-pad||v>s.bounds[j+2]+pad)return {inside:[],sides};
  for(const {a,b} of s.edges){
    if((a[j]>v)!==(b[j]>v))inside.push(a[k]+(b[k]-a[k])*(v-a[j])/(b[j]-a[j]));
    if(pad<=0||Math.max(a[j],b[j])<v-pad||Math.min(a[j],b[j])>v+pad)continue;
    const clip=(h:number)=>a[k]+(b[k]-a[k])*Math.max(0,Math.min(1,(h-a[j])/(b[j]-a[j])));
    if(a[j]===b[j])sides.push([Math.min(a[k],b[k])-pad,Math.max(a[k],b[k])+pad]);
    else{
      const x=clip(v-pad),y=clip(v+pad);
      sides.push([Math.min(x,y)-pad,Math.max(x,y)+pad]);
    }
  }
  inside.sort(sort);
  const spans:Span[]=[];
  if(inside.length%2)throw Error("Check polygon intersections.");
  for(let i=0;i<inside.length;i+=2)spans.push([inside[i],inside[i+1]]);
  return {inside:spans,sides};
}
const crosses=(spans:Span[],lo:number,hi:number)=>spans.some(([a,b])=>a<=hi&&b>=lo);
const inside=(spans:Span[],v:number)=>spans.some(([a,b])=>a<=v&&b>=v);
const prohibited=(kind:string)=>kind==="exclude"||kind==="uncertain"||kind==="column";
const component=(bands:Region[],name:string)=>merge(bands.filter(t=>t.kind===name).flatMap(t=>t.spans));
function length(spans:Span[],lo:number,hi:number){
  let sum=0;
  for(const [u,v]of spans)sum+=Math.max(0,Math.min(v,hi)-Math.max(u,lo));
  return sum;
}

function row(bounds:Shape,areas:Band[],k:number,v:number,pad:number){
  const cover=slice(bounds,k,v,pad);
  const stops=cover.sides,regions:Region[]=[];
  for(const {s,id,kind}of areas){
    const block=prohibited(kind);
    const q=slice(s,k,v,block||kind==="partition"?pad:0);
    if(block)stops.push(...q.inside,...q.sides);
    else if(q.inside.length||q.sides.length)regions.push({kind,id,spans:[...q.inside,...q.sides]});
  }
  const walls=regions.filter(t=>t.kind==="partition");
  const bad=merge(stops);
  const passage=component(regions,"passage");
  const tile=component(regions,"tile");
  const hard=component(regions,"hard");
  const known=merge([...hard.map(p=>p.slice() as Span),...tile.map(p=>p.slice() as Span)]);
  return (a:number,b:number,lo:number,hi:number):Link|undefined=>{
    if(hi-lo<=eps||!inside(cover.inside,lo)||!inside(cover.inside,hi)||crosses(bad,lo,hi))return;
    const gypsum=length(hard,lo,hi);
    return {a,b,axis:k,feet:hi-lo,passage:length(passage,lo,hi),hard:gypsum,
      tile:Math.max(0,length(known,lo,hi)-gypsum),
      barriers:walls.filter(t=>crosses(t.spans,lo,hi)).map(t=>t.id)};
  };
}

// Add missing centerlines through narrow openings BEFORE building the graph.
// A cartesian grid still samples space. A missed route does not prove blockage.
function addGapStations(shell:Shape,areas:Band[],xs:number[],ys:number[],pad:number){
  const solid=areas.filter(a=>prohibited(a.kind));
  const axes=[xs,ys],before=xs.length*ys.length;
  const budget=Math.min(110000,before+Math.max(Math.max(xs.length,ys.length),Math.floor(before/5)));
  if(before>=budget)return;
  const proposals:{k:number,lo:number,hi:number}[]=[];
  const after=(axis:number[],v:number)=>{
    let a=0,b=axis.length;
    while(a<b){
      const m=(a+b)>>1;
      if(axis[m]<=v)a=m+1;else b=m;
    }
    return a;
  };
  for(const k of [0,1]){
    const j=1-k,axis=axes[k],stations=axes[j];
    const ceiling=proposals.length+2048;
    const samples=solid.map(({s})=>(s.bounds[j]+s.bounds[j+2])/2);
    for(const ring of shell.loops.slice(1)){
      const v=ring.map(p=>p[j]);
      samples.push((Math.min(...v)+Math.max(...v))/2);
    }
    // Include footprint notches and unobstructed portions of slanted polygons.
    for(let n=0;n<stations.length;n+=Math.ceil(stations.length/32))samples.push(stations[n]);
    const sorted=Array.from(new Set(samples)).sort(sort);
    const count=Math.min(sorted.length,128);
    for(let n=0;n<count&&proposals.length<ceiling;n++){
      const v=sorted[Math.floor((n+.5)*sorted.length/count)];
      const cover=slice(shell,k,v,pad),stops=cover.sides;
      for(const {s}of solid){
        const q=slice(s,k,v,pad);
        stops.push(...q.inside,...q.sides);
      }
      const bad=merge(stops);
      for(let i=1;i<bad.length&&proposals.length<ceiling;i++){
        const lo=bad[i-1][1],hi=bad[i][0];
        if(hi-lo<=4*eps||!inside(cover.inside,(lo+hi)/2))continue;
        if(axis[after(axis,lo+eps)]<hi-eps)continue;
        proposals.push({k,lo,hi});
      }
    }
  }
  // Extra rows may improve coverage, never displace supplied coordinates
  // or turn a previously bounded graph into a grid-size error.
  const added=[0,0];
  for(const {k,lo,hi}of proposals.sort((a,b)=>(a.hi-a.lo)-(b.hi-b.lo)||a.k-b.k||a.lo-b.lo)){
    const axis=axes[k],index=after(axis,lo+eps);
    if(added[k]>=24||(axis.length+1)*axes[1-k].length>budget||axis[index]<hi-eps)continue;
    axis.splice(index,0,(lo+hi)/2);
    added[k]++;
  }
}

export function grid(q:Request){
  const radians=(q.gridAngleDeg??0)*Math.PI/180,cs=Math.cos(radians),sn=Math.sin(radians);
  const rotate=([x,y]:Point):Point=>[x*cs+y*sn,y*cs-x*sn];
  const host=([x,y]:Point):Point=>[x*cs-y*sn,y*cs+x*sn];
  const loops=(data:number[][])=>{
    const s=shape(data);
    return radians?shape(s.loops.map(r=>r.flatMap(rotate))):s;
  };
  const shell=loops(q.envelopeFt);
  const areas:Band[]=q.areas.flatMap(a=>{
    const kind=classify(a);
    return kind==="room"?[]:[{id:a.id,kind,s:loops(a.ringsFt)}];
  });
  if(new Set(q.areas.map(a=>a.id)).size!==q.areas.length)throw Error("Provide distinct area identities.");
  if(new Set([q.valve.id,...q.destinations.map(d=>d.id)]).size!==q.destinations.length+1)
    throw Error("Use one unique key per valve or service point.");
  const pad=(q.rack?.widthIn??0)/24+eps*4;
  const gap=(q.jointScreenIn??12)/12;
  const root=rotate(q.valve.pointFt),lead=q.valve.leadToFt?rotate(q.valve.leadToFt):root;
  const points=q.destinations.map(d=>rotate(d.pointFt));
  const fallback=q.destinations.map(d=>d.approach?rotate(d.approach.pointFt):undefined);
  const [x,y,r,t]=shell.bounds;
  if(Math.max(r-x,t-y)>1500)throw Error("Use a smaller floor or wing.");
  const inBox=(p:Point)=>p[0]>x&&p[1]>y&&p[0]<r&&p[1]<t;
  if(!inBox(root)||!inBox(lead))throw Error("Confirm the outlet and any starter inside the routing footprint.");
  const inside=[...points,...fallback.flatMap(p=>p?[p]:[])].filter(inBox);
  const positions=(k:number)=>{
    const axis=[root[k],lead[k],...inside.map(p=>p[k])];
    const [a,b]=[shell.bounds[k],shell.bounds[k+2]];
    // Stable intermediate stations allow a turn even with few destinations.
    const step=Math.max(2,Math.ceil((b-a)/60));
    for(let v=a+step/2;v<b;v+=step)axis.push(v);
    for(const {s,kind}of areas)if(kind==="passage"||kind==="exclude"||kind==="uncertain"){
      const lo=s.bounds[k],hi=s.bounds[k+2];
      if(kind==="passage")axis.push((lo+hi)/2);
      else axis.push(lo-pad-.25,hi+pad+.25);
    }
    axis.sort(sort);
    const distinct:number[]=[];
    for(const n of axis)if(!distinct.length||n-distinct.at(-1)!>eps)distinct.push(n);
    return distinct;
  };
  const xs=positions(0),ys=positions(1);
  addGapStations(shell,areas,xs,ys,pad);
  const w=xs.length,size=w*ys.length;
  if(size>110000)throw Error("Subdivide the area before planning more than 110000 grid points.");
  const at=(p:Point)=>{
    const a=xs.findIndex(v=>Math.abs(p[0]-v)<=eps),b=ys.findIndex(v=>Math.abs(p[1]-v)<=eps);
    return a<0||b<0?-1:b*w+a;
  };
  const start=at(root),first=at(lead),sites=points.map(p=>inBox(p)?at(p):-1);
  if(start<0||first<0)throw Error("Review coincident valve points.");
  const point=(i:number):Point=>[xs[i%w],ys[Math.floor(i/w)]];
  const links:Link[][]=Array.from({length:size},()=>[]);
  for(const k of [0,1]){
    const u=k?ys:xs,v=k?xs:ys;
    for(let i=0;i<v.length;i++){
      const calculate=row(shell,areas,k,v[i],pad);
      for(let j=1;j<u.length;j++){
        const a=k?(j-1)*w+i:i*w+j-1,b=a+(k?w:1);
        const s=calculate(a,b,u[j-1],u[j]);
        if(s){links[a].push(s);links[b].push(s);}
      }
    }
  }
  const solo=q.valve.starter;
  if(solo&&(!q.rack||!q.valve.leadToFt||first===start||solo.widthIn>=q.rack.widthIn))
    throw Error("Identify one distinct straight valve leg with a stated width below the shared routing width.");
  if(!solo&&!links[start].length)throw Error("Valve outlet lies inside or too close to an exclusion. Supply a verified egress point.");
  const prefix:number[]=[start];
  if(first!==start){
    const delta=first-start;
    if(start%w!==first%w&&Math.floor(start/w)!==Math.floor(first/w))
      throw Error("The source lead must follow a planning axis.");
    const k=first%w===start%w?1:0;
    const step=Math.sign(delta)*(k?w:1);
    const soloLeg=solo?row(shell,areas,k,point(start)[1-k],solo.widthIn/24+eps*4):null;
    if(solo&&(!links[first].length||!links[first].some(link=>(link.a===first?link.b:link.a)!==first-step)))
      throw Error("The valve lead must end where the full rack can depart without doubling back.");
    for(let i=start;i!==first;i+=step){
      if(soloLeg){
        const a=Math.min(i,i+step),b=Math.max(i,i+step);
        const run=soloLeg(a,b,point(a)[k],point(b)[k]);
        if(!run)throw Error("The single-service starter conflicts with its own envelope.");
        // The routing tree reserves these points exclusively for the source.
        // Do not widen the set of ordinary downstream paths.
        const existing=links[i].find(l=>l.a===i+step||l.b===i+step);
        // Both endpoints share this edge. Preserve its topology but use the
        // actual starter sweep for partition review, including reverse leads.
        if(existing)existing.barriers=run.barriers;
        else{
          links[i].push(run);links[i+step].push(run);
        }
      }else if(!links[i].some(l=>l.a===i+step||l.b===i+step))throw Error("The source lead conflicts with the routing envelope.");
      prefix.push(i+step);
    }
  }
  const shifted=new Map<string,number>();
  // A measured room-side bowl may be reachable even when the wall marker
  // is behind a structural cover. Report that offset as a remaining detail.
  fallback.forEach((p,i)=>{
    const s=sites[i],leaf=q.destinations[i];
    if(!p||!inBox(p)||s>=0&&links[s].length)return;
    const delta=12*Math.hypot(p[0]-points[i][0],p[1]-points[i][1]);
    const atFace=at(p);
    if(delta>leaf.approach!.maxOffsetIn||atFace<0||!links[atFace].length)return;
    shifted.set(leaf.id,delta);
    sites[i]=atFace;
  });
  return {request:q,links,sites,start,first,prefix,solo,point,host,root,size,shifted,gap,
    passages:areas.filter(a=>a.kind==="passage").length,
    exclusions:areas.filter(a=>prohibited(a.kind)).length};
}
export type Grid=ReturnType<typeof grid>;
