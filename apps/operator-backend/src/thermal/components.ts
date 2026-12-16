import {at, boxNear, dist, line, rounded, shape, type Edge, type Point, type Box} from "./geometry.js";
import {compare, page, requireUnique} from "./output.js";
import type {SensorInput, SplitInput, TagInput} from "./schema.js";

function longitudinal(p:Point,e:Edge) {
  return (p[0]-e.a[0])*e.x+(p[1]-e.a[1])*e.y;
}
function inward(p:Point,e:Edge) {
  return (p[1]-e.a[1])*e.x-(p[0]-e.a[0])*e.y;
}
function span(wall:Edge,e:Edge) {
  if(Math.abs(inward(wall.a,e))>.02 || Math.abs(inward(wall.b,e))>.02)return;
  const a=longitudinal(wall.a,e),b=longitudinal(wall.b,e);
  const start=Math.max(0,Math.min(a,b)),end=Math.min(e.length,Math.max(a,b));
  if(end>start)return {start,end};
}

// Clip segment f to the rectangular approach in e's coordinate frame. An edge
// crossing the approach or a complete hole inside it makes the spot unusable.
function intrudes(f:Edge,e:Edge,lo:number,hi:number,depth:number){
  let u=0,v=1;
  for(const [a,b,c,d] of [
    [longitudinal(f.a,e),longitudinal(f.b,e),lo,hi],
    [inward(f.a,e),inward(f.b,e),1e-6,depth]
  ]){
    if(Math.max(a,b)<c||Math.min(a,b)>d)return false;
    if(Math.abs(a-b)<1e-9)continue;
    u=Math.max(u,((a<b?c:d)-a)/(b-a));
    v=Math.min(v,((a<b?d:c)-a)/(b-a));
    if(u>v)return false;
  }
  return true;
}
function obstruction(e:Edge,lo:number,hi:number,depth:number,box:Box) {
  // Separating axes are the two room-face axes plus the global box axes.
  const ends=[at(e,lo),at(e,hi),at(e,lo,depth),at(e,hi,depth)];
  const x=ends.map(a=>a[0]),y=ends.map(a=>a[1]);
  if(!boxNear([Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)],box,0))return false;
  const [a,b,c,d]=box;
  const corners:Point[]=[[a,b],[c,b],[a,d],[c,d]];
  const normal=corners.map(p=>inward(p,e)),along=corners.map(p=>longitudinal(p,e));
  return Math.max(...normal)>=0 && Math.min(...normal)<=depth &&
    Math.max(...along)>=lo && Math.min(...along)<=hi;
}

/** Furthest counter edge in the approach strip, in feet perpendicular to
 * the wall. Clip to the actual span first, including when the face is oblique.
 */
