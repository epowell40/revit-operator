import { similarExposure } from "./geometry.js";
import type { Room } from "./layout.js";
import { compare } from "./output.js";
import { matching } from "./pairing.js";
import type { LayoutInput } from "./schema.js";
import { compatible, likeUse, purpose, special, words } from "./use.js";

type Links=Map<string,Set<string>>;
type Relation=NonNullable<LayoutInput["contacts"]>["links"][number][2];
const key=(a:string,b:string)=>JSON.stringify(a<b?[a,b]:[b,a]);
const activeDesk=(r:Room)=>(r.input.use==="nursing"||r.input.use==="office")&&r.input.disposition==="serve";
const aisle=(r:Room)=>r.use==="circulation";
const duty=(r:Room)=>JSON.stringify([r.use,r.input.loadClass??words(r.input.name).replace(/\s+\d+$/,"")]);

/**
 * Independent opt-in comparison for positions checked on a plan or in the
 * model. Recorded contact and a plausible adjoining edge are both necessary.
 * A label, inferred program, paging area or similar system alone cannot join
 * rooms. Geometric limits below are screening preferences, not design criteria.
 */
export function measuredSharing(x:LayoutInput,rooms:Room[],forbidden:Links,doors:Links,target:number) {
  const {links,studyUnknownDepartment}=x.contacts!;
  const all=new Set(x.rooms.map(r=>r.id));
  const available=new Map(rooms.map(r=>[r.id,r]));
  const kinds=new Map<string,Relation>();
  const openings=new Map<string,{aisle:string;primary:boolean}[]>();
  for(const [from,to,kind] of links){
    const id=key(from,to);
    if(!all.has(from)||!all.has(to)||from===to||kinds.has(id))
      throw Error("Use each measured contact once, between two different room IDs in this scope");
    kinds.set(id,kind);
    if(kind==="desk"||kind==="front"){
      const options=openings.get(from)??[];
      options.push({aisle:to,primary:kind==="front"});
      openings.set(from,options);
    }
  }
  const clear=(r:Room)=>r.known&&r.share>1&&!r.sliver&&!r.disputed&&
    !!r.input.ahu&&!!r.input.smoke&&(!!r.input.department||!!studyUnknownDepartment)&&
    !r.input.pressure&&!r.input.preliminaryCfm&&!special(purpose(r.input.name));
  const agree=(a:Room,b:Room)=>clear(a)&&clear(b)&&compatible(a.input,b.input)&&
    similarExposure(a.faces,b.faces)&&!forbidden.get(a.id)?.has(b.id);
  const continuous=(a:Room,b:Room)=>agree(a,b)&&!a.faces.length&&
    (a.neighbors.get(b)??0)>=4&&!doors.get(a.id)?.has(b.id);
  const limit=target*1.35;
  const groups:Room[][]=[];
  const held=new Set<string>();
  const pending=new Map<string,string>();
  const byAisle=new Map<Room,Room[]>();
  // Count possible fronts before screening away unknown, excluded or
  // incompatible neighbors. Never switch a failed primary to a side return.
  for(const [id,options] of openings){
    held.add(id);
    if(!available.has(id))continue;
    pending.set(id,"check primary desk frontage before sharing");
    const primary=options.filter(q=>q.primary);
    const choices=primary.length?primary:options;
    for(const q of choices)held.add(q.aisle);
    if(choices.length!==1)continue;
    const desk=available.get(id),host=available.get(choices[0].aisle);
    pending.set(id,"check desk role, open frontage, boundaries and operating criteria");
    if(!desk||!host||!activeDesk(desk)||!aisle(host)||!continuous(desk,host)||
       desk.shape.area>target*.5)continue;
    pending.set(id,"different or ambiguous workstation duties, retain separate control");
    const current=byAisle.get(host)??[];
    current.push(desk);byAisle.set(host,current);
  }
  let desks=0;
  for(const [main,candidates] of byAisle){
    const roles=new Map<string,Room[]>();
    for(const r of candidates){
      const label=duty(r);
      const list=roles.get(label)??[];
      list.push(r);roles.set(label,list);
    }
    // In a mixed area a unique bank of repeated work positions can be
    // studied independently. A different station keeps its own control.
    const banks=[...roles.values()].filter(rs=>roles.size===1||rs.length>1);
    if(banks.length!==1)continue;
    const bank=banks[0].sort((a,b)=>compare(a.id,b.id));
    if(bank.length>(x.maxOpenBays??2)||bank.reduce((n,r)=>n+r.shape.area,main.shape.area)>limit){
      for(const r of bank)pending.set(r.id,"open bank exceeds desk or area limit, review local aisle extent");
      continue;
    }
    if(bank.some((a,i)=>bank.slice(0,i).some(b=>!agree(a,b)||!likeUse(a.use,b.use,a.input,b.input))))continue;
    for(const r of bank)pending.delete(r.id);
    groups.push([main,...bank]);desks+=bank.length;
  }
  const deskGroups=groups.length;
  let officePairs=0,aislePairs=0;
  // Prefer a short, directly continuous aisle over leaving it on its own
  // controller. Maximum cardinality still wins over this tie preference.
  const pool=rooms.filter(r=>!held.has(r.id)&&clear(r)&&(r.use==="office"||aisle(r)))
    .sort((a,b)=>Number(aisle(a))-Number(aisle(b))||
      (aisle(a)?Math.round(a.shape.area)-Math.round(b.shape.area):0)||compare(a.id,b.id));
  const index=new Map(pool.map((r,i)=>[r,i]));
  const neighbors=pool.map(r=>{
    const edges:{i:number;n:number}[]=[];
    for(const [q,n] of r.neighbors){
      const i=index.get(q),kind=kinds.get(key(r.id,q.id));
      if(i===undefined||r.use!==q.use||r.shape.area+q.shape.area>limit)continue;
      if(aisle(r)){
        if(kind!=="aisle"||!continuous(r,q))continue;
      }else if(kind!=="peer"||!agree(r,q)||!likeUse(r.use,q.use,r.input,q.input))continue;
      edges.push({i,n});
    }
    return edges.sort((a,b)=>b.n-a.n||a.i-b.i).map(v=>v.i);
  });
  for(const [i,j] of matching(neighbors)){
    if(aisle(pool[i]))aislePairs++;
    else officePairs++;
    groups.push([pool[i],pool[j]]);
  }
  // The ordinary like-use solver can still combine other program areas.
  // Require a recorded contact and preserve all nonlocal separation vetoes.
  function peer(a:Room,b:Room){
    return !held.has(a.id)&&!held.has(b.id)&&a.use!=="office"&&!aisle(a)&&
      kinds.get(key(a.id,b.id))==="peer"&&agree(a,b);
  }
  return {groups,peer,agree,pending,stats:{links:links.length,desks,deskGroups,officePairs,aislePairs,
    independentDesks:pending.size}};
}
