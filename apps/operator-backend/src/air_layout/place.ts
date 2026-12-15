import { clearance, contains, dist, distanceTo, type Shape } from "../thermal/geometry.js";
import { axes,bounds,entries,fits,footprint,major,obstructed,overlap,overlapsFace,rectangle,round,sampling,targets,type Rect } from "./geometry.js";
import type { Device, Request, XY } from "./schema.js";

type Plane={id:string,z:number|null,kind:string,area:Shape,grid?:NonNullable<Request["ceilings"]>[number]["grid"]};
type Candidate={p:XY,body:Rect,plane:Plane,d:number};

function surfaces(q:Request,room:Shape,holds:string[]):Plane[] {
  if(q.ceilingStatus==="unknown"){
    holds.push("locate_ceiling_or_structure");
    return [{id:"",z:null,kind:"unknown",area:room}];
  }
  const list:Plane[]=[];
  for(const face of q.ceilings??[]){
    if(face.zFt<=q.floorFt+.5||face.zFt>q.floorFt+60){
      holds.push("ceiling_elevation");continue;
    }
    try{
      list.push({id:face.id,z:face.zFt,kind:face.kind,grid:face.grid,area:footprint(face.ringsFt)});
    }catch{
      // Do not place on a higher plane while a lower face cannot be tested.
      holds.push("ceiling_boundary");return [];
    }
  }
  if(!list.length)holds.push("missing_ceiling_extent");
  return list.sort((a,b)=>(a.z??0)-(b.z??0)||a.id.localeCompare(b.id));
}
function size(d:Device):XY {
  const m=d.moduleIn??[24,24];
  return [Math.max(m[0],d.faceIn?.[0]??0),Math.max(m[1],d.faceIn?.[1]??0)];
}

// No guessed tile origins. Without a measured grid keep an unregistered
// plan point. Always check the complete footprint against holes and edges.
function ceilingCandidates(q:Request,room:Shape,planes:Plane[],d:Device,goals:XY[],holds:string[]):Candidate[] {
  const dims=size(d);
  const result:Candidate[]=[];
  const margin=q.policy?.marginIn??0;
  const normal=major(room);
  let work=0;
  for(const plane of planes){
    const grid=plane.grid;
    const frame=grid?axes(grid.angleDeg):normal;
    if(grid&&dims.some((n,i)=>n>grid.pitchIn[i]+.01)){holds.push("confirm_multiple_grid_modules");continue;}
    const r=bounds(room.loops[0],frame);
    const surface=bounds(plane.area.loops[0],frame);
    const x0=Math.max(r.x0,surface.x0),x1=Math.min(r.x1,surface.x1);
    const y0=Math.max(r.y0,surface.y0),y1=Math.min(r.y1,surface.y1);
    if(x1<=x0||y1<=y0)continue;
    const seen=new Set<string>();
    const count=room.edges.length+planes.reduce((n,c)=>n+c.area.edges.length,0)+(q.obstacles?.length??0);
    const offer=(p:XY)=>{
      const xy:XY=[round(p[0]),round(p[1])];
      const key=xy.join(",");
      if(seen.has(key))return;
      seen.add(key);work+=count;
      if(work>3e6)return;
      const body=rectangle(xy,dims,frame,margin);
      if(!fits(body,room)||!fits(body,plane.area))return;
      if(planes.some(c=>c!==plane && c.z!==null &&
        (plane.z===null||c.z<plane.z-.001)&&overlapsFace(body,c.area)))return;
      if(obstructed(body,plane.z,q.obstacles??[]))return;
      const near=clearance(room,xy);
      result.push({p:xy,body,plane,d:near});
    };
    if(!grid){for(const a of goals)offer(a);offer(room.center);}
    const rough=Math.max(.5,(x1-x0)/64,(y1-y0)/64);
    const [dx,dy]=grid?grid.pitchIn.map(a=>a/12):[rough,rough];
    const origin=grid?frame.local(grid.originFt):[(x0+x1)/2,(y0+y1)/2];
    const u0=Math.ceil((x0-origin[0])/dx),u1=Math.floor((x1-origin[0])/dx);
    const v0=Math.ceil((y0-origin[1])/dy),v1=Math.floor((y1-origin[1])/dy);
    if((u1-u0+1)*(v1-v0+1)>10000 || (u1-u0)>10000 || (v1-v0)>10000){
      holds.push("subdivide_grid");continue;
    }
    for(let i=u0;i<=u1&&work<=3e6;i++)for(let j=v0;j<=v1&&work<=3e6;j++)
      offer(frame.host([origin[0]+i*dx,origin[1]+j*dy]));
    if(work>3e6){holds.push("subdivide_search");break;}
  }
  return result;
}

