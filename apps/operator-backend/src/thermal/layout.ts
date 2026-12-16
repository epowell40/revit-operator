import { at, boxNear, clearance, commonWall, directions, dist, exposure, interiorPoint, line, overlapArea,
  shape, similarExposure, type Edge, type Point, type Shape } from "./geometry.js";
import { compare, page, requireUnique } from "./output.js";
import { reviewLayout } from "./review_join.js";
import { measuredSharing } from "./measured.js";
import type { LayoutInput, RoomInput, Use } from "./schema.js";
import { compatible, disposition, executive, likeUse, officeLead, patient, purpose, shareLimit, shellProgram, special } from "./use.js";

export type Room = {
  input: RoomInput;
  id: string;
  use: Use;
  action: ReturnType<typeof disposition>;
  shape: Shape;
  faces: number[];
  known: boolean;
  disputed: boolean;
  sliver: boolean;
  share: number;
  neighbors: Map<Room,number>;
};
type Group = {
  id:string;
  members:Room[];
  area:number;
  use:Use;
  color:number;
};
export type Omission = {
  status:"hold"|"exclude"|"preserve";
  id:string;
  reason:string;
  adjacent?:string;
};
function graph(ids:Set<string>,pairs:[string,string][] = []) {
  const pairsByRoom=new Map<string,Set<string>>();
  function add(a:string,b:string) {
    if(!ids.has(a) || a===b) throw Error("Room connection needs two different IDs in this scope");
    if(!pairsByRoom.has(a)) pairsByRoom.set(a,new Set());
    pairsByRoom.get(a)!.add(b);
  }
  for(const [a,b] of pairs){add(a,b);add(b,a);}
  return pairsByRoom;
}

function room(input:RoomInput,x:LayoutInput,shell:Edge[]):Room {
  const s=shape(input.loops);
  const use=input.use??purpose(input.name);
  const known=input.exposure!==undefined||(input.checkedEnvelope??!!x.completeEnvelope);
  const faces=input.exposure?directions(input.exposure):exposure(s,shell,x.shellGapFt??1.75);
  const groupRecovery=use==="recovery" && input.use===use && input.disposition==="serve" &&
    input.ahu && input.smoke && !input.dedicated && !input.terminals;
  const share=known && faces.length<=1 ? (groupRecovery?x.maxRecoveryBays??1:shareLimit(input,use)) : 1;
  return {id:input.id,input,shape:s,use,disputed:false,sliver:false,action:disposition(input,use),known,faces,share,neighbors:new Map()};
}

/** Check occupied sides of supplied facade lines before using them to merge
 * rooms. A partition can be tagged as an exterior wall. Withhold sharing
 * on affected rooms pending review, unless the caller verified the bearings.
 */
function screenEnvelope(rooms:Room[],shell:Edge[]){
  let disputed=0;
  for(const e of shell){
    const near=rooms.filter(r=>boxNear(r.shape.bounds,e.box,1.5));
    if(!near.length)continue;
    let found=false;
    const count=Math.max(1,Math.min(16,Math.ceil(e.length/5)));
    for(let i=0;i<count;i++){
      const t=e.length*(i+.5)/count;
      const side=(n:number)=>near.find(r=>clearance(r.shape,at(e,t,n*1.5))>0);
      const a=side(1),b=side(-1);
      if(!a||!b)continue;
      found=true;
      for(const r of [a,b])if(!r.input.exposure){
        r.disputed=true;
        r.known=false;
        r.share=1;
      }
    }
    if(found)disputed++;
  }
  return disputed;
}
function connect(rooms:Room[],gap:number,sliver:number) {
  let boundaryChecks=0;
  const invalid=new Set<Room>();
  for(let i=0;i<rooms.length;i++)for(let j=0;j<i;j++){
    const a=rooms[i],b=rooms[j];
    if(!boxNear(a.shape.bounds,b.shape.bounds,gap))continue;
    const area=overlapArea(a.shape,b.shape);
    if(area>Math.min(sliver,.002*Math.min(a.shape.area,b.shape.area))){
      invalid.add(a);
      invalid.add(b);
      continue;
    }
    if(area>.0001){
      a.sliver=b.sliver=true;
      a.share=b.share=1;
      boundaryChecks++;
      continue;
    }
    const length=commonWall(a.shape,b.shape,gap);
    if(length>=2){
      a.neighbors.set(b,length);
      b.neighbors.set(a,length);
    }
  }
  return {conflict:invalid,boundaryChecks};
}

