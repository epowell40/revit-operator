import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { confirmed } from "../design/air_input.js";
import { evaluateTerminal } from "./index.js";
import { Network } from "./trace.js";
import { balancingInput, type BalancingNode, type BalancingInput, type BalancingEvidence } from "./schema.js";

const id=z.int().positive();
const n=z.int().nonnegative();
const bounded=z.number().min(-1e7).max(1e7);
const word=z.string().max(240);
const flag=z.union([z.literal(0),z.literal(1)]);
const descriptor=z.tuple([z.enum(["terminal","duct","flex","equipment","accessory","fitting","other"]),
  z.int(),word,word,word,word,word]);
const code=z.tuple([z.string().max(64),z.string().max(64),flag]);
const port=z.array(n).min(2).max(18);
const compact=z.tuple([id,n,z.string().max(80),flag,z.array(port).max(64)]);
const page=z.strictObject({
  schema:z.literal("operator.air-floor.v1"),source:n,level:id,phase:id,
  bandFt:z.tuple([bounded,bounded]).nullable(),total:id,unlocated:n,offset:n,selected:id.max(320),
  count:id.max(4400),types:id.max(1024),codes:n.max(512),page:id.max(8),pages:id.max(8),
  stamp:n.max(2147483646),cut:z.boolean(),records:z.array(z.array(z.unknown()).max(7)).min(1).max(2200)
});
const settings=z.strictObject({
  confirmedTypes:confirmed.optional().describe("Applicable project catalog for this source. Validate each type and function first. Unseen type IDs are reported."),
  readFaceRemarks:z.boolean().optional().describe("Read exact OBD remarks on measured terminal types only, with explicit project support."),
  notes:balancingInput.shape.notes,singleUnitPolicy:balancingInput.shape.singleUnitPolicy,
  report:z.enum(["priority","all","connections"]).optional(),start:n.max(320).optional()
});
const input=settings.extend({packets:z.array(page).min(1).max(8)});
type Floor=z.output<typeof input>;
const fail=()=>new Error("Use an intact ordered series of air_floor pages from one scope. Check the series, selected targets, type and connector indices.");
const distinct=(rows:unknown[])=>new Set(rows.map(r=>JSON.stringify(r))).size===rows.length;

export function floorFromReads(packets:unknown[],shared:Record<string,unknown>){
  if(!settings.safeParse(shared).success)throw new Error("Use only confirmedTypes, readFaceRemarks, notes, singleUnitPolicy, report and start for air_floor.");
  return {input:{method:"air_floor",items:[{packets}],shared},context:{sourceBasis:"Ordered floor survey. Remeasure selected branches for dimensions."}};
}

function unpack(packets:Floor["packets"]){
  // A stamp detects mixed or edited pages. The assignment separately checks
  // authorized read provenance, current document and absence of intervening writes.
  const {records:ignored,page:ignore,...base}=packets[0];
  if(base.pages!==packets.length||base.offset+base.selected>base.total||base.selected>base.count||
     base.bandFt&&(base.bandFt[1]<=base.bandFt[0]||base.bandFt[1]-base.bandFt[0]>100))throw fail();
  let stamp=1;
  const records=packets.flatMap(({records,page,...scope},i)=>{
    if(page!==i+1||!isDeepStrictEqual(scope,base))throw fail();
    for(const r of records){
      const s=JSON.stringify(r);
      for(let j=0;j<s.length;j++)stamp=(stamp*131+s.charCodeAt(j))%2147483647;
    }
    return records;
  });
  if(stamp!==base.stamp||records.length!==base.types+base.codes+base.count)throw fail();
  const types=records.slice(0,base.types).map(t=>descriptor.parse(t));
  const codes=records.slice(base.types,base.types+base.codes).map(c=>code.parse(c));
  if(!distinct(types)||!distinct(codes))throw fail();
  const terminalIds:number[]=[],usedTypes=new Set<number>(),usedCodes=new Set<number>();
  const index=new Map<number,{typeId:number;remark:string;descriptor:number}>();
  const nodes=records.slice(base.types+base.codes).map((r,i):BalancingNode=>{
    const [key,tid,mark,incomplete,ends]=compact.parse(r);
    if(!types[tid]||index.has(key)||!incomplete&&!ends.length)throw fail();
    usedTypes.add(tid);
    const [kind,typeId,family,type,description,partType,remark]=types[tid];
    if(i<base.selected){
      if(kind!=="terminal"||i&&key<=terminalIds[i-1])throw fail();
      terminalIds.push(key);
    }
    index.set(key,{typeId,remark,descriptor:tid});
    const ports=ends.map(([id,c,...peers])=>{
      if(!codes[c]||peers.length%2)throw fail();
      usedCodes.add(c);
      const [direction,system,bad]=codes[c];
      const refs=[];
      for(let j=0;j<peers.length;j+=2){
        if(!peers[j])throw fail();
        refs.push({id:peers[j],port:peers[j+1]});
      }
      return {id,direction,system,incomplete:!!bad,refs};
    });
    return {id:key,kind,family,type,description,partType,typeRemarks:kind==="terminal"?remark:undefined,mark,incomplete:!!incomplete,ports};
  });
  if(usedCodes.size!==codes.length||usedTypes.size!==types.length)throw fail();
  // Equipment ports can lead beyond a walk. A lost intermediate element
  // anywhere else needs to be explicit. Never assume it is an open end.
  if(!base.cut)for(const node of nodes){
    if(node.kind==="equipment"||node.kind==="other"||node.kind==="terminal"&&!terminalIds.includes(node.id))continue;
    if(node.ports.some(p=>p.refs.some(r=>!index.has(r.id))))throw fail();
  }
  return {base,terminalIds,nodes,index};
}

