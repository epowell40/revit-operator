import {casingMap,casingBounds,solidShapes} from "./terminal_solids.js";
import {z} from "zod";
import {coversRoute,wallCheck,wallWindow} from "./wall_pass.js";
import {minFeet,rectFeet} from "./rectangular_runs.js";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const ft=z.number().min(-1e7).max(1e7);
const port=z.tuple([z.int().nonnegative(),z.enum(["E","C","I"]),ft,ft,ft]);
const member=z.tuple([id,z.enum(["D","F","V","A","T","L"]),z.boolean(),z.number().min(0).max(240),
  z.array(port).min(1).max(32)]);
const groupTrials=z.strictObject({
  preferGapIn:z.number().min(0).max(12).default(3).describe("Soft lateral space at walls for routing review. Planning preference in inches only."),
  trials:z.array(z.strictObject({
    axis:z.enum(["X","Y"]),carry:z.array(id).min(1).max(16),
    offsetsIn:z.array(z.number().min(-36).max(36)).min(1).max(25)
  })).min(1).max(2).describe("One or both host axes. Name parts to slide together, including a cap if extending a main. Try signed offsets in inches. Other connections propagate through the group."),
  revisitOpenFlex:z.array(id).max(8).optional().describe("Optional one-ended stubs to REDRAW separately. Never treats a loose end as service.")
});
const input=z.strictObject({
  ...solidShapes,...wallWindow,...groupTrials.shape,source:z.literal("duct_group"),levelId:id,phaseId:id,
  members:z.array(member).min(1).max(32).describe("Survey members [ID,D duct/F fitting/V box/A accessory/T device/L flex,fixed,round or inlet in,ports]. Port [peer ID or 0,E end/C side tap/I inlet,x,y,z]."),
  boxes:z.array(z.tuple([id,z.int().min(0).max(3),ft,ft,ft,ft,ft,ft])).min(1).max(512)
    .describe("Same survey, including members and nearby host solids. [ID,kind,minX,minY,minZ,maxX,maxY,maxZ].")
});
type Q=z.output<typeof input>;
type Port=z.infer<typeof port>;
type Body=Q["members"][number];
type Axis=0|1;
const axes=[0,1] as const;
const eps=.0003;
const round=(x:number)=>Math.round(x*1e3)/1e3||0;
const inches=(x:number)=>round(x*12);
function need(ok:unknown):asserts ok{
  if(!ok)throw Error("Use the complete duct_shift group from one read. Check physical links, bounds, orthogonal cuts, fixed neighbours and nominated moves.");
}
function overlap(b:number[],c:number[]){
  return b[0]+eps<c[3]&&c[0]+eps<b[3]&&b[1]+eps<c[4]&&c[1]+eps<b[4]&&b[2]+eps<c[5]&&c[2]+eps<b[5];
}
function deeper(b:number[],c:number[],old:number[],other:number[]){
  return axes.some(i=>Math.min(b[i+3],c[i+3])-Math.max(b[i],c[i])>
    Math.min(old[i+3],other[i+3])-Math.max(old[i],other[i])+eps);
}