/** Merge only groups with a real common boundary. A compatible intermediate room
 * cannot bridge an incompatible pair. No merges to force a floor average.
 */
function cluster(rooms:Room[],forbidden:Map<string,Set<string>>,target:number,
                 x:LayoutInput,open:Map<string,Set<string>>,measured?:ReturnType<typeof measuredSharing>):Group[] {
  const active=new Set<Group>(), owner=new Map<Room,Group>();
  for(const r of rooms){
    const g={id:r.id,members:[r],area:r.shape.area,use:r.use,color:-1};
    active.add(g);owner.set(r,g);
  }
  if(x.shareMode==="individual")return [...active];
  // Open work counters are optional candidates for conditioning with ONE
  // adjoining interior corridor section. Never let a chain of small pockets
  // join two corridor sections or bypass the room and service constraints.
  const paired=new Set<Group>();
  for(const [first,...linked] of measured?.groups??[]){
    const main=owner.get(first)!;
    for(const r of linked){
      const prior=owner.get(r)!;
      if(paired.has(prior)||paired.has(main)||prior===main)throw Error("Repeated measured group");
      active.delete(prior);
      main.members.push(r);main.area+=r.shape.area;
      owner.set(r,main);
    }
    paired.add(main);
  }
  if(x.shareMode==="open_bays"){
    const pairs=new Map<Room,Room[]>();
    for(const bay of rooms){
      if(bay.input.use!=="nursing"||bay.input.disposition!=="serve"||
        !bay.known||bay.faces.length||bay.share<=1||bay.input.preliminaryCfm||
        bay.input.pressure||bay.shape.area>target*.35)continue;
      const options=[...bay.neighbors].filter(([r,length])=>
        length>=4&&r.use==="circulation"&&r.action==="serve"&&owner.has(r)&&
        r.known&&r.faces.length===0&&r.share>1&&open.get(bay.id)?.has(r.id)&&
        !forbidden.get(bay.id)?.has(r.id)&&compatible(r.input,bay.input)&&
        !!r.input.ahu&&!!r.input.smoke&&!r.input.pressure&&!r.input.preliminaryCfm);
      if(options.length!==1)continue;
      const corridor=options[0][0];
      if(!pairs.has(corridor))pairs.set(corridor,[]);
      pairs.get(corridor)!.push(bay);
    }
    for(const [corridor,bays] of pairs){
      const main=owner.get(corridor)!;
      if(bays.length>(x.maxOpenBays??2)||
        bays.reduce((n,r)=>n+r.shape.area,main.area)>target*1.35||
        bays.some(r=>bays.some(q=>forbidden.get(r.id)?.has(q.id))))continue;
      for(const r of bays){
        active.delete(owner.get(r)!);
        main.members.push(r);
        main.area+=r.shape.area;
        owner.set(r,main);
      }
      paired.add(main);
    }
  }
  function possible(a:Group,b:Group) {
    if(paired.has(a)||paired.has(b))return false;
    const count=a.members.length+b.members.length;
    if(a.use!==b.use || a.area+b.area>target*1.35)return false;
    if(a.members.some(r=>r.share<count)||b.members.some(r=>r.share<count))return false;
    return a.members.every(r=>b.members.every(q=>
      (!measured||measured.agree(r,q)) && !forbidden.get(r.id)?.has(q.id) && similarExposure(r.faces,q.faces)
      && compatible(r.input,q.input) && likeUse(r.use,q.use,r.input,q.input)));
  }
  while(active.size>1){
    let best:{a:Group,b:Group,score:number}|undefined;
    for(const a of active){
      const contacts=new Map<Group,number>();
      for(const r of a.members)for(const [q,n] of r.neighbors){
        const b=owner.get(q);
        if(b && a.id<b.id && (!measured||measured.peer(r,q))) contacts.set(b,(contacts.get(b)??0)+n);
      }
      for(const [b,n] of contacts){
        if(!possible(a,b))continue;
        const score=Math.min(n,20)/20 + 1-Math.abs(a.area+b.area-target)/target;
        if(!best || score>best.score+1e-6)best={a,b,score};
      }
    }
    if(!best)break;
    const {a,b}=best;
    active.delete(b);
    a.members.push(...b.members);
    a.area+=b.area;
    for(const r of b.members)owner.set(r,a);
  }
  return [...active];
}