function counterFront(b:Box,e:Edge,lo:number,hi:number){
  const [x,y,X,Y]=b;
  const ring:Point[]=[[x,y],[X,y],[X,Y],[x,Y]];
  let front=-Infinity;
  for(let i=0;i<ring.length;i++){
    const a=ring[i],c=ring[(i+1)%ring.length];
    const s=longitudinal(a,e),t=longitudinal(c,e);
    if(s>=lo&&s<=hi)front=Math.max(front,inward(a,e));
    if(Math.abs(t-s)<1e-9)continue;
    for(const r of [lo,hi]){
      const f=(r-s)/(t-s);
      if(f>0&&f<1)front=Math.max(front,inward(a,e)*(1-f)+inward(c,e)*f);
    }
  }
  return front;
}
type OverCounter = {topFt:number, reachFt:number};
export function sensor(x:SensorInput) {
  const s=shape(x.loops);
  const halfWidth=(x.widthFt??2)/2,depth=x.depthFt??2.5;
  const margin=Math.max(halfWidth,x.setbackFt??.75),buffer=x.bufferFt??.25;
  const blocked=x.blocked.map(([a,b,c,d]):Box=>{
    if(a>c||b>d)throw Error("Blocked boxes require minimum XY before maximum XY");
    return [a-buffer,b-buffer,c+buffer,d+buffer];
  });
  const counters=x.counters??[];
  if(counters.some(({box:[a,b,c,d]})=>a>=c||b>=d))throw Error("Check counter plan bounds");
  const options:{site:{e:Edge,start:number,end:number,t:number},score:number,wall:string,xy:Point,inward:Point,nearEntryFt:number|null,overCounter?:OverCounter}[]=[];
  let matched=0;
  for(const wall of x.walls){
    const face=line(wall.span);
    for(const e of s.outer) {
      const interval=span(face,e);
      if(!interval)continue;
      const {start,end}=interval;
      matched++;
      const lo=start+margin,hi=end-margin;
      if(hi<lo)continue;
      const steps=Math.min(96,Math.max(1,Math.ceil((hi-lo)/.4)));
      const samples=Array.from({length:steps+1},(_,i)=>lo+i*(hi-lo)/steps);
      samples.push((lo+hi)/2);
      for(const p of x.entries){
        const t=longitudinal(p,e);
        for(const delta of [-3,3])samples.push(Math.min(hi,Math.max(lo,t+delta)));
      }
      for(const t of new Set(samples)){
        const p=at(e,t);
        const distance=x.entries.length?Math.min(...x.entries.map(q=>dist(q,p))):null;
        if(distance!==null && distance<halfWidth+buffer)continue;
        const left=t-halfWidth,right=t+halfWidth;
        if(s.edges.some(f=>f!==e && intrudes(f,e,left,right,depth)))continue;
        if(blocked.some(b=>obstruction(e,left,right,depth,b)))continue;
        let overCounter:OverCounter|undefined;
        const hits=counters.filter(b=>obstruction(e,left-buffer,right+buffer,depth+buffer,b.box));
        if(hits.length){
          const basis=x.counterStudy;
          if(!basis || !hits.some(b=>counterFront(b.box,e,t-.05,t+.05)>0))continue;
          const reach=Math.max(...hits.map(b=>counterFront(b.box,e,left,right)));
          const top=Math.max(...hits.map(b=>b.topFt));
          if(!(reach>0 && reach<=basis.reachFt) || top+basis.topGapFt>basis.sensorBottomFt)continue;
          if(s.edges.some(f=>f!==e && intrudes(f,e,left,right,reach+depth)))continue;
          if(blocked.some(b=>obstruction(e,left,right,reach+depth,b)))continue;
          if(counters.some(b=>!hits.includes(b) &&
             obstruction(e,left-buffer,right+buffer,reach+depth+buffer,b.box)))continue;
          overCounter={topFt:top,reachFt:Math.ceil(reach*1000)/1000};
        }
        const score=(distance??dist(s.center,p))-.12*Math.min(t-start,end-t,4);
        options.push({site:{e,start,end,t},score,wall:wall.id,xy:rounded(p),inward:rounded([-e.y,e.x]),...(overCounter?{overCounter}:{}),
          nearEntryFt:distance===null?null:Math.round(distance*10)/10});
      }
    }
  }
  if(!options.length)return {room:x.room,status:"hold",reason:matched?
    "No clear approach on the supplied faces":"No matching interior room face"};
  options.sort((a,b)=>Number(!!a.overCounter)-Number(!!b.overCounter) || a.score-b.score || compare(a.wall,b.wall) || a.xy[0]-b.xy[0] || a.xy[1]-b.xy[1]);
  const {score,site,...best}=options[0];
  if(best.overCounter)return {room:x.room,status:"counter-review",...best,
    verify:"Conditional only. Confirm actual reach, host, heat, countertop equipment, elevation and accessibility."};

  // Keep the selected segment, its provenance and all required clearances.
  // For a standing approach prefer spare inches over hugging a blocker or
  // wall end. These are soft ties only. Never move an over-counter or narrow
  // plate study, switch walls or require spare space to propose a location.
  const {e,start,end,t:original}=site;
  function fits(t:number,extra:number){
    if(Math.min(t-start,end-t)<margin+extra-1e-9)return false;
    const p=at(e,t);
    if(x.entries.some(q=>dist(q,p)<halfWidth+buffer+extra))return false;
    const a=t-halfWidth-extra,b=t+halfWidth+extra,d=depth+extra;
    return !s.edges.some(f=>f!==e && intrudes(f,e,a,b,d)) &&
      !blocked.some(o=>obstruction(e,a,b,d,o)) &&
      !counters.some(o=>obstruction(e,a-buffer,b+buffer,d+buffer,o.box));
  }
  // Preserve an unobstructed centerline back into the room when available.
  const lead=(t:number)=>!s.edges.some(f=>f!==e && intrudes(f,e,t,t,depth+1)) &&
    !blocked.some(o=>obstruction(e,t,t,depth+1,o)) &&
    !counters.some(o=>obstruction(e,t-buffer,t+buffer,depth+1+buffer,o.box));
  let approachNote="";
  if(halfWidth>=1 && depth>=2.5){
    const keepLead=lead(original);
    // Try the smallest shift first at each reserve, at most six inches.
    // Evaluate the rounded station too. If the only nominal fit lies right
    // on a limit, preserve its actual coordinate instead of rounding across it.
    let selected=original;
    search: for(const spare of [3,2,1]){
      for(let i=0;i<=6;i++)for(const delta of i?[i,-i]:[0]){
        const t=original+delta/12;
        const p=rounded(at(e,t));
        const station=longitudinal(p,e);
        if(dist(p,best.xy)>.5+1e-8 || !fits(t,spare/12) ||
          !fits(station,spare/12) || keepLead&&!lead(station))continue;
        selected=t;
        break search;
      }
    }
    const point=at(e,selected);
    const output=rounded(point);
    const station=longitudinal(output,e);
    best.xy=fits(station,0)&&(!keepLead||lead(station))?output:point;
    if(!lead(longitudinal(best.xy,e)))approachNote=". Check side access. The centerline is constrained within a foot beyond the tested depth.";
    if(x.entries.length)best.nearEntryFt=Math.round(10*Math.min(...x.entries.map(q=>dist(q,point))))/10;
  }
  return {
    room:x.room,status:x.verified?"screened":"provisional",...best,
    verify:(x.verified?"Confirm elevation, host and access in model":"Verify swings, glazing, obstructions, heat, elevation and host")+approachNote
  };
}