function placeOpen(q:Request,room:Shape,device:Device,goal:XY,placed:Rect[],used:Set<string>,holds:string[]) {
  const dims=size(device);
  const margin=q.policy?.marginIn??0;
  const half=(dims[1]/2+margin)/12;
  const matches=(q.supports??[]).flatMap(s=>{
    const [x,y,z]=s.faceFt;
    const p:XY=[x,y], a=axes(s.inwardDeg);
    if(used.has(s.id)||!s.roles.includes(device.role)||device.mark!==null&&device.mount!==s.mount||
        z-half<=q.floorFt||z+half>q.floorFt+60||s.clearIn.some((n,i)=>n<dims[i]+2*margin))return [];
    if(s.mount==="sidewall"){
      const a0=Math.min(...room.edges.map(e=>distanceTo(p,e)));
      if(a0>.5||contains(room,[x-.55*a.c,y-.55*a.s]))return [];
      // Check the entire inward strip to reject straddling corners and recesses.
      const strip=rectangle([x+.55*a.c,y+.55*a.s],[dims[0]+2*margin,.5],axes(s.inwardDeg+90));
      if(!fits(strip,room))return [];
    }else if(!contains(room,p))return [];
    const body=rectangle(p,[dims[0],6],axes(s.inwardDeg+90),q.policy?.marginIn??0);
    if((s.mount==="duct"&&!fits(body,room))||placed.some(o=>overlap(o,body))||obstructed(body,z,q.obstacles??[],half))return [];
    return [{s,body,d:dist(goal,p)}];
  }).sort((a,b)=>a.d-b.d||a.s.id.localeCompare(b.s.id));
  const best=matches[0];
  if(!best){
    device.checks.push("find_open_mount");holds.push("confirm_open_mount");
    return;
  }
  placed.push(best.body);used.add(best.s.id);
  device.positionFt=best.s.faceFt;device.mount=best.s.mount;device.supportId=best.s.id;device.angleDeg=best.s.inwardDeg;
  device.checks.push("verify_throw_and_service");
}

