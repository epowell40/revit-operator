import {rigidSectionRaw} from "./runout.js";

// A single, caller-selected supply outlet. The reader is responsible for document,
// phase, service and terminal identity. No nearest-port, mark or family guesses.
export type FeedOptions={
  maxFpm?:number; maxFriction?:number; straightD?:number; longD?:number;
  totalCfm?:number; offset?:number;
};
type Size=[number]|[number,number];
type Vec=[number,number,number];
type Reading=number|null;
type Port={index:number; xyz:Vec|null; dir:Reading; flow:Reading; peer:Reading; pin:Reading; size:Size|null; side:boolean};
type Owner={id:number; kind:string; ports:Port[]; planned:Reading; confirmed:Reading};
type Axis={origin:Vec; u:Vec; ft:number; size:Size|null};
type Link={from:Port; child?:Node; at:number};
type Node={owner:Owner; parent?:Node; via?:Port; entry?:Port; axis?:Axis; exits:Link[]; blocked?:boolean};
type Row=(string|number|boolean|null|Size|string[])[];
type Limits=Required<Omit<FeedOptions,"totalCfm"|"offset">>;

// Two coordinates quantized to +/- 0.00025 ft per axis can differ by 0.00087 ft.
const pointErrorFt=Math.sqrt(3)*.0005,jointFt=.001;
const show=(n:Reading)=>n===null?null:Number(n.toFixed(6));
const sub=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const norm=(a:Vec)=>Math.hypot(...a);
const shape=([w,h]:Size)=>h===undefined?{area:Math.PI*w*w/4,d:w}:{area:w*h,d:2*w*h/(w+h)};
const equal=(p:Size,q:Size)=>p.length===q.length&&Math.abs(Math.max(...p)-Math.max(...q))<1e-5&&
  Math.abs(Math.min(...p)-Math.min(...q))<1e-5;

function requireData(ok:unknown):asserts ok{
  if(!ok)throw Error("Use a single intact supply tree with one selected outlet, unique physical ports and valid study limits.");
}
const integer=(x:unknown,min=0):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min;
const bounded=(x:unknown,lo:number,hi:number):x is number=>typeof x==="number"&&x>=lo&&x<=hi;
function reading(x:unknown){
  requireData(x===null||bounded(x,0,1e6));
  return x;
}
function profile(x:unknown):Size|null{
  if(x===null)return null;
  requireData(Array.isArray(x)&&(x.length===1||x.length===2)&&[...x].every(n=>bounded(n,1,240)));
  return x as Size;
}
// [index,x,y,z,direction,cfm,peerOwner,peerIndex,optional override,optional side]
// Direction +1 out, -1 in, 0 bidirectional. Open null/null, ambiguous -1/null.
function port(raw:unknown,base:Size|null):Port{
  requireData(Array.isArray(raw)&&raw.length>=8&&raw.length<=10);
  const [index,x,y,z,dir,flow,peer,pin,size,side]=raw;
  requireData(integer(index)&&[1,0,-1,null].includes(dir)&&[0,1,undefined,null].includes(side));
  requireData((peer===null||peer===-1)?pin===null:integer(peer,1)&&integer(pin));
  requireData([x,y,z].every(v=>v===null||bounded(v,-1e6,1e6)));
  return {index,xyz:[x,y,z].includes(null)?null:[x,y,z],dir,flow:reading(flow),peer,pin,
    size:size==null?base:profile(size),side:side===1};
}
function parse(data:unknown){
  requireData(!!data&&typeof data==="object"&&!Array.isArray(data));
  const {root,rows,issues=[]}=data as Record<string,unknown>;
  requireData(Array.isArray(root)&&root.length===2&&integer(root[0],1)&&integer(root[1]));
  requireData(Array.isArray(rows)&&rows.length>0&&rows.length<=1024);
  requireData(Array.isArray(issues)&&issues.length<=4096&&issues.every(x=>typeof x==="string"&&x.length<=160));
  const owners=new Map<number,Owner>();
  let count=0;
  // [owner,kind,common profile,ports,optional [planned,confirmed connected device CFM]]
  for(const row of rows){
    requireData(Array.isArray(row)&&(row.length===4||row.length===5));
    const [id,kind,size,ports,duty]=row;
    requireData(integer(id,1)&&!owners.has(id)&&["s","d","f","a","c","v","u"].includes(kind));
    requireData(Array.isArray(ports)&&ports.length<=128&&(count+=ports.length)<=4096);
    requireData(duty==null||kind==="v"&&Array.isArray(duty)&&duty.length===2);
    const base=profile(size);
    const pp=[...ports].map(p=>port(p,base)).sort((a,b)=>a.index-b.index);
    requireData(new Set(pp.map(p=>p.index)).size===pp.length);
    owners.set(id,{id,kind,ports:pp,planned:reading(duty?duty[0]:null),confirmed:reading(duty?duty[1]:null)});
  }
  const source=owners.get(root[0]);
  requireData(source?.kind==="s"&&source.ports.length===1&&source.ports[0].index===root[1]&&!source.ports[0].side);
  return {source,owners,issues};
}

