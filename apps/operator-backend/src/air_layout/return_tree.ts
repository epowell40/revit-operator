import {z} from "zod";
import {ductTreeStudy} from "./duct_tree.js";

const tree=ductTreeStudy.input;
const station=tree.shape.sections.element;
const sizing=tree.shape.sizing.unwrap().shape;
const duty=z.enum(["return","exhaust"]);
const demand=station.shape.load.unwrap().extend({duty});
const section=station.extend({load:demand.optional().describe("Verified attached load only. Never enter a subtotal and its children."),
  connection:z.literal("outlet").optional()});
const input=tree.omit({sizing:true}).extend({
  duty,totalCfm:sizing.totalCfm,
  profilesIn:sizing.profilesIn.optional(),
  sections:z.array(section).min(1).max(48),
  pending:z.array(demand.extend({at:station.shape.id.describe("Station where this unresolved pickup would join. Split at its actual tap position.")}))
    .max(128).describe("One simultaneous allocation. Reserve each pending load once. Leave unlocated demand in totalCfm only.")
});
type Query=z.output<typeof input>;
type Result=ReturnType<typeof ductTreeStudy.calculate>;
type Cut=Result["sections"][number];
type ComparedCut=Pick<Cut,"id"|"ft"|"cfm"|"fpm"|"rate"|"checks">&{
  nowCfm:number;nowFpm:number|null;nowRate:number|null;addCfm?:number;testSplitAt?:string;bypassedOverFt?:number;hold?:string;option?:object;
};
const round=(v:number)=>Math.round(v*1e5)/1e5;
const over=(e:Cut)=>e.checks.includes("friction")||e.checks.includes("velocity");
const feet=(rows:Cut[])=>round(rows.reduce((sum,r)=>sum+r.ft,0));
const index=(r?:Result)=>new Map(r?.sections.map(e=>[e.id,e]));

