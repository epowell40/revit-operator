import type { Fixture as F,FixtureRequest } from "./fixture_schema.js";
import { round } from "./report.js";
export const key=(a:Pick<F,"source"|"id">)=>a.source+"/"+a.id;
export const typeKey=(a:Pick<F,"source"|"typeId">)=>a.source+"/"+a.typeId;
const center=(f:F)=>f.bodyFt??f.originFt;
const sameRoom=(a:F,b:F)=>!!a.roomKey&&a.roomKey===b.roomKey;
const role=(a:F)=>a.class==="counter"&&a.basinRef?"sink":a.class;
const sort=(a:F,b:F)=>a.source-b.source||a.id-b.id;
const distance=(a:number[],b:number[])=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function contains(a:F,b:F){
  return !!a.bboxFt&&[0,1].every(i=>a.bboxFt![0][i]-.01<=center(b)[i]&&center(b)[i]<=a.bboxFt![1][i]+.01);
}
function aligned(a:F,b:F){
  return a.facingXY&&b.facingXY?distance(a.facingXY,b.facingXY)<.03:!a.facingXY&&!b.facingXY;
}
function overlap(a:F,b:F){
  const p=a.bboxFt,q=b.bboxFt;
  if(!p||!q)return 0;
  const area=(v:typeof p)=>(v[1][0]-v[0][0])*(v[1][1]-v[0][1]);
  const dx=(k:number)=>Math.max(0,Math.min(p[1][k],q[1][k])-Math.max(p[0][k],q[0][k]));
  return dx(0)*dx(1)/Math.max(area(p),area(q));
}
type Group={anchor:F,members:F[],flags:Set<string>,pod?:string};
function group(f:F):Group{return {anchor:f,members:[f],flags:new Set()};}
function assemble(q:FixtureRequest){
  const list=[...q.architecture].sort(sort);
  const pods=list.filter(p=>p.class==="pod");
  const groups:Group[]=[],subs:F[]=[],heads:F[]=[];
  for(const a of list){
    if(["accessory","other_equipment","pod"].includes(a.class)||a.class==="counter"&&!a.basinRef)continue;
    if(a.class==="shower_head"){heads.push(a);continue;}
    if(a.owner){subs.push(a);continue;}
    const twin=groups.find(({anchor:b})=>typeKey(a)===typeKey(b)&&role(a)===role(b)&&sameRoom(a,b)&&
      distance(a.originFt,b.originFt)<=.167&&Math.abs(a.originFt[2]-b.originFt[2])<.167&&
      aligned(a,b)&&overlap(a,b)>.85);
    if(twin){
      twin.members.push(a);twin.flags.add("overlapping_instances");continue;
    }
    const unit=group(a);
    if(a.basinRef)unit.flags.add("check_embedded_basin");
    groups.push(unit);
  }
  for(const b of subs){
    const parent=groups.find(t=>t.members.some(a=>a.id===b.owner&&a.source===b.source&&
      role(a)===role(b)&&sameRoom(a,b)&&distance(a.originFt,b.originFt)<.25));
    if(parent)parent.members.push(b);
    else {const single=group(b);single.flags.add("check_nested_fixture");groups.push(single);}
  }
  for(const b of heads){
    const nearby=groups.filter(({anchor:a})=>a.class==="shower"&&a.source===b.source&&sameRoom(a,b)&&contains(a,b));
    if(nearby.length===1)nearby[0].members.push(b);
    else{const single=group(b);single.flags.add("verify_shower_group");groups.push(single);}
  }
  for(const g of groups){
    const a=g.anchor;
    const packageCandidates=pods.filter(p=>p.source===a.source&&sameRoom(p,a)&&contains(p,a));
    if(packageCandidates.length&&["shower","shower_head","wc","sink","bath"].includes(role(a))){
      if(packageCandidates.length===1)g.pod=key(packageCandidates[0]);
      g.flags.add(q.packageRef?"review_package_service":"verify_package_scope");
    }
    if(["ice","filter","equipment","other"].includes(role(a)))g.flags.add("verify_equipment_service");
    if(!a.roomKey)g.flags.add("check_room");
  }
  return groups;
}
function sites(markers:F[]){
  const result:Group[]=[];
  for(const a of [...markers].sort(sort)){
    const same=result.find(({anchor:b})=>a.source===b.source&&role(a)===role(b)&&
      a.roomKey===b.roomKey&&distance(a.originFt,b.originFt)<.001&&
      Math.abs(a.originFt[2]-b.originFt[2])<.001&&aligned(a,b));
    if(!same)result.push(group(a));
    else {same.members.push(a);same.flags.add("coincident_markers");}
  }
  return result;
}