function axis(node:Node):Axis|undefined{
  const entry=node.entry!,ends=node.owner.ports.filter(p=>!p.side);
  if(ends.length!==2||entry.side||!entry.xyz)return;
  const other=ends.find(p=>p!==entry)!;
  if(!other.xyz||entry.size&&other.size&&!equal(entry.size,other.size))return;
  const delta=sub(other.xyz,entry.xyz),ft=norm(delta);
  if(ft<=jointFt)return;
  return {origin:entry.xyz,u:delta.map(x=>x/ft) as Vec,ft,size:entry.size??other.size};
}
function station(a:Axis,p:Vec){
  const v=sub(p,a.origin),t=dot(v,a.u);
  const radial=sub(v,a.u.map(x=>x*t) as Vec);
  if(t< -jointFt||t>a.ft+jointFt||a.size&&norm(radial)>Math.hypot(...a.size)/24+jointFt)return;
  return {at:Math.max(0,Math.min(a.ft,t)),radial};
}

function walk({source,owners,issues}:ReturnType<typeof parse>){
  const root:Node={owner:source,exits:[]};
  const order=[root],seen=new Set([source.id]);
  const holds:Row[]=issues.map(s=>[/^[\w.:@-]{1,96}$/.test(s)?"reader."+s:"reader_issue",null,null]);
  let open=0,bidirectional=0,loop=false;
  const shifted: [number,number,number,number,number][]=[];
  for(const node of order){
    const {owner:o,entry}=node;
    const exits=o.ports.filter(p=>p!==entry);
    const hold=(why:string,p?:Port)=>holds.push([why,o.id,p?.index??null]);
    if(o.kind==="d")node.axis=axis(node);
    if(o.kind==="u"||o.kind==="s"&&node!==root||o.kind==="d"&&!node.axis||
        o.kind==="c"&&exits.length!==0||o.kind==="a"&&exits.length!==1||
        o.kind==="f"&&exits.length===0||o.kind!=="d"&&o.ports.some(p=>p.side)||
        o.kind==="v"&&(entry?.dir!==-1||exits.length!==1||exits[0].dir!==1)){
      node.blocked=true;
      hold(o.kind==="f"&&!exits.length?"check_end_fitting":"inspect_owner");
      continue;
    }
    if(o.kind==="v"){
      if(owners.has(exits[0].peer!)){hold("discharge_returns_to_feed",exits[0]);node.blocked=true;}
      continue;
    }
    if(exits.some(p=>p.dir===-1)){hold("conflicting_inlet");node.blocked=true;continue;}
    if(exits.some(p=>p.side&&(!p.xyz||!station(node.axis!,p.xyz)))){
      hold("unresolved_station");node.blocked=true;continue;
    }
    for(const p of exits){
      const e:Link={from:p,at:p.side?station(node.axis!,p.xyz!)!.at:node.axis?.ft??0};
      node.exits.push(e);
      if(p.peer===null){open++;hold("open",p);continue;}
      if(p.peer===-1){hold("ambiguous_peer",p);continue;}
      const to=owners.get(p.peer),q=to?.ports.find(x=>x.index===p.pin);
      if(!to||!q||q.peer!==o.id||q.pin!==p.index){hold("unverified_peer",p);continue;}
      if(seen.has(to.id)){loop=true;hold("second_path",p);continue;}
      if(p.dir===null||q.dir===null||q.dir===1||q.side){hold("ambiguous_direction",p);continue;}
      if(!p.xyz||!q.xyz){hold("missing_position",p);continue;}
      // The tap fitting can be on the face and the host Curve on the axis.
      // Never use spatial proximity to find or replace an actual peer.
      if(p.side){
        const a=node.axis!,host=station(a,p.xyz)!,face=station(a,q.xyz);
        if(!face||!a.size||Math.abs(face.at-e.at)>Math.max(...a.size)/24+jointFt||
            dot(host.radial,face.radial)< -jointFt*(norm(host.radial)+norm(face.radial))){
          hold("check_face",p);continue;
        }
        // Preserve the host split station. The reciprocal fitting port may
        // meet the face upstream or downstream, even in a healthy model.
        const shift=face.at-host.at;
        if(Math.abs(shift)>jointFt)shifted.push([o.id,p.index,to.id,q.index,Number((shift*12).toFixed(4))]);
      }else if(norm(sub(p.xyz,q.xyz))>jointFt||p.size&&q.size&&!equal(p.size,q.size)){
        hold("joint_mismatch",p);continue;
      }
      if(p.dir===0||q.dir===0)bidirectional++;
      seen.add(to.id);
      e.child={owner:to,parent:node,via:p,entry:q,exits:[]};
      order.push(e.child);
    }
  }
  for(const n of owners.keys())if(!seen.has(n))holds.push(["unreached",n,null]);
  if(loop){root.blocked=true;order.length=1;}
  return {root,order,holds,open,bidirectional,loop,shifted};
}


