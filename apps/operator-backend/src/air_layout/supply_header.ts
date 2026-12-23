import { z } from "zod";
import { rigidSectionRaw } from "./runout.js";
import type { BranchSizing } from "./supply_fit.js";

type P=[number,number];
const point=z.tuple([z.number().min(-1e6).max(1e6),z.number().min(-1e6).max(1e6)]);
export const feedAxis=z.strictObject({
  upstream:point,downstream:point,widthIn:z.number().positive().max(240),
  nearbyMains:z.array(z.tuple([point,point,z.number().positive().max(240)])).max(64).optional()
    .describe("Other main centerlines and widths in inches for terminal body screening."),
  bodyFt:z.number().positive().max(20),inletIn:z.number().positive().max(60)
}).describe("Connected medium pressure main segment in flow order, plan feet. Include measured width, box inlet-to-outlet length and inlet diameter. Evaluate relocation only when allowed.");
type Feed=z.output<typeof feedAxis>;
type Band=[number,number,number,number,number];
import {crossesLimit,type Limits} from "./route_limits.js";
type Item={limits?:Limits;obstacles?:[number,number,number,number][];box:{xy:P;out:P}; terminals:{id:string;xy:P;cfm:number}[];walls?:Band[];
  sizing:BranchSizing & {transitionFt?:number;maxFlexFt?:number;dropsFt?:[string,number][]}};
const add=(a:P,b:P,d:number):P=>[a[0]+b[0]*d,a[1]+b[1]*d];
const dot=(p:P,a:P,b:P)=>(p[0]-a[0])*b[0]+(p[1]-a[1])*b[1];
const normal=([x,y]:P):P=>[-y,x];
const man=(a:P,b:P)=>Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1]);
function touches(a:P,b:P,w:Band,soft=false){
  const i=w[0]===w[2]?0:1,j=1-i;
  if(!soft && a[i]!==b[i])return false;
  return Math.min(a[i],b[i])<=w[i]+w[4] && Math.max(a[i],b[i])>=w[i]-w[4] &&
    Math.min(a[j],b[j])<=Math.max(w[j],w[j+2]) && Math.max(a[j],b[j])>=Math.min(w[j],w[j+2]);
}

