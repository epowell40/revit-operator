import type {DraftingVectorSource, PaperPoint} from "../pdf/drafting_vector_source.js";

// Evidence in paper points, in the original page orientation. A common
// arrangement has a tall spine with two equal returns and a centered tap.
// The tap leads to the height. The two returns face the electrical group.
type Evidence = Pick<DraftingVectorSource,"region"|"pageWidthPoints"|"pageHeightPoints"|"text"|"paths"|"unsupported">;
type Label={id:string;xy:PaperPoint;value:string;size:number};
type Stroke={u:PaperPoint;v:PaperPoint;length:number;id:string};
type Group={note:Label;bounds:PaperPoint[];centers:PaperPoint[];labels:Label[];edges:string[]};
const distance=(p:PaperPoint,q:PaperPoint)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
const center=(p:PaperPoint,q:PaperPoint):PaperPoint=>[(p[0]+q[0])/2,(p[1]+q[1])/2];
const step=(p:PaperPoint,n:PaperPoint,d:number):PaperPoint=>[p[0]+n[0]*d,p[1]+n[1]*d];
const dot=(a:PaperPoint,b:PaperPoint)=>a[0]*b[0]+a[1]*b[1];
const project=(p:PaperPoint,from:PaperPoint,n:PaperPoint)=>dot([p[0]-from[0],p[1]-from[1]],n);
const unit=({u,v,length}:Stroke):PaperPoint=>[(v[0]-u[0])/length,(v[1]-u[1])/length];
const round=(p:PaperPoint)=>p.map(t=>Math.round(t*100)/100);

function arm(strokes:Stroke[],at:PaperPoint,axis:PaperPoint,s:number){
  const links=strokes.filter(q=>q.length>.37*s&&q.length<1.08*s&&Math.abs(dot(unit(q),axis))<.06&&
    Math.min(distance(q.u,at),distance(q.v,at))<.105*s);
  if(links.length!==1)return;
  const q=links[0]!;
  const end=distance(q.u,at)>distance(q.v,at)?q.u:q.v;
  const dir=step([0,0],unit(q),end===q.v?1:-1);
  return {dir,end,id:q.id,length:q.length};
}

function circular(strokes:Stroke[],c:PaperPoint,r:number){
  // An unrelated dimension or data triangle cannot establish an outlet.
  const bins=new Set<number>();
  for(const q of strokes){
    if(q.length>r*.75)continue;
    if([q.u,q.v].some(v=>Math.abs(distance(v,c)-r)>.14*r))continue;
    for(const p of [q.u,q.v,center(q.u,q.v)]){
      const phase=Math.atan2(p[1]-c[1],p[0]-c[0]);
      bins.add(Math.floor(8*(phase/Math.PI+1))%16);
    }
  }
  return bins.size>=14;
}

function circles(lines:Stroke[],spine:Stroke,n:PaperPoint,s:number){
  const mid=center(spine.u,spine.v), axis=unit(spine);
  const bars=lines.filter(b=>b.length>=1.32*s&&b.length<=1.95*s&&
    Math.abs(dot(unit(b),n))>.994).map(b=>{
      const dir=dot(unit(b),n)>0;
      return {tip:dir?b.v:b.u,tail:dir?b.u:b.v,length:b.length};
    }).filter(({tip})=>{
      const side=project(tip,mid,n);
      return side<-1.15*s&&side>-4.6*s&&Math.abs(project(tip,mid,axis))<spine.length/2+.11*s;
    });
  // Only the clean two-bar convention is in scope. Hold a quad,
  // repeated drawing or additional outlet in the same bracket.
  if(bars.length!==4)return;
  const found:PaperPoint[]=[];
  for(const [i,a] of bars.entries())for(const b of bars.slice(i+1)){
    if(Math.abs(a.length-b.length)>.07*s||Math.abs(project(a.tip,b.tip,n))>.07*s)continue;
    const space=distance(a.tip,b.tip);
    if(space<.18*s||space>.36*s||Math.abs(distance(a.tail,b.tail)-space)>.06*s)continue;
    const length=(a.length+b.length)/2;
    const c=step(center(a.tip,b.tip),n,-length*.277);
    if(Math.abs(project(c,mid,axis))>spine.length/2-.24*s||!circular(lines,c,length*.29))continue;
    if(found.every(p=>distance(p,c)>.12*s))found.push(c);
  }
  if(found.length!==2||Math.abs(project(found[0]!,found[1]!,n))>.15*s)return;
  const gap=distance(found[0]!,found[1]!);
  if(gap<1.05*s||gap>2.1*s)return;
  return found.sort((a,b)=>project(a,b,axis));
}

