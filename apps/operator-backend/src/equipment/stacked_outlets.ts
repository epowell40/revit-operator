import type {DraftingVectorSource, PaperPoint} from "../pdf/drafting_vector_source.js";

// Read a narrow two-bar convention in the printed plane. A stacked pair
// has two circles in line with their parallel prongs and one +height note.
// Never collapse two depicted devices, infer a feed or place a Revit family.
type Source=Pick<DraftingVectorSource,"paths"|"text"|"region"|"unsupported">;
type P=PaperPoint;
type Segment={start:P;end:P;length:number;id:string};
type SymbolMark={xy:P;tip:P;inward:P;length:number;ids:string[]};
type Label={id:string;xy:P;size:number;inches:number};
const plus=(a:P,n:P,d:number):P=>[a[0]+n[0]*d,a[1]+n[1]*d];
const middle=(a:P,b:P):P=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
const sub=(a:P,b:P):P=>[a[0]-b[0],a[1]-b[1]];
const dot=(a:P,b:P)=>a[0]*b[0]+a[1]*b[1];
const distance=(a:P,b:P)=>Math.hypot(...sub(a,b));
const unit=(a:P,b:P):P=>[ (b[0]-a[0])/distance(a,b),(b[1]-a[1])/distance(a,b) ];
const round=(q:P):P=>[Number(q[0].toFixed(3)),Number(q[1].toFixed(3))];

