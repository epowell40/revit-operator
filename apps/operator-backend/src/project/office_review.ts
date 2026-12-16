import {z} from "zod";
import {planOffice, airDistance, serviceNeed, lightZones, lightZoneIndex, type Assumptions, type Office, type Box, type Side, type Point} from "./office.js";

// The caller's strict office input supplies the context. Proposals contain no prose,
// authorizations, model references or claimed measurements.
const inch=z.number().min(-20000).max(20000);
export const officeProposal=z.strictObject({
  ceiling:z.array(z.tuple([z.enum(["light","sensor","supply","return"]),inch,inch,inch,inch])).max(60),
  wall:z.array(z.tuple([z.enum(["power","data","switch"]),z.string().min(1).max(40)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/),inch,inch,inch.nullable()])).max(48)
});
type Proposal=z.infer<typeof officeProposal>;
type Layer="ceiling"|"wall"|"sites"|"room";
const tol=1e-7;
const near=(a:number,b:number)=>Math.abs(a-b)<=tol;
const mid=(b:Box):Point=>[(b[0]+b[2])/2,(b[1]+b[3])/2];
const overlap=(a:Box,b:Box)=>[0,1].every(i=>Math.min(a[i+2],b[i+2])-Math.max(a[i],b[i])>tol);
const inside=(a:Box,b:Box)=>[0,1].every(i=>a[i]>=b[i]-tol&&a[i+2]<=b[i+2]+tol);
const axis=(s:Side):0|1=>s==="top"||s==="bottom"?0:1;
const edge=(s:Side,b:Box)=>b[({left:0,bottom:1,right:2,top:3})[s]];
const sides:Side[]=["bottom","left","right","top"];
const fixed=(n:number)=>Math.round(n*100)/100;
const counts=(p:Proposal)=>Object.fromEntries(["light","sensor","supply","return"].map(k=>[k,p.ceiling.filter(r=>r[0]===k).length]));
type Rows=Array<Array<string|number|null>>;

// Compare as multisets: reordering is free and one row cannot cover two copies.
function changes(before:Rows,after:Rows){
  const unused=new Set(before.keys()),added:number[]=[];
  after.forEach((v,i)=>{
    const match=before.findIndex((r,j)=>unused.has(j)&&v.every((s,k)=>typeof s==="number"&&typeof r[k]==="number"?near(s,r[k]):s===r[k]));
    if(match===-1)added.push(i);else unused.delete(match);
  });
  return {added,removed:[...unused]};
}

function findings(){
  const groups=new Map<string,{layer:Layer,code:string,rows:Set<number>}>();
  return {
    at(layer:Layer,code:string,...rows:number[]){
      const key=layer+"."+code;
      if(!groups.has(key))groups.set(key,{layer,code,rows:new Set()});
      for(const row of rows)groups.get(key)!.rows.add(row);
    },
    list:()=>Array.from(groups.values(),({layer,code,rows})=>({layer,code,affected:rows.size||1,examples:[...rows].slice(0,8)}))
  };
}

