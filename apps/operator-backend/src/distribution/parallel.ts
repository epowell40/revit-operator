import type { Request } from "./schema.js";
import type { Point } from "../thermal/geometry.js";

type Leg={id:number,from:number,a:Point,b:Point,points:number,starter?:{widthIn:number}};
type Detail={ids:number[],points:number[],paired:boolean,spacingIn:number,combinedHalfWidthsIn:number,overlapFt:number,interiorFt:number};

// Compare the interior of nonincident parallel planning bands. Exclude
// square end caps and treat short end zones separately from sustained overlap.
// These are coordination prompts, not 3D access or fitting clearance checks.
export function parallelStudy(q:Request,runs:Leg[],ends:{end:number}[],limit=100000){
  const rows:Detail[]=[];
  const all={midrun:0,pairedTerminal:0,otherSustained:0,endZone:0,capOnly:0,touch:0,checked:0};
  const result=(status:"screened"|"centerlines_only"|"incomplete")=>({rows,summary:{...all,status}});
  if(!q.rack?.widthIn)return result('centerlines_only');
  const eps=4e-6,theta=(q.gridAngleDeg??0)*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta);
  const toLocal=([x,y]:Point):Point=>[x*c+y*s,y*c-x*s];
  const byId=new Map(runs.map(r=>[r.id,r]));
  const parents=new Set(runs.map(r=>r.from));
  const terminals=new Set(ends.map(d=>d.end));
  const lines=[];
  for(const r of runs){
    const a=toLocal(r.a),b=toLocal(r.b),k=Math.abs(b[0]-a[0])>Math.abs(b[1]-a[1])?0:1;
    const h=(r.starter?.widthIn??q.rack.widthIn)/24;
    if(!Number.isFinite(h)||h<=0||Math.abs(b[1-k]-a[1-k])>eps||Math.abs(a[k]-b[k])<eps)return result('incomplete');
    lines.push({r,k,h,lo:Math.min(a[k],b[k]),hi:Math.max(a[k],b[k]),ord:(a[1-k]+b[1-k])/2,
      dir:Math.sign(b[k]-a[k]),terminal:r.points===1&&terminals.has(r.id)&&!parents.has(r.id)});
  }
  lines.sort((a,b)=>a.k-b.k||a.ord-b.ord||a.lo-b.lo||a.r.id-b.r.id);
  const largest=lines.reduce((m,l)=>Math.max(l.h,m),0);
  for(let i=0;i<lines.length;i++){
    const a=lines[i];
    for(let j=i+1;j<lines.length;j++){
      const b=lines[j],distance=b.ord-a.ord;
      if(b.k!==a.k||distance>a.h+largest+eps)break;
      if(all.checked>=limit)return result('incomplete');
      all.checked++;
      if(a.r.id===b.r.from||b.r.id===a.r.from||a.r.from===b.r.from)continue;
      const width=a.h+b.h;
      if(distance>width+eps)continue;
      const span=Math.min(a.hi,b.hi)-Math.max(a.lo,b.lo);
      if(span+width<=eps)continue;
      if(Math.abs(width-distance)<=eps){all.touch++;continue;}
      if(span<=eps){all.capOnly++;continue;}
      const core=Math.min(a.hi-a.h,b.hi-b.h)-Math.max(a.lo+a.h,b.lo+b.h);
      if(core<=eps){all.endZone++;continue;}
      all.midrun++;
      // A short crossbar physically joins the adjacent takeoffs in the planned
      // tree. Do not assume shared service or that a narrower branch fits.
      const adjacent=byId.get(a.r.from)?.from===b.r.from||byId.get(b.r.from)?.from===a.r.from;
      const paired=distance>eps&&a.dir===b.dir&&a.terminal&&b.terminal&&adjacent&&!a.r.starter&&!b.r.starter;
      if(paired)all.pairedTerminal++;else all.otherSustained++;
      if(rows.length>=2000)return result('incomplete');
      rows.push({
        ids:[a.r.id,b.r.id],points:[a.r.points,b.r.points],paired,
        spacingIn:+(12*distance).toFixed(3),combinedHalfWidthsIn:+(12*width).toFixed(3),
        overlapFt:+span.toFixed(4),interiorFt:+core.toFixed(4)
      });
    }
  }
  return result('screened');
}