/** Distinguish nearby regions by tint. Marks and membership, never color alone,
 * identify a zone. Color numbers may exceed the size of a typical preset palette.
 */
function assignTints(groups:Group[]){
  const adjacent=new Map<Group,Set<Group>>();
  for(const a of groups){
    adjacent.set(a,new Set());
    for(const [b,neighbors] of adjacent){
      if(a===b)continue;
      if(a.members.some(r=>b.members.some(s=>boxNear(r.shape.bounds,s.shape.bounds,3)
          && commonWall(r.shape,s.shape,3)>0))){
        adjacent.get(a)!.add(b);
        neighbors.add(a);
      }
    }
  }
  for(let n=0;n<groups.length;n++){
    let choice:Group|undefined, score=-1, used=new Set<number>();
    for(const a of groups){
      if(a.color>=0)continue;
      const neighbors=adjacent.get(a)!;
      const colors=new Set([...neighbors].map(b=>b.color).filter(c=>c>=0));
      const priority=colors.size*1000+neighbors.size;
      if(priority>score){choice=a;score=priority;used=colors;}
    }
    let i=0;
    while(used.has(i))i++;
    choice!.color=i;
  }
}
function center(g:Group):Point {
  const weighted=(i:0|1)=>g.members.reduce((t,r)=>t+r.shape.centroid[i]*r.shape.area,0)/g.area;
  return [weighted(0),weighted(1)];
}
function order(groups:Group[]){
  const centers=new Map(groups.map(g=>[g,center(g)]));
  const todo=new Set(groups),result:Group[]=[];
  let point:Point=[Math.min(...[...centers.values()].map(p=>p[0])),Math.max(...[...centers.values()].map(p=>p[1]))];
  while(todo.size){
    let choice:Group|undefined,d=Infinity;
    for(const g of todo){
      const n=dist(point,centers.get(g)!);
      if(n<d-1e-5){choice=g;d=n;}
    }
    point=centers.get(choice!)!;
    todo.delete(choice!);
    result.push(choice!);
  }
  return result;
}
function preferControlRoom(g:Group){
  const p=center(g);
  // Only break a tie in a group already screened for an open connection.
  // Neither a name match nor the location of a nearby desk proves staffing.
  const aisle=g.members.some(r=>r.use==="circulation");
  const staffed=(r:Room)=>Number(aisle&&r.input.use==="nursing"&&r.input.disposition==="serve");
  const lead=(r:Room)=>Number(!aisle&&r.use==="office"&&officeLead(r.input.name));
  return [...g.members].sort((r,s)=>
    (s.input.priority??0)-(r.input.priority??0) ||
    staffed(s)-staffed(r) || lead(s)-lead(r) ||
    dist(p,r.shape.center)-dist(p,s.shape.center) || compare(r.id,s.id))[0];
}
function rationale(g:Group) {
  const r=g.members[0];
  if(g.members.some(m=>m.use!==g.use))return "staff bay open to circulation";
  if(g.members.length>1)return r.faces.length?"adjacent, similar perimeter":"adjacent, similar interior";
  if(r.input.dedicated)return "requested control";
  if(g.use==="office"&&executive(r.input.name))return "executive office reservation";
  if(special(g.use))return "independent control";
  if(!r.known)return "exposure unresolved";
  if(r.faces.length>1)return "multiple exposures";
  return "individual";
}

