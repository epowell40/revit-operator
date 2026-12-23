import {z} from "zod";
import {flexLimitFt} from "../design/air_preferences.js";
import {serviceShapes} from "./duct_service.js";
import {wallWindow} from "./wall_pass.js";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const ref=z.int().nonnegative();
const point=z.number().min(-1e7).max(1e7);
const service=z.enum(["S","R","E","?"]);
const tip=z.tuple([id,service,point,point,point,z.number().min(0).max(240),
  z.enum(["open","rigid","flex","trace"]),ref,ref,ref,ref,z.string().max(72)]);
const ceiling=z.tuple([ref,id]);
export const tipShapes={
  devices:z.array(tip).max(64).default([]).describe("Measured device [ID,S/R/E/?,x,y,z,round dia in or 0 for rectangular,immediate peer kind,peer or 0,ceiling source,ceiling ID,type ID,cue]. Zero ceiling ID and type mean unknown. Source 0 = host."),
  flexEnds:z.array(z.tuple([id,z.int().min(1).max(3)])).max(64).default([])
    .describe("Survey [flex ID,free end mask]. 1 first, 2 last, 3 both."),
  flexPolicy:z.strictObject({
    ref:z.string().trim().min(1).max(160),
    services:z.array(z.enum(["S","R","E"])).max(3).describe("Only these project services use short flex. Omitted services require rigid final connections."),
    maxFt:z.number().positive().max(flexLimitFt).default(flexLimitFt),
    accessible:z.array(ceiling).max(64).default([]).describe("Checked accessible [source,type] pairs. Separate linked models even for equal type IDs."),
    hard:z.array(ceiling).max(64).default([]),
    rectangularGrilles:z.boolean().default(false).describe("Allow a rigid rectangular run to a rectangular return or exhaust grille or a square-to-round fitting there. Flex downstream of the fitting still requires a permitted service, accessible path and length check."),
    hardWithPanel:z.boolean().default(false).describe("Only when the project permits flex above a hard ceiling with verified panel access."),
    panels:z.array(z.strictObject({device:id,source:ref,ceilingId:id,panelId:id,ref:z.string().trim().min(1).max(160)})).max(64).default([])
      .describe("Documented panel access and reach for each specific device and host. A nearby panel alone is insufficient.")
  }).optional().describe("Cite the scope and confirm ceiling types. Type names alone cannot permit flex.")
};
const fields={...serviceShapes,...wallWindow,...tipShapes};
type Q=z.output<z.ZodObject<typeof fields>>;
type Hit={id:number;outside?:boolean;walls?:string[];more?:number};
function check(ok:unknown):asserts ok{
  if(!ok)throw Error("Check device ports, ceiling evidence, same-survey flex and distinct project rules.");
}
export function reviewTips(q:Q,issues:Hit[]){
  const policy=q.flexPolicy;
  const hard=new Set(policy?.hard.map(v=>v.join("/")));
  const accessible=new Set(policy?.accessible.map(v=>v.join("/")));
  if(policy)check(hard.size===policy.hard.length&&accessible.size===policy.accessible.length&&
    ![...hard].some(k=>accessible.has(k))&&new Set(policy.services).size===policy.services.length);
  const panels=new Map(policy?.panels.map(p=>[p.device,p]));
  if(policy){
    check(panels.size===policy.panels.length);
    for(const [k,p] of panels){
      const d=q.devices.find(row=>row[0]===k);
      check(policy.hardWithPanel&&d&&p.source===d[8]&&p.ceilingId===d[9]&&
        p.ceilingId!==p.panelId&&hard.has(d[8]+"/"+d[10])&&d[1]!=="?"&&policy.services.includes(d[1]));
    }
  }
  const legs=new Map(q.flex.map(v=>[v[0],v]));
  const masks=new Map(q.flexEnds);
  check(masks.size===q.flexEnds.length);
  for(const [id,n] of masks)check(legs.get(id)?.[4]===(n===3?2:1));
  const types=new Map<string,{source:number;type:number;cue:string;count:number;basis:string}>();
  const hosts=new Map<string,number>();
  const used=new Map<string,number>();
  const candidates=q.devices.map(([,s,x,y,z,d,p,peer])=>{
    const found:{key:string;id:number}[]=[];
    if(p!=="flex"&&p!=="open")return found;
    for(const [key,kind,,diameter,,path]of q.flex){
      if(p==="flex"&&key!==peer||kind!==s||kind==="?"||!d||Math.abs(diameter-d)>.001)continue;
      for(const side of [1,2]){
        const mask=masks.get(key);
        if(!mask&&legs.get(key)![4]!==0)continue;
        const pt=side===1?path[0]:path.at(-1)!;
        if(Boolean((mask??0)&side)!==(p==="open")||Math.hypot(pt[0]-x,pt[1]-y,pt[2]-z)>.0001)continue;
        const k=key+"/"+side;used.set(k,(used.get(k)??0)+1);
        found.push({key:k,id:key});
      }
    }
    return found;
  });
  const rows=q.devices.map(([id,s,x,y,z,,peer,peerId,link,host,type,cue],i)=>{
    check((peer==="open")===(peerId===0)&&id!==peerId&&((type&&host)||(!host&&!type&&!link)));
    const k=link+"/"+type;
    const inside=q.wallAreaFt&&q.wallBandFt&&x>=q.wallAreaFt[0]&&x<=q.wallAreaFt[2]&&
      y>=q.wallAreaFt[1]&&y<=q.wallAreaFt[3]&&z>=q.wallBandFt[0]&&z<=q.wallBandFt[1];
    const basis=type&&hard.has(k)?"hard":type&&accessible.has(k)?"accessible":"verify";
    if(type){
      const t=types.get(k)??{source:link,type,cue,count:0,basis};
      const hk=link+"/"+host;
      check(t.cue===cue&&(!hosts.has(hk)||hosts.get(hk)===type));
      t.count++;types.set(k,t);hosts.set(hk,type);
    }
    const match=candidates[i];
    const pair=match.length===1&&used.get(match[0].key)===1?match[0].id:0;
    const flex=legs.get(pair);
    const why:string[]=[];
    if(s==="?")why.push("service");
    if(!policy)why.push("project");
    if(!inside||q.wallHeld||!q.wallsFt)why.push("coverage");
    if(basis==="verify")why.push(type?"ceiling_type":"ceiling_host");
    const gypsum=/\b(GWB|GYPSUM|PLASTER)\b/i.test(cue);
    if(gypsum&&basis!=="hard")why.push("hard_cue");
    if(peer==="trace")why.push("trace");
    if(peer==="flex"&&!pair)why.push("measure_flex");
    if(peer==="open")why.push(match.length&&!pair?"ambiguous":"open");
    const rectangle=policy?.rectangularGrilles&&(s==="R"||s==="E")&&q.devices[i][5]===0;
    if(rectangle&&peer==="flex")why.push("check_connector_or_boot");
    const rigid=basis==="hard"&&!policy?.hardWithPanel||!!policy&&s!=="?"&&!policy.services.includes(s);
    const conditional=!rigid&&!rectangle&&basis==="hard"&&!!policy?.hardWithPanel&&!panels.has(id);
    if(conditional)why.push("confirm_panel");
    const intent=rectangle?"rectangular_or_boot":rigid?"rigid":conditional?"panel_check":policy&&s!=="?"&&
      (basis==="accessible"&&!gypsum||panels.has(id))?"short_flex":"verify";
    if(intent==="short_flex"&&!q.devices[i][5])why.push("check_connector_or_boot");
    if(rigid&&(peer==="flex"||pair))why.push("replace_flex");
    if(intent==="short_flex"&&peer==="rigid")why.push("rigid_at_device");
    if(flex){
      const issue=issues.find(w=>w.id===pair);
      if(flex[2]>(policy?.maxFt??flexLimitFt)+1e-5)why.push("length");
      if(flex[4])why.push("open_flex");
      if(issue?.walls?.length||issue?.more)why.push("wall");
      if(issue?.outside&&!why.includes("coverage"))why.push("coverage");
    }
    return {id,s,peer,peerId,pair,intent,why,rigid,rectangle};
  });
  return {count:rows.length,ref:policy?.ref,types:[...types.values()],
    unhosted:q.devices.filter(v=>!v[9]).map(v=>v[0]),
    directFlex:rows.filter(v=>v.peer==="flex").length,
    possibleEnds:rows.filter(v=>v.peer==="open"&&v.pair).length,
    open:rows.filter(v=>v.peer==="open").length,
    rigid:rows.filter(v=>v.rigid).length,
    rectangularOrBoot:rows.filter(v=>v.rectangle).map(v=>v.id),
    shortFlex:rows.filter(v=>v.intent==="short_flex").length,
    panelCheck:rows.filter(v=>v.intent==="panel_check").length,panelEvidence:[...panels.values()].map(p=>[p.device,p.source,p.ceilingId,p.panelId]),
    flags:rows.filter(v=>v.why.length).map(v=>[v.id,v.s,v.peer,v.peerId,v.pair,v.intent,v.why]),
    key:"Flags [device,service,peer kind,peer ID,flex ID,intent,reasons]. Rectangular or boot allows rigid rectangular or a transition at the grille. Rigid service rules still apply. Trace any fitting before allowing flex. A loose end at a device is a candidate only. Panel evidence [device,source,ceiling,panel] is user-supplied. Check actual ceiling over the entire approach, link phase, flex shape and all walls including headers. Keep rigid through partitions. Trace intermediary fittings and remote ends. Review damper and access separately. No service or installation approval."};
}
