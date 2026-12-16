import { baseline, economyInput, evidence, hash, pair, type Base, type Request, type Study, type Zone } from "./economy/basis.js";
import { screen, supervisor } from "./economy/screen.js";
import { compare, page } from "./output.js";
import { matching } from "./pairing.js";

type Offer=Exclude<ReturnType<typeof screen>,string>;
const rank=(a:Offer,b:Offer)=>a.pending.length-b.pending.length||
  a.maxCenterDistanceFt-b.maxCenterDistanceFt||a.axisFt-b.axisFt||
  compare(pair(a.evidence.from,a.evidence.to),pair(b.evidence.from,b.evidence.to));
const key=(i:number,j:number)=>pair(String(i),String(j));

function alternatives(base:Base,s:Study){
  const c=evidence(base,s);
  const offers:Offer[]=[];
  const held:{status:"retained";from:string;to:string;reason:string}[]=[];
  for(const edge of c.ordered){
    const result=screen(c,edge);
    if(typeof result==="string")held.push({status:"retained",from:edge.from,to:edge.to,reason:result});
    else offers.push(result);
  }
  // Disjoint whole-group pairs. A contact cannot authorize a chain of
  // mergers. Rank more complete and compact options first for tie breaking.
  const graph=base.groups.map(()=>[] as number[]);
  const lookup=new Map<string,Offer>();
  for(const item of offers.sort(rank)){
    const {i,j}=item,k=key(i,j);
    if(lookup.has(k))continue;
    lookup.set(k,item);
    graph[i].push(j);
    graph[j].push(i);
  }
  const selected=matching(graph).map(([i,j])=>lookup.get(key(i,j))!);
  for(const o of offers)if(!selected.includes(o))
    held.push({status:"retained",from:o.evidence.from,to:o.evidence.to,reason:"competing mutually exclusive contact"});
  const taken=new Set(selected.flatMap(o=>[o.i,o.j]));
  const zones:Zone[]=base.zones.filter((_,i)=>!taken.has(i));
  const changes=selected.map(({i,j,rooms,ttRoom,...proof},n)=>{
    const former=[i,j].map(k=>({...base.zones[k],mark:base.groups[k].units[0].mark,
      review:base.groups[k].review??[]}));
    const proposal={id:"option-"+(n+1),rooms,ttRoom,terminals:1};
    zones.push(proposal);
    return {status:"proposal" as const,former,proposal,...proof};
  });
  const revised=base.review(zones);
  if(revised.stats.unassigned||revised.stats.zonesWithViolations>base.checked.stats.zonesWithViolations||
     revised.stats.assigned!==base.checked.stats.assigned||revised.stats.zones!==base.zones.length-changes.length)
    throw Error("The complete revised roster failed zone_review. Retain the baseline.");
  return {revised,changes,held};
}

function calculate(x:Request){
  const base=baseline(x);
  const result=x.study?alternatives(base,x.study):undefined;
  const changes=result?.changes??[],held=result?.held??[];
  const fingerprint=hash([base.basis,x.study,changes,held]);
  if((x.offset||x.fingerprint)&&x.fingerprint!==fingerprint)
    throw Error("Missing or stale economy fingerprint. Restart at offset zero.");
  const supervised=base.groups.filter(g=>g.rooms.length>1&&g.rooms.some(id=>supervisor(base.rooms.get(id)!.r.name)));
  const header={
    basis:base.basis,fingerprint,preservedRooms:base.preservedRooms,
    ...(supervised.length?{inheritedSupervisoryReview:{groups:supervised.length,
      sampleMarks:supervised.slice(0,8).map(g=>g.units[0]?.mark??null),
      check:"Confirm independent comfort expectations for supervisory offices already sharing in the baseline."}}:{}),
    baseline:base.checked,alternative:result?.revised??null,
    comparisons:changes.length+held.length,proposals:changes.length,
    pendingProposals:changes.filter(t=>t.pending.length).length,
    stage:"Planning only. Complete roster checked with zone_review. Preserved rooms count as excluded. Terminal quantities are provisional. Sensor locations, capacity and access remain unverified.",
    nextStep:result?
      "Use fingerprint and offset=next for all pages. Keep original groups except accepted whole-pair replacements. Resolve checks and pending fields. Rerun zone_review with the full chosen roster before layout or placement.":
      "Keep this exact scope and layout. Supply study.basis plus measured interfaces and facts for an optional comparison."
  };
  return page(header,[...changes,...held],x.offset,x.limit);
}

export const zoneEconomy={
  input:economyInput,calculate,single:true,
  note:"Compare adjacent whole controls without changing the baseline. First send scope and a complete individual or measured layout. Then repeat with study.basis and documented contacts, including competing supports. Returns disjoint review proposals, evidence and reasons for declining contacts. Use zone_review on the chosen roster. Never assigns service or edits the model."
};