function compare(q:Query){
  const {pending,sections,profilesIn,totalCfm,...base}=q;
  const stations=new Map(sections.map(s=>[s.id,s]));
  const seen=new Set<string>(),reserved=new Map<string,number>();
  let attached=0,extra=0;
  function claim(load:z.output<typeof demand>){
    if(load.duty!==q.duty)throw Error("Keep return and exhaust in separate studies.");
    if(seen.has(load.id))throw Error("Count each load only once across attached and pending demand.");
    seen.add(load.id);
  }
  for(const s of sections)if(s.load){claim(s.load);attached+=s.load.cfm;}
  for(const p of pending){
    claim(p);
    const s=stations.get(p.at);
    if(!s||s.connection)throw Error("Reserve at an existing branch station before a final outlet connection.");
    reserved.set(p.at,(reserved.get(p.at)??0)+p.cfm);
    extra+=p.cfm;
  }

  // Let duct_tree validate the complete station graph first. A pending-only
  // leaf has no current flow. Trim it from the current case and from trials
  // where that leaf has no remaining demand, without inventing a small flow.
  function evaluate(mode:"plan"|"now"|"trial",omit?:string){
    let rows=sections.map(({load,...s})=>{
      const cfm=(load?.cfm??0)+(mode==="now"||s.id===omit?0:reserved.get(s.id)??0);
      return {...s,...(cfm?{load:{id:s.id,cfm}}:{})};
    });
    if(mode!=="plan"){
      const used=new Set<string>();
      for(const s of rows)if(s.load){
        let id=s.id;
        while(id!==q.root&&!used.has(id)){used.add(id);id=stations.get(id)!.parent;}
      }
      rows=rows.filter(s=>used.has(s.id));
      if(!rows.length)return;
    }
    const sizes=mode==="plan"&&profilesIn?{sizing:{totalCfm,profilesIn}}:{};
    return ductTreeStudy.calculate(tree.parse({...base,...sizes,sections:rows}));
  }
  const plan=evaluate("plan")!,now=evaluate("now");
  const full=index(plan),prior=index(now);
  const difference=totalCfm-(attached+extra);
  const matched=Math.abs(difference)<=1e-6;
  const currentHigh=(now?.sections??[]).filter(over);
  const plannedHigh=plan.sections.filter(over);

  function profile(id:string,i:number){
    if(!matched||!plan.sizing)return {};
    const choice=plan.sizing.rows[i];
    if(!choice||!("id" in choice)||choice.id!==id)throw Error("Reconcile the section profile order.");
    const {id:station,...option}=choice;
    return {option};
  }

  // Compare one proposed junction at a time, keeping sibling demand fixed.
  // Moving that group to the parent of the first limiting cut changes only
  // the bypassed suffix. Upstream sections still carry the entire planned flow.
  function split(id:string){
    const path:Cut[]=[];
    for(let k=id;k!==q.root;k=stations.get(k)!.parent)path.push(full.get(k)!);
    const limits=path.filter(over);
    if(path.some(e=>e.rate===null||prior.get(e.id)?.rate===null))return {hold:"resolve_rate"};
    if(!limits.length)return;
    if(!limits.some(e=>prior.has(e.id)))return {hold:"size_pending_branch"};
    if(limits.some(e=>prior.has(e.id)&&over(prior.get(e.id)!)))return {hold:"review_existing_limit"};
    const first=limits.at(-1)!,test=index(evaluate("trial",id));
    for(const cut of path){
      const left=test.get(cut.id);
      if(left&&(left.rate===null||over(left)))return {hold:"review_shared_load"};
      if(cut===first)break;
    }
    return {testSplitAt:stations.get(first.id)!.parent,bypassedOverFt:feet(limits)};
  }
  return {source:q.source,root:q.root,duty:q.duty,pressure:q.pressure,
    maxFriction:plan.maxFriction,maxFpm:plan.maxFpm,
    rectangular:plan.rectangular,fabrication:plan.fabrication,
    ...(plan.walls?{walls:plan.walls}:{}),
    state:matched?"comparison":"reconcile_demand",totalCfm,attachedCfm:round(attached),
    pendingCfm:round(extra),attributedCfm:plan.connectedCfm,unallocatedCfm:matched?0:Math.round(difference*1e6)/1e6,
    currentOverFt:feet(currentHigh),plannedOverFt:feet(plannedHigh),
    currentUnresolvedFt:feet((now?.sections??[]).filter(s=>s.rate===null)),
    unresolvedFt:feet(plan.sections.filter(s=>s.rate===null)),
    sections:plan.sections.map<ComparedCut>(({id,ft,cfm,fpm,rate,checks},i)=>{
      const current=prior.get(id),added=reserved.get(id);
      return {id,ft,nowCfm:current?.cfm??0,nowFpm:current?.fpm??null,nowRate:current?.rate??null,cfm,fpm,rate,checks,
        ...(added?{addCfm:round(added),...(matched?split(id):{})}:{}),...profile(id,i)};
    }),
    ...(matched&&plan.sizing?{sizing:plan.sizing.state}:{})};
}

export const returnTreeStudy={
  input,calculate:compare,maxBatch:1,
  note:"One return OR exhaust tree, one pressure class. Orient from the verified fan-side root toward pickups. Use inside inches and end coordinates in feet. Split at every takeoff, bend and size change. Include only loads traced to that root as attached. Reserve each unresolved group at its intended station. Reconcile the full independent peak CFM before sizing or testing splits. Current values use attached loads only. An unloaded cut has no current rate. cfm, fpm, rate and checks include assigned pending loads. Over lengths count each cut once above either limit. testSplitAt is a station to compare before the first limiting cut, moving that entire added group and holding all other loads fixed. Do not combine alternatives. Verify the receiving header and size any new branch separately. Rate in inches of water per 100 ft of straight rigid duct at standard air. Profile options are preliminary. Check fit, access, connectivity, acoustics, fittings and fan pressure separately."
};