export type Proposal = ReturnType<typeof plan>;
function plan(g:Group,x:LayoutInput,mark:()=>string) {
  const tt=preferControlRoom(g);
  const requested=Math.max(...g.members.map(m=>m.input.terminals??1));
  const flows=g.members.map(m=>m.input.preliminaryCfm);
  const supplied=flows.every(v=>v!==undefined);
  const total=flows.reduce<number>((n,v)=>n+(v??0),0);
  const needed=x.terminalLimitCfm && supplied?Math.max(requested,Math.ceil(total/x.terminalLimitCfm)):requested;
  const notes:string[]=[];
  if(g.use==="sleep_unspecified")notes.push("confirm sleeping use, occupants and hours before assigning service");
  if(g.use==="nursery")notes.push("confirm nursery program and independent control with clinical team");
  if(g.use==="office"&&g.members.some(r=>officeLead(r.input.name)))
    notes.push("confirm office control preference and access with owner");
  if(g.members.some(r=>shellProgram(r.input)))notes.push("explicit service in shell or future area, confirm phase");
  if(x.contacts&&g.members.length>1&&!tt.input.department)
    notes.push("hold for department confirmation before sharing");
  if(x.contacts&&g.members.length>1&&g.use==="office")
    notes.push("confirm comparable work patterns and control access");
  if(g.use==="recovery" && g.members.length>1)notes.push("study only, confirm care phase, separation, hours, pressures and airflows");
  if(g.members.some(m=>m.use!==g.use))notes.push("verify open bay loads, staffed hours, service, access and representative temperature before choosing a sensing wall");
  if(g.use==="office" && g.members.some(r=>[...r.neighbors.keys()].some(q=>
       q.use==="office"&&!likeUse(r.use,q.use,r.input,q.input))))
    notes.push("different office or task chair patterns next door, compare usage before sharing");
  if(tt.sliver)notes.push("review small boundary overlap");
  if(!tt.known)notes.push(tt.disputed?"check both sides of facade":"verify envelope");
  if(supplied && !x.terminalLimitCfm && total>=2200)notes.push("check terminal capacity");
  if(!supplied && total)notes.push("partial supply data");
  if(g.area>2*(x.targetSqFt??500)){
    notes.push(g.members.length===1 && tt.faces.length?"study perimeter split":"check distribution");
  }
  if(needed>16)notes.push("capacity beyond study limit");
  const p=center(g);
  const points:Point[]=[];
  for(let i=0;i<Math.min(16,needed);i++){
    const possible=g.members.map(r=>interiorPoint(r.shape,p,points)).filter(v=>v!==undefined);
    if(!possible.length){notes.push("unplaced terminal");break;}
    const score=(q:Point)=>dist(p,q)-(points.length?2*Math.min(...points.map(a=>dist(a,q))):0);
    possible.sort((a,b)=>score(a)-score(b));
    points.push(possible[0]);
  }
  const units=points.map(xy=>({mark:mark(),xy}));
  return {
    rooms:g.members.map(r=>r.id).sort(compare), use:g.use, sqFt:Math.round(g.area*10)/10, tint:g.color,
    faces:tt.known?tt.faces:null, basis:rationale(g), ttRoom:tt.id, units,
    ...(needed>1?{needed}:{}), ...(notes.length?{review:notes}:{})
  };
}

/** A control in a staffed alcove may serve part of an open corridor. A small
 * interior equipment store may also share service. Mark possible double counts
 * for a service trace without changing any boundaries or omitting the equipment.
 */
function supportCheck(g:Group, open:Map<string,Set<string>>,
                      forbidden:Map<string,Set<string>>, served:Set<Room>, target:number) {
  if(g.members.some(({input:r})=>r.existing || r.disposition || r.dedicated || r.terminals ||
      r.priority || r.preliminaryCfm || r.flow || r.loadClass || r.pressure))return;
  if(g.use==="storage" && g.area<=target && g.members.every(r=>r.known && !r.faces.length))
    return "check independent service for interior storage";
  if(g.use!=="circulation")return;
  for(const r of g.members){
    for(const [peer,length] of r.neighbors){
      if(length<4 || !open.get(r.id)?.has(peer.id) || !served.has(peer) ||
         peer.use!=="nursing" || peer.input.use!=="nursing" || peer.input.disposition!=="serve" ||
         forbidden.get(r.id)?.has(peer.id) || r.input.ahu!==peer.input.ahu ||
         r.input.smoke!==peer.input.smoke || peer.input.dedicated)continue;
      return "trace circulation service at open staffed points";
    }
  }
}