// A capped, constant section with independent side takeoffs. Keep this
// alternative separate from the fixed-box tree, including its fitting IDs.
export function headerOption(q:Item,diameters:Map<string,number>,feed?:Feed){
  const {terminals:ends,box,sizing:s,walls=[]}=q;
  if(ends.length<1||ends.length>8)return;
  const blocked=(a:P,b:P,r=0)=>crossesLimit(q.limits,a,b,r)||q.obstacles?.some(([x,y,u,v])=>
    Math.max(a[0],b[0])>=Math.min(x,u)&&Math.min(a[0],b[0])<=Math.max(x,u)&&
    Math.max(a[1],b[1])>=Math.min(y,v)&&Math.min(a[1],b[1])<=Math.max(y,v));
  const drops=new Map(s.dropsFt),limit=s.maxFlexFt;
  const minHeightIn=2+Math.max(...diameters.values());
  const allowed=s.profilesIn.filter(p=>p.length===2&&p[1]>=minHeightIn).map(p=>{
    const [w,h]=p as P,fpm=s.totalCfm*144/(w*h);
    const rate=rigidSectionRaw(fpm,2*w*h/(w+h)).frictionInWgPer100Ft;
    return {w,h,rate,fpm,cost:w*h+(String(s.outletIn)===String(p)?-48:0)};
  }).filter(p=>p.rate!==null&&p.rate<=.1&&p.fpm<=12000).sort((a,b)=>a.cost-b.cost)[0];
  if(!allowed&&ends.length!==1)return {state:"check_header_profiles",minHeightIn};
  const {w,h}=allowed??{w:s.outletIn?.[0]??minHeightIn,h:minHeightIn};
  const services=q.limits?.serviceExclusions;
  const canService=(a:P,b:P)=>!services||!crossesLimit({exclusions:services},a,b,(q.limits?.bodyWidthIn??s.outletIn?.[0]??w)/24);
  const transitionFt=String(s.outletIn)===String([w,h])?0:s.transitionFt;
  // Reserve a tangent-to-inlet straight after a swept bend. Size long
  // approaches independently of the terminal connection.
  const straight=feed?3*feed.inletIn/12:0;
  const approach=feed?s.profilesIn.filter(p=>p.length===1&&p[0]>feed.inletIn)
    .map(p=>p[0]).sort((a,b)=>a-b).find(d=>{
      const velocity=s.totalCfm*576/(Math.PI*d*d);
      return velocity<=1500&&(rigidSectionRaw(velocity,d).frictionInWgPer100Ft??Infinity)<=.18;
    }):undefined;
  const poses:{xy:P;out:P;inletReview?:boolean;inlet?:P;takeoff?:P;penalty:number}[]=[];
  const direction=box.out.map(x=>Math.abs(x)<1e-7?0:Math.sign(x)) as P;
  poses.push({xy:box.xy,out:direction,penalty:0});
  let along:P|undefined,side:P|undefined;
  if(feed){
    const {upstream:a,downstream:b}=feed;
    if((a[0]===b[0])===(a[1]===b[1]))throw Error("Supply a nonzero orthogonal main in flow order.");
    along=[Math.sign(b[0]-a[0]),Math.sign(b[1]-a[1])];
    const n=normal(along),offsets=ends.map(t=>dot(t.xy,a,n));
    const vote=offsets.reduce((v,x,i)=>v+Math.sign(x)*ends[i].cfm,0);
    const sign=Math.sign(vote||offsets.reduce((v,x)=>v+Math.sign(x),0));
    if(!sign)return {state:"review_service_side"};
    side=[sign*n[0]||0,sign*n[1]||0];
    const lo=Math.min(...ends.map(t=>dot(t.xy,a,along!)));
    const span=man(a,b),margin=feed.widthIn/24;
    const upstreamCost=(xy:P)=>Math.max(0,dot(xy,a,along!)-lo)*.65;
    poses[0]!.penalty=upstreamCost(box.xy);
    // If the original outlet lies on a straight takeoff, check that
    // approach too. Do not infer doglegs from the distance to a main.
    const fixedStation=dot(box.xy,a,along);
    if(fixedStation>=1&&fixedStation<=span-1&&direction[0]===side[0]&&direction[1]===side[1]){
      const inlet=add(box.xy,direction,-feed.bodyFt),takeoff=add(a,along,fixedStation);
      if(dot(inlet,takeoff,side)-margin>=straight){
        if(blocked(takeoff,inlet)||walls.some(v=>touches(takeoff,inlet,v)))Object.assign(poses[0]!,{inlet,takeoff,penalty:poses[0]!.penalty+60,inletReview:true});
        else Object.assign(poses[0]!,{inlet,takeoff});
      }
    }
    const stationCenter=ends.reduce((v,t)=>v+dot(t.xy,a,along!)*t.cfm,0)/ends.reduce((v,t)=>v+t.cfm,0);
    const stations=new Set([stationCenter,dot(box.xy,a,along),...Array.from({length:25},(_,i)=>lo-i/2),1,span-1,...ends.map(t=>dot(t.xy,a,along!))]);
    // Sample the service span, including gaps between closely spaced rows.
    for(const t of ends)for(const shift of [-5,-3,-2.25,2.25,3,5])stations.add(dot(t.xy,a,along)+shift);
    for(const shift of [-2,-1.5,-1,1,1.5,2])stations.add(fixedStation+shift);
    const used=new Set<number>();
    for(const f of stations){
      const d=Math.max(1,Math.min(span-1,f));
      if(span<2||used.has(d))continue;
      used.add(d);
      const takeoff=add(a,along,d);
      for(const extra of [0,1,2,3,4,5,6,6.5,7,8,10,12,15,18,20,22,24,25,26,27,28,29,30,30.5,31,31.5,32]){
        const clearance=margin+3*feed.inletIn/12+extra;
        for(const out of [along,side]){
          const elbow=out===along;
          const radius=1.5*(approach??feed.inletIn)/12;
          const reducer=approach&&approach>feed.inletIn?1:0;
          const inlet=add(add(takeoff,side,clearance),out,elbow?straight+radius+reducer:0);
          if(elbow&&clearance-margin<radius+1)continue;
          const xy=add(inlet,out,feed.bodyFt);
          const corner=add(takeoff,side,clearance);
          const sweep=(approach??feed.inletIn)/24;
          if(blocked(takeoff,corner,sweep)||blocked(corner,inlet,sweep)||blocked(inlet,xy,(q.limits?.bodyWidthIn??w)/24)||
             walls.some(v=>touches(takeoff,corner,v)||touches(corner,inlet,v)))continue;
          if(!canService(inlet,xy)||man(xy,box.xy)>42||walls.some(v=>touches(inlet,xy,v,true)))continue;
          if(feed.nearbyMains?.some(([u,v,width])=>[0,1].every(i=>
            Math.max(Math.min(u[i],v[i]),Math.min(inlet[i],xy[i]))<=
            Math.min(Math.max(u[i],v[i]),Math.max(inlet[i],xy[i]))+(width+w)/24)))continue;
          poses.push({xy,out,inlet,takeoff,penalty:upstreamCost(xy)+man(xy,box.xy)*.4+man(inlet,takeoff)+4+(elbow?5:0)});
        }
      }
    }
  }
  const choices=[];
  const flow=ends.reduce((v,t)=>v+t.cfm,0);
  if(flow<=0)return {state:"reconcile_demand"};
  const center=ends.reduce<P>((p,t)=>add(p,t.xy,t.cfm/flow),[0,0]);
  // A dedicated outlet normally needs a reducer, not a tapped plenum.
  if(ends.length===1){
    const terminal=ends[0]!,diameterIn=diameters.get(terminal.id)!;
    const drop=drops.get(terminal.id),radius=diameterIn/8;
    const alternatives=[];
    for(const pose of poses){
      const {xy,out,inlet,takeoff}=pose;
      if(!canService(inlet??xy,xy)||(feed&&(!inlet||!takeoff||pose.inletReview)))continue;
      const run=dot(terminal.xy,xy,out),offset=Math.abs(dot(terminal.xy,xy,normal(out)));
      const finish=add(xy,out,run);
      if(offset>2.5||run<(s.transitionFt??1)+1+radius)continue;
      if(blocked(xy,finish,diameterIn/24)||walls.some(v=>touches(xy,finish,v)))continue;
      if(feed&&inlet&&takeoff&&pose===poses[0]&&blocked(takeoff,inlet,(approach??feed.inletIn)/24))continue;
      const cost=run*2+offset*5+pose.penalty+(feed&&side&&dot(out,[0,0],side)<.99?10:0);
      const straightStart=inlet?add(inlet,out,-straight):undefined;
      const long=feed&&inlet&&takeoff&&man(inlet,takeoff)-feed.widthIn/24>2*straight;
      const vertical=drop!==undefined&&limit!==undefined?Math.min(4,limit,drop-radius-1):0;
      const tail=vertical>=2?vertical:undefined;
      const flex=!tail&&drop!==undefined&&limit!==undefined?horizontalTail(xy,out,terminal.xy,drop,(s.transitionFt??1)+1,limit,p=>!blocked(p,terminal.xy,diameterIn/24)&&!walls.some(v=>touches(p,terminal.xy,v,true))):undefined;
      if(offset>.01&&!flex&&(!tail||!limit||Math.hypot(tail,offset)+.5>limit||
        blocked(finish,terminal.xy,diameterIn/24)||walls.some(v=>touches(finish,terminal.xy,v,true))))continue;
      alternatives.push({...pose,cost,cap:flex?.start??finish,length:flex?man(xy,flex.start):run,straightStart,straightFt:straight,
        approachIn:long?approach??null:feed?.inletIn,loadDistanceFt:Math.hypot(run,offset),loadCenter:center,
        sizeIn:[diameterIn],taps:[],directRound:{terminal:terminal.id,diameterIn,cfm:flow,
          transitionFt:s.transitionFt??null,offsetFt:offset,verticalFlexFt:tail??null,horizontalTail:flex,reviewDrop:!tail&&!flex}});
    }
    const best=alternatives.sort((a,b)=>a.cost-b.cost)[0];
    if(best)return {state:"concept",...best,key:"Transition at the box into round duct. No side tap. Verify transition length and vertical finish."};
  }
  if(!allowed)return {state:"review_direct_round"};
  for(const pose of poses){
    const {xy,out}=pose,n=normal(out);
    if(q.limits?.serviceExclusions?.length&&!canService(pose.inlet??xy,xy))continue;
    if(q.limits&&feed&&(!pose.inlet||!pose.takeoff||pose.inletReview||blocked(pose.inlet,xy,(q.limits.bodyWidthIn??w)/24)))continue;
    if(q.limits&&pose===poses[0]&&pose.takeoff&&pose.inlet&&feed&&blocked(pose.takeoff,pose.inlet,(approach??feed.inletIn)/24))continue;
    const face=w/24+(s.tapProjectionIn??0)/12;
    const targets=ends.map(t=>({...t,u:dot(t.xy,xy,out),v:dot(t.xy,xy,n),dia:diameters.get(t.id)!}))
      .sort((a,b)=>a.u-b.u||a.id.localeCompare(b.id));
    if(targets.some(t=>Math.abs(t.v)<face+.5))continue;
    for(const length of [5,10,15,20,25,30,35])for(const priority of (ends.length>=3?[1,-1,2,-2]:[1,-1])){
      // Try preserving either side on a near-opposed pair.
      const order=targets.slice().sort((a,b)=>priority*(Math.sign(a.v)-Math.sign(b.v))||a.u-b.u);
      const cap=add(xy,out,length);
      const inside=(a:P,b:P)=>feed&&side&&Math.min(dot(a,feed.upstream,side),dot(b,feed.upstream,side))<feed.widthIn/24+w/24;
      if(blocked(xy,cap,w/24)||inside(xy,cap)||walls.some(v=>touches(xy,cap,v)))continue;
      // Relative planning weights, not an installed price. Charge for
      // five-foot rectangular pieces and avoid extra rigid elbows.
      const headerCrossing=feed?.nearbyMains?.some(([u,v,width])=>[0,1].every(i=>
        Math.max(Math.min(u[i],v[i]),Math.min(xy[i],cap[i]))<=
        Math.min(Math.max(u[i],v[i]),Math.max(xy[i],cap[i]))+(width+w)/24))??false;
      const loadDistanceFt=ends.reduce((sum,t)=>sum+t.cfm*Math.hypot(t.xy[0]-xy[0],t.xy[1]-xy[1]),0)/flow;
      let cost=9*loadDistanceFt+4*Math.hypot(xy[0]-center[0],xy[1]-center[1])+(headerCrossing?80:0)+pose.penalty+1.5*length+1.5*(length/5);
      const taps:{mainReview:boolean;terminal:string;cfm:number;diameterIn:number;at:P;stationFt:number;side:number;pad:number;elbow:P;end:P;finish:string;flexStart?:P;tailDropFt?:number;flexChordFt?:number;rigidDropFt?:number;flexPathFt?:number[][];flexLengthFt?:number}[]=[];
      for(const t of order){
        const sign=Math.sign(t.v),pad=Math.max(1,(t.dia+2)/24+.5);
        const prev=taps.filter(x=>x.side===sign).at(-1);
        const start=prev?prev.stationFt+prev.pad+pad:Math.max(1.5,pad,(transitionFt??0)+(t.dia+2)/24);
        const rest=targets.filter(r=>r!==t && targets.indexOf(r)>targets.indexOf(t) && Math.sign(r.v)===sign);
        const last=length-pad-rest.reduce((sum,r)=>sum+2*Math.max(1,(r.dia+2)/24+.5),0);
        if(last<start)break;
        const opposed=taps.filter(x=>x.side!==sign);
        const stationFt=[Math.min(last,Math.max(start,t.u-(Math.abs(priority)===2?1.5:0))),...opposed.flatMap(x=>[x.stationFt-1,x.stationFt+1])]
          .filter(u=>u>=start&&u<=last&&opposed.every(x=>Math.abs(u-x.stationFt)>=1-1e-7))
          .sort((a,b)=>Math.abs(a-t.u)-Math.abs(b-t.u))[0];
        if(stationFt===undefined)break;
        const at=add(xy,out,stationFt),elbow=add(at,n,t.v);
        const offset=man(elbow,t.xy),drop=drops.get(t.id);
        // Reserve a short vertical tail after rigid descent. The chord
        // is only a lower bound. The flex route still needs field review.
        const tail=drop===undefined?0:Math.min(4,drop);
        // Keep the handoff on the approach side of the diffuser.
        // Reserve the vertical elbow tangent on the last horizontal run.
        const descent=limit&&tail>=1?1.5*t.dia/12:0;
        const extra=Math.abs(t.v)-face-1-descent;
        // A tightly spaced array can use a vertical elbow just beyond the collar.
        const preferred=extra<0&&tail>=3&&extra>=-1.6?extra:Math.min(limit&&tail>=1&&tail<3?Math.sqrt(Math.max(1,14-tail*tail-offset*offset)):1,Math.sqrt(Math.max(0,16-offset*offset)),Math.max(0,Math.abs(t.v)-face-1-descent));
        const setback=[preferred,preferred/2,Math.min(1,preferred),0].find(d=>{
          const start=add(elbow,n,-sign*d);
          return !blocked(start,t.xy,t.dia/24)&&!walls.some(v=>touches(start,t.xy,v,true));
        })??preferred;
        const reach=Math.hypot(offset,setback);
        const handoff=add(elbow,n,-sign*setback);
        const flex=!!limit&&tail>=1&&reach<=4&&Math.hypot(reach,Math.min(3,tail))+1<=limit&& !blocked(handoff,t.xy,t.dia/24)&&
          !walls.some(v=>touches(handoff,t.xy,v,true));
        const bend=offset>.001&&!flex;
        const r=1.5*t.dia/12;
        if(blocked(at,elbow,t.dia/24)||blocked(elbow,t.xy,t.dia/24)||walls.some(v=>touches(at,elbow,v)||touches(elbow,t.xy,v))||
           (Math.abs(t.v)-face<1+r&&!(flex&&setback<0))||(bend&&offset<1+2*r))break;
        // Reserve a foot of rigid branch beyond the bell mouth and
        // before the bend tangent. A hard turn may still finish in flex.
        const free=Math.abs(t.v)-face-(bend?r:flex?setback+descent:0);
        if(free<1-1e-7||flex&&(blocked(at,handoff,t.dia/24)||walls.some(v=>touches(at,handoff,v))))break;
        const afterBend=[Math.min(2,offset-r-1-descent),.5,0].find(d=>d<=offset-r-1-descent&&
          !walls.some(v=>touches(add(t.xy,out,Math.sign(stationFt-t.u)*d),t.xy,v,true)));
        const flexStart=flex?handoff:bend&&limit&&tail>=1&&afterBend!==undefined&&
          Math.hypot(afterBend,Math.min(3,tail))+1<=limit?add(t.xy,out,Math.sign(stationFt-t.u)*afterBend):undefined;
        const useFlex=!!flexStart;

        cost+=Math.max(0,2-free)*3+Math.max(0,Math.abs(t.v)+offset-12)*1.5;
        // Do not hide a reversal through the inlet or a crossing with a
        // neighboring runout. A flex tail gets a conservative plan envelope.
        const hit=(a:P,b:P,c:P,d:P,clearance:number)=>[0,1].every(i=>
          Math.min(a[i],b[i])<Math.max(c[i],d[i])+clearance &&
          Math.max(a[i],b[i])>Math.min(c[i],d[i])-clearance);
        const path=[[add(at,n,sign*w/24),flex?handoff:elbow],[flex?handoff:elbow,t.xy]];
        if(taps.some(other=>other.side===sign && path.some(([a,b])=>{
          const clearance=(other.diameterIn+t.dia)/24;
          return hit(a,b,add(other.at,n,other.side*w/24),other.elbow,clearance)||hit(a,b,other.elbow,other.end,clearance);
        })))break;
        const mainReview=!!(inside(at,elbow)||inside(elbow,t.xy));
        if(mainReview)cost+=35;
        if(t.u<0)cost+=(18+Math.abs(t.u)*4)*Math.min(1,2*t.cfm/flow);
        cost+=Math.abs(t.v)+offset+(bend?6:0)+Math.max(0,stationFt-t.u)*2*Math.min(1,2*t.cfm/flow);
        taps.push({mainReview,terminal:t.id,cfm:t.cfm,diameterIn:t.dia,at,stationFt,side:sign,pad,elbow:flex?handoff:elbow,
          end:t.xy,finish:flex?"flex_review":bend?"radius_bend":"aligned",...(useFlex?{flexStart}:{} )});
      }
      if(taps.length!==ends.length)continue;
      const run=pose.inlet&&pose.takeoff&&feed?man(pose.inlet,pose.takeoff)-feed.widthIn/24:0;
      const long=run>2*straight;
      choices.push({cost,loadDistanceFt,loadCenter: center,headerCrossing,xy,out,cap,length,taps,...(pose.inlet&&feed?{inlet:pose.inlet,takeoff:pose.takeoff,
        inletReview:!!pose.inletReview,straightStart:add(pose.inlet,out,-straight),straightFt:straight,
        approachIn:long?approach??null:feed.inletIn}:{} )});
    }
  }
  const option=choices.sort((a,b)=>a.cost-b.cost)[0];
  if(!option)return {state:"review_layout",minHeightIn};
  for(const t of option.taps){
    const flexStart=t.flexStart,drop=drops.get(t.terminal);
    if(!flexStart||!limit||drop===undefined)continue;
    const available=drop-1-1.5*t.diameterIn/12;
    const tail=Math.min(4,available>=1?available:drop);
    const reachFt=flexStart?Math.hypot(flexStart[0]-t.end[0],flexStart[1]-t.end[1]):0;
    // A monotone S-offset with vertical tangents at both ends. Coordinates
    // are plan feet and height above the actual device collar.
    const pathFor=(z:number)=>Array.from({length:17},(_,i)=>{
      const u=i/16,k=u*u*(3-2*u);
      return [flexStart[0]+k*(t.end[0]-flexStart[0]),flexStart[1]+k*(t.end[1]-flexStart[1]),z*(1-u)];
    });
    const lengthOf=(pts:number[][])=>pts.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p[0]-pts[i][0],p[1]-pts[i][1],p[2]-pts[i][2]),0);
    let tailDropFt=tail;
    {
      let low=1,high=tail;
      for(let i=0;i<8;i++){
        const mid=(low+high)/2;
        if(lengthOf(pathFor(mid))<Math.min(4,limit!))low=mid;else high=mid;
      }
      tailDropFt=low;
    }
    const flexPathFt=pathFor(tailDropFt);
    const flexLengthFt=lengthOf(flexPathFt);
    if(available<1||flexLengthFt<2){
      const bend=t.finish==="radius_bend",origin=bend?t.elbow:t.at;
      const axis=bend?option.out:normal(option.out);
      const forward=add([0,0],axis,Math.sign(dot(t.end,origin,axis)));
      const minimum=1.02+(bend?1.5*t.diameterIn/12:w/24+(s.tapProjectionIn??0)/12);
      const direct=horizontalTail(origin,forward,t.end,drop,minimum,limit,start=>
        !blocked(start,t.end,t.diameterIn/24)&&!walls.some(v=>touches(start,t.end,v,true))&&
        !option.taps.some(other=>other!==t&&other.side===t.side&&[other.at,other.elbow].some((p,i)=>{
          const q=i?other.end:other.elbow;
          const margin=(other.diameterIn+t.diameterIn)/24;
          return [0,1].every(j=>Math.min(start[j],t.end[j])<Math.max(p[j],q[j])+margin&&
            Math.max(start[j],t.end[j])>Math.min(p[j],q[j])-margin);
        })));
      if(direct){
        if(!bend)t.elbow=direct.start;
        Object.assign(t,{horizontalHandoff:true,flexStart:direct.start,flexPathFt:direct.path,
          rigidDropFt:0,tailDropFt:drop,flexLengthFt:direct.length,
          flexChordFt:Math.hypot(drop,...direct.start.map((v,i)=>v-t.end[i]))});
        continue;
      }
    }
    if(flexLengthFt>limit)throw Error("Flex path exceeded the screened length.");
    const flexChordFt=Math.hypot(reachFt,tailDropFt);
    Object.assign(t,{...(available<1||flexLengthFt<2?{reviewDrop:true}:{}),tailDropFt,flexChordFt,flexPathFt,flexLengthFt,rigidDropFt:drop-tailDropFt});
  }
  // A lone remote pickup can continue axially in round after the last shared section.
  const ordered=option.taps.slice().sort((a,b)=>b.stationFt-a.stationFt);
  const far=ordered[0],previous=ordered[1];
  let roundEnd;
  if(far&&previous&&limit){
    const retained=Math.ceil((previous.stationFt+previous.pad)/5)*5;
    const start=add(option.xy,option.out,retained);
    const advance=dot(far.end,start,option.out);
    const finish=add(start,option.out,advance);
    const offset=man(finish,far.end),drop=drops.get(far.terminal);
    const r=far.diameterIn/8;
    if(retained<=option.length-5&&advance>=2+r&&drop!==undefined&&drop>=3+r&&
      offset<=3.1&&Math.hypot(offset,2)+.5<=limit&&
      !blocked(start,finish,far.diameterIn/24)&&!blocked(finish,far.end,far.diameterIn/24)&&
      !walls.some(v=>touches(start,finish,v)||touches(finish,far.end,v,true))){
      roundEnd={terminal:far.terminal,diameterIn:far.diameterIn,retainedFt:retained,start,finish,end:far.end,
        savedRectangularFt:option.length-retained,review:"Alternative only. Replace the last side tap. Check reducer, bend and developed flex before use."};
    }
  }
  return {state:"concept",...(roundEnd?{roundEnd}:{}),mainReview:option.headerCrossing||option.taps.some(t=>t.mainReview),minHeightIn,transitionFt:transitionFt??null,sizeIn:[w,h],...option,
    key:"Capped header alternate in plan feet. Tap stations measured from header start. Side takeoffs only. Keep rigid room for bell mouth and damper. flexPathFt samples plan X/Y and height above collar, not absolute Z. Verify actual connector elevation, bends, supports and developed length before drafting. flexStart marks a provisional flexible finish including after rigid bends. Cost is a relative ranking only. Verify inlet bend, reducer, and 3D straight. Confirm conical cutouts, end margins, discharge transition, inlet route, access and developed flex length after rigid descent. No clearance or relocation approval."};
}

