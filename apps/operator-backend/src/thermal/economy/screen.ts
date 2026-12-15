import { at, contains, commonWall, dist, distanceTo, similarExposure, type Shape } from "../geometry.js";
import { compare } from "../output.js";
import { purpose, special, words } from "../use.js";
import { normalize, observed, pair, type Contact, type Evidence, type Group, type Room } from "./basis.js";

const criteria=["ahu","smoke","department","pressure","hours","flow","loadClass"] as const;
const same=(a?:string,b?:string)=>normalize(a)===normalize(b);
const supervised=/\b(CEO|COO|CFO|EXECUTIVE|PRESIDENT|DIRECTOR|CHIEF|LEADER|SUPERVISOR|MANAGER|MGR)\b/;
export const supervisor=(name:string)=>supervised.test(words(name));
const exceptional=/\b(AII|AIIR|ISOLATION|ISO|SLEEPING|COMPOUNDING|CLEAN|SOILED|DECON|STERILE|PROCEDURES?|OPERATING|RECOVERY|INFUSION|ICU|PICU|NICU|CHEMO|PHARMACY|MEDICATIONS?|LOCKERS?|SHOWER|TOILETS?|HAZARDOUS|CHARGING|EQUIP(?:MENT)?|KITCHEN|COOKING|REPROCESSING)\b/;
const round=(v:number)=>Math.round(v*100)/100;
const shortSide=({bounds:[x,y,X,Y]}:Shape)=>Math.min(X-x,Y-y);
const span=(a:Room,b:Room,gap:number)=>Math.min(commonWall(a.geometry,b.geometry,gap),commonWall(b.geometry,a.geometry,gap));

// Check the actual witness against an opposed pair of finite edges. A room
// bounding box, or a shared edge elsewhere on the same room, is insufficient.
function onInterface(c:Evidence,a:Room,b:Room,e:Contact) {
  const {gap}=c;
  const p=e.witnessFt;
  for(const u of a.geometry.edges){
    if(distanceTo(p,u)>gap+.5)continue;
    for(const v of b.geometry.edges){
      if(u.x*v.x+u.y*v.y>-.9848||distanceTo(p,v)>gap+.5)continue;
      const project=([x,y]:number[])=>(x-u.a[0])*u.x+(y-u.a[1])*u.y;
      const lo=Math.max(0,project(v.b)),hi=Math.min(u.length,project(v.a));
      if(hi-lo<.25||project(p)<lo-.5||project(p)>hi+.5)continue;
      const atWitness=at(u,Math.min(hi,Math.max(lo,project(p))));
      if(distanceTo(atWitness,v)>gap+1e-6)continue;
      // Broad wall tolerances must not bridge another measured space.
      const across=at(v,(atWitness[0]-v.a[0])*v.x+(atWitness[1]-v.a[1])*v.y);
      const middle:[number,number]=[(across[0]+atWitness[0])/2,(across[1]+atWitness[1])/2];
      for(const other of c.base.rooms.values()){
        if(other!==a&&other!==b&&contains(other.geometry,middle))return false;
      }
      return true;
    }
  }
  return false;
}

function boundaries(c:Evidence,rooms:Room[]){
  const pending:string[]=[];
  for(const r of rooms){
    const q=r.evidence;
    if(r.owner===undefined)return "outside active roster";
    if(q.dedicated||special(q.use)||supervisor(q.name)||exceptional.test(words(q.name)))
      return "priority, supervisory or specialized room";
    if(r.r.terminals||r.r.preliminaryCfm||r.r.existing)return "existing service, supply or terminal commitment";
    if(!q.exposure)return "unverified exposure";
    if(q.exposure.length>1)return "multiple exposures";
    if(q.pressure&&!["NEUTRAL","NONE"].includes(normalize(q.pressure)))return "pressure regime";
  }
  for(const field of criteria){
    const values=new Set(rooms.map(r=>normalize(r.evidence[field])));
    if(values.size>1)return field+" differs or is only partly known";
    if(!values.has(""))continue;
    if(field==="ahu"||field==="smoke"||!c.s.allowConditional||
       field==="department"&&c.base.x.contacts&&!c.base.x.contacts.studyUnknownDepartment)return field+" unconfirmed";
    pending.push(field);
  }
  for(const [i,r] of rooms.entries())for(const q of rooms.slice(0,i)){
    if(c.forbidden.has(pair(r.id,q.id)))return "explicit separation";
    if(!similarExposure(r.evidence.exposure!,q.evidence.exposure!))return "unlike exposures";
    const a=c.proxies.get(r.id),b=c.proxies.get(q.id);
    if((a?.sourceRoom??r.id)===(b?.sourceRoom??q.id))return "separate areas of one source room";
    for(const k of ["program","paging"] as const){
      if(a?.[k]&&b?.[k]&&!same(a[k],b[k]))return k+" conflict";
    }
  }
  return pending;
}