function notes(plan:Source){
  const all:Label[]=[];
  for(const t of plan.text){
    const m=/^\+([1-9]\d{1,2})["″]$/.exec(t.text.trim());
    if(!m||t.crossesRegion)continue;
    const [a,b,c,d,x,y]=t.baselineTransform,h=t.paperHeightPoints;
    if(a<=0||d>=0||Math.abs(b)+Math.abs(c)>.1||h<4||h>22||Number(m[1])>144)continue;
    all.push({id:t.id,xy:[x+t.paperWidthPoints/2,y-h*.30],size:h,inches:Number(m[1])});
  }
  return all;
}

function printedRing(at:P,r:number,lines:Segment[]){
  const vertices:P[]=[],quadrants=new Set<number>();
  for(const s of lines){
    if(s.length>.75*r||s.length<.01*r||
      Math.abs(distance(s.start,at)-r)>.135*r||Math.abs(distance(s.end,at)-r)>.135*r)continue;
    vertices.push(s.start,s.end);
    for(const p of [s.start,s.end,middle(s.start,s.end)]){
      const [x,y]=sub(p,at);
      quadrants.add(Math.floor(8+8*Math.atan2(y,x)/Math.PI)%16);
    }
  }
  if(quadrants.size<15||vertices.length<24)return;
  const xs=vertices.map(p=>p[0]),ys=vertices.map(p=>p[1]);
  const min:P=[Math.min(...xs),Math.min(...ys)],max:P=[Math.max(...xs),Math.max(...ys)];
  if(sub(max,min).some(v=>Math.abs(v-2*r)>.15*r))return;
  const c=middle(min,max);
  if(distance(at,c)>.11*r)return;
  return c;
}

function marks(lines:Segment[],size:number){
  const bars=lines.filter(b=>b.length>=1.3*size&&b.length<=1.96*size);
  const found:SymbolMark[]=[];
  if(bars.length>96||bars.length*lines.length>175000)return found;
  for(const [i,s] of bars.entries()){
    const axis=unit(s.start,s.end);
    const aligned=bars.filter(t=>{
      if(Math.abs(t.length-s.length)>.035*size||Math.abs(dot(unit(t.start,t.end),axis))<.998)return false;
      const sep=sub(middle(s.start,s.end),middle(t.start,t.end));
      return Math.abs(dot(axis,sep))<.04*size&&Math.hypot(...sep)<.50*size;
    });
    // Hold duplicate traces and three-pronged quads.
    if(aligned.length!==2)continue;
    const t=aligned.find(x=>x!==s);
    if(!t||bars.indexOf(t)<i)continue;
    const same=dot(axis,unit(t.start,t.end))>0;
    const u=same?t.start:t.end,v=same?t.end:t.start;
    const separation=distance(s.start,u);
    if(separation<.185*size||separation>.36*size||Math.abs(separation-distance(s.end,v))>.055*size)continue;
    const a=middle(s.start,u),b=middle(s.end,v),length=distance(a,b);
    const ends=[{tip:a,inward:unit(a,b)},{tip:b,inward:unit(b,a)}].flatMap(({tip,inward})=>{
      const xy=printedRing(plus(tip,inward,.723*length),length*.289,lines);
      return xy?[{xy,inward,tip,length,ids:[s.id,t.id]}]:[];
    });
    if(ends.length===1)found.push(ends[0]!);
  }
  return found;
}

function together(q:SymbolMark,r:SymbolMark){
  const v=sub(r.xy,q.xy),scale=(q.length+r.length)*.5;
  const along=dot(v,q.inward);
  return dot(q.inward,r.inward)>.998&&Math.abs(q.length-r.length)<.035*scale&&
    along>.84*scale&&along<1.14*scale&&Math.abs(v[0]*q.inward[1]-v[1]*q.inward[0])<.05*scale;
}
function locate(list:SymbolMark[],label:Label,plan:Source){
  const groups:{back:SymbolMark;front:SymbolMark}[]=[];
  const size=label.size;
  for(const back of list)for(const front of list){
    if(!together(back,front))continue;
    const far=distance(front.xy,label.xy),near=distance(back.xy,label.xy);
    // Labels can lie between the centers on a rotated run. In that case
    // keep evidence for the pair without assigning a tag to either member.
    if(Math.min(far,near)<.79*size||Math.min(far,near)>2.12*size)continue;
    if(list.some(p=>p!==back&&p!==front&&
        (together(p,back)||together(front,p)||distance(p.xy,label.xy)<Math.min(far,near)+.45*size)))continue;
    groups.push({back,front});
  }
  if(groups.length!==1)return;
  const {back,front}=groups[0]!;
  const [l,t,r,b]=plan.region;
  const points=[back.xy,back.tip,front.xy,label.xy],d=.58*size;
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const x1=Math.min(...xs)-d,x2=Math.max(...xs)+d,y1=Math.min(...ys)-d,y2=Math.max(...ys)+d;
  if(x1<l||y1<t||x2>r||y2>b||plan.unsupported.some(e=>!e.bounds||
    (e.bounds.min[0]<=x2&&e.bounds.max[0]>=x1&&e.bounds.min[1]<=y2&&e.bounds.max[1]>=y1)))return;
  const gap=distance(back.xy,label.xy)-distance(front.xy,label.xy);
  const member=Math.abs(gap)<.35*size?null:gap>0?"outer":"wall_side";
  return {wall_side_center_pt:round(back.xy),outer_center_pt:round(front.xy),tip_pt:round(back.tip),
    plus_inches:label.inches,nearer_member:member,text_id:label.id,prong_contours:[...back.ids,...front.ids]};
}
export function stackedOutletHeights(plan:Source){
  if(plan.text.length>6500||plan.paths.length>125000||plan.unsupported.length>1500)return;
  const tags=notes(plan);
  if(!tags.length||tags.length>80)return;
  const segments:Segment[]=[];
  let count=0;
  for(const path of plan.paths){
    if(!path.paint.stroke||path.style.dash.length||path.style.clipIds.length||path.style.strokeRgb.some(c=>c>55))continue;
    for(const contour of path.contours){
      if(!contour.intersectsRegion||contour.crossesRegion)continue;
      for(const cmd of contour.commands){
        if(++count>200000)return;
        if(cmd.kind!=="line"&&cmd.kind!=="close")continue;
        const length=distance(cmd.start,cmd.end);
        if(length>.015&&length<45)segments.push({start:cmd.start,end:cmd.end,length,id:contour.id});
        if(segments.length>100000)return;
      }
    }
  }
  const found:NonNullable<ReturnType<typeof locate>>[]=[];
  let inspected=0;
  for(const note of tags){
    const nearby=segments.filter(s=>Math.abs(s.start[0]-note.xy[0])<6*note.size&&Math.abs(s.start[1]-note.xy[1])<6*note.size);
    inspected+=nearby.length;
    if(inspected>100000)return;
    if(nearby.length>2800)continue;
    const result=locate(marks(nearby,note.size),note,plan);
    if(result)found.push(result);
  }
  const pairs=found.filter(p=>!found.some(q=>q!==p&&distance(q.tip_pt,p.tip_pt)<.6));
  if(!pairs.length||pairs.length>32)return;
  return {pairs,review:"Two aligned two-bar symbols and one adjacent printed height per pair. Keep both devices. Coordinates are page points from top left. Check the room side, wall contact, legend and detail pixels. The height applies at most once per pair. A null nearer_member leaves the individual assignment open. No circuit or model elevation established."};
}
