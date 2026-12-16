/** Geometry-only screening. Host feet, room rings without a repeated endpoint.
 * Inputs are the active instance chain and phase, with source-qualified IDs.
 * Exterior walls include the complete perimeter, plus any local wall or sill
 * within two feet of it. Curtain panels identify their measured parent run.
 * This is a section test, not a load calculation or verification of true north.
 */
export type XY = [number, number];
export type Run = {
  id: string; start: XY; end: XY; widthFt: number; zMin: number; zMax: number;
  kind: "outer" | "curtain" | "panel" | "wall"; host?: string;
};
export type EdgeInput = {
  floorZ: number;
  rooms: { id: string; ringsFt: number[][] }[];
  runs: Run[];
  /** Other occupied rooms in a targeted read. These boxes can only veto
   * a contact, never contribute an exposure or a perimeter segment. */
  obstructions?: Box[];
  complete: boolean;
};
type Box = [number, number, number, number];
type Band = Run & { u: XY; n: XY; mid: XY; len: number; box: Box };
type Contact = { run: string; normal: XY; ft: number; via: "face" | "panel" | "review"; panel?: string; sill?: string };
type Room = { id: string; loops: XY[][]; box: Box; seed: XY; ccw: boolean };
export type EdgeResult = {
  id: string; status: "exterior" | "interior" | "unknown"; directions: XY[];
  possible?: XY[]; evidence?: Contact[]; reason?: string;
};
const EPS = 1e-6, JOIN = .5 / 12, MATCH = .035, SEARCH = 1.5;
const diff = (p: XY, q: XY): XY => [p[0]-q[0], p[1]-q[1]];
const dot = (a: XY, b: XY): number => a[0]*b[0] + a[1]*b[1];
const on = (a: XY, u: XY, t: number): XY => [a[0]+t*u[0],a[1]+t*u[1]];
const perp = (u: XY): XY => [u[1],-u[0]];
const unit = (p: XY, q: XY): XY => {
  const t = diff(q,p), d = Math.hypot(...t);
  if (d < EPS) throw new Error("Zero edge");
  return [t[0]/d,t[1]/d];
};
function box(points: XY[], pad = 0): Box {
  const x = points.map(p=>p[0]), y = points.map(p=>p[1]);
  return [Math.min(...x)-pad,Math.min(...y)-pad,Math.max(...x)+pad,Math.max(...y)+pad];
}
function near(a: Box, b: Box, t=0): boolean {
  return a[0]<=b[2]+t && a[1]<=b[3]+t && b[0]<=a[2]+t && b[1]<=a[3]+t;
}
const area = (ps: XY[]) => ps.reduce((s,p,i)=>s + (p[0]-ps[0][0]) *
  (ps[(i+1)%ps.length][1]-ps[(i+ps.length-1)%ps.length][1]),0)/2;
