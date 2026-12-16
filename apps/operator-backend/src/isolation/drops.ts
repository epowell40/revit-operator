import { dropInput, type DropEnd, type DropInput, type MeasuredPipe } from "../design/drop_input.js";
import { prepareWaterNode } from "../design/pipe_input.js";
import { load } from "./functions.js";
import { address, inspectOffsets, measured, sub } from "./offsets.js";

const sides=["SupplyHydronic","ReturnHydronic"] as const;
const name=(i:number)=>sides[i];
const key=(p:DropEnd)=>address(p[1],p[2]);
const ambiguous=(p:DropEnd)=>!sides.some(s=>s===p[4]);
const sameSide=(p:DropEnd,s:string)=>p[4]===s||ambiguous(p);
const distance=(a:number[],b:number[])=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const at=(p:DropEnd)=>({id:p[1],port:p[2]});

function heating(e:MeasuredPipe,v:DropInput){
  const type=e[7][0].trim(),full=type+" "+e[7][1];
  if(/\b(?:chilled|condenser|CHW[RS]?|domestic|steam|glycol)\b/i.test(full))return false;
  const supply=/\b(?:HEATING (?:HOT )?WATER SUPPLY|HHWS)\b/i.test(type);
  const ret=/\b(?:HEATING (?:HOT )?WATER RETURN|HHWR)\b/i.test(type);
  if(supply||ret)return supply!==ret&&e[4]===name(supply?0:1);
  const labels=v.approvedTypes?.filter(t=>t.systemType===type)??[];
  return labels.length===1&&labels[0].side===e[4];
}

function vertical(e:MeasuredPipe){
  const [,,far,length]=e[7],fall=far[2]-e[5][2];
  return fall>.0001&&distance(far,e[5])<=.01*fall&&Math.abs(length-Math.hypot(...sub(far,e[5])))<=.0001;
}