// Each rigid component has a single displacement. Only axial length can
// change at duct ends. A side takeoff shares the main's transverse motion
// but may move along it. Do not infer connectivity from projected origins.
function constraints(q:Q){
  const members=new Map(q.members.map(m=>[m[0],m]));
  const bounds=new Map(q.boxes.map(([k,,...p])=>[k,p]));
  need(members.size===q.members.length&&bounds.size===q.boxes.length&&q.phaseId!==q.levelId);
  const casings=casingMap(q.casings,new Set(q.members.filter(m=>m[1]==="V").map(m=>m[0])));
  for(const [id,solid]of casings){
    const body=bounds.get(id);need(body);
    const ports=members.get(id)![4].map(p=>[p[2],p[3],p[4]]);
    bounds.set(id,casingBounds(body,solid,ports) as typeof body);
  }
  const external=q.boxes.filter(([k])=>!members.has(k));
  const revisit=new Set(q.revisitOpenFlex??[]);
  need(revisit.size===(q.revisitOpenFlex??[]).length);
  for(const k of revisit)need(members.get(k)?.[1]==="L");
  const links=new Map<Port,Port>();
  const direction=new Map<number,number>();
  const neighbours=new Map<number,Set<number>>();
  const ends=(m:Body)=>m[4].filter(p=>p[1]!=="C");
  const mismatch:number[][]=[];
  let straight=0;
  if(!q.trials.some(t=>t.offsetsIn.some(x=>Math.abs(x)>=.01))||
    q.trials.some(t=>t.offsetsIn.some(x=>x!==0&&Math.abs(x)<.01)))
    throw Error("Use a nonzero travel of at least 0.01 inch on one axis.");
  for(const b of bounds.values())need(b.every((x,i)=>i>2||b[i+3]>=x));
  for(const m of members.values()){
    const [k,t,,d,ports]=m,b=bounds.get(k);
    need(b&&b.every((x,i)=>i>2||b[i+3]>x)&&k!==q.levelId&&k!==q.phaseId);
    const peerSet=new Set<number>();
    neighbours.set(k,peerSet);
    const tip=ends(m);
    if(t==="D"){
      need(tip.length===2);
      const [a,e]=tip;
      const varying=[0,1,2].filter(i=>Math.abs(coord(a,i)-coord(e,i))>eps);
      need(varying.length===1);
      const i=varying[0];
      direction.set(k,i);straight++;
      need(Math.abs(Math.min(coord(a,i),coord(e,i))-b[i])<eps&&Math.abs(Math.max(coord(a,i),coord(e,i))-b[i+3])<eps);
      for(const p of ports)need([0,1,2].every(j=>j===i||Math.abs(coord(p,j)-coord(a,j))<eps));
    }
    if(t==="V")need(d&&tip.length===2&&ports.filter(p=>p[1]==="I").length===1);
    if(t==="L")need(tip.length===2&&(!revisit.has(k)||!m[2]&&ports.filter(p=>p[0]===0).length===1&&ports.some(p=>members.get(p[0])?.[1]==="D")));
    for(const p of ports){
      const [j,role,x,y,z]=p;
      need((role!=="C"||t==="D"&&j)&&(role!=="I"||t==="V")&&j!==k&&
        [x,y,z].every((c,i)=>c>=b[i]-eps&&c<=b[i+3]+eps));
      if(!j)continue;
      need(!peerSet.has(j));peerSet.add(j);
      const other=members.get(j);
      if(!other)continue;
      const ref=other[4].filter(r=>r[0]===k);
      need(ref.length===1);
      const r=ref[0];links.set(p,r);
      if(role==="C"){
        need(r[1]==="E");
        const i=direction.get(k)!;
        const shift=Math.abs(coord(r,i)-coord(p,i));
        if(shift>eps)mismatch.push([k,j,inches(shift)]);
      }else if(r[1]!=="C")need(Math.hypot(r[2]-x,r[3]-y,r[4]-z)<eps);
    }
  }
  need(straight&&new Set(q.trials.map(v=>v.axis)).size===q.trials.length);
  const pinned=new Set<Port>();
  const moving=new Map<Port,boolean[]>();
  for(const m of members.values())for(const p of m[4]){
    moving.set(p,[false,false]);
    if(m[2]||m[1]==="L"&&!revisit.has(m[0])||p[0]&&!links.has(p))pinned.add(p);
  }
  const stops:number[]=[];
  const blockedBy:{part:number;peer:number;axis:"X"|"Y";cause:string}[]=[];
  const samples=axes.map(i=>{
    const req=q.trials.find(x=>x.axis===(i?"Y":"X"));
    if(!req)return [0];
    need(new Set(req.carry).size===req.carry.length&&new Set(req.offsetsIn).size===req.offsetsIn.length);
    const mobile=new Set<Port>();
    for(const k of req.carry){
      const m=members.get(k);need(m&&m[1]!=="L");
      // Nominating a main along its own axis moves both ends.
      for(const p of ends(m))mobile.add(p);
    }
    let before=-1;
    while(before!==mobile.size){
      before=mobile.size;
      for(const p of mobile){const r=links.get(p);if(r)mobile.add(r);}
      for(const [k,,,,ps] of members.values()){
        if(direction.get(k)!==i&&ps.some(p=>mobile.has(p)))for(const p of ps)mobile.add(p);
      }
    }
    for(const [k,,,,ps] of members.values())for(const p of ps)if(mobile.has(p)){
      if(pinned.has(p)){
        const missing=p[0]!==0&&!members.has(p[0]);
        stops.push(missing?p[0]:k);
        const member=members.get(k)!;
        const cause=member[2]?"fixed":member[1]==="L"&&!revisit.has(k)?"flex":"outside group";
        if(blockedBy.length<16)blockedBy.push({part:k,peer:p[0],axis:req.axis,cause});
      }
      moving.get(p)![i]=true;
    }
    return req.offsetsIn.map(x=>x/12);
  });
  return {members,bounds,external,links,moving,direction,neighbours,ends,
    mismatch,stops:[...new Set(stops)],blockedBy,revisit,samples};
}
function coord(p:Port,i:number){return p[2+i] as number;}