function crossing(p: XY, a: XY, b: XY): number {
  if ((a[1]>p[1]) === (b[1]>p[1])) return 0;
  if (p[0]>=a[0]+(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])) return 0;
  return b[1]>a[1]?1:-1;
}
function inside(ps: XY[], p: XY): boolean {
  let n=0;
  for(let i=0;i<ps.length;i++) n+=crossing(p,ps[i],ps[(i+1)%ps.length]);
  return n!==0;
}
const contains = (r: Room,p: XY) => inside(r.loops[0],p) && !r.loops.slice(1).some(h=>inside(h,p));
function asRoom({id,ringsFt}: EdgeInput["rooms"][number]): Room {
  if (!ringsFt.length || ringsFt.length>64) throw new Error("Missing or excessive room loops");
  const loops = ringsFt.map(r=>{
    if (r.length<6 || r.length%2 || r.length>4096 || !r.every(Number.isFinite)) throw new Error("Bad loop");
    const ps:XY[]=[];
    for(let i=0;i<r.length;i+=2) ps.push([r[i],r[i+1]]);
    if (Math.hypot(...diff(ps[0],ps[ps.length-1]))<EPS) ps.pop();
    if (Math.abs(area(ps))<EPS) throw new Error("Zero area");
    for(let i=0;i<ps.length;i++){
      const a=ps[i],b=ps[(i+1)%ps.length];
      if(Math.hypot(...diff(a,b))<EPS)throw new Error("Repeated vertex");
      for(let j=0;j<i-1;j++){
        if(i===ps.length-1&&j===0)continue;
        if(segmentMeets(a,b,ps[j],ps[j+1]))throw new Error("Self-crossing loop");
      }
    }
    return ps;
  }).sort((a,b)=>Math.abs(area(b))-Math.abs(area(a)));
  const ps=loops[0], ccw=area(ps)>0;
  if (loops.slice(1).some(h=>!inside(ps,h[0]))) throw new Error("Disconnected room");
  const room:Room={id,loops,box:box(ps),seed:ps[0],ccw};
  for(let i=0;i<ps.length;i++){
    const a=ps[i], b=ps[(i+1)%ps.length];
    if (Math.hypot(...diff(a,b))<.01) continue;
    const p=on(on(a,diff(b,a),.5),perp(unit(a,b)),ccw?-.01:.01);
    if(contains(room,p)) return {...room,seed:p};
  }
  throw new Error("No inside witness");
}
function asBand(r: Run): Band {
  if(r.start.length!==2||r.end.length!==2)throw new Error("Expected XY endpoints");
  if(!["outer","curtain","panel","wall"].includes(r.kind))throw new Error("Unknown wall role");
  if (![...r.start,...r.end,r.widthFt,r.zMin,r.zMax].every(Number.isFinite) ||
      r.widthFt<=0 || r.widthFt>10 || r.zMin>=r.zMax) throw new Error("Invalid wall interval");
  const u=unit(r.start,r.end);
  return {...r,u,n:perp(u),mid:on(r.start,diff(r.end,r.start),.5),len:Math.hypot(...diff(r.end,r.start)),
    box:box([r.start,r.end],r.widthFt/2+JOIN)};
}
// Clip a segment against a finite wall strip in its own frame.
function touch(a: XY,b: XY,w: Band,pad=0): XY | undefined {
  const v=diff(b,a), p=diff(a,w.start);
  let lo=0, hi=1;
  for (const [axis,left,right] of [[w.u,-pad,w.len+pad],[w.n,-w.widthFt/2-pad,w.widthFt/2+pad]] as const) {
    const t=dot(p,axis), d=dot(v,axis);
    if (Math.abs(d)<EPS) { if (t<left-EPS || t>right+EPS) return; continue; }
    const s=(left-t)/d,e=(right-t)/d;
    lo=Math.max(lo,Math.min(s,e)); hi=Math.min(hi,Math.max(s,e));
    if(lo>hi+EPS)return;
  }
  return on(a,v,(lo+hi)/2);
}
// Two strips connect only where their finite, narrowly padded rectangles overlap.
function joint(a: Band,b: Band): XY | undefined {
  if (!near(a.box,b.box)) return;
  for(const [x,y] of [[a,b],[b,a]]){
    const left=on(x.start,x.u,-JOIN),right=on(x.end,x.u,JOIN), h=x.widthFt/2+JOIN;
    const corners=[on(left,x.n,h),on(right,x.n,h),on(right,x.n,-h),on(left,x.n,-h)];
    for(let i=0;i<4;i++){
      const p=touch(corners[i],corners[(i+1)%4],y,JOIN);
      if (p) return p;
    }
  }
}
// If two paths to the same strip have different winding around the seed,
// their union contains a closed circuit around the room. This works for
// unsorted, reversed, overlapping and split runs without a convex hull.
function enclosure(walls: Band[]): (p: XY)=>boolean {
  const links=walls.map(()=>[] as {to:number;via:XY}[]);
  let total=0;
  for(let i=0;i<walls.length;i++)for(let j=0;j<i;j++){
    const via=joint(walls[i],walls[j]);
    if (!via)continue;
    if (++total>10000)throw new Error("Excessive coincident runs");
    links[i].push({to:j,via});links[j].push({to:i,via});
  }
  return p=>{
    const lift: (number|undefined)[]=new Array(walls.length);
    for(let i=0;i<walls.length;i++){
      if(lift[i]!==undefined)continue;
      lift[i]=0;
      const stack=[i];
      while(stack.length){
        const j=stack.pop()!;
        for(const {to,via} of links[j]){
          const next=lift[j]!+crossing(p,walls[j].mid,via)+crossing(p,via,walls[to].mid);
          if(lift[to]===undefined){lift[to]=next;stack.push(to);}
          else if(lift[to]!==next)return true;
        }
      }
    }
    return false;
  };
}

