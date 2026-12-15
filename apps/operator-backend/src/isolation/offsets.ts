import type { DropEnd, MeasuredPipe } from "../design/drop_input.js";

export const address=(owner:number,port:number)=>owner+"/"+port;
export const measured=(e:DropEnd):e is MeasuredPipe=>e[7]!==null;
export const sub=(a:number[],b:number[])=>a.map((x,i)=>x-b[i]);
const dot=(a:number[],b:number[])=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const normalize=(a:number[])=>a.map(x=>x/(Math.hypot(...a)||1));
const same=(a:MeasuredPipe,b:MeasuredPipe)=>a[3]===b[3]&&a[4]===b[4]&&a[7][0]===b[7][0]&&
  !!a[7][1]&&a[7][1]===b[7][1]&&Math.abs(a[7][4]-b[7][4])<1e-5;
const key=(a:DropEnd)=>address(a[1],a[2]);

// An unmodeled bend between two pipe ends may leave a short chord roughly
// bisecting their directed axes. Reject straight lines, opposing ends, gaps
// out of plane, ambiguous alternatives and dissimilar services. This is a
// diagnostic for visual inspection only. It creates no edge in the graph.
function chord(a:MeasuredPipe,b:MeasuredPipe,limitIn:number){
  if(a[1]===b[1]||!same(a,b))return;
  const incoming=normalize(sub(a[5],a[7][2]));
  const outgoing=normalize(sub(b[7][2],b[5]));
  const gap=sub(b[5],a[5]),distanceIn=Math.hypot(...gap)*12;
  if(distanceIn<.0001||distanceIn>limitIn||Math.abs(dot(incoming,outgoing))>.9999)return;
  const average=normalize(incoming.map((v,i)=>v+outgoing[i]));
  if(dot(average,normalize(gap))<Math.cos(Math.PI/180))return;
  return distanceIn;
}

export function inspectOffsets(all:Map<string,DropEnd>,limitIn:number){
  const pipes=[...all.values()].filter(measured);
  function opposite(p:MeasuredPipe){
    const [, , , , ,stop,last,port,path]=p[7];
    if(stop!=="open")return;
    const q=all.get(address(last,port));
    if(!q||!measured(q)||key(q)===key(p)||!same(p,q))return;
    const meta=q[7],back=meta[8];
    if(meta[5]!=="open"||meta[6]!==p[1]||meta[7]!==p[2]||
      path.length!==back.length||path.some((v,i)=>back[back.length-1-i]!==v))return;
    if(p[1]===q[1]&&(path.length!==1||Math.hypot(...sub(p[5],meta[2]))>.0001||
      Math.hypot(...sub(q[5],p[7][2]))>.0001))return;
    return q;
  }
  const loose=pipes.filter(q=>q[1]===q[7][6] && opposite(q));
  return (p:MeasuredPipe)=>{
    const tail=opposite(p);
    if(!tail||p[1]===tail[1])return;
    const candidates=[];
    for(const piece of loose){
      const near=chord(tail,piece,limitIn);
      if(near===undefined)continue;
      const far=opposite(piece)!;
      for(const other of pipes){
        if(other[7][5]!=="fork"||other[7][8].length<2||other[7][8].some(id=>p[7][8].includes(id)))continue;
        const next=chord(far,other,limitIn);
        if(next===undefined)continue;
        candidates.push({end:key(tail),fragment:piece[1],other:key(other),gapsIn:[near,next]});
        if(candidates.length>1)return;
      }
    }
    return candidates[0];
  };
}