// Carry the last measured cross-section through an unprofiled fitting chain.
// A gain observed only between distant ends cannot be pinned to one fitting.
type Before={id:number; size:Size; reduced:boolean; gap:number; lastUnknown?:number};
function expansions(order:Node[]){
  const last=new Map<Node,Before|undefined>(),rows:Row[]=[];
  for(const n of order){
    if(n.blocked||n.owner.kind==="c")continue;
    const id=n.owner.id;
    function advance(a:Before|undefined,size:Size|null,child:number):Before|undefined{
      if(!size)return a&&a.id!==id&&a.lastUnknown!==id?{...a,gap:a.gap+1,lastUnknown:id}:a;
      const delta=a?shape(size).area/shape(a.size).area-1:0;
      if(a&&delta>1e-5){
        const at=a.id===id?id:a.gap===1?a.lastUnknown!:null;
        rows.push([at,a.id,child,a.size,size,show(delta*100),a.reduced,a.gap]);
      }
      return {id,size,reduced:!!a?.reduced||delta< -1e-5,gap:0};
    }
    const start=advance(last.get(n),n.entry?.size??null,id);
    for(const e of n.exits)if(e.child){
      const next=advance(start,n.axis?.size??e.from.size,e.child.owner.id);
      last.set(e.child,next);
    }
  }
  return rows;
}

type Part={id:number; axis?:Axis; ft:number};
type EndRun={path:Map<number,number>; diameter:Reading; ft:number; long:boolean|null; straight:Reading;
  local:Map<number,number>; loss:Reading; overFt:number; start:number; opposed?:Row; checks:string[]};