// A blocked location is not a dead end. Distinguish physical clearance
// from a promising wall section. Never turn an unresolved approach into
// a verified point by shrinking the tested footprint.
export type LocalBlock={id:string,kind:string,label:string,box:Box,bottom:number,top:number};

export function wallInspection(x:SensorInput,height:number,bodies:LocalBlock[],floorFt:number){
  const full=sensor(x);
  if(full.status!=="hold" || !x.walls.length)return;
  const half=(x.widthFt??2)/2,depth=x.depthFt??2.5,margin=x.bufferFt??.25;
  const fixed=(b:LocalBlock)=>b.kind==="heat"||b.kind==="door"||b.kind==="window";
  const relevant=bodies.filter(b=>fixed(b)||b.top>=height-.375&&b.bottom<=height+.375);
  for(const check of ["plate","section"] as const){
    const trial=sensor({...x,widthFt:.75,depthFt:.5,setbackFt:1,
      blocked:relevant.filter(b=>check==="plate"||fixed(b)).map(b=>b.box)});
    if(!("xy" in trial)||!trial.xy||!trial.inward)continue;
    const [a,b]=trial.xy,[n,m]=trial.inward;
    const e=line([a,b,a+m,b-n]);
    const hits=bodies.filter(q=>{
      const [l,t,r,u]=q.box, pad=margin+.002;
      return obstruction(e,-half,half,depth,[l-pad,t-pad,r+pad,u+pad]);
    });
    return {wall:trial.wall,originFt:[...trial.xy,floorFt],inward:trial.inward,nearEntryFt:trial.nearEntryFt,
      study:check==="plate"?"Wall band only. Approach unresolved.":"Inspect section only. Plate and approach unresolved.",
      intersections:hits.length,check:hits.map(q=>({id:q.id,kind:q.kind,type:q.label,
        affIn:[Math.floor(12*q.bottom),Math.ceil(12*q.top)]})),
      next:"Hold. Check the section, full plate, actual cabinet shape, heat, opening and access at this wall before proposing a location."};
  }
}