// Clip the projected overlap, retaining the measured normal depth at its middle.
function parallel(a: XY,u: XY,n: XY,w: Band,from: number,to:number) {
  const t=dot(w.u,u);
  if(Math.abs(t)<.999)return;
  const p=dot(diff(w.start,a),u), q=p+t*w.len;
  const lo=Math.max(from,Math.min(p,q)),hi=Math.min(to,Math.max(p,q));
  if(hi-lo<1-EPS || Math.abs(dot(w.u,n))*(hi-lo)>MATCH)return;
  const d=dot(diff(on(w.start,w.u,((lo+hi)/2-p)/t),a),n);
  return {lo,hi,d};
}
function segmentMeets(a: XY,b: XY,c: XY,d: XY): boolean {
  const x=diff(b,a), y=diff(d,c),den=dot(x,perp(y)),z=diff(c,a);
  if(Math.abs(den)<EPS)return false;
  const t=dot(z,perp(y))/den,s=dot(z,perp(x))/den;
  return t>=0 && t<=1 && s>=0 && s<=1;
}
function occupied(rooms: Room[],start:XY,end:XY):boolean {
  const probe=box([start,end]);
  return rooms.some(r=>near(r.box,probe) && (contains(r,start)||contains(r,end)||
    r.loops.some(ps=>ps.some((p,i)=>segmentMeets(start,end,p,ps[(i+1)%ps.length])))));
}
function examine(room:Room,rooms:Room[],ext:Band[],walls:Band[],panels:Map<string,Band[]>,
                 z:number,closed:boolean,complete:boolean,enclosed:(p:XY)=>boolean):EdgeResult {
  const candidates=ext.filter(w=>near(room.box,w.box,SEARCH));
  const local=walls.filter(w=>near(room.box,w.box,SEARCH+1));
  const ps=room.loops[0], positives:Contact[]=[], doubts:Contact[]=[];
  // An inner ring on an envelope needs its own courtyard or shaft decision.
  let close=room.loops.slice(1).some(h=>candidates.some(w=>near(w.box,box(h),SEARCH)));
  const adjacent=rooms.filter(r=>near(room.box,r.box,SEARCH+7));
  const add=(list:Contact[],c:Contact)=>{
    const i=list.findIndex(q=>dot(q.normal,c.normal)>.985);
    if(i<0)list.push(c);
    else if(c.ft>list[i].ft)list[i]=c;
  };
  for(let i=0;i<ps.length;i++){
    const a=ps[i],b=ps[(i+1)%ps.length],len=Math.hypot(...diff(a,b));
    if(len<EPS) continue;
    const seg=box([a,b]),u=unit(a,b),n=perp(room.ccw?u:unit(b,a));
    for(const w of candidates){
      if(!near(w.box,seg,SEARCH))continue;
      if(touch(a,b,w,SEARCH))close=true;
      const c=parallel(a,u,n,w,0,len);
      if(!c || c.d<-.01 || c.d>SEARCH)continue;
      const sameFace=Math.abs(c.d-w.widthFt/2)<=MATCH;
      const normal=n.map(x=>Math.round(x*1e6)/1e6) as XY;
      const evidence:Contact={run:w.id,normal,ft:Math.round((c.hi-c.lo)*100)/100,via:"review"};
      const clear=(t:number,far:number)=>{
        const p=on(a,u,t),s=on(p,n,.01),e=on(p,n,far);
        return contains(room,on(p,n,-.01)) &&
          !occupied(adjacent,s,on(p,n,far+1)) &&
          !enclosed(on(p,n,far+.2)) &&
          !local.some(r=>r.zMin<=z && z<=r.zMax && touch(s,e,r));
      };
      if(w.kind==="outer" && sameFace && clear((c.lo+c.hi)/2,c.d+w.widthFt/2)){
        evidence.via="face";
      }else if(w.kind==="curtain"){
        for(const panel of panels.get(w.id)??[]){
          const line=parallel(a,u,n,panel,c.lo,c.hi);
          if(!line || line.d<0 || Math.abs(line.d-c.d)>w.widthFt/2+MATCH) continue;
          // A curtain's model width often represents its framing box.
          // Require real panel contact or an aligned low room-bounding sill.
          const direct=Math.abs(line.d-panel.widthFt/2)<=MATCH;
          let lo=line.lo,hi=line.hi;
          let sill:string|undefined;
          if(!direct){
            for(const wall of local){
              if(wall.zMin>z-3 || wall.zMax>=z || wall.zMax<z-4)continue;
              const link=parallel(a,u,n,wall,line.lo,line.hi);
              if(!link || Math.abs(link.d-wall.widthFt/2)>MATCH)continue;
              sill=wall.id;lo=link.lo;hi=link.hi;break;
            }
            if(!sill)continue;
          }
          if(!clear((lo+hi)/2,Math.max(line.d+panel.widthFt/2,c.d+w.widthFt/2)))continue;
          evidence.via="panel";evidence.panel=panel.id;
          evidence.ft=Math.round((hi-lo)*100)/100;
          if(sill)evidence.sill=sill;
          break;
        }
      }
      add(evidence.via==="review"?doubts:positives,evidence);
    }
  }
  const uncertain=doubts.filter(d=>!positives.some(q=>dot(q.normal,d.normal)>.985));
  const supported=complete && closed;
  const yes=supported?positives:[];
  const review=supported?uncertain:[...positives,...uncertain];
  const result:EdgeResult={id:room.id,
    status:yes.length?"exterior":(!supported||close||review.length?"unknown":"interior"),
    directions:yes.map(q=>q.normal)};
  if(review.length)result.possible=review.map(q=>q.normal);
  if(yes.length||review.length)result.evidence=[...yes,...review];
  if(result.status==="unknown" || review.length)result.reason=!complete?"incomplete survey":
    !closed?"no enclosing wall circuit":"unverified edge";
  return result;
}