export function locate(q:Request,room:Shape,devices:Device[],holds:string[],preferExhaust=false){
  if(!devices.length)return;
  const planes=q.ceilingStatus==="open"?[]:surfaces(q,room,holds);
  // Unsurveyed portions can support an XY sketch only. Recheck physical
  // faces, edge fit and support before elevating or placing these devices.
  if(planes.length&&q.ceilingStatus==="observed"&&holds.includes("incomplete_ceiling_coverage"))
    planes.push({id:"",z:null,kind:"unknown",area:room});
  const occupied:Rect[]=[],used=new Set<string>();
  const doors=entries(room,q);
  const supply:XY[]=[];
  const beds=(q.anchors??[]).filter(a=>a.kind==="bed"&&contains(room,a.xyFt)).map(a=>a.xyFt);
  const priority=preferExhaust?["exhaust","supply","return"]:["supply","return","exhaust"];
  const calls=priority.flatMap(role=>{
    const group=devices.filter(d=>d.role===role);
    if(!group.length)return [];
    const aims=targets(room,group.length,q.anchors,role==="supply");
    const door=role==="return"&&doors.length>0;
    const points=[...aims,...(door?doors.map(a=>a.aim):[])];
    const sites=q.ceilingStatus==="open"?[]:ceilingCandidates(q,room,planes,group[0],points,holds);
    return [{role,group,aims,door,sites}];
  });
  for(const {role,group,aims,door,sites}of calls){
    // In a tight two-terminal room, check that a candidate can leave
    // a complete second footprint before optimizing its distance.
    const next=calls.length===2&&devices.length===2&&!occupied.length&&calls[0].role===role?calls[1]:undefined;
    let pairBudget=150000;
    for(const [i,d]of group.entries()){
      const aim=aims[i];
      if(q.ceilingStatus==="open"){
        placeOpen(q,room,d,aim,occupied,used,holds);continue;
      }
      let best:Candidate|undefined,score=Infinity,paired=false;
      for(const c of sites){
        if(occupied.some(r=>overlap(c.body,r)))continue;
        const aimMiss=dist(c.p,aim);
        const near=door?Math.min(...doors.map(a=>dist(a.aim,c.p))):0;
        const entryWeight=door?(group.length===1 ? .86 : .36):0;
        const spacing=role==="supply"&&!preferExhaust?supply:occupied.map(x=>x.xy);
        // Soft separation preference for mixing. Never treated as a code distance.
        const separation=spacing.length?Math.min(...spacing.map(a=>dist(a,c.p))):Infinity;
        const mixing=role==="supply"?Math.max(0,4-separation):Math.max(0,5-separation);
        // A patient body is a reason to prefer another supply location.
        // This geometric preference cannot establish comfort or throw.
        const bedPenalty=role==="supply"&&beds.length?
          Math.max(0,4-Math.min(...beds.map(b=>dist(c.p,b))))*1.8:0;
        const penalty=Math.max(0,1.4-c.d)+bedPenalty;
        const v=aimMiss*(1-entryWeight)+near*entryWeight+mixing*.9+penalty+
          (c.plane.kind==="unknown" ? .6 : 0)+(c.plane.kind==="act"&&!c.plane.grid ? .2 : 0)+
          (c.plane.z===null ? 4 : 0);
        if(paired&&v>=score-1e-7)continue;
        const feasible=!!next&&next.sites.some(other=>{
          if(pairBudget<=0)return true;
          pairBudget--;
          return !overlap(c.body,other.body);
        })&&pairBudget>0;
        if(feasible&&!paired||feasible===paired&&v<score-1e-7){best=c;score=v;paired=feasible;}
      }
      if(next&&pairBudget<=0)holds.push("review_tight_pair");
      if(!best){
        holds.push("no_clear_"+role+"_footprint");d.checks.push("relocate_or_coordinate");continue;
      }
      const {p,plane,body}=best;
      occupied.push(body);
      if(role==="supply")supply.push(p);
      d.positionFt=[...p,plane.z];d.angleDeg=round(body.frame.deg);
      d.ceilingId=plane.id||null;
      if(!plane.id){
        d.mount="unknown";d.checks.push("height_and_mount");
        if(q.ceilingStatus==="observed")holds.push("unverified_plan_points");
      }
      if(plane.kind==="act"&&!plane.grid)d.checks.push("align_grid");
      if(plane.kind==="unknown")d.checks.push("ceiling_type");
      if(!d.mark)d.checks.push("assumed_module");
    }
  }
  if(!q.obstaclesComplete)holds.push("verify_ceiling_conflicts");
  const s=devices.filter(d=>d.role==="supply"&&d.positionFt).map(d=>d.positionFt!.slice(0,2) as XY);
  if(!s.length)return;
  const samples=sampling(room).pts;
  return {sampleCount:samples.length,
    farthestPlanFt:round(Math.max(...samples.map(p=>Math.min(...s.map(x=>dist(p,x)))))),
    occupiedAnchors:(q.anchors??[]).filter(a=>contains(room,a.xyFt)&&/work\s*station|computer/i.test(a.kind)).length};
}