function report(q:Q){
  if(!q.wallsFt||q.wallHeld||!q.wallAreaFt||!q.wallBandFt||
    q.wallAreaFt[0]>=q.wallAreaFt[2]||q.wallAreaFt[1]>=q.wallAreaFt[3]||q.wallBandFt[0]>=q.wallBandFt[1])
    throw Error("Pair duct_shift with complete same-revision duct_walls covering the group and trial extents.");
  const {members,bounds,external,moving,direction,neighbours,ends,links,stops,blockedBy,mismatch,revisit,samples}=constraints(q);
  if(stops.length)return {checked:0,stops,blockedBy,options:[],note:"Stop at fixed members and connected flex. Keep pins. For outside group, check the named peer on this axis. Survey it with adjacent cuts and run the study on fresh reads. First 16 causes shown."};
  const area=q.wallAreaFt,band=q.wallBandFt;
  const obstacles=external.map(([id,kind,...box])=>({id,kind,box}));
  const walls=q.wallsFt.filter(([,a,b,c,d,w])=>q.members.some(([k])=>{
    const box=bounds.get(k)!,r=w/24+3.01+q.preferGapIn/12;
    return Math.min(a,c)-r<=box[3]&&Math.max(a,c)+r>=box[0]&&Math.min(b,d)-r<=box[4]&&Math.max(b,d)+r>=box[1];
  }));
  // A clearance preference is useful for ranking two clear routes.
  // Never promote a near miss to a wall conflict on that basis.
  const preferred:typeof walls=walls.map(([k,x,y,X,Y,w])=>[k,x,y,X,Y,w+2*Math.max(0,q.preferGapIn-.0001)]);
  function evaluate(dx:number,dy:number){
    const shift=(p:Port,i:number)=>i===2||!moving.get(p)![i]?0:i===1?dy:dx;
    const xy=(p:Port)=>[p[2]+shift(p,0),p[3]+shift(p,1),p[4]];
    const legs:{id:number;parent:number;a:number[];b:number[];size:number[]}[]=[];
    const moved=new Map<number,number[]>();
    const translate:number[][]=[],stretch:number[][]=[],inlet:number[][]=[],taps:number[][]=[];
    const tapStations:[number,number,string,number,number][]=[];
    const holds=new Set<string>();
    let short=0,change=0;
    for(const m of members.values()){
      const [k,t,,dia,ports]=m,b=bounds.get(k)!.slice();
      if(revisit.has(k))continue;
      const i=direction.get(k);
      if(i!==undefined){
        const [p,r]=ends(m),a=xy(p),e=xy(r);
        const sign=Math.sign(coord(r,i)-coord(p,i)),len=(e[i]-a[i])*sign;
        const diff=(shift(r,i)-shift(p,i))*sign;
        if(len<=eps||len<minFeet-eps&&diff< -eps)holds.add("short:"+k);
        if(!dia&&len<rectFeet-eps&&len-diff>=rectFeet-eps)short++;
        change+=diff;
        for(const j of axes){
          const right=i===j&&sign<0;
          b[j]+=shift(right?r:p,j);b[j+3]+=shift(right?p:r,j);
        }
        if(Math.abs(diff)>eps)stretch.push([k,inches(shift(p,0)),inches(shift(p,1)),inches(shift(r,0)),inches(shift(r,1)),inches(len)]);
        else if(shift(p,0)||shift(p,1))translate.push([k,inches(shift(p,0)),inches(shift(p,1))]);
        const width=i===2?Math.max(b[3]-b[0],b[4]-b[1]):b[4-i]-b[1-i];
        legs.push({id:k,parent:0,a,b:e,size:[width*12]});
        for(const s of ports)if(s[1]==="C"){
          // Physical takeoff face can be offset from the Curve port.
          const face=links.get(s)??s;
          const u=coord(face,i)+shift(face,i);
          if(u<b[i]+eps||u>b[i+3]-eps)holds.add("tap:"+k);
          if(shift(s,i)){
            const distance=shift(s,i);
            taps.push([k,s[0],inches(distance)]);
            // The duct side port can regenerate on the physical fitting face.
            // Predict both stations without assuming an insertion point.
            if(Math.abs(u-coord(s,i)-distance)>eps){
              const feet=(n:number)=>Math.round(n*1e6)/1e6||0;
              tapStations.push([k,s[0],"XYZ"[i],feet(coord(s,i)+distance),feet(u)]);
            }
          }
        }
      }else{
        const p=ports[0],x=shift(p,0),y=shift(p,1);
        if(x||y)translate.push([k,inches(x),inches(y)]);
        b[0]+=x;b[1]+=y;b[3]+=x;b[4]+=y;
        // All body contact counts, even at a square crossing.
        const cy=(b[1]+b[4])/2;
        legs.push({id:k,parent:0,a:[b[0],cy],b:[b[3],cy],size:[12*(b[4]-b[1])]});
      }
      if(!coversRoute([b.slice(0,3),b.slice(3)],0,area)||b[2]<band[0]||b[5]>band[1])holds.add("scope:"+k);
      moved.set(k,b);
    }
    for(const [k,t,,,ps] of members.values())if(t==="V"){
      for(const a of ps){
        const upstream=a[1]==="I";
        const duct=members.get(a[0]),j=direction.get(a[0]);
        if(!duct||j===undefined){
          if(shift(a,0)||shift(a,1))holds.add("connection:"+k);
          continue;
        }
        const d=duct[4].filter(p=>p[0]!==k).map(p=>{
          const point=p[1]==="C"?links.get(p)??p:p;
          return Math.abs(coord(point,j)+shift(point,j)-coord(a,j)-shift(a,j));
        });
        const left=Math.min(...d);
        const needed=upstream?Math.max(minFeet,3*members.get(k)![3]/12):minFeet;
        if(upstream)inlet.push([k,inches(left),inches(needed)]);
        if(left<needed-eps)holds.add((upstream?"inlet:":"outlet:")+k);
      }
    }
    const survey=wallCheck(walls,legs,[],undefined,true)!;
    const blocking=survey.exceptions.map(([k,w])=>k+":"+w);
    for(const [k,w] of survey.crossings!)if(!direction.has(k))blocking.push(k+":"+w);
    if(survey.more||survey.additionalCrossings)holds.add("dense");
    const contacts:string[]=[],soft:string[]=[];
    const watch=(k:number,j:number,b:number[],c:number[])=>{
      contacts.push(k+":"+j);
      if(overlap(bounds.get(k)!,bounds.get(j)!)&&deeper(b,c,bounds.get(k)!,bounds.get(j)!))holds.add("deeper:"+k);
    };
    for(const [k,b] of moved){
      for(const [j,c] of moved)if(j>k&&!neighbours.get(k)!.has(j)&&overlap(b,c))watch(k,j,b,c);
      for(const {id:j,kind,box:c} of obstacles)if(overlap(b,c)&&!neighbours.get(k)!.has(j)){
        if(kind===2)soft.push(k+":"+j);else watch(k,j,b,c);
      }
    }
    let close=0;
    if(q.preferGapIn>0&&!holds.size){
      const widened=wallCheck(preferred,legs,[],undefined,true)!;
      close=Math.max(0,widened.issues+widened.crossings!.filter(([k])=>!direction.has(k)).length-blocking.length);
    }
    if(contacts.length>64||soft.length>64)holds.add("dense");
    return {inches:[inches(dx),inches(dy)],close,blocking,contacts,soft,holds:[...holds],inlet,
      translate,stretch,taps,...(tapStations.length?{tapStations}:{}),square:survey.crossings!.filter(([k])=>direction.has(k)).length,
      newShortRect:short,deltaFt:round(change)};
  }
  const base=evaluate(0,0);
  if(base.holds.some(x=>x==="dense"||x.startsWith("scope:")))
    throw Error("Check the entire group with complete wall coverage. Split a dense group at a fixed part if needed.");
  const ranked:typeof base[]=[];
  let checked=0;
  const rejected=new Map<string,number>();
  for(const dx of samples[0])for(const dy of samples[1]){
    if(!dx&&!dy)continue;
    checked++;
    const v=evaluate(dx,dy);
    const reasons=v.holds.slice();
    if(v.blocking.some(k=>!base.blocking.includes(k)))reasons.push("new wall");
    if(v.contacts.some(k=>!base.contacts.includes(k)))reasons.push("new host contact");
    if(v.blocking.length>=base.blocking.length&&v.contacts.length>=base.contacts.length)reasons.push("no improvement");
    if(!reasons.length)ranked.push(v);
    for(const k of reasons)rejected.set(k,1+(rejected.get(k)??0));
  }
  const effort=(v:typeof base)=>v.inches.reduce((s,x)=>s+Math.abs(x),0);
  ranked.sort((a,b)=>a.blocking.length-b.blocking.length||a.contacts.length-b.contacts.length||
    a.newShortRect-b.newShortRect||a.soft.length-b.soft.length||a.close-b.close||effort(a)-effort(b)||
    a.deltaFt-b.deltaFt);
  return {checked,casingIds:q.casings.map(b=>b[0]),improved:ranked.length,preferGapIn:q.preferGapIn,open:q.members.filter(m=>m[4].some(p=>!p[0])).map(m=>m[0]),
    baseline:{walls:base.blocking,host:base.contacts,smallPipes:base.soft,holds:base.holds,inlet:base.inlet},
    offsets:mismatch,redraw:[...revisit],options:ranked.slice(0,3),
    rejected:[...rejected].sort((a,b)=>b[1]-a[1]).slice(0,8),
    key:"Plan shifts in host inches. Close counts extra flags with thicker walls for ranking only. Translate [part,dx,dy]. Stretch [duct,first dx,dy,second dx,dy,new length] in survey end order. Taps [duct,fitting,axis travel]. Inlet [box,straight,minimum]. Offsets [duct,tap,station vs face]. For sliding offset taps see tapStations [duct,fitting,axis,shifted curve ft,shifted face ft] in host coordinates. The duct port can regenerate at the fitting face. Check the measured face travel, projection on the main, reciprocal connection and neighbours. Compare wall and host pairs by ID. Small pressure pipes stay for coordination.",
    limits:"Redline only. Casing IDs use measured solid bounds including modeled access in place of symbolic extents. Other boxes use family bounds. Check residual pairs, access and actual solids, fittings, insulation, linked objects and openings. Retain full-height walls through doors. Check elbows, dampers, hosts and services before drafting. Revisit open flex separately. Verify physical continuity and tags afterward."};
}
export const ductShiftStudy={input,calculate:report,maxBatch:1,
  note:"Compare connected shifts without added bends. Use readOperationIds [duct_shift,duct_walls,...], shared:{trials:[{axis:'X',carry:[id],offsetsIn:[-12,12,18]}]}. Include nearby straights and fittings. Select a cap with the run if the main must extend. Compare surviving conflicts. No model changes."};