function calculate(cfg:Floor){
  const {base,terminalIds,nodes,index}=unpack(cfg.packets);
  const catalog=new Map((cfg.confirmedTypes??[]).map(q=>[q.typeId,q]));
  if(catalog.size!==(cfg.confirmedTypes??[]).length||cfg.confirmedTypes?.some(v=>v.source!==base.source))
    throw new Error("Use unique confirmedTypes for the selected source.");
  const evidence=new Map<number,BalancingEvidence>(),seen=new Map<number,number>();
  for(const node of nodes){
    const {typeId,descriptor}=index.get(node.id)!;
    const item=catalog.get(typeId);
    if(!item)continue;
    if(node.kind!=="accessory"&&node.kind!=="fitting"||!node.family||!node.type||node.incomplete||
       seen.has(typeId)&&seen.get(typeId)!==descriptor)
      throw new Error("Check the role, completeness or consistency of type "+typeId);
    seen.set(typeId,descriptor);
    evidence.set(node.id,{id:node.id,role:item.role,ref:item.ref});
  }
  const notes=[...cfg.notes??[]];
  if(notes.some(r=>!distinct(r.terminalIds)||r.terminalIds.some(id=>!terminalIds.includes(id))))
    throw new Error("Limit each note to specific selected air terminals in this series.");
  const network=new Network(nodes);
  if(cfg.readFaceRemarks)for(const id of terminalIds){
    const {typeId,remark}=index.get(id)!;
    if(typeId>0&&!network.nodes.get(id)!.incomplete&&/^OBD$/i.test(remark))
      notes.push({terminalIds:[id],ref:"Source "+base.source+" type "+typeId+" remark",text:"OBD"});
  }
  const batch:BalancingInput={nodes,terminalIds,notes,incomplete:base.cut,singleUnitPolicy:cfg.singleUnitPolicy};
  const results=terminalIds.map(id=>evaluateTerminal(batch,network,id,evidence));
  const groups={
    local:results.filter(t=>t.provision!=="unresolved"&&t.provision!=="exception"),
    single:results.filter(t=>t.status==="exception"),
    propose:results.filter(t=>t.status==="missing"),
    hold:results.filter(t=>t.status!=="missing"&&t.provision==="unresolved")
  };
  if(Object.values(groups).reduce((s,a)=>s+a.length,0)!==results.length)throw Error("Resolve inconsistent controls before reporting.");
  const ids=(rows:typeof results)=>rows.map(x=>x.terminalId);
  const counts=(rows:typeof results,key:(r:typeof results[number])=>string)=>{
    const out=new Map<string,number>();
    for(const x of rows){const k=key(x);out.set(k,(out.get(k)??0)+1);}
    return Object.fromEntries(out);
  };
  // The local decision and continuity are independent. Make the overlap and
  // the next useful checks visible without a second survey of the same graph.
  const incomplete=results.filter(t=>!t.routeComplete);
  const evidenceHolds=groups.hold.filter(t=>t.routeComplete);
  const upstreamHolds=groups.hold.filter(t=>!t.routeComplete);
  const sameBoundary=new Map<number,number>();
  for(const t of incomplete){
    const key=t.boundary.cutId??t.boundary.id;
    sameBoundary.set(key,(sameBoundary.get(key)??0)+1);
  }
  const recurring=[...sameBoundary].filter(([,n])=>n>1).sort(([a,x],[b,y])=>y-x||a-b);
  const options=groups.hold.filter(t=>t.volumeOption);
  // Include the option even on a disconnected run. Preserve disjoint
  // primary counts and do not bury the schedule question on a later page.
  const heldByPriority=[...options,...evidenceHolds.filter(t=>!t.volumeOption),...upstreamHolds.filter(t=>!t.volumeOption)];
  const priority=[...groups.propose,...heldByPriority];
  const routes=counts(results,t=>t.connection.route);
  const legs=[...new Set(results.map(t=>t.connection.duty))].sort().map(duty=>{
    const rows=results.filter(t=>t.connection.duty===duty);
    return {duty,count:rows.length,observed:counts(rows,t=>t.connection.leg),
      flexSeen:rows.filter(t=>t.connection.flex).length};
  });
  const detail=cfg.report==="all"?results:cfg.report==="connections"?
    [...results].sort((a,b)=>Number(a.connection.leg==="flex")-Number(b.connection.leg==="flex")):priority;
  const start=cfg.start??0;
  if(start>detail.length)throw Error("Resume at the returned next start for the same report.");
  const cases=detail.slice(start,start+12).map(t=>({
    terminal:t.terminalId,typeId:index.get(t.terminalId)!.typeId,provision:t.provision,status:t.status,
    typeRemarks:index.get(t.terminalId)!.remark||undefined,reason:t.reason,boundary:t.boundary,manualIds:t.manualIds.slice(0,8),manualCount:t.manualCount,
    nextCheck:t.nextCheck,volumeOption:t.volumeOption,checkSegment:t.suggestion?.segmentId,
    duty:t.connection.duty,leg:t.connection.leg,route:t.connection.route,flexPosition:t.connection.position,compareSegment:t.connection.manual?.compareSegmentId
  }));
  const next=base.offset+base.selected;
  const manuals=groups.local.flatMap(r=>r.manualIds);
  return {
    source:base.source,level:base.level,phase:base.phase,bandFt:base.bandFt,total:base.total,offset:base.offset,
    nextOffset:next<base.total?next:null,unlocatedInSource:base.unlocated,cut:base.cut,components:base.count,
    selectionCheck:base.unlocated ? (base.bandFt ?
      "Missing locations across the source. Reconcile with the plan before counting the whole floor." :
      "Missing level assignments across the source. This level filter can omit devices and include other floors. Recheck with a verified host band_ft from sources and compare IDs to the plan. Do not sum both selections.") : undefined,
    summary:{selected:results.length,local:groups.local.length,oneDevice:groups.single.length,
      proposed:groups.propose.length,unresolved:groups.hold.length,localBasis:counts(groups.local,q=>q.provision),
      incompleteRoutes:incomplete.length,
      manualIds:new Set(manuals).size,repeatedManualIds:new Set(manuals).size!==manuals.length,
      uncertainReason:counts(groups.hold,t=>t.reason),boundary:counts(results,q=>q.boundary.kind)},
    connections:{
      legs,routes,position:counts(results.filter(t=>!!t.connection.flex),t=>t.connection.position!),
      scope:"Legs stop at first tap or equipment. flexSeen counts observed flex on traced runs even with an upstream gap. Routes require a shared branch or equipment. Rigid legs prompt review when permitted. For length, approach, access or damper location use air_branch. No automatic replacements."
    },
    upstream:{
      alreadyLocal:groups.local.filter(t=>!t.routeComplete).length,held:upstreamHolds.length,
      repeatedBoundaries:recurring.length,mostFrequent:recurring.slice(0,6).map(([id,devices])=>({id,devices}))
    },
    volumeOptions:options.length?{
      total:options.length,fromScopedNote:options.filter(t=>t.volumeOption==="scoped_note").length,
      incompleteRoutes:options.filter(t=>!t.routeComplete).length,ids:ids(options),
      basis:"Inside heldIds. Verify the exact schedule option, inlet and module before crediting a volume control. Preserve upstream breaks independently."
    }:undefined,
    missingIds:ids(groups.propose),heldIds:ids(heldByPriority),otherHolds:ids(evidenceHolds),
    unusedTypes:[...catalog.keys()].filter(k=>!seen.has(k)),
    report:cfg.report??"priority",start,next:start+cases.length<detail.length?start+cases.length:null,cases,
    scope:"Summary covers this entire selection. next pages detail only. nextOffset continues inventory. Count OBD plus manual once. Upstream counts overlap the local and held groups. Check unlocated devices. Check missingIds with air_branch, and otherHolds (a subset of heldIds with complete routes) against project evidence. Group open paths and conflicts by cause. Verify fit and access before editing."
  };
}

export const airFloorStudy={
  single:true,
  note:"One level or selected range of physical air-device connections. Use retained air_floor pages. Optional report all for per-terminal evidence or connections for a flex and rigid overview with unconfirmed and rigid routes first. Use next as shared.start on those same reads. nextOffset requests a new survey for the remaining inventory.",
  input,calculate
};