export function evaluateDrops(v:DropInput) {
  const {inventory:q,tolerance:t,pairedDrops:criteria}=v;
  const {level,bandFt:[lo,hi]}=q;
  if(lo>=hi||q.rows.length!==q.count)throw Error("Check the measured band and inventory count.");
  const inBand=(z:number)=>z>=lo&&z<hi;
  const all=new Map<string,DropEnd>();
  const owners=new Map<number,ReturnType<typeof prepareWaterNode>>();
  const problems=new Set<string>();
  if(!v.inventoryVerified||q.errors)problems.add("Resolve all inventory errors, services and missing competition before interpreting intent.");
  for(const r of q.rows){
    if(r[0]!=="end"){
      const n=prepareWaterNode(r);
      if(owners.has(n.id)||!["equipment","fixture"].includes(n.kind)||
        new Set(n.ports.map(c=>c.id)).size!==n.ports.length)throw Error("Use each equipment owner and physical port once.");
      if(n.incomplete||!n.level||!n.ports.length||n.ports.some(p=>p.incomplete||p.x===undefined||p.y===undefined||p.z===undefined))
        problems.add("Check incomplete equipment evidence and level assignments.");
      owners.set(n.id,n);
      continue;
    }
    if(all.has(key(r))||!inBand(r[5][2]))throw Error("Use distinct open ports with coordinates in the measured band.");
    if(r[3]<=0)problems.add("Verify levels of the open ports.");
    if(measured(r)){
      const [,,other,length,,stop,last,port,path]=r[7];
      if(r[6]!=="pipe"||ambiguous(r)||path[0]!==r[1]||new Set(path).size!==path.length||
        (stop==="open"?(last<=0||port<0||path.at(-1)!==last):last!==-1||port!==-1)||
        stop==="fork"&&path.length<2||Math.abs(length-Math.hypot(...sub(other,r[5])))>.0001)
        throw Error("Check rigid end, opposite coordinates and trace identity.");
    }
    all.set(key(r),r);
  }
  for(const e of all.values())if(owners.has(e[1])&&(!ambiguous(e)||e[6]!=="equipment"&&e[6]!=="fixture"))
    throw Error("Endpoint owner overlaps an open pipe.");
  const sameLevel=[...all.values()].filter(p=>p[3]===level);
  const inspect=inspectOffsets(all,criteria.breakWithinIn);
  const competitors=new Map<string,Set<string>>();
  const sites=new Map<string,DropEnd[]>();
  const unique=[...owners.values()].filter(n=>n.level===level);
  for(const n of unique)for(const p of n.ports){
    if(!sides.some(s=>s===p.system)||p.x===undefined||p.y===undefined||p.z===undefined||!inBand(p.z))continue;
    const xyz=[p.x,p.y,p.z];
    const eligible=sameLevel.filter(e=>e[6]!=="loose_accessory"&&sameSide(e,p.system!)&&
      Math.abs(e[5][2]-xyz[2])<=t.verticalFt&&distance(e[5],xyz)<=t.planFt);
    const k=address(n.id,p.id);
    sites.set(k,eligible);
    for(const e of eligible){
      const candidates=competitors.get(key(e))??new Set<string>();
      candidates.add(k);
      competitors.set(key(e),candidates);
    }
  }
  function breaks(e:DropEnd){
    return sameLevel.some(c=>c[1]!==e[1]&&sameSide(c,e[4])&&12*Math.hypot(...sub(c[5],e[5]))<=criteria.breakWithinIn);
  }
  type Owner=(typeof unique)[number];
  function evaluate(n:Owner,index:number){
    const sockets=n.ports.filter(p=>p.system===name(index));
    const p=sockets[0];
    if(sockets.length!==1)return {reason:"check_socket_count"};
    if(p.refs.length)return {reason:"peer_present"};
    if(p.direction?.toLowerCase()!==(index?"out":"in"))return {reason:"verify_direction"};
    const ends=sites.get(address(n.id,p.id))??[];
    const rigid=ends.filter(e=>e[6]==="pipe"&&!ambiguous(e));
    const other=ends.filter(e=>!rigid.includes(e));
    const examples=ends.slice(0,4).map(e=>({...at(e),kind:e[6]}));
    if(rigid.length!==1)return {reason:rigid.length?"competing_pipes":"no_rigid_end",examples};
    const pipe=rigid[0];
    if(competitors.get(key(pipe))?.size!==1)return {reason:"multiple_owners",examples};
    if(!measured(pipe)||!heating(pipe,v))return {reason:"check_service",examples};
    if(!vertical(pipe)||pipe[7][8].length<2||!inBand(pipe[7][2][2]))return {reason:"check_downturn",examples};
    if(breaks(pipe))return {reason:"possible_break_at_tip",examples};
    const [type,system,far,,,stop,,,path]=pipe[7];
    return {end:pipe,details:{...at(pipe),xyzFt:pipe[5],type,system,path,stop,
      fallFt:far[2]-pipe[5][2],planFt:distance(pipe[5],[p.x!,p.y!]),verticalFt:Math.abs(pipe[5][2]-p.z!),
      competingOther:other.slice(0,4).map(at),offset:stop==="open"?inspect(pipe):undefined}};
  }
  const positions=unique.map(n=>{
    const role=load("heating_supply",n)?.kind;
    const checked=sides.map((s,i)=>evaluate(n,i));
    const pair=checked.map(o=>o.end);
    const spacing=pair[0]&&pair[1]?distance(pair[0][5],pair[1][5]):undefined;
    const review=checked.some(o=>o.details?.competingOther.length);
    const status=problems.size?"inventory_hold":!role?"verify_equipment":
      checked.every(o=>o.reason==="peer_present")?"peers_present":
      checked.some(o=>o.reason)?"review_end":spacing===undefined||spacing<.0001||spacing>criteria.maxSeparationFt?"review_spacing":
      checked.some(o=>o.details?.offset)?"review_offset":review?"review_competition":
      checked.every(o=>o.details?.stop==="fork")?"paired_to_forks":"review_trace";
    return {id:n.id,mark:n.mark?.slice(0,60),role,status,spacingFt:spacing,
      sides:checked.map(({end,details,...o},i)=>({service:name(i),...(details??o)}))};
  }).sort((a,b)=>Number(a.status==="paired_to_forks")-Number(b.status==="paired_to_forks")||
    a.status.localeCompare(b.status)||a.id-b.id);
  const counts:Record<string,number>={};
  for(const p of positions)counts[p.status]=(counts[p.status]??0)+1;
  const offset=v.offset??0,shown=positions.slice(offset,offset+8);
  const summary={owners:positions.length,otherLevels:owners.size-unique.length,allOpen:all.size,
    localIntent:counts.paired_to_forks??0,counts,quantity:null,editsAuthorized:false};
  const response=()=>({summary,problems:[...problems],offset,positions:shown,
    nextOffset:shown.length+offset<positions.length?offset+shown.length:undefined,
    basis:{ref:v.ref,tolerance:t,pairedDrops:criteria},
    note:"Pairing is local drawing evidence only. Two legs end at the first forks. Review offsets, competitors and incomplete traces separately. No joining, assumptions of system continuity, confirmed load, valve count or edits. Check the full pipe_branch walks for isolation."});
  while(shown.length>1&&Buffer.byteLength(JSON.stringify(response()))>20500)shown.pop();
  return response();
}

export const dropStudy={single:true,input:dropInput,calculate:evaluateDrops,
  note:"For documented schematic heating use complete pipe_drops surveys and explicit tolerances. Distinguish paired local downward stubs from possible mid-run discontinuities. Preserve all physical gaps."};
