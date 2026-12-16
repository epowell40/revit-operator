import { finalApproach } from "../design/air_preferences.js";
import type { BalancingInput, BalancingNode as Node, BalancingPort as Port } from "./schema.js";
import type { Network, Trace } from "./trace.js";

function chord(a?: Port,b?: Port) {
  if(a?.x==null||a.y==null||a.z==null||b?.x==null||b.y==null||b.z==null)return;
  return Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
}

function span(n: Node) {
  const end=n.ports.length===2?chord(n.ports[0],n.ports[1]):undefined;
  const length=n.lengthFt;
  const inconsistent=!!length&&end!==undefined&&length+.0001<end;
  const measured=length&&!inconsistent?length:undefined;
  return {end,measured,inconsistent};
}

const trim=(ft:number)=>Number(ft.toFixed(5));

// Walk from the air device toward the branch, even on return and exhaust.
// Sum actual flex lengths, never straight-line distances in their place.
// A chord can disprove a limit or show incompatible measurements. A short
// chord alone says nothing about compliance or the shape of the connection.
function flexible(nodes: Node[],complete: boolean,limit: number){
  if(!nodes.length)return;
  let seen=0, measured=0, lower=0, inconsistent=false;
  for(const n of nodes){
    const s=span(n);
    if(s.inconsistent)inconsistent=true;
    if(s.measured!==undefined){seen++;measured+=s.measured;}
    lower+=s.measured??s.end??0;
  }
  const known=seen===nodes.length;
  const length=lower>limit+1e-8?"over_limit":inconsistent?"inconsistent":
    !complete?"route_unresolved":known?"measured_within":"unmeasured";
  return {count:nodes.length,ids:nodes.slice(0,8).map(n=>n.id),measured:seen,
    totalFt:known?trim(measured):null,lowerBoundFt:lower?trim(lower):null,
    length,inconsistent:inconsistent||undefined};
}

// Give a conservative path distance to the nearest verified manual device.
// Do not include the length of a damper body. Through a capped takeoff use
// only the traversed portion, never a full run length or a side leg.
// On a side tap the actual fitting may end on the duct wall while Revit's
// corresponding logical connector is on the main axis. Use the physical
// fitting end to avoid adding the offset to the dedicated route.
function distance(trace: Trace,start: number,end: number){
  const parts=new Map([...trace.dedicated,...trace.junctions].map(q=>[q.id,q]));
  let lower=0;
  if(start<0||end<=start||end>=trace.path.length)return;
  for(let i=start+1;i<end;i++){
    const n=parts.get(trace.path[i]);
    if(!n)return;
    const a=n.ports.find(p=>p.refs.some(r=>r.id===trace.path[i-1]));
    const b=n.ports.find(p=>p.refs.some(r=>r.id===trace.path[i+1]));
    if(!a||!b||a===b)return;
    const s=span(n);
    const toDuct=(id:number,origin:Port)=>{
      if(n.kind!=="duct"||n.ports.length<3)return origin;
      const other=parts.get(id);
      if(other?.kind!=="fitting"||!/^tap/i.test(other.partType??""))return origin;
      return other.ports.find(p=>p.id===origin.refs[0].port&&p.refs.some(r=>r.id===n.id&&r.port===origin.id));
    };
    const piece=n.kind==="flex"&&s.measured!==undefined?s.measured:
      chord(toDuct(trace.path[i-1],a),toDuct(trace.path[i+1],b));
    if(piece===undefined)return;
    lower+=piece;
  }
  return trim(lower);
}

