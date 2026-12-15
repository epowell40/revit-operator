import { clearance, contains, dist, distanceTo, type Shape } from "../thermal/geometry.js";
import { axes,bounds,edgeGap,entries,fits,footprint,major,obstructed,overlap,overlapsFace,rectangle,round,sampling,targets,type Rect } from "./geometry.js";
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
function ceilingCandidates(q:Request,room:Shape,planes:Plane[],d:Device,goals:XY[],holds:string[],spacing:boolean):Candidate[] {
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
    const start=result.length,seen=new Set<string>();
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
    // A narrow band can fall entirely between samples, even if the large
    // central patch fits several devices. Test the usable bounds and free
    // strips near obstructions. Never go off a measured grid.
    if(!grid&&(result.length===start||spacing||goals.length>1)){
      const ticks=(lo:number,hi:number,width:number)=>{
        const radius=(width/2+margin)/12;
        const a=lo+radius,b=hi-radius;
        if(b<a-1e-7)return [];
        const shift=Math.min(rough/2,(b-a)/4);
        return [a+shift,b-shift,(a+b)/2,a,b];
      };
      const xs=ticks(x0,x1,dims[0]),ys=ticks(y0,y1,dims[1]);
      for(const x of xs)for(const y of ys)offer(frame.host([x,y]));
      if(work<=3e6&&xs.length&&ys.length){
        const ux=[x0,x1],vy=[y0,y1];
        for(const {boxFt:[a,b]} of q.obstacles??[]){
          if(plane.z!==null&&(b[2]<plane.z-.25||a[2]>plane.z+1))continue;
          const obstacle=bounds([[a[0],a[1]],[a[0],b[1]],[b[0],a[1]],[b[0],b[1]]],frame);
          if(obstacle.x0>x1||obstacle.x1<x0||obstacle.y0>y1||obstacle.y1<y0)continue;
          ux.push(Math.max(x0,obstacle.x0),Math.min(x1,obstacle.x1));
          vy.push(Math.max(y0,obstacle.y0),Math.min(y1,obstacle.y1));
        }
        const strips=(arr:number[],dim:number)=>{
          const edges=[...new Set(arr)].sort((a,b)=>a-b);
          const needed=(dim+margin*2)/12;
          return edges.slice(1).flatMap((v,i)=>{
            const extra=v-edges[i]-needed;
            return extra>=-1e-7&&extra<=rough*2?[(v+edges[i])/2]:[];
          }).slice(0,24);
        };
        const local=goals.map(frame.local);
        for(const x of strips(ux,dims[0]))for(const y of [...ys,...local.map(a=>a[1])])offer(frame.host([x,y]));
        for(const y of strips(vy,dims[1]))for(const x of [...xs,...local.map(a=>a[0])])offer(frame.host([x,y]));
      }
    }
    if(work>3e6){holds.push("subdivide_search");break;}
  }
  return result;
}

