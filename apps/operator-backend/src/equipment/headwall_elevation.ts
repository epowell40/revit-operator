import type { DraftingVectorSource, PaperPoint } from "../pdf/drafting_vector_source.js";

// Optional source observation for a particular drawing convention. The reader
// has already authenticated the whole PDF and retained the complete vectors.
// Never infer that a page with no result has zero outlets.
type Label = { x:number; y:number; left:number; value:string };
type Segment = [number,number,number,number];
type Face = "solid" | "dashed";
type Position = { edge:Face; xIn:number; affIn:number; tag:string; usb:boolean };
type Evidence = Pick<DraftingVectorSource,"region"|"pageWidthPoints"|"pageHeightPoints"|"text"|"paths"|"unsupported">;
const tagPattern=/^[1-9][ABN]$/;
const near=(a:number,b:number,tol:number)=>Math.abs(a-b)<tol;
const tally=(tags:string[])=>tags.reduce((m,t)=>m.set(t,(m.get(t)??0)+1),new Map<string,number>());

function calibration(labels:Label[],lines:Segment[]){
  const ticks=labels.filter(l=>/^\d{1,3}"\s*AFF$/.test(l.value));
  if(ticks.length<7||ticks.length>60)return;
  const values=ticks.map(l=>Number.parseInt(l.value,10));
  const low=Math.min(...values),high=Math.max(...values);
  if(new Set(values).size!==ticks.length||high-low<60||high>180)return;
  const first=ticks[values.indexOf(low)]!,last=ticks[values.indexOf(high)]!;
  const step=(first.y-last.y)/(high-low);
  if(!(step>=1&&step<=50))return;
  const floor=first.y+step*low;
  if(ticks.some((l,i)=>!near(l.x,first.x,step*3)||!near(l.y,floor-step*values[i]!,step*.36)))return;
  const bases=lines.filter(([a,b,c,d])=>near(b,d,.01)&&near(b,first.y,step)&&
    first.x>Math.max(a,c)&&first.x-Math.max(a,c)<step*15&&Math.abs(a-c)>65*step);
  if(bases.length!==1)return;
  const [a,b,c]=bases[0]!,cx=(a+c)/2,width=Math.abs(a-c)/step,origin=b+low*step;
  if(width>220)return;
  const local=(x:number,y:number):PaperPoint=>[(x-cx)/step,(origin-y)/step];
  const onFace=([x,y]:PaperPoint)=>Math.abs(x)<=width/2+.25&&y>=low-.25&&y<=high+.25;
  return {local,onFace,values,width,left:Math.min(a,c),right:Math.max(a,c),top:origin-high*step,bottom:b};
}

function doubleCheckLegend(labels:Label[],positions:Position[],lights:string[]){
  const columns=labels.filter(l=>l.value==="SYM");
  if(!columns.length||columns.length>4||!labels.some(l=>/\bNIGHT LIGHT\b/.test(l.value)))return false;
  const count=tally([...positions.map(p=>p.tag),...lights]);
  const found=new Set<string>();
  for(const s of columns){
    const qty=labels.filter(l=>l.value==="REQ"&&l.x<s.x&&near(l.y,s.y,2)).sort((a,b)=>b.x-a.x)[0];
    if(!qty)return false;
    const gap=s.x-qty.x;
    const rows=labels.filter(l=>near(l.x,s.x,.1*gap)&&l.y>s.y&&l.y-s.y<8*gap&&tagPattern.test(l.value));
    if(rows.length>24)return false;
    for(const r of rows){
      const n=labels.filter(l=>near(l.x,qty.x,.1*gap)&&near(l.y,r.y,.12*gap)&&/^\d+$/.test(l.value));
      const desc=labels.filter(l=>l.left>s.x&&l.left-s.x<gap*1.6&&near(l.y,r.y,.32*gap)&&
        /^DUPLEX RECEPTACLE[ ,]/.test(l.value));
      if(found.has(r.value)||n.length!==1||Number(n[0]!.value)!==count.get(r.value)||desc.length!==1)return false;
      const row=desc[0]!.value;
      if(r.value.endsWith("N")?!/\bWHITE\b/.test(row):!(/\bRED\b/.test(row)&&/\bEMER/.test(row)))return false;
      found.add(r.value);
    }
  }
  return found.size===count.size&&found.size>=2&&labels.filter(l=>/^DUPLEX RECEPTACLE[ ,]/.test(l.value)).length===found.size;
}

function outline(lines:Segment[],x:number,y:number):Face|undefined{
  let edge:Face|undefined;
  for(const dx of [-1,1]){
    const runs=lines.filter(([a,b,c,d])=>near(a,x+dx,.15)&&near(a,c,.03)&&near(b,y,2.25)&&
      near(d,y,2.25)&&Math.abs(b-d)>.06).map(([,b,,d])=>[Math.min(b,d),Math.max(b,d)] as const)
      .sort((a,b)=>a[0]-b[0]);
    const solid=runs.length===1&&runs[0]![1]-runs[0]![0]>3.8;
    const dashed=runs.length===3&&runs.every(([a,b],i)=>near(b-a,1,.16)&&
      near(a,y-2+i*1.5,.32));
    if(!solid&&!dashed)return;
    const side=solid?"solid":"dashed";
    if(edge&&side!==edge)return;
    edge=side;
  }
  return edge;
}

function marks(lines:Segment[],labels:Label[],levels:number[]){
  const stems=lines.filter(([a,b,c,d])=>near(a,c,.03)&&near(Math.abs(b-d),4,.25));
  const legends=labels.filter(t=>tagPattern.test(t.value));
  const usb=labels.filter(t=>t.value==="U"),lights=labels.filter(t=>t.value==="NL");
  if(stems.length>200||legends.length>52||!legends.length||usb.length>48||lights.length!==1)return;
  const used=new Set<Label>(),seen=new Set<Label>();
  const points:Position[]=[];
  // The circular symbol is offset above the box center. Require the stem
  // pair, polygonal ring, feed hatch, tag and both plate edges together.
  for(const [a,b,,d] of stems)for(const [c,j,,k] of stems){
    if(!near(c-a,.8,.1)||!near(Math.min(j,k),Math.min(b,d),.1)||!near(Math.max(j,k),Math.max(b,d),.1))continue;
    const u=(a+c)/2,v=(b+d)/2,x=Math.round(u),y=Math.round(v);
    const radial=(i:number,q:number)=>near(Math.hypot(i-u,q-y-.75),1.2,.25);
    const ring=lines.filter(([i,q,h,m])=>radial(i,q)&&radial(h,m));
    if(ring.length<11)continue;
    if(!near(x,u,.32)||!near(v,y,.32)||!levels.includes(y)||points.some(t=>t.xIn===x&&t.affIn===y))return;
    const edge=outline(lines,x,y);
    if(!edge)return;
    const hatch=lines.filter(([i,q,h,m])=>near(m,q,.02)&&near(Math.abs(h-i),.8,.12)&&
      near((i+h)/2,u,.09)&&near(m,y+.75,1.25)).length;
    const distance=(t:Label)=>Math.hypot(t.x-u,t.y-y-.75);
    const [feed,next]=[...legends].sort((i,q)=>distance(i)-distance(q));
    if(!feed||used.has(feed)||distance(feed)>3.2||(next&&distance(next)-distance(feed)<.12))return;
    if(feed.value.endsWith("N")?hatch!==0:hatch<8)return;
    used.add(feed);
    const access=usb.filter(t=>distance(t)<2.83);
    if(access.length>1||access.some(t=>seen.has(t)))return;
    if(access[0])seen.add(access[0]);
    points.push({edge,xIn:x,affIn:y,tag:feed.value,usb:access.length===1});
  }
  const other=legends.filter(l=>!used.has(l));
  if(!points.length||seen.size!==usb.length||other.length!==1||
     Math.hypot(other[0]!.x-lights[0]!.x,other[0]!.y-lights[0]!.y)>3)return;
  return {points:points.sort((a,b)=>a.affIn-b.affIn||a.xIn-b.xIn),nightLightTag:other[0]!.value};
}

/** Calibrated source evidence only. Always inspect the actual elevation and
 * project notes before resolving back-side ownership or a family mismatch. */
export function headwallElevation(plan:Evidence){
  const {region,pageWidthPoints:w,pageHeightPoints:h}=plan;
  if(region[0]!==0||region[1]!==0||region[2]!==w||region[3]!==h||
     plan.text.length>5000||plan.paths.length>60000)return;
  const labels:Label[]=[];
  for(const t of plan.text){
    const [a,b,c,d,x,y]=t.baselineTransform;
    if(a<=0||d>=0||Math.abs(b)+Math.abs(c)>.1||t.text.length>480)continue;
    labels.push({value:t.text.trim().toUpperCase(),left:x,x:x+t.paperWidthPoints/2,y:y-.35*t.paperHeightPoints});
  }
  const titles=new Set(labels.flatMap(l=>l.value.match(/\bHEADWALL\s+(H\d{1,2}[A-Z]?)\b/)?.[1]??[]));
  if(titles.size!==1||!labels.some(l=>/\bFOOTWALL SIDE\b/.test(l.value))||
     !labels.some(l=>/\bNORMAL POWER\b/.test(l.value))||!labels.some(l=>/\bEMER/.test(l.value)))return;
  const lines:Segment[]=[];
  for(const p of plan.paths){
    if(!p.paint.stroke||p.style.dash.length||p.style.clipIds.length||p.style.strokeRgb.some(c=>c>210))continue;
    for(const q of p.contours)for(const cmd of q.commands){
      if(cmd.kind!=="line"&&cmd.kind!=="close")continue;
      if(lines.length>=65000)return;
      lines.push([...cmd.start,...cmd.end]);
    }
  }
  const view=calibration(labels,lines);
  if(!view||plan.unsupported.some(p=>!p.bounds||(p.bounds.min[0]<view.right&&p.bounds.max[0]>view.left&&
     p.bounds.min[1]<view.bottom&&p.bounds.max[1]>view.top)))return;
  const printed:Label[]=[];
  for(const t of labels){
    const pt=view.local(t.x,t.y);
    if(view.onFace(pt))printed.push({...t,x:pt[0],y:pt[1]});
  }
  const seg:Segment[]=[];
  for(const [a,b,c,d] of lines){
    const from=view.local(a,b),to=view.local(c,d);
    if(view.onFace(from)&&view.onFace(to))seg.push([...from,...to]);
  }
  if(seg.length>9000)return;
  const found=marks(seg,printed,view.values);
  if(!found||!doubleCheckLegend(labels,found.points,[found.nightLightTag]))return;
  const front=found.points.filter(q=>q.edge==="solid"),reverse=found.points.filter(q=>q.edge==="dashed");
  if(!front.length||!reverse.length)return;
  return {
    type_mark:[...titles][0],observed_width_in:Math.round(view.width*10)/10,
    fields:["right_from_center_in","AFF_in","printed_tag","USB"],
    solid_plate:front.map(q=>[q.xIn,q.affIn,q.tag,q.usb]),
    dashed_plate:reverse.map(q=>[q.xIn,q.affIn,q.tag,q.usb]),
    night_light_tag:found.nightLightTag,
    note:"Elevation candidates in inches as viewed. Review solid outlines on the patient side. Check dashed outlines against the adjoining footwall and procurement notes. Never add the same service on both sides. Tags and legend quantities do not establish Revit circuit membership or placement authority."
  };
}