function endRun(unit:Node,limits:Limits):EndRun{
  const input=unit.entry!,diameter=input.size?.length===1?input.size[0]:null;
  const parts:Part[]=[];
  let cursor=unit;
  // Stop at the last actual branch. A shaft turn elsewhere in the shared
  // path is not evidence of a double back on this terminal's own feed.
  while(cursor.parent!.parent&&cursor.parent!.exits.length===1){
    const p=cursor.parent!;
    const ft=norm(sub(cursor.via!.xyz!,p.entry!.xyz!));
    parts.push({id:p.owner.id,axis:p.axis,ft});
    cursor=p;
  }
  const start=cursor.parent!,axis=start.axis;
  if(axis&&!cursor.via!.side){
    // When the unit is a continuation after the last tap, only the distance
    // from that station to the end can belong to its uninterrupted straight.
    const ft=axis.ft-Math.max(0,...start.exits.filter(e=>e.from.side).map(e=>e.at));
    if(ft>jointFt)parts.push({id:start.owner.id,axis,ft});
  }
  const checks:string[]=[],local=new Map<number,number>();
  const ft=parts.reduce((s,p)=>s+p.ft,0); // Includes fitting chords, never fitting pressure loss.
  const info:EndRun={path:new Map(parts.map(p=>[p.id,p.ft])),diameter,ft,long:null,straight:null,
    local,loss:parts.some(p=>p.axis)?0:null,overFt:0,start:start.owner.id,checks};
  if(!diameter){checks.push("check_inlet_profile");return info;}
  const foot=diameter/12,protect=foot*limits.straightD;
  info.long=ft>foot*limits.longD+parts.length*pointErrorFt;
  if(info.long)checks.push("long_feed");
  const direction=parts[0]?.axis?.u;
  let straight=0,unknown=false;
  const matches:Part[]=[];
  for(const p of parts){
    const a=p.axis;
    if(!a||!direction||dot(direction,a.u)<.99999)break;
    if(!a.size){unknown=true;break;}
    if(!equal(a.size,[diameter]))break;
    matches.push(p);
    straight+=p.ft;
  }
  if(unknown)checks.push("verify_straight");
  else{
    info.straight=straight;
    if(straight+pointErrorFt*matches.length<protect)checks.push("short_straight");
    // A long unbroken run cannot all be treated as a local connection.
    let allowance=straight<=foot*limits.longD+pointErrorFt*matches.length?straight:protect;
    for(const p of matches){
      if(allowance<=0)break;
      local.set(p.id,Math.min(allowance,p.ft));
      allowance-=p.ft;
    }
  }

  // Compare actual opposed rigid legs in plan, not mere displacement against
  // the main. Ignore nearly vertical offsets and jogs shorter than half an inlet.
  const legs=parts.reverse().filter(p=>p.axis).map(p=>{
    const [x,y]=p.axis!.u,k=Math.hypot(x,y);
    return {id:p.id,x,y,k,ft:k*p.ft};
  }).filter(l=>l.k>.5&&l.ft+jointFt>=foot/2);
  let best=0;
  const opposite=-Math.cos(5*Math.PI/180);
  for(const [i,a] of legs.entries())for(let j=i+1;j<legs.length;j++){
    const b=legs[j];
    if(a.x*b.x+a.y*b.y>opposite*a.k*b.k||Math.min(a.ft,b.ft)<=best)continue;
    best=Math.min(a.ft,b.ft);
    // Side evidence comes from the actual takeoff face relative to the host
    // axis. The host Curve origin may itself be centered or face-located.
    let crossing:boolean|null=null;
    if(axis&&cursor.via!.side&&Math.abs(axis.u[2])<.001){
      const face=station(axis,cursor.entry!.xyz!)!.radial;
      const right:Vec=[-axis.u[1],axis.u[0],0];
      const faceSide=dot(right,face),boxSide=dot(right,sub(input.xyz!,axis.origin));
      if(Math.abs(faceSide)>jointFt&&Math.abs(boxSide)>jointFt)crossing=faceSide*boxSide<0;
    }
    info.opposed=[unit.owner.id,info.start,a.id,b.id,show(best),crossing];
  }
  return info;
}