// For shallow plenums, turn in the flexible tail instead of creating a
// zero-length riser. Keep the rigid run on its original axis.
export function horizontalTail(origin:P,axis:P,end:P,drop:number,minRun:number,limit:number,
  clear:(start:P)=>boolean){
  const reach=dot(end,origin,axis);
  if(drop<1||reach<=minRun+.1||limit<2)return;
  let best:{start:P;path:number[][];length:number}|undefined;
  // No need to search farther from the collar than the allowed flex.
  for(let run=Math.max(minRun,reach-Math.min(limit,6));run<=reach-.1;run+=.05){
    const start=add(origin,axis,run);
    if(Math.hypot(end[0]-start[0],end[1]-start[1],drop)>limit||!clear(start))continue;
    const lead=Math.min(1.6,(reach-run)*.8,drop*.7);
    const p=add(start,axis,lead),rise=Math.min(1.6,drop*.65);
    const path=Array.from({length:17},(_,i)=>{
      const u=i/16,m=1-u;
      const plan=start.map((v,j)=>v*m**3+3*p[j]*m*m*u+end[j]*u*u*(3-2*u));
      return [...plan,drop*m*m*(1+2*u)+3*rise*m*u*u];
    });
    const length=path.slice(1).reduce((s,v,i)=>s+Math.hypot(...v.map((x,k)=>x-path[i][k])),0);
    if(length>=2&&length<=limit&&(!best||Math.abs(length-4)<Math.abs(best.length-4)))best={start,path,length};
  }
  return best;
}