// A marker can lie on a service wall while a bowl projects into the room.
// Compare cross-axis and depth separately and require a common serving room.
// Never borrow the closest object through a wall or across unrelated classes.
function residual(m:F,a:F){
  if(!sameRoom(a,m)||role(a)!==role(m))return;
  const points=a.basinRef?[center(a)]:[center(a),a.originFt];
  const near=Math.min(...points.map(p=>distance(p,m.originFt)));
  if(!m.facingXY)return near<=1?{across:near,along:0,merit:near,review:true}:undefined;
  const sign=m.side==="back"?-1:1;
  const [x,y]=m.facingXY.map(t=>t*sign);
  const offsets=points.map(p=>{
    const dx=p[0]-m.originFt[0],dy=p[1]-m.originFt[1];
    const across=Math.abs(dx*y-dy*x),along=dx*x+dy*y;
    return {across,along,merit:across+.15*Math.abs(along),review:m.side!=="front"&&m.side!=="back"||along<-.25};
  }).filter(e=>e.across<=.5&&Math.abs(e.along)<=4);
  return offsets.sort((u,v)=>u.merit-v.merit)[0];
}
// Unmatched sites are still evidence against adding a marker. A nearby unresolved
// room can veto an example, but cannot supply a fixture or a service.
function reviewOffsets(groups:Group[],unbound:Group[],marks:Group[],owners:Map<Group,Group[]>){
  const hints=new Map<Group,{assembly:string;originIn:number;bodyDepthIn:number}>();
  for(const g of groups){
    if(owners.has(g))continue;
    const a=g.anchor;
    const nearby=unbound.filter(({anchor:m})=>role(m)===role(a)&&(!m.roomKey||sameRoom(m,a))&&
      Math.min(distance(m.originFt,a.originFt),distance(m.originFt,center(a)))<=3);
    if(!nearby.length)continue;
    g.flags.add("check_existing_marker");
    if(nearby.length!==1||g.members.length!==1||!a.bodyFt||a.roomBasis!=="body"||
      !["wc","sink","service_sink","urinal","fountain","hopper"].includes(a.class))continue;
    const site=nearby[0],m=site.anchor;
    if(site.members.length!==1||m.roomBasis!=="side_probe"||!m.facingXY||!sameRoom(m,a)||
      marks.some(s=>s!==site&&sameRoom(m,s.anchor)&&role(m)===role(s.anchor))||
      groups.some(h=>h!==g&&sameRoom(a,h.anchor)&&role(a)===role(h.anchor)))continue;
    const origin=distance(m.originFt,a.originFt);
    const depth=(m.side==="back"?-1:1)*((a.bodyFt[0]-m.originFt[0])*m.facingXY[0]+
      (a.bodyFt[1]-m.originFt[1])*m.facingXY[1]);
    if(origin>2||depth<=0||distance(a.bodyFt,m.originFt)>4)continue;
    site.flags.add("verify_service_side");
    hints.set(site,{assembly:key(a),originIn:round(origin*12),bodyDepthIn:round(depth*12)});
  }
  return hints;
}
export function pair(q:FixtureRequest){
  const all=[...q.architecture,...q.markers];
  if(new Set(all.map(key)).size!==all.length)throw Error("Each source instance and element must appear only once.");
  const groups=assemble(q),marks=sites(q.markers);
  const owners=new Map<Group,Group[]>();
  const candidates=marks.map(site=>{
    const m=site.anchor;
    if(!m.roomKey)site.flags.add("verify_serving_room");
    if(site.members.some(p=>p.alternateSide))site.flags.add("verify_service_side");
    const options=groups.flatMap(g=>{
      const r=residual(m,g.anchor);
      return r?[{g,r}]:[];
    }).sort((a,b)=>a.r.merit-b.r.merit||sort(a.g.anchor,b.g.anchor));
    if(!options.length){
      site.flags.add(groups.some(g=>sameRoom(m,g.anchor)&&role(m)===role(g.anchor))?
        "check_wall_offset":"no_architectural_counterpart");
      return {site};
    }
    if(options.length>1&&options[1].r.merit-options[0].r.merit<=.25){
      site.flags.add("competing_architectural_fixtures");
      for(const {g}of options)g.flags.add("check_existing_marker");
      return {site};
    }
    const {g,r}=options[0];
    if(r.review)site.flags.add("verify_facing");
    const others=owners.get(g)??[];
    others.push(site);owners.set(g,others);
    return {site,g,r};
  });
  for(const [g,list]of owners){
    if(list.length>1)for(const p of list)p.flags.add("competing_markers");
    for(const site of list)for(const flag of site.flags)g.flags.add(flag);
  }
  const offsets=reviewOffsets(groups,candidates.filter(c=>!c.g).map(c=>c.site),marks,owners);
  const examples=new Map<string,Map<string,number>>();
  for(const [g,list]of owners){
    if(g.flags.size||list.length!==1)continue;
    const k=typeKey(g.anchor),t=typeKey(list[0].anchor);
    const seen=examples.get(k)??new Map<string,number>();
    seen.set(t,(seen.get(t)??0)+1);examples.set(k,seen);
  }
  const assemblies=groups.map(g=>{
    const bound=owners.get(g)??[];
    const mapped=bound.flatMap(b=>b.members.map(key));
    const same=examples.get(typeKey(g.anchor));
    // Provide an example to check only for an unrepresented, unambiguous
    // assembly. Never use frequency to suppress a conflicting host type.
    if(!mapped.length&&same&&same.size>1)g.flags.add("multiple_type_examples");
    const example=!mapped.length&&!g.flags.size&&same?.size===1?[...same][0]:undefined;
    return {id:key(g.anchor),kind:role(g.anchor),room:g.anchor.roomKey,bodyFt:center(g.anchor),
      members:g.members.map(key),markers:mapped,package:g.pod,
      ...(example?{example:{type:example[0],count:example[1]}}:{}),
      review:[...g.flags],action:mapped.length?"retain_and_check":g.flags.size?"review":"verify_scope_before_tagging"};
  });
  const markers=candidates.map(({site,g,r})=>({
    id:key(site.anchor),room:site.anchor.roomKey,kind:role(site.anchor),
    members:site.members.map(key),types:[...new Set(site.members.map(typeKey))],
    assembly:g?key(g.anchor):null,
    ...(offsets.has(site)?{offsetReview:offsets.get(site)}:{}),
    ...(r?{lateralIn:round(r.across*12),depthIn:round(r.along*12)}:{}),
    review:[...new Set([...site.flags,...g?.flags??[]])]
  }));
  return {assemblies,markers};
}