type Duty={units:number; id?:number; cfm:number; basis:string; partial:boolean};
const empty=(partial=false):Duty=>({units:0,cfm:0,basis:"none",partial});
function add(a:Duty,b:Duty):Duty{
  const units=a.units+b.units;
  return {units,id:units===1?a.id??b.id:undefined,cfm:a.cfm+b.cfm,partial:a.partial||b.partial,
    basis:!a.units?b.basis:!b.units||a.basis===b.basis?a.basis:"mixed"};
}
function readingTotal(){
  let units=0,sum=0;
  return {add(q:Reading){if(q!==null){sum+=q;units++;}},get(){return {units,cfm:units?show(sum):null};}};
}
function terminalLoads(order:Node[],limits:Limits){
  const reported=readingTotal(),planned=readingTotal(),confirmed=readingTotal();
  const units:Row[]=[],opposed:Row[]=[];
  const through=new Map<Node,Duty>(),runs=new Map<number,EndRun>();
  let provisional=0,noDuty=0,outletOpen=0,outletUncertain=0,short=0,long=0;
  const terminals=order.filter(n=>n.owner.kind==="v"&&!n.blocked);
  const outlet=(n:Node)=>n.owner.ports.find(p=>p!==n.entry)!;
  const key=(p:Port)=>p.peer+"/"+p.pin;
  const uses=new Map<string,number>();
  for(const n of terminals){
    const k=key(outlet(n));
    uses.set(k,(uses.get(k)??0)+1);
  }
  for(const n of terminals){
    const {id,planned:plan}=n.owner;
    const input=n.entry!,out=outlet(n);
    const route=endRun(n,limits),flags=route.checks;
    if(route.opposed)opposed.push(route.opposed);
    if(route.long)long++;
    if(flags.includes("short_straight"))short++;
    if(out.peer===null){outletOpen++;flags.push("outlet_open");}
    const attached=out.peer!==null&&out.peer>0&&uses.get(key(out))===1;
    if(out.peer!==null&&!attached){outletUncertain++;flags.push("check_outlet");}
    // A device aggregate must be explicitly supplied and have an attached
    // discharge. Neither of the VAV's own flow signals proves delivery.
    const devices=attached?n.owner.confirmed:null;
    if(devices!==n.owner.confirmed)flags.push("unverified_device_total");
    if(devices!==null&&out.flow!==null&&devices!==out.flow)flags.push("outlet_disagrees");
    if(plan!==null&&devices!==null&&plan!==devices)flags.push("reconcile_demand");
    let cfm:Reading,basis:string;
    if(plan!==null&&(devices===null||plan>=devices)){cfm=plan;basis="planned";}
    else if(devices!==null){cfm=devices;basis="devices";}
    else if(input.flow!==null&&input.flow>0){cfm=input.flow;basis="provisional";provisional++;}
    else {cfm=null;basis="unknown";flags.push("no_duty");noDuty++;}
    reported.add(input.flow);planned.add(plan);confirmed.add(devices);
    through.set(n,{units:1,id,cfm:cfm??0,basis,partial:cfm===null});
    runs.set(id,route);
    units.push([id,route.start,input.flow,out.flow,plan,devices,basis,route.diameter,show(route.ft),show(route.straight),flags]);
  }
  return {units,opposed,through,runs,reported:reported.get(),planned:planned.get(),confirmed:confirmed.get(),
    provisional,noDuty,outletOpen,outletUncertain,short,long};
}


