import {z} from "zod";
import {reduceFeedTree} from "./feed_tree.js";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const port=z.int().min(0).max(2147483647);
const tick=z.int().min(-2048000000).max(2048000000);
const inch=z.number().min(1).max(240);
const section=z.union([z.tuple([inch]),z.tuple([inch,inch])]).nullable();
const direction=z.union([z.literal(1),z.literal(-1),z.literal(0),z.null()]);
const peer=z.int().min(-Number.MAX_SAFE_INTEGER).max(1024);
const origin=z.int().min(0).max(4095);
const cfm=z.number().min(0).max(1e6).nullable();
// Positive peer is a one-based row. Zero means open. A negative owner
// with a peer port is outside the trace. [-1,null] means unresolved.
const columns=[port,origin,direction,peer,port.nullable()] as const;
const end=z.union([z.tuple(columns),z.tuple([...columns,cfm,section]),
  z.tuple([...columns,z.null(),z.null(),z.literal(1)])]);
const owner=z.tuple([id,z.enum(["s","d","f","a","c","v","u"]),section,z.array(end).min(1).max(128)]);
const feet=z.number().min(-1e6).max(1e6);
const input=z.strictObject({
  source:z.literal("supply_ports_v1"),
  phaseId:id,levelId:id,bandFt:z.tuple([feet,feet]),selected:z.array(id).min(1).max(64),
  root:z.tuple([id,port]),
  points:z.array(z.tuple([tick,tick,tick])).min(1).max(4096),
  rows:z.array(owner).min(1).max(1024),
  offset:z.int().min(0).max(4095).optional()
});

function check(test:unknown):asserts test{
  if(!test)throw Error("Supply read lacks a consistent root, station, profile, equipment list or mate. Repeat the survey on the current branch.");
}

// Decode only the structure of the measurement. The reducer checks actual
// endpoint reciprocity and reachable topology, including cycles and gaps.
export function decodeSupplyInput(q:z.output<typeof input>){
  const {rows,root,selected,bandFt:[lo,hi]}=q;
  check(hi>lo&&hi-lo<=100&&new Set([root[0],q.phaseId,q.levelId,...selected]).size===selected.length+3);
  check(rows[0][0]===root[0]&&rows[0][1]==="s"&&rows[0][3].length===1&&rows[0][3][0][0]===root[1]);
  const owners=new Set(rows.map(r=>r[0]));
  check(owners.size===rows.length&&!owners.has(q.levelId)&&!owners.has(q.phaseId));
  const used=new Set<number>(),reached=new Set<number>();
  let count=0;
  const nodes=rows.map(([key,kind,size,ports],i)=>{
    check((kind==="s")===(i===0)&&(kind==="d")===(size!==null));
    if(kind==="v"){
      check(selected.includes(key)&&ports.length===2&&ports.some(p=>p[2]===1)&&ports.some(p=>p[2]===-1));
      reached.add(key);
    }else check(kind==="u"||!selected.includes(key));
    const sized=kind==="v"||kind==="s";
    const ids=new Set<number>();
    const members=ports.map(p=>{
      const [index,at,dir,link,mate]=p;
      check(++count<=4096&&!ids.has(index)&&at<q.points.length&&sized===(p.length===7));
      ids.add(index);used.add(at);
      const [x,y,z]=q.points[at].map(n=>n/2048);
      check(z>=lo-1/4096&&z<=hi+1/4096);
      if(kind==="s")check(link>0&&(dir===0||dir===1));
      if(mate===null)check(link===0||link===-1);
      else check(link!==0&&link<=rows.length&&(link>0?link!==i+1:!owners.has(-link)));
      const target=link>0?rows[link-1][0]:mate!==null?-link:link===0?null:-1;
      const out:unknown[]=[index,x,y,z,dir,p[5]??null,target,mate];
      if(p.length>5)out.push(p[6]);
      if(p.length===8)out.push(1);
      return out;
    });
    return [key,kind,size,members];
  });
  check(used.size===q.points.length);
  return {network:{root,rows:nodes},unreached:selected.filter(k=>!reached.has(k))};
}

export const supplyTreeStudy={
  input,maxBatch:1,
  calculate(q:z.output<typeof input>){
    const {network,unreached}=decodeSupplyInput(q);
    return {scope:{root:q.root,phaseId:q.phaseId,levelId:q.levelId,bandFt:q.bandFt,
        listed:q.selected.length,notTracedAsUnits:unreached},
      report:reduceFeedTree(network,{offset:q.offset??0}),
      limits:"One selected supply outlet and stated unit list. Untraced units can be on another feed. Inlet readings are provisional, including when the discharge is open. Check planned demand, discharge connections, other branches, fittings and clearances separately. No delivered airflow or sizing approval."};
  },
  note:"Choose a supply outlet toward the units. Use operator_survey_design supply_tree first and pass its readOperationId alone. For the next page use resultOffset with the same read. Review physical feed paths, open ends, reductions that grow again, return bends and provisional straight-run rates before editing. Confirm unserved demand with the roster and schedules."
};