export function layout(x:LayoutInput) {
  if((x.shareMode==="measured")!==!!x.contacts||x.contacts&&x.open!==undefined)
    throw Error("Use contacts only with measured mode, instead of open");
  if(x.maxOpenBays!==undefined&&x.shareMode!=="open_bays"&&!x.contacts)
    throw Error("Specify maxOpenBays only with open_bays or measured");
  const ids=x.rooms.map(r=>r.id);
  requireUnique(ids,"room ID");
  const idSet=new Set(ids);
  const seats=new Set<string>();
  for(const r of x.rooms)if(r.taskSeats){
    if((r.use??purpose(r.name))!=="office")throw Error("Task chairs apply to office comparisons only");
    for(const id of r.taskSeats){
      if(idSet.has(id)||seats.has(id))throw Error("Use each task chair once with a distinct ID");
      seats.add(id);
    }
  }
  const doors=graph(idSet,x.doors), open=graph(idSet,x.open), forbidden=graph(idSet,x.separate);
  if(x.completeEnvelope && !x.envelope?.length)throw Error("Complete envelope needs measured facade lines");
  const shell=(x.envelope??[]).map(line);
  const complexity=x.rooms.reduce((n,r)=>n+r.loops.reduce((s,p)=>s+p.length,0),0);
  if(complexity>20000)throw Error("Divide this floor into smaller service areas at stable boundaries");
  const reserved=new Set((x.reserved??[]).map(s=>s.toUpperCase()));
  const existing=new Set<string>();
  const omissions:Omission[]=[], rooms:Room[]=[];
  for(const input of [...x.rooms].sort((a,b)=>compare(a.id,b.id))){
    for(const unit of input.existing??[]){reserved.add(unit.toUpperCase());existing.add(unit.toUpperCase());}
    try{
      rooms.push(room({...input,ahu:input.ahu??x.ahu,smoke:input.smoke??x.smoke},x,shell));
    }catch{
      omissions.push({id:input.id,status:"hold",reason:"check geometry"});
    }
  }
  const disputedFacades=screenEnvelope(rooms,shell);
  const {conflict,boundaryChecks}=connect(rooms,x.wallGapFt??1.25,x.sliverSqFt??.0001);
  // Small open support pockets can be modeled as separate rooms within a
  // larger public space. Return the physically continuous parent as a clue,
  // without auto-zoning across departments or overriding known service.
  const pocket=new Map<Room,Room>();
  for(const r of rooms){
    const item=r.input;
    if(conflict.has(r) || shellProgram(item) || item.existing || item.dedicated || item.disposition || item.priority ||
       item.terminals || item.preliminaryCfm || item.pressure || item.flow || item.loadClass ||
       r.shape.area>Math.min(150,(x.targetSqFt??500)*.25) ||
       !["nursing","staff","medication","alcove","waiting","storage"].includes(r.use))continue;
    const links=open.get(r.id);
    if(links?.size!==1)continue;
    const neighbor=[...r.neighbors].find(([q,n])=>
      links.has(q.id) && n>=4 && q.action==="serve" && !conflict.has(q) &&
      (q.use==="circulation"||q.use==="waiting") && q.shape.area>=2*r.shape.area &&
      !forbidden.get(r.id)?.has(q.id) && q.input.ahu===item.ahu && q.input.smoke===item.smoke);
    if(neighbor)pocket.set(r,neighbor[0]);
  }
  const eligible=rooms.filter(r=>r.action==="serve"&&!conflict.has(r)&&!pocket.has(r));
  const served=new Set(eligible);
  for(const r of rooms){
    if(served.has(r))continue;
    const id=r.id;
    if(pocket.has(r)){
      const peer=pocket.get(r)!;
      omissions.push({id,status:"hold",reason:"open support, check service",...(served.has(peer)?{adjacent:peer.id}:{})});
    }else if(r.action==="protected"){
      omissions.push({id,status:"preserve",reason:conflict.has(r)?"existing, check overlap":"existing"});
    }else if(conflict.has(r)){
      omissions.push({id,status:"hold",reason:"overlap, verify phase and placement"});
    }else if(r.action==="exclude"){
      omissions.push({id,status:"exclude",reason:r.use});
    }else if(shellProgram(r.input)){
      omissions.push({id,status:"hold",reason:"shell or future use, confirm occupancy and service"});
    }else{
      // An adjacent toilet can share a graphic region with its patient room. A door
      // alone does not establish the air source, pressure relationship or control.
      const links=r.use==="toilet"?doors.get(id):r.use==="alcove"?open.get(id):undefined;
      const peer=links?.size===1?[...r.neighbors.keys()].find(q=>links.has(q.id)):undefined;
      const adjacent=peer && served.has(peer) && !forbidden.get(peer.id)?.has(id)
        && compatible(peer.input,r.input)
        && (r.use==="toilet"?patient(peer.use):peer.use==="circulation")?peer.id:undefined;
      omissions.push({id,status:"hold",reason:r.use,...(adjacent?{adjacent}:{})});
    }
  }
  const measured=x.contacts?measuredSharing(x,eligible,forbidden,doors,x.targetSqFt??500):undefined;
  const groups=cluster(eligible,forbidden,x.targetSqFt??500,x,open,measured);
  assignTints(groups);
  let serial=x.first??1;
  function mark() {
    let value:string;
    do{value=x.floor+"-"+String(serial++).padStart(2,"0");}while(reserved.has(value.toUpperCase()));
    return value;
  }
  let supportReview=0;
  const proposals=order(groups).map(g=>{
    const item=plan(g,x,mark);
    const deskReview=measured?.pending.get(g.id);
    if(deskReview)return {...item,review:[...(item.review??[]),deskReview]};
    const check=x.reviewSupport && supportCheck(g,open,forbidden,served,x.targetSqFt??500);
    if(!check)return item;
    supportReview+=item.units.length;
    return {...item,review:[...(item.review??[]),check]};
  });
  const included=eligible.reduce((n,r)=>n+r.shape.area,0);
  const units=proposals.reduce((n,g)=>n+g.units.length,0);
  const missing:Record<string,number>={};
  for(const field of ["ahu","smoke","department","hours","pressure","flow","loadClass"] as const){
    const count=eligible.filter(r=>!r.input[field]).length;
    if(count)missing[field]=count;
  }
  const stats={
    input:x.rooms.length, proposedRooms:eligible.length, zones:groups.length,
    held:omissions.filter(o=>o.status==="hold").length,
    excluded:omissions.filter(o=>o.status==="exclude").length,
    preservedRooms:omissions.filter(o=>o.status==="preserve").length,
    existingMarks:existing.size, placeholders:units,
    unplaced:proposals.reduce((n,g)=>n+(g.needed??1)-g.units.length,0),
    proposedSqFt:Math.round(included), sqFtPerPlaceholder:units?Math.round(included/units):null,
    ...(measured?{contacts:{...measured.stats,
      departmentReview:groups.filter(g=>g.members.length>1&&!g.members[0].input.department).length}}:{}),
    ...(x.reviewSupport?{supportReview}:{}),
    disputedFacades, boundaryChecks, unknownExposure:eligible.filter(r=>!r.known).length, missing
  };
  const checked=x.review?reviewLayout(x,x.review,rooms,proposals,omissions,conflict.size):undefined;
  return page({
    stats,...(checked?{review:checked.review}:{}),
    stage:"Review only. XY in host feet. Unsized centers. No flows assigned. No changes made.",
    verify:"Check missing inputs per room, support service and pressure, then zone_sensor at ttRoom. Adjacent is a clue only. Page with identical input and offset=next."
  },[...(checked?.groups??proposals),...omissions],x.offset,x.limit);
}