// A broken feeder need not erase a local observation. Stop at the first
// physical tap (including a capped spur) or equipment. Do not infer the
// absence of flex past this point, infer an unlabelled service, or use this
// screen to award balancing credit.
function approach(nodes: Network["nodes"],trace: Trace) {
  const id=trace.junctions[0]?.id??(trace.boundary.kind==="equipment"?trace.boundary.id:undefined);
  const path=trace.path.slice(0,id?trace.path.indexOf(id)+1:undefined);
  const normalized=(n:Node,p:Port)=>(p.system||n.system||"").toLowerCase().replace(/[ _-]/g,"").replace(/air$/,"");
  const start=nodes.get(path[0]);
  const service=start?.ports.length===1?normalized(start,start.ports[0]):"";
  const duty=["supply","return","exhaust"].includes(service)?service:"unknown";
  const stop=id?trace.junctions.length?"first_tap":"equipment":"unverified";
  const gap={duty,leg:"unresolved",stop,stopId:id};
  const reverse=(port:Port,side:"device"|"branch")=>{
    const direction=port.direction?.trim().toLowerCase();
    return direction===((side==="device")===(duty==="supply")?"out":"in");
  };
  if(!start||duty==="unknown")return gap;
  let flex=false,duct=false;
  for(let i=1;i<path.length;i++){
    const prev=nodes.get(path[i-1]),node=nodes.get(path[i]);
    if(!node||!prev)return gap;
    const a=prev.ports.find(p=>p.refs.length===1&&p.refs[0].id===node.id);
    const b=a&&node.ports.find(p=>p.id===a.refs[0].port);
    if(!a||!b||a.incomplete||b.incomplete||b.refs.length!==1||
       b.refs[0].id!==prev.id||b.refs[0].port!==a.id||
       normalized(prev,a)!==duty||normalized(node,b)!==duty)return gap;
    if(reverse(a,"device")||reverse(b,"branch"))return {...gap,reversed:true};
    if(id===node.id){
      if(stop==="first_tap"&&(node.kind==="flex"||node.ports.some(p=>normalized(node,p)!==duty)))return gap;
      return {...gap,leg:flex?"flex":duct?"rigid":"unresolved"};
    }
    duct||=node.kind==="duct";
    flex||=node.kind==="flex";
  }
  return gap;
}

// Gross space before the first turn, tap or control. Do not sum several
// straight pieces across an elbow. A shape name is a hint only, never
// authority to install flex or to cut this segment.
function firstStraight(trace:Trace){
  const first=trace.segments[0]?.node;
  if(!first||first.ports.length!==2||first.incomplete)return;
  const before=trace.dedicated[0];
  if(trace.path[1]!==first.id&&!(trace.path[2]===first.id&&before?.kind==="fitting"&&
      before.ports.length===2&&before.partType?.toLowerCase()==="transition"))return;
  const s=span(first);
  if(!s.measured||!s.end||Math.abs(s.measured-s.end)>.0001)return;
  const sectionHint=/^round duct$/i.test(first.family??"")?"round":
    /^rectangular duct$/i.test(first.family??"")?"rectangular":"unknown";
  return {segmentId:first.id,spanFt:trim(s.measured),sectionHint};
}

// A multiport duct may begin upstream of the first physical tap. Keep the
// distance to the owner distinct from this centerline extension. Accept
// only entry at an end of a measured straight with collinear ports.
function toTap(nodes:Network["nodes"],trace:Trace){
  if(trace.boundary.kind!=="shared")return;
  const main=nodes.get(trace.boundary.id);
  const previous=trace.path.at(-2);
  if(main?.kind!=="duct"||!main.lengthFt||main.ports.length<3||main.incomplete||
     trace.path.at(-1)!==main.id||main.ports.some(p=>p.incomplete||p.refs.length!==1))return;
  const ends=main.ports.filter(p=>p.refs[0].id===previous);
  if(ends.length!==1)return;
  const start=ends[0];
  const projected=main.ports.filter(p=>p!==start).map(p=>({p,d:chord(start,p)??-1})).sort((a,b)=>a.d-b.d);
  const far=projected.at(-1)!,near=projected[0];
  if(near.d<=.0001||Math.abs(far.d-main.lengthFt)>.0001)return;
  for(const {p,d} of projected.slice(0,-1)){
    if(d>=far.d-.0001||p.x==null||p.y==null||p.z==null)return;
    if(["x","y","z"].some(k=>{
      const key=k as "x"|"y"|"z";
      return Math.abs(p[key]!-(start[key]!+d/far.d*(far.p[key]!-start[key]!)))>.0001;
    }))return;
  }
  const ref=near.p.refs[0];
  const tap=nodes.get(ref.id);
  if(tap?.kind!=="fitting"||tap.incomplete||!/^tap/i.test(tap.partType??""))return;
  const peer=tap.ports.find(p=>p.id===ref.port);
  if(!peer||peer.incomplete||peer.refs.length!==1||peer.refs[0].id!==main.id||peer.refs[0].port!==near.p.id)return;
  return {mainId:main.id,tapId:tap.id,additionalAxisFt:trim(near.d)};
}