function openOptions(q:Request,room:Shape,device:Device,goal:XY,placed:Rect[],used:Set<string>) {
  const dims=size(device);
  const margin=q.policy?.marginIn??0;
  const half=(dims[1]/2+margin)/12;
  return (q.supports??[]).flatMap(s=>{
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
}

type Options={role:string,group:Device[],aims:XY[],sites:Candidate[]};

// Two independent centroid choices can put an exhaust against a supply,
// even with an entire clear ceiling. Score the pair jointly on the same
// admissible sites. Spreading the two is a preference, never an inferred
// minimum. Favor measured surfaces and preserve space for both modules.
function exhaustPair(calls:Options[],beds:XY[],fixtures:XY[]) {
  const a=calls.find(c=>c.role==="supply"),b=calls.find(c=>c.role==="exhaust");
  const picked=new Map<string,Candidate>();
  if(!a||!b||calls.length!==2||a.group.length!==1||b.group.length!==1)return picked;
  const shortlist=(group:Options)=>{
    const inlet=group===a;
    const near=(p:XY,v:XY[])=>Math.min(...v.map(x=>dist(p,x)));
    const rows=group.sites.map(site=>{
      const d=dist(site.p,group.aims[0]);
      const cue=inlet?(beds.length?1.8*Math.max(0,4-near(site.p,beds)):0):
        fixtures.length?.36*near(site.p,fixtures):0;
      const cost=.18*d*d+cue+Math.max(0,1.4-site.d)+(site.plane.kind==="unknown"?.6:0);
      return {site,cost};
    });
    return rows.sort((l,r)=>Number(l.site.plane.z===null)-Number(r.site.plane.z===null)||l.cost-r.cost)
      .slice(0,144);
  };
  const supplies=shortlist(a),outlets=shortlist(b);
  let best=Infinity,missing=3;
  for(const s of supplies)for(const e of outlets){
    const x=s.site,y=e.site;
    const unknown=Number(x.plane.z===null)+Number(y.plane.z===null);
    if(unknown>missing||overlap(x.body,y.body))continue;
    const apart=dist(x.p,y.p);
    const spread=Math.max(0,5-apart);
    const cost=s.cost+e.cost+.85*spread*spread+
      (apart<5?1.5*Math.max(0,1-edgeGap(x.body,y.body)):0);
    if(unknown<missing||cost<best-1e-7){
      best=cost;missing=unknown;
      picked.set(a.role,x);picked.set(b.role,y);
    }
  }
  return picked;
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
  const supply:Rect[]=[],returns:Rect[]=[];
  const pairs=devices.filter(d=>d.role==="supply").length*devices.filter(d=>d.role==="return").length;
  const rule=pairs?q.policy?.supplyReturnSeparation:undefined;
  // Separation uses the full plan reservation. The independent construction
  // margin still participates in fit and overlap, but never in a reported gap.
  const inset=(q.policy?.marginIn??0)/12;
  const plain=(r:Rect)=>inset?{...r,a:r.a-inset,b:r.b-inset}:r;
  const measure=(a:Rect,b:Rect)=>rule?.basis==="edges"?edgeGap(plain(a),plain(b)):dist(a.xy,b.xy);
  const tooClose=(a:Rect,b:Rect)=>!!rule&&round(measure(a,b))<rule.minFt;
  const blocksReturn=(r:Rect)=>!!rule&&supply.some(s=>tooClose(s,r));
  const record=(d:Device,r:Rect)=>{
    occupied.push(r);
    if(d.role==="supply")supply.push(r);
    if(d.role==="return")returns.push(r);
  };
  const beds=(q.anchors??[]).filter(a=>a.kind==="bed"&&contains(room,a.xyFt)).map(a=>a.xyFt);
  const priority=preferExhaust?["exhaust","supply","return"]:["supply","return","exhaust"];
  const pairExhaust=devices.length===2&&devices.some(x=>x.role==="supply")&&devices.some(x=>x.role==="exhaust");
  const calls=priority.flatMap(role=>{
    const group=devices.filter(d=>d.role===role);
    if(!group.length)return [];
    const aims=targets(room,group.length,q.anchors,role==="supply");
    const door=role==="return"&&doors.length>0;
    const points=[...aims,...(door?doors.map(a=>a.aim):[])];
    const sites=q.ceilingStatus==="open"?[]:ceilingCandidates(q,room,planes,group[0],points,holds,pairExhaust||!!rule&&role!=="exhaust");
    const bySize=new Map([[size(group[0]).join("/"),sites]]);
    // Fractional room totals can put the last outlet in the next neck
    // range. A different device module needs its own fit screen.
    if(q.ceilingStatus!=="open")for(const d of group){
      const key=size(d).join("/");
      if(!bySize.has(key))bySize.set(key,ceilingCandidates(q,room,planes,d,points,holds,!!rule));
    }
    return [{role,group,aims,door,sites,bySize}];
  });
  const pairedChoice=exhaustPair(calls,beds,(q.anchors??[]).filter(a=>
    (a.kind==="toilet"||a.kind==="shower")&&contains(room,a.xyFt)).map(a=>a.xyFt));
  for(const {role,group,aims,door,bySize}of calls){
    // In a tight two-terminal room, check that a candidate can leave
    // a complete second footprint before optimizing its distance.
    const reserve=rule&&role==="supply"?calls.find(c=>c.role==="return"):undefined;
    const next=reserve??(calls.length===2&&devices.length===2&&!occupied.length&&calls[0].role===role?calls[1]:undefined);
    let pairBudget=150000;
    for(const [i,d]of group.entries()){
      const aim=aims[i];
      if(q.ceilingStatus==="open"){
        const choices=openOptions(q,room,d,aim,occupied,used);
        let best=choices.find(c=>role!=="return"||!blocksReturn(c.body));
        if(reserve){
          const other=openOptions(q,room,reserve.group[0],reserve.aims[0],occupied,used)
            .filter(t=>!blocksReturn(t.body));
          best=choices.find(c=>other.some(t=>t.s.id!==c.s.id&&!overlap(c.body,t.body)&&!tooClose(c.body,t.body)))??best;
        }
        if(!best){
          if(choices.length)d.checks.push("review_supply_return_separation");
          else {d.checks.push("find_open_mount");holds.push("confirm_open_mount");}
          continue;
        }
        record(d,best.body);used.add(best.s.id);
        d.positionFt=best.s.faceFt;d.mount=best.s.mount;d.supportId=best.s.id;d.angleDeg=best.s.inwardDeg;
        d.checks.push("verify_throw_and_service");
        continue;
      }
      const sites=bySize.get(size(d).join("/"))!;
      const options=reserve?reserve.sites.filter(t=>!occupied.some(r=>overlap(t.body,r))&&!blocksReturn(t.body)):next?.sites;
      let best:Candidate|undefined,score=Infinity,paired=false,spacingBlocked=false;
      // For a long minimum, the center may exhaust the pair budget before
      // an opposite-corner alternative is tried. Try the perimeter first,
      // still selecting by the same placement score.
      const choice=pairedChoice.get(role);
      const order=choice?[choice]:reserve&&options&&options.length*sites.length>pairBudget?
        [...sites].sort((a,b)=>dist(b.p,room.center)-dist(a.p,room.center)):sites;
      for(const c of order){
        if(occupied.some(r=>overlap(c.body,r)))continue;
        if(role==="return"&&blocksReturn(c.body)){spacingBlocked=true;continue;}
        const aimMiss=dist(c.p,aim);
        const near=door?Math.min(...doors.map(a=>dist(a.aim,c.p))):0;
        const entryWeight=door?(group.length===1 ? .86 : .36):0;
        const spacing=role==="supply"&&!preferExhaust?supply:occupied;
        // Soft separation preference for mixing. Never treated as a code distance.
        const separation=spacing.length?Math.min(...spacing.map(a=>dist(a.xy,c.p))):Infinity;
        const mixing=role==="supply"?Math.max(0,4-separation):Math.max(0,5-separation);
        // A patient body is a reason to prefer another supply location.
        // This geometric preference cannot establish comfort or throw.
        const bedPenalty=role==="supply"&&beds.length?
          Math.max(0,4-Math.min(...beds.map(b=>dist(c.p,b))))*1.8:0;
        const penalty=Math.max(0,1.4-c.d)+bedPenalty;
        // A one-foot gain in separation when modules are close must be
        // worth moving off the nominal aim, including multiple pickups.
        const v=aimMiss*(1-entryWeight)+near*entryWeight+mixing*(role==="supply"?.9:1.3)+penalty+
          (c.plane.kind==="unknown" ? .6 : 0)+(c.plane.kind==="act"&&!c.plane.grid ? .2 : 0)+
          (c.plane.z===null ? 4 : 0);
        if(paired&&v>=score-1e-7)continue;
        let feasible=false;
        if(options&&pairBudget>0){
          const peers:Rect[]=[];
          for(const other of options){
            if(!pairBudget)break;
            --pairBudget;
            if(overlap(c.body,other.body)||(reserve&&tooClose(c.body,other.body))||
               peers.some(r=>overlap(r,other.body)))continue;
            peers.push(other.body);
            if(peers.length===(reserve?.group.length??1)){feasible=true;break;}
          }
        }
        if(feasible&&!paired||feasible===paired&&v<score-1e-7){best=c;score=v;paired=feasible;}
      }
      if(next&&pairBudget<=0)holds.push("review_tight_pair");
      if(!best){
        if(spacingBlocked){d.checks.push("review_supply_return_separation");continue;}
        holds.push("no_clear_"+role+"_footprint");d.checks.push("relocate_or_coordinate");continue;
      }
      const {p,plane,body}=best;
      if(occupied.some(r=>edgeGap(r,body)<1/12)){
        d.checks.push("check_adjacent_modules");
      }
      if(!plane.grid&&plane.z!==null&&inset<1/12){
        const trim=rectangle(p,size(d),body.frame,1);
        if(!fits(trim,plane.area)||!fits(trim,room)||obstructed(trim,plane.z,q.obstacles??[]))
          d.checks.push("verify_edge_and_trim");
      }
      record(d,body);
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
  const gaps=rule?supply.flatMap(a=>returns.map(b=>measure(a,b))):[];
  if(rule&&gaps.length<pairs)holds.push("supply_return_separation_unverified");
  if(rule?.basis==="edges"&&q.ceilingStatus==="open")holds.push("verify_open_spacing_projection");
  const report=rule?{supplyReturnSeparation:{
    ...rule,checkedPairs:gaps.length,expectedPairs:pairs,nearestFt:gaps.length?round(Math.min(...gaps)):null,
    status:gaps.length===pairs?"measured":"held",
    ...(rule.basis==="edges"?{footprint:q.ceilingStatus==="open"?"provisional_6in_strip":"face_or_module"}:{})
  }}:{};
  if(!supply.length)return rule?report:undefined;
  const samples=sampling(room).pts;
  return {...report,sampleCount:samples.length,
    farthestPlanFt:round(Math.max(...samples.map(p=>Math.min(...supply.map(x=>dist(p,x.xy)))))),
    occupiedAnchors:(q.anchors??[]).filter(a=>contains(room,a.xyFt)&&/work\s*station|computer/i.test(a.kind)).length};
}