/** Read-only preview of labels for persistent identity links. Never infer
 * equipment from stale text or reassign an orphan to a nearby terminal.
 */
export function tags(x:TagInput) {
  requireUnique(x.terminals.map(t=>t.id),"terminal ID");
  requireUnique(x.sensors.map(t=>t.id),"sensor ID");
  const terminals=new Map(x.terminals.map(t=>[t.id,t.labelValue===undefined?t.mark:t.labelValue]));
  const duplicate=new Set<string>(),seen=new Set<string>();
  for(const value of terminals.values()){
    if(!value)continue;
    const mark=value.toUpperCase();
    if(seen.has(mark))duplicate.add(mark);
    seen.add(mark);
  }
  const rows=x.sensors.map(s=>{
    const links=s.reassign??s.links;
    if(!links.length)return {id:s.id,status:"hold",reason:"unlinked"};
    if(new Set(links).size!==links.length)return {id:s.id,status:"hold",reason:"duplicate link"};
    const missing=links.filter(id=>!terminals.has(id));
    if(missing.length)return {id:s.id,status:"hold",reason:"missing terminal",missing};
    if(links.some(id=>!terminals.get(id)))return {id:s.id,status:"hold",reason:"unverified label value"};
    const marks=links.map(id=>terminals.get(id)!);
    if(marks.some(m=>duplicate.has(m.toUpperCase())))return {id:s.id,status:"hold",reason:"ambiguous mark"};
    const text=marks.join(" / ");
    if(text.length>160)return {id:s.id,status:"hold",reason:"label too long"};
    const changed=links.length!==s.links.length||links.some((v,i)=>v!==s.links[i]);
    return {id:s.id,status:changed?"reassign":s.text===text?"current":"rename",text,links};
  });
  return page({sensors:rows.length,held:rows.filter(r=>r.status==="hold").length,duplicateMarks:duplicate.size,
    verify:"Preview only. Confirm tag-driving fields, saved element IDs and serving relationships on reread."},rows,x.offset);
}

/** Explicit preliminary perimeter vs core sketch. Refuse a split that cuts
 * a void, creates more than two rings, or needs a second exposure decision.
 */
export function split(x:SplitInput) {
  const s=shape(x.loops),face=line(x.face);
  const found=s.outer.find(e=>{
    const run=span(face,e);
    return run && run.start<=.02 && run.end>=e.length-.02;
  });
  if(!found)throw Error("Match a full straight exterior room edge");
  const e=found;
  const outer=s.loops[0],d=x.depthFt;
  if(outer.some(p=>inward(p,e)<-.02 || longitudinal(p,e)<-.02 || longitudinal(p,e)>e.length+.02))
    throw Error("Review stepped or multiple exposures individually");
  const crossings:Point[]=[];
  const band:Point[]=[],core:Point[]=[];
  for(const f of s.outer){
    const a=inward(f.a,e)-d,b=inward(f.b,e)-d;
    if(Math.abs(a)<1e-6)throw Error("Depth intersects a room corner, review manually");
    (a<0?band:core).push(f.a);
    if(a*b<0){
      const p=at(f,a*f.length/(a-b));
      band.push(p);core.push(p);crossings.push(p);
    }
  }
  if(crossings.length!==2)throw Error("Depth produces no split or disconnected regions");
  const perimeter=[band.flat()],remainder=[core.flat()];
  for(const hole of s.loops.slice(1)){
    if(hole.every(p=>inward(p,e)<d))perimeter.push(hole.flat());
    else if(hole.every(p=>inward(p,e)>d))remainder.push(hole.flat());
    else throw Error("Split crosses a void");
  }
  const a=shape(perimeter),b=shape(remainder);
  if(Math.abs(a.area+b.area-s.area)>.01)throw Error("Check split areas");
  const result={perimeter,remainder,areaSqFt:[a.area,b.area],divider:crossings,
    verify:"Carry the same room identity with two part IDs. Recheck both exposures, independent controls and distribution before zone_layout."};
  if(Buffer.byteLength(JSON.stringify(result))>21600)throw Error("Simplify the room outline first");
  return result;
}