function access(c:Evidence,r:Room,id:string){
  const door=c.base.x.doors?.find(t=>t.includes(r.id)&&!t.includes(id));
  const host=c.checked(id);
  // A shared entry is evidence of access only. The aisle stays on its own
  // control for peers, so a prohibition against sharing with it still holds.
  return !door&&host.evidence.use==="circulation"&&host.owner!==undefined&&span(r,host,c.gap)>=2.5;
}
const checks={
  exam:"Confirm ordinary exam service, turnover, equipment, airflow and comfort.",
  consultation:"Confirm comparable encounters, ventilation and comfort expectations.",
  office:"Confirm assigned staffing and shared thermostat access.",
  copy:"Check shared ownership, hours, equipment gains and absence of an assigned workstation.",
  aisle:"Confirm continuous passage, loads and a representative sensing location over the full run.",
  store:"Check dry storage, heat and charging, closed-door response, ventilation and independent service.",
  nourishment:"Confirm an open recess and check appliance gains, moisture, sink ventilation and airflow.",
  linen:"Confirm full opening, casework, storage function, pressure and independent service."
};
type Role=keyof typeof checks;
type Intent={role:Role;tt:Room};

function occupied(c:Evidence,e:Contact,rooms:Room[],a:Room,b:Room):Intent|string{
  const first=c.facts.get(a.id),second=c.facts.get(b.id);
  if(c.base.x.contacts?.links.some(([id,_,k])=>["desk","front"].includes(k)&&rooms.some(t=>t.id===id)))
    return "retain staffed frontage review";
  const approach=first?.approach;
  if(!approach||second?.approach!==approach||!rooms.every(r=>access(c,r,approach)))
    return "no single shared entry aisle";
  if(!a.evidence.department){
    const program=observed(c.proxies.get(a.id)?.program);
    if(!program||rooms.some(r=>!same(program,c.proxies.get(r.id)?.program)))return "unconfirmed common program";
  }
  if(e.kind==="dependent"){
    const copies=c.ordered.filter(t=>t.from===a.id&&t.kind==="dependent"&&c.facts.get(t.to)?.approach===approach);
    if(copies.length!==1||rooms.length!==2||typeof boundaries(c,[...rooms,c.checked(approach)])==="string")
      return "ambiguous copy support or entry";
    if(first.kind!=="copy"||first.taskPositions!==0||a.evidence.use!=="office"||
       !/\b(COPY|PRINT)\b/.test(words(a.r.name))||!["other","office"].includes(purpose(a.r.name))||
       a.geometry.area>100||a.geometry.area+b.geometry.area>350||
       second.kind!=="office"||(second.taskPositions??b.r.taskSeats?.length)!==1||
       b.evidence.use!=="office"||purpose(b.r.name)!=="office")return "verify small unstaffed copy area and single office";
    return {role:"copy",tt:b};
  }
  const role=first.kind;
  if(role!=="office"&&role!=="exam"&&role!=="consultation")return "unsupported peer function";
  if(rooms.length>(role==="exam"?5:2))return "occupied room count";
  const areas=rooms.map(r=>r.geometry.area);
  if(Math.max(...areas)>1.4*Math.min(...areas))return "unlike room areas";
  for(const r of rooms){
    const fact=c.facts.get(r.id),use=r.evidence.use,named=purpose(r.r.name);
    if(!fact||fact.kind!==role||!observed(fact.station)||!same(fact.station,first.station)||fact.approach!==approach)
      return "unverified or unlike work patterns";
    if(role==="consultation"){
      if(!["other","conference"].includes(use)||!["other","conference"].includes(named)||
        !/\b(CONSULT(?:ATION)?|PRE ?ADMIT|PRE ?ADMISSION)\b/.test(words(r.r.name))||
        !same(r.r.name,a.r.name))return "unlike or unconfirmed consultation duty";
    }else if(use!==role||named!==role||role==="office"&&(fact.taskPositions??r.r.taskSeats?.length)!==1)
      return "unlike or unconfirmed ordinary room duty";
  }
  const radius=(r:Room)=>Math.max(...rooms.map(t=>dist(t.geometry.center,r.geometry.center)));
  const tt=[...rooms].sort((r,s)=>(s.r.priority??0)-(r.r.priority??0)||radius(r)-radius(s)||
      s.geometry.area-r.geometry.area||compare(r.id,s.id))[0];
  return {role,tt};
}