function screen(cfm:Reading,size:Size|null,limits:Limits){
  if(!size||cfm===null||cfm<=0)return null;
  const {area,d}=shape(size),fpm=cfm*144/area;
  const rate=fpm>12000?null:rigidSectionRaw(fpm,d).frictionInWgPer100Ft;
  const checks:string[]=[];
  if(fpm>limits.maxFpm)checks.push("velocity");
  if(rate===null)checks.push("rate_unknown");
  else if(rate>limits.maxFriction)checks.push("friction");
  return {fpm,rate,checks};
}
function sections(order:Node[],loads:ReturnType<typeof terminalLoads>,limits:Limits){
  const {through,runs}=loads,review:Row[]=[],unmeasured:number[]=[];
  let spans=0,occupied=0,localFt=0,mainFt=0,noRate=0,unscreened=0,maxFpm=0,peakDuct:Reading=null;
  function charge(node:Node,start:number,end:number,d:Duty){
    if(!d.units||end-start<=jointFt)return;
    const id=node.owner.id,size=node.axis!.size;
    spans++;
    occupied+=end-start;
    // A loaded continuation after a capped side outlet can have the same
    // sole consumer on both station intervals. Protect its end only once.
    const one=d.id===undefined?undefined:runs.get(d.id);
    const route=one?.path.has(id)&&start>=node.axis!.ft-one.path.get(id)!-jointFt?one:undefined;
    const value=screen(d.cfm,size,limits);
    if(!value||!size){if(route)route.loss=null;unscreened++;return;}
    const {fpm,rate,checks}=value;
    if(route)route.loss=rate===null||route.loss===null?null:route.loss+rate*(end-start)/100;
    if(fpm>maxFpm){maxFpm=fpm;peakDuct=id;}
    if(rate===null)noRate++;
    if(!checks.length)return;
    const protectedStart=node.axis!.ft-(route?.local.get(id)??0);
    const final=Math.max(0,end-Math.max(start,protectedStart));
    if(final>jointFt&&route){
      if(!route.checks.includes("review_end_exception"))route.checks.push("review_end_exception");
      localFt+=final;
    }
    const ft=end-start-final;
    if(ft<=jointFt)return;
    const context=route?route.long?"long_feed":"branch":"carrier";
    if(fpm>limits.maxFpm||rate!==null&&rate>limits.maxFriction){
      mainFt+=ft;
      if(route)route.overFt+=ft;
    }
    review.push([id,show(start),show(end-final),size,d.units,d.id??null,show(d.cfm),d.basis,d.partial,
      show(fpm),show(rate),show(rate===null?null:rate*ft/100),context,checks]);
  }
  // Reverse evaluation gives each head exactly one leaf contribution. A long
  // rigid carrier is split at the projected position of every actual side port.
  for(const n of [...order].reverse()){
    if(through.has(n))continue;
    if(n.blocked){through.set(n,empty(true));continue;}
    let sum=empty();
    const ordered=[...n.exits].sort((a,b)=>b.at-a.at);
    if(n.axis&&!n.axis.size)unmeasured.push(n.owner.id);
    for(let j=0;j<ordered.length;j++){
      const edge=ordered[j];
      sum=add(sum,edge.child?through.get(edge.child)!:empty(true));
      if(n.axis)charge(n,ordered[j+1]?.at??0,edge.at,sum);
    }
    through.set(n,sum);
  }
  for(const row of loads.units){
    const run=runs.get(row[0] as number)!;
    if(run.long&&run.overFt>0)run.checks.push("screen_upstream");
    row.push(show(run.overFt),show(run.loss));
  }
  // Prioritize actual length exposure. A high per-100-ft rate at a short
  // connector is retained on its unit instead of flooding the carrier list.
  review.sort((a,b)=>Number(b[11])-Number(a[11])||Number(b[9])-Number(a[9]));
  return {review,unmeasured,spans,occupiedFt:show(occupied),localReviewFt:show(localFt),
    aboveOutsideEndFt:show(mainFt),unscreened,noRate,peakFpm:peakDuct===null?null:show(maxFpm),peakDuct};
}

function table(fields:string,rows:Row[]){
  return {fields:fields.split(" "),total:rows.length,rows};
}
type Table=ReturnType<typeof table>;
function page<T extends {tables:Record<string,Table>;offset:number;nextOffset:number|null}>(result:T){
  const tabs=Object.values(result.tables);
  const rows=tabs.map(t=>t.rows);
  for(const t of tabs)t.rows=[];
  const total=rows.reduce((s,r)=>s+r.length,0);
  requireData(result.offset<=total);
  // Reserve space for the surrounding study context. Each table keeps exact
  // counts. Deterministic offsets address the unchanged, bounded input only.
  let remaining=20950-Buffer.byteLength(JSON.stringify(result)),index=0;
  for(const [i,list] of rows.entries())for(const row of list){
    if(index++<result.offset)continue;
    remaining-=Buffer.byteLength(JSON.stringify(row))+1;
    if(remaining<0){result.nextOffset=index-1;return result;}
    tabs[i].rows.push(row);
  }
  return result;
}