export function checkConnection(input: BalancingInput,network: Network,trace: Trace,terminalId: number,manuals: number[],
  provision: string,proposedSegment?: number){
  const rule=input.connectionRules?.find(x=>x.terminalIds.includes(terminalId))?.rule;
  const policy=finalApproach(rule);
  const localLeg=approach(network.nodes,trace);
  const run=trace.dedicated;
  const flex=run.filter(n=>n.kind==="flex");
  const branchedFlex=trace.junctions.some(n=>n.kind==="flex");
  const through=!input.incomplete&&!branchedFlex&&!("reversed" in localLeg)&&
    (trace.boundary.kind==="equipment"||trace.boundary.kind==="shared");
  const hasDuct=trace.segments.length||trace.junctions.some(n=>n.kind==="duct");
  const route=!through?"unresolved":flex.length?"flex_present":hasDuct?"rigid_only":"no_duct_evidence";
  const first=flex[0];
  const flexAt=first?trace.path.indexOf(first.id):-1;
  const direct=flexAt===1;
  const fittings=first&&flexAt>1&&trace.path.slice(1,flexAt).every(id=>
    run.some(n=>n.id===id&&n.kind==="fitting")&&!manuals.includes(id));
  const position=first?(direct?"direct":fittings?"via_fittings":"upstream"):undefined;
  const measure=flexible(flex,through,policy.maxFlexFt);
  const local=provision==="manual"||provision==="manual_and_face";
  const manual=local?manuals[0]:undefined;
  const at=manual?trace.path.indexOf(manual):-1;
  const far=trace.segments.at(-1)?.node.id;
  const farther=manual&&far&&trace.path.indexOf(far)>at?far:undefined;
  const near=manual?trace.segments.find(s=>s.node.id===trace.path[at-1]):undefined;
  const preceding=near?span(near.node):undefined;
  const straight=preceding?.end!=null&&preceding.measured!=null&&
    Math.abs(preceding.end-preceding.measured)<=.0001?trim(preceding.measured):null;
  const checks:string[]=[];
  if(!through)checks.push("resolve_path");
  if("reversed" in localLeg)checks.push("verify_air_direction");
  if(!rule)checks.push("verify_flex_permission");
  if(branchedFlex)checks.push("inspect_branched_flex");
  if(flex.length){
    if(rule?.flex==="rigid_required")checks.push("flex_conflicts_with_detail");
    else if(measure?.length==="over_limit")checks.push("reduce_flex_length");
    if(measure?.inconsistent)checks.push("reconcile_flex_length");
    if(measure?.measured!==flex.length)checks.push("measure_flex_length");
    if(flex.length>1)checks.push("review_multiple_flex_sections");
    if(position==="upstream")checks.push("review_rigid_device_end");
    checks.push("verify_straight_supported_approach");
  }else if(localLeg.leg==="rigid"&&rule?.flex!=="rigid_required"){
    checks.push(rule?"consider_short_flex":"consider_short_flex_if_permitted");
  }else if(route==="no_duct_evidence")checks.push("verify_connection_detail");
  if(manual){
    if(at===1||first&&at<flexAt)checks.push("review_damper_at_device_end");
    if(farther)checks.push("compare_branch_side_location");
    checks.push("verify_adjustment_access");
  }
  if(proposedSegment)checks.push("verify_takeoff_clearances_and_access");
  const branchDistance=through&&manual?distance(trace,at,trace.path.length-1):undefined;
  return {route,position,...localLeg,flex:measure,...policy,
    firstStraight:localLeg.leg==="rigid"?firstStraight(trace):undefined,
    manual:manual?{id:manual,pathLowerBoundFt:distance(trace,0,at)??null,
      adjacentDeviceSideStraightFt:straight,
      branchSideLowerBoundFt:branchDistance??null,
      firstTap:branchDistance!==undefined?toTap(network.nodes,trace):undefined,
      compareSegmentId:farther}:undefined,
    checks};
}