function circulation(c:Evidence,e:Contact,rooms:Room[],a:Room,b:Room,groups:Group[],length:number):Intent|string{
  if(rooms.some(r=>r.evidence.exposure!.length))return "perimeter circulation or support";
  const halls=rooms.filter(r=>r.evidence.use==="circulation");
  const desks=rooms.filter(r=>r.evidence.use==="nursing"||r.evidence.use==="office");
  if(!halls.includes(b)||halls.length>3||desks.length>3||desks.length&&halls.length>2)
    return "aisle, desk or extent limit";
  if(halls.some(r=>!["circulation","other"].includes(purpose(r.r.name)))||
    desks.some(r=>!["nursing","office","other"].includes(purpose(r.r.name))||!halls.some(h=>["front","desk"].includes(c.measured.get(pair(r.id,h.id))??""))))
    return "unconfirmed hallway or staffed frontage";
  const attended=groups.filter(g=>g.rooms.some(id=>desks.some(d=>d.id===id)));
  if(attended.length>1)return "would tie separate staffed positions";
  const representative=attended.length?desks.find(r=>r.id===attended[0].ttRoom):
    halls.sort((r,s)=>(s.r.priority??0)-(r.r.priority??0)||s.geometry.area-r.geometry.area||compare(r.id,s.id))[0];
  if(!representative)return "no representative staffed control";
  const members=halls.length+desks.length;
  if(e.kind==="aisle"){
    if(!halls.includes(a)||members!==rooms.length)return "unlike circulation uses";
    if(!!c.proxies.get(a.id)?.paging!==!!c.proxies.get(b.id)?.paging)return "incomplete paging evidence";
    return {role:"aisle",tt:representative};
  }
  const f=c.facts.get(a.id);
  if(f?.taskPositions)return "occupied support space";
  if(members+1!==rooms.length||f?.approach!==b.id||!access(c,a,b.id)||c.base.groups[a.owner!].rooms.length!==1)
    return "support needs a unique direct entry and cannot bridge groups";
  const area=a.geometry.area;
  if(c.ordered.some(t=>t.from===a.id&&t.to!==b.id&&(t.kind==="door"||t.kind==="recess")))
    return "competing support access";
  if(e.kind==="door"){
    if(f.kind!=="store"||a.evidence.use!=="storage"||purpose(a.r.name)!=="storage"||area>125)
      return "verify small ordinary storage";
    return {role:"store",tt:representative};
  }
  if(length+.01<.85*shortSide(a.geometry))return "recess frontage cut short";
  if(f.kind==="linen"&&a.evidence.use==="storage"&&purpose(a.r.name)==="storage"&&
      /\bLINEN\b/.test(words(a.r.name))&&area<=85)return {role:"linen",tt:representative};
  if(f.kind==="nourishment"&&a.evidence.use==="staff"&&purpose(a.r.name)==="staff"&&
      /\bNOUR(?:ISH(?:MENT)?)?\b/.test(words(a.r.name))&&area<=40)return {role:"nourishment",tt:representative};
  return "verify small linen or nourishment recess";
}

// Each alternative consumes two whole controls. No transitive bridges and
// no local workaround for a conflict elsewhere in either original group.
export function screen(c:Evidence,e:Contact){
  const a=c.checked(e.from),b=c.checked(e.to);
  const i=a.owner,j=b.owner;
  if(i===undefined||j===undefined)return "outside active roster";
  if(i===j)return "already grouped";
  if(e.kind==="uncertain"||e.confidence!=="high"&&(e.kind!=="recess"||!c.s.allowConditional))
    return "unconfirmed interface";
  const groups=[c.base.groups[i],c.base.groups[j]];
  if(groups.some(g=>g.units.length!==1||g.needed||g.review?.includes("review small boundary overlap")))
    return "terminal or boundary review";
  const rooms=groups.flatMap(g=>g.rooms.map(c.checked));
  if(rooms.length>5)return "too many spaces";
  const pending=boundaries(c,rooms);
  if(typeof pending==="string")return pending;
  const edge=pair(a.id,b.id);
  if((e.kind==="aisle"||e.kind==="recess")&&c.doors.has(edge)||e.kind!=="aisle"&&e.kind!=="recess"&&c.open.has(edge))
    return "conflicting opening evidence";
  if(e.confidence==="medium")pending.push("open frontage");
  const length=span(a,b,c.gap);
  if(length<4||!onInterface(c,a,b,e))return "insufficient shared edge at witness";
  const bank=e.kind==="peer"||e.kind==="dependent";
  const intent=bank?occupied(c,e,rooms,a,b):circulation(c,e,rooms,a,b,groups,length);
  if(typeof intent==="string")return intent;
  const {role,tt}=intent;
  if(rooms.some(r=>(r.r.priority??0)>(tt.r.priority??0)))return "retain higher priority control";
  const area=rooms.reduce((n,r)=>n+r.geometry.area,0);
  const bounds=rooms.map(r=>r.geometry.bounds);
  const axis=Math.max(...[0,1].map(d=>Math.max(...bounds.map(t=>t[d+2]))-Math.min(...bounds.map(t=>t[d]))));
  const reach=Math.max(...rooms.map(r=>dist(tt.geometry.center,r.geometry.center)));
  if(area>Math.min(bank?675:1000,c.s.maxNewAreaSqFt??750))return "combined area limit";
  if(axis>Math.min(bank?75:120,c.s.maxNewAxisFt??85)||reach>(bank?36:60))return "extent or representative distance";
  return {i,j,role,pending,check:checks[role],evidence:e,axisFt:round(axis),areaSqFt:round(area),
    nearbyParallelFt:round(length),maxCenterDistanceFt:round(reach),
    rooms:rooms.map(r=>r.id).sort(compare),ttRoom:tt.id};
}