export function reduceFeedTree(data:unknown,options:FeedOptions={}){
  const {maxFpm=1500,maxFriction=.18,straightD=3,longD=6,totalCfm,offset=0}=options;
  requireData(bounded(maxFpm,0,12000)&&maxFpm>0&&bounded(maxFriction,0,5)&&maxFriction>0&&
    bounded(straightD,0,40)&&straightD>0&&bounded(longD,straightD,100)&&integer(offset)&&
    (totalCfm===undefined||bounded(totalCfm,0,1e8)&&totalCfm>0));
  const limits={maxFpm,maxFriction,straightD,longD};
  const input=parse(data),{owners,source}=input;
  const {root,order,holds,open,bidirectional,loop,shifted}=walk(input);
  const loads=terminalLoads(order,limits),growth=expansions(order);
  const {review,unmeasured,...exposure}=sections(order,loads,limits);
  for(const id of unmeasured)holds.push(["missing_duct_size",id,null]);
  const head=source.ports[0],d=loads.through.get(root)!;
  const sum=d.cfm>0?d.cfm:d.units&&!d.partial?0:null;
  function outlet(cfm:Reading){
    const value=screen(cfm,head.size,limits);
    return {cfm:show(cfm),fpm:show(value?.fpm??null),rate:show(value?.rate??null),checks:value?.checks??[]};
  }
  const flagged=(flag:string)=>loads.units.filter(r=>(r[10] as string[]).includes(flag));
  const outletOpen=flagged("outlet_open"),short=flagged("short_straight");
  const sustained=[...loads.runs].filter(([,r])=>r.diameter&&r.overFt>longD*r.diameter/12+jointFt)
    .sort((a,b)=>b[1].overFt-a[1].overFt);
  const ids=(rows:Row[],i=0)=>rows.slice(0,6).map(r=>r[i]);
  const opens=holds.filter(h=>h[0]==="open");
  const gaps=holds.filter(h=>h[0]!=="open");
  const terminalRows=loads.units.sort((a,b)=>(b[10] as string[]).length-(a[10] as string[]).length);
  return page({
    root:[source.id,head.index],limits,
    summary:{reached:loads.units.length,open,firstOpen:opens.slice(0,6).map(h=>h.slice(1)),
      outletOpen:loads.outletOpen,firstOutletOpen:ids(outletOpen),outletUncertain:loads.outletUncertain,
      areaIncreases:growth.length,firstGrowth:growth.slice(0,6).map(r=>r.slice(0,3)),
      opposed:loads.opposed.length,firstOpposed:ids(loads.opposed),firstAcross:ids(loads.opposed.filter(r=>r[5])),
      long:loads.long,shortStraight:loads.short,firstShort:ids(short),firstSectionChecks:[...new Set(review.map(r=>r[0]))].slice(0,6),
      overLongDOutsideEnd:sustained.length,firstUnitsByOverFt:sustained.slice(0,6).map(([id,r])=>[id,show(r.overFt)])},
    ...(shifted.length&&!loop?{offsetTaps:{
      count:shifted.length,first:table("host port mate matePort alongRunIn",shifted.slice(0,6)),
      guidance:"Reciprocal side connections can be shifted along the duct. Check the fitting and duct face. Use the host port to split the load. An axial shift alone does not prove a disconnection. Keep end joints aligned."
    }}:{}),
    coverage:{owners:owners.size,visited:order.length,loop,bidirectional,holds:holds.length,
      unprofiledFittings:order.filter(n=>n.owner.kind==="f"&&n.owner.ports.some(p=>!p.size)).length,
      missingOutletProfile:!head.size,provisionalInlets:loads.provisional,unknownDuty:loads.noDuty},
    duty:{planned:loads.planned,confirmedDeviceDemand:loads.confirmed,reportedInlet:loads.reported,
      outletIn:head.size,outletSignal:head.flow,basis:d.basis,
      partial:d.partial||!!holds.length||!!loads.outletOpen||!!loads.outletUncertain,
      screen:outlet(sum),statedTotal:totalCfm===undefined?null:outlet(totalCfm)},
    exposure,offset,nextOffset:null as number|null,
    tables:{
      opens:table("issue owner port",opens),
      growth:table("at from to beforeIn afterIn gainPct priorReduction unprofiledSteps",growth),
      reversals:table("unit branchAfter earlier later shorterPlanFt crossesProjectedAxis",loads.opposed),
      sections:table("duct fromFt toFt sizeIn units soleUnit cfm basis partial fpm rate loss context checks",review),
      units:table("unit branchAfter inletSignal outletSignal planCfm deviceCfm basis inletIn chordFt straightFt checks overFt feedLoss",terminalRows),
      holds:table("issue owner port",gaps)
    },
    limitsNote:"Selected supply outlet only. Each unit uses the larger known plan or device CFM, else positive inlet signal (provisional). "+
      "Subtotals cover reported units only. Signals do not verify delivery. Reconcile omitted loads before resizing. "+
      "Projected taps and opposing plan legs need physical review. Chords exclude bend arc allowance. Check inlet exceptions and transition room. "+
      "Gross inches, rate in inches water per 100 ft. overFt sums above-limit feed lengths outside local ends. feedLoss covers all rigid feed pieces. "+
      "No fitting, flex, device or system pressure. "+
      "Use nextOffset with the same read and criteria for omitted rows."
  });
}