function match(spine:Stroke,note:Label,labels:Label[],lines:Stroke[]){
  const s=note.size, mid=center(spine.u,spine.v);
  if(distance(mid,note.xy)>3.6*s||spine.length<2.5*s||spine.length>9*s)return;
  const axis=unit(spine);
  const leader=arm(lines,mid,axis,s);
  if(!leader)return;
  const n=leader.dir;
  if(Math.abs(project(note.xy,mid,axis))>.55*s||
    project(note.xy,leader.end,n)<.2*s||project(note.xy,leader.end,n)>1.9*s)return;
  const ends=[arm(lines,spine.u,axis,s),arm(lines,spine.v,axis,s)];
  if(ends.some(p=>!p||dot(p.dir,n)>-.99||Math.abs(p.length-leader.length)>.08*s))return;
  const centers=circles(lines,spine,n,s);
  if(!centers)return;
  const tags:Label[]=[];
  for(const c of centers){
    const near=labels.filter(t=>/^[1-9]\d?[A-Z]$/.test(t.value)&&Math.abs(t.size-s)<.09*s&&
      Math.abs(project(t.xy,c,axis))<.55*s&&project(t.xy,c,n)>.76*s&&
      project(t.xy,c,n)<2.1*s&&project(t.xy,mid,n)<0);
    if(near.length!==1)return;
    tags.push(near[0]!);
  }
  if(tags[0]!.id===tags[1]!.id)return;
  return {note,bounds:[spine.u,spine.v,leader.end,...centers,note.xy],centers,labels:tags,
    edges:[spine.id,leader.id,ends[0]!.id,ends[1]!.id]};
}

function labelInfo(plan:Evidence){
  const text:Label[]=[];
  for(const item of plan.text){
    const [a,b,c,d,x,y]=item.baselineTransform;
    if(item.crossesRegion||a<=0||d>=0||Math.abs(b)+Math.abs(c)>.1||item.text.length>30)continue;
    const value=item.text.trim().toUpperCase(),size=item.paperHeightPoints;
    if(size<4||size>24||!/^(?:[1-9]\d?[A-Z]|\+\d{2,3}["″])$/.test(value))continue;
    text.push({id:item.id,value,size,xy:[x+item.paperWidthPoints/2,y-.30*size]});
  }
  return text;
}

function clear(group:Group,plan:Evidence,notes:Label[]){
  const x=group.bounds.map(p=>p[0]),y=group.bounds.map(p=>p[1]),s=group.note.size;
  const l=Math.min(...x)-s,r=Math.max(...x)+s,t=Math.min(...y)-s,b=Math.max(...y)+s;
  const [a,c,d,e]=plan.region;
  if(a>l||c>t||d<r||e<b)return false;
  if(notes.some(note=>note.id!==group.note.id&&note.xy[0]>=l&&note.xy[0]<=r&&note.xy[1]>=t&&note.xy[1]<=b))return false;
  return !plan.unsupported.some(k=>!k.bounds||
    (k.bounds.min[0]<r&&k.bounds.max[0]>l&&k.bounds.min[1]<b&&k.bounds.max[1]>t));
}

export function heightBrackets(plan:Evidence){
  if(plan.text.length>6500||plan.paths.length>125000||plan.unsupported.length>1500)return;
  const labels=labelInfo(plan);
  const notes=labels.filter(q=>q.value.startsWith("+"));
  if(!notes.length||notes.length>100||labels.length<3)return;
  const strokes:Stroke[]=[];
  let scanned=0;
  for(const p of plan.paths){
    if(!p.paint.stroke||p.style.dash.length||p.style.clipIds.length||p.style.strokeRgb.some(c=>c>55))continue;
    for(const ctr of p.contours){
      if(!ctr.intersectsRegion||ctr.crossesRegion)continue;
      for(const cmd of ctr.commands){
        if(++scanned>360000)return;
        if(cmd.kind!=="line"&&cmd.kind!=="close")continue;
        const length=distance(cmd.start,cmd.end);
        if(length<.025||length>216)continue;
        strokes.push({id:ctr.id,u:cmd.start,v:cmd.end,length});
        if(strokes.length>120000)return;
      }
    }
  }
  const groups:Group[]=[];
  let operations=0;
  for(const note of notes){
    const near=strokes.filter(line=>Math.abs(line.u[0]-note.xy[0])<10*note.size&&Math.abs(line.u[1]-note.xy[1])<10*note.size);
    if(near.length>4500)continue;
    const leads=near.filter(q=>q.length>2.5*note.size&&q.length<9*note.size&&distance(center(q.u,q.v),note.xy)<3.6*note.size);
    operations+=near.length*leads.length;
    if(operations>1800000)return;
    const found=leads.flatMap(q=>match(q,note,labels,near)??[]);
    if(found.length!==1||!clear(found[0]!,plan,notes))continue;
    groups.push(found[0]!);
  }
  const trusted=groups.filter(g=>!groups.some(h=>h!==g&&g.labels.some(a=>h.labels.some(b=>a.id===b.id))));
  if(!trusted.length||trusted.length>20)return;
  return {
    groups:trusted.map(g=>({
      plus_inches:Number.parseInt(g.note.value.slice(1),10),text_id:g.note.id,bracket_contours:g.edges,
      paired_marks:g.centers.map((p,i)=>({center_pt:round(p),tag:g.labels[i]!.value,text_id:g.labels[i]!.id}))
    })),
    review:"Two-bar outlet candidates sharing a printed height. Centers are page points from top left. Confirm the bracket and tags in the detail image and reconcile conflicts with equipment elevations before placement. Other symbols nearby may serve data or another system. The observations do not assign a circuit."
  };
}