export function screenEdges(input:EdgeInput):{rooms:EdgeResult[];closedRooms:number} {
  const z=input.floorZ+4;
  if(!Number.isFinite(z) || input.rooms.length>512 || input.runs.length>4096 ||
     input.rooms.reduce((v,r)=>v+r.ringsFt.reduce((s,a)=>s+a.length,0),0)>65536)
    throw new Error("Check survey size or elevation");
  const separate=(rows:{id:string}[])=>rows.every(r=>r.id) && new Set(rows.map(r=>r.id)).size===rows.length;
  if(!separate(input.rooms)||!separate(input.runs))throw new Error("Duplicate or missing qualified IDs");
  const rooms=input.rooms.map(asRoom);
  if((input.obstructions?.length??0)>2048)throw new Error("Excessive occupancy bounds");
  const neighbors=rooms.concat((input.obstructions??[]).map(([x,y,r,s],i)=>{
    if(!(x<r&&y<s))throw new Error("Invalid occupancy bounds");
    return asRoom({id:"other "+i,ringsFt:[[x,y,r,y,r,s,x,s]]});
  }));
  const runs=input.runs.map(asBand).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const active=(w:Band)=>w.zMin<=z && z<=w.zMax;
  const ext=runs.filter(w=>active(w)&&(w.kind==="outer"||w.kind==="curtain"));
  if(ext.length>1024)throw new Error("Split excessive exterior scope");
  const local=runs.filter(w=>w.kind==="wall"&& w.zMin<=z && w.zMax>=input.floorZ);
  const panels=new Map<string,Band[]>();
  for(const p of runs.filter(w=>w.kind==="panel" && active(w))){
    if(!p.host)throw new Error("Panel missing host ID");
    const list=panels.get(p.host)??[];
    list.push(p);panels.set(p.host,list);
  }
  const busy=rooms.reduce((total,r)=>total+r.loops[0].length*ext.filter(w=>near(r.box,w.box,SEARCH)).length,0);
  if(busy>1_000_000)throw new Error("Split overlapping room scope");
  const enclosed=enclosure(ext);
  let closedRooms=0;
  const results=rooms.map(r=>{
    const closed=enclosed(r.seed);
    if(closed)closedRooms++;
    return examine(r,neighbors,ext,local,panels,z,closed,input.complete===true,enclosed);
  });
  return {rooms:results,closedRooms};
}