// For use after parsing the containing officeStudy input, just like planOffice.
export function reviewOfficeProposal(q:Office & {assumptions?:Partial<Assumptions>},p:Proposal) {
  const baseline=planOffice(q,q.assumptions),{assumptions:a,availableCells,answer:original}=baseline;
  const common={answer:null,assumptions:a,availableCells,authority:"none" as const,placementVerified:false as const};
  const problem=findings(),review=findings();
  const {room:r,ceiling:c,door:d}=q;
  const sites=Object.entries(q.sites);
  const blocked=c.reservedAccessTile;
  const perimeter=[...(q.exclusions?.walls??[])];
  const [w,h]=c.module;
  // Don't present a check on an invalid room or a grid the planner couldn't enumerate.
  if(!original||!Number.isSafeInteger(availableCells)||availableCells===0||Math.min(w,h)<=tol)
    return {...common,state:"HOLD" as const,gaps:["Recheck room, swing, exclusions and usable grid before comparing a proposal."],
      proposalCheck:{checked:false as const,referenceState:baseline.state}};
  const before=counts(original),after=counts(p),k=axis(d.wall);
  if(!original.ceiling.length)review.at("room","no_solver_ceiling_for_comparison");
  const swing:[number,number]=[Math.min(d.hinge[k],d.closedTip[k]),Math.max(d.hinge[k],d.closedTip[k])];
  const doorway:Box=[swing[0],0,swing[1],c.height];
  const invalidTiles=new Set<number>();
  function reject(code:string,...rows:number[]){
    rows.forEach(i=>invalidTiles.add(i));problem.at("ceiling",code,...rows);
  }
  const ceiling=p.ceiling.map(([kind,...box],i)=>{
    if(box[2]-box[0]<=tol||box[3]-box[1]<=tol||!inside(box,r))reject("invalid_extent",i);
    const width=box[2]-box[0],height=box[3]-box[1];
    if(q.luminaire&&kind==="light"){
      const [x,y]=q.luminaire.footprint;
      if(!(near(width,x)&&near(height,y))&&!(q.luminaire.rotate&&near(width,y)&&near(height,x)))
        reject("fixture_footprint",i);
    }else if(!near(width,w)||!near(height,h))review.at("ceiling","verify_multi_tile_footprint",i);
    if(!box.every((value,j)=>{
      const span=j%2?h:w,origin=c.gridOrigin[j%2],index=Math.round((value-origin)/span);
      return Number.isSafeInteger(index)&&near(value,origin+index*span);
    }))reject("off_grid",i);
    if(blocked&&overlap(box,blocked))reject("access_tile",i);
    if(q.exclusions?.overhead?.some(b=>overlap(box,b)))reject("overhead_exclusion",i);
    if(kind==="supply"&&sites.some(([,site])=>overlap(box,site)))review.at("ceiling","supply_over_service",i);
    if(overlap(box,d.reserveFloor)){
      const leaf:Box=[0,0,0,0];
      for(const i of [0,1]){
        leaf[i]=Math.min(d.hinge[i],d.closedTip[i],d.openTip[i]);
        leaf[i+2]=Math.max(d.hinge[i],d.closedTip[i],d.openTip[i]);
      }
      const clamp=d.hinge.map((v,j)=>Math.max(box[j],Math.min(v,box[j+2])));
      const dist=Math.hypot(clamp[0]-d.hinge[0],clamp[1]-d.hinge[1]);
      review.at("ceiling",overlap(leaf,box)&&dist<swing[1]-swing[0]-tol?"swing_projection_check_height":"swing_reserve_only",i);
    }
    return {kind,box,center:mid(box)};
  });
  ceiling.forEach((a,i)=>{
    for(let j=0;j<i;j++)if(overlap(a.box,ceiling[j].box))reject("overlap",j,i);
  });
  for(const [role,n]of Object.entries(after)) {
    if(!n)problem.at("room","missing_"+role);
    else if(before[role]&&before[role]!==n)review.at("room","count_changed_"+role);
  }
  // Distribution checks are prompts. Count, opposition and distance do not model performance.
  const eligible=ceiling.filter((_,i)=>!invalidTiles.has(i));
  const lights=eligible.filter(x=>x.kind==="light");
  const roomCenter=mid(r),lengths=[r[2]-r[0],r[3]-r[1]];
  const bins=lengths.map(v=>Math.max(1,Math.round(v/(c.height-a.taskHeight))));
  const zones=lightZones(r,bins[0],bins[1],q.luminaire?.count);
  const lightRegions=new Set(lights.map(l=>lightZoneIndex(zones,l.box)).filter(k=>k>=0));
  if(lights.length&&(!zones.length||lightRegions.size<zones.length))review.at("room","review_light_distribution");
  if(q.luminaire?.count!==undefined&&after.light!==q.luminaire.count)problem.at("room","fixture_count");
  if(after.supply&&after.return){
    const air=eligible.filter(y=>y.kind==="supply"||y.kind==="return");
    const axes=near(lengths[0],lengths[1])?[0,1]:[lengths[0]>lengths[1]?1:0];
    if(air.some(y=>!air.some(z=>z.kind!==y.kind&&
       axes.some(k=>(y.center[k]-roomCenter[k])*(z.center[k]-roomCenter[k])<0))))review.at("room","review_air_distribution");
    if(after.supply!==after.return)review.at("room","different_air_counts");
  }
  if(q.airGap){
    const gap=q.airGap;
    ceiling.forEach((t,i)=>{
      if(t.kind==="supply")ceiling.forEach((other,j)=>{
        if(other.kind==="return"&&airDistance(t.box,other.box,gap)<gap.inches-tol)
          problem.at("ceiling","air_spacing",i,j);
      });
    });
  }
  const half=a.plateSize/2;
  const bad=new Set<number>();
  function fail(code:string,...rows:number[]){
    rows.forEach(i=>bad.add(i));problem.at("wall",code,...rows);
  }
  const wall=p.wall.map(([kind,key,x,y,z],i)=>{
    const control=kind==="switch",site=control?r:sites.find(([name])=>key===name)?.[1];
    if(control?key!=="ENTRY":!site)fail("unknown_station_or_role",i);
    const need=control||!site?undefined:serviceNeed(q,key,a);
    const height=need?need.height:a.switchHeight;
    if(z===null)fail("unknown_height",i);
    else if(height===null||!near(z,height))fail("height_assumption",i);
    if(need&&need.service!=="both"&&need.service!==kind)fail("unrequested_service",i);
    const xy=[x,y];
    const backing=sides.filter(s=>near(xy[1-axis(s)],edge(s,r)));
    if(backing.length!==1){fail("no_unique_wall",i);return;}
    const side=backing[0],j=axis(side),u=xy[j];
    if(need?.wall&&need.wall!==side)fail("wrong_wall",i);
    // An open elevation still permits a plan-only check. Use the full wall for
    // range tests and report possible interference without inventing a z value.
    const plate:Box=[u-half,z===null?0:z-half,u+half,z===null?c.height:z+half];
    if(!inside(plate,[r[j],0,r[j+2],c.height]))fail("outside_wall",i);
    if(!control&&site&&(!near(edge(side,site),edge(side,r))||
       !inside(plate,[site[j],0,site[j+2],c.height])))fail("off_service_span",i);
    if(side===d.wall&&overlap(plate,doorway))fail("door_opening",i);
    for(const e of perimeter)if(e.side===side){
      if(z===null){
        if(overlap(e.box,plate))review.at("wall","backing_height_unresolved",i);
      }else if(overlap(e.box,plate))fail("backing_overlap",i);
      else if(overlap([u-2*half,z-2*half,u+2*half,z+2*half],e.box))review.at("wall","narrow_backing_margin",i);
    }
    if(control){
      const offset=(u-d.closedTip[k])*Math.sign(d.closedTip[k]-d.hinge[k]);
      if(side!==d.wall||offset<=0)fail("switch_not_latch_side",i);
      else if(offset>a.latchOffset+a.plateSize+tol)review.at("wall","switch_reach",i);
    }
    return {kind,key,i,plate,side,u,z};
  });
  wall.forEach((v,i)=>{
    if(!v)return;
    for(let j=0;j<i;j++){
      const other=wall[j];
      if(other&&v.side===other.side&&overlap(v.plate,other.plate)){
        if(v.z===null||other.z===null)review.at("wall","plate_height_unresolved",j,i);
        else fail("plate_overlap",j,i);
      }
    }
  });
  const switches=p.wall.flatMap(([role],i)=>role==="switch"?[i]:[]);
  if(switches.length!==1)problem.at("wall",switches.length?"extra_switch":"missing_switch",...switches);
  const referenceLights=original.ceiling.filter(v=>v[0]==="light").map(([, ...b])=>mid(b));
  const stations=sites.map(([key,site],index)=>{
    const get=(kind:string)=>p.wall.flatMap(([role,id],i)=>role===kind&&id===key?[i]:[]);
    const power=get("power"),data=get("data");
    const need=serviceNeed(q,key,a);
    const pending=need.service==="unknown"||need.height===null;
    if(pending)problem.at("sites","unresolved_requirement",index);
    for(const [kind,rows]of Object.entries({power,data})){
      if(!pending&&(need.service===kind||need.service==="both")&&!rows.length)
        problem.at("sites","missing_"+kind,index);
      if(rows.length>1)problem.at("wall","duplicate_"+kind,...rows);
    }
    const viable=!pending&&[power,data].every((rows,j)=>{
      const wanted=need.service==="both"||need.service===(j?"data":"power");
      return wanted ? rows.length===1&&!bad.has(rows[0]) : !rows.length;
    });
    const v=wall[power[0]],u=wall[data[0]];
    let pair=viable&&need.service==="both";
    if(pair&&u&&v&&need.height!==null){
      const span:Box=[Math.min(u.u,v.u)-half,need.height-half,Math.max(u.u,v.u)+half,need.height+half];
      if(v.side!==u.side){problem.at("sites","pair_on_different_walls",index);pair=false;}
      else {
        if(Math.abs(v.u-u.u)<a.plateSize+a.pairClearance-tol){problem.at("sites","pair_gap",index);pair=false;}
        if((u.side===d.wall&&overlap(span,doorway))||perimeter.some(e=>e.side===u.side&&overlap(span,e.box))){
          problem.at("sites","interrupted_span",index);pair=false;
        }
      }
    }
    const [x,y]=mid(site);
    const nearest=(points:Point[])=>points.length?fixed(Math.min(...points.map(([u,v])=>Math.hypot(u-x,v-y)))):null;
    return {index,service:need.service,power,data,viable,pair,
      nearestLightCenterIn:{solver:nearest(referenceLights),proposed:nearest(lights.map(l=>l.center))}};
  });
  const defects=problem.list(),checks=review.list();
  return {...common,state: defects.length?"HOLD" as const:"REVIEW" as const,gaps: defects.map(x=>x.code),
    proposalCheck:{
      checked:true as const,defects,checks,stations,
      referenceState:baseline.state,counts:{solver:before,proposed:after,invalidTileRows:[...invalidTiles].sort((a,b)=>a-b)},
      changes:{ceiling:changes(original.ceiling,p.ceiling),wall:changes(original.wall,p.wall)},
      scope:"Zero-based proposal rows or Object.keys(sites) indices. Up to eight examples per finding. Changes use removed solver rows and added proposal rows, ignoring order. Distances use site and tile centers in plan and omit defective proposed tiles. Recheck lighting, air, operation, clearances and omitted evidence before use."
    }};
}
