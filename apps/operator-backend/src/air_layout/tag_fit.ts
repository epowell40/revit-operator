import {z} from "zod";
import {coversRoute,wallCheck,wallWindow} from "./wall_pass.js";

// Feet in view right/up, measured in a common frame from the host origin.
// Use the measured asymmetric label extent. The head is often the center
// of a bubble with the flow value extending to one side.
const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const ft=z.number().min(-1e7).max(1e7);
const box=z.tuple([ft,ft,ft,ft]).refine(([x,y,X,Y])=>x<X&&y<Y);
const xy=z.tuple([ft,ft]);
const label=z.tuple([id,id,xy,box,box]);
const input=z.strictObject({
  source:z.literal("device_tags"),viewId:id,levelId:id,phaseId:id,
  scale:z.int().min(1).max(1000),right:xy,up:xy,
  total:z.int().min(1).max(5000),offset:z.int().min(0).max(4999),
  labels:z.array(label).max(64),held:z.array(id).max(64),missing:z.int().nonnegative().max(50000),
  turned:z.array(id).max(64).default([]),leaders:z.array(id).max(64).default([]),
  leaderEstimates:z.array(z.tuple([id,z.int().min(3).max(12),box,box])).max(64).default([]),
  nearby:z.array(box).max(512),fixed:z.array(box).max(1800),
  ...wallWindow
});
type Q=z.output<typeof input>;
type Rect=z.output<typeof box>;
type Pair=z.output<typeof xy>;
const eps=1e-6;
function near(a:Rect,b:Rect,margin=0) {
  return a[0]<b[2]+margin&&b[0]<a[2]+margin&&a[1]<b[3]+margin&&b[1]<a[3]+margin;
}
function shift(a:Rect,[dx,dy]:Pair):Rect{
  return [a[0]+dx,a[1]+dy,a[2]+dx,a[3]+dy];
}
function gap([x,y]:Pair,a:Rect){
  return Math.hypot(Math.max(0,x-a[2],a[0]-x),Math.max(0,y-a[3],a[1]-y));
}
const mid=(a:Rect):Pair=>[(a[0]+a[2])/2,(a[1]+a[3])/2];
const round=(v:number)=>Math.round(v*1e5)/1e5||0;
const mag=([x,y]:Pair)=>Math.hypot(x,y);
// A tag may change sides. Keep its bubble near the device. The survey
// collects old overlaps plus the full search envelope about the owner.
const maxShiftIn=1.04;

function report(q:Q){
  const {right:[u,v],up:[s,t],labels,offset,total}=q;
  const count=labels.length+q.held.length;
  const keys=[q.viewId,q.levelId,q.phaseId,...q.held,...labels.flatMap(([id,owner])=>[id,owner])];
  if([q.turned,q.leaders].some(ids=>new Set(ids).size!==ids.length||ids.some(id=>!q.held.includes(id))))
    throw Error("Only held tag IDs may be reported as rotated or carrying a leader.");
  if(!count||count>64||offset+count>total||new Set(keys).size!==keys.length||
     Math.abs(u*t-v*s-1)>eps||Math.abs(u*u+v*v-1)>eps||Math.abs(s*s+t*t-1)>eps)
    throw Error("Use distinct subjects and movable tags in one measured plan frame.");
  if(!q.wallsFt&&(q.wallHeld!==undefined||q.wallAreaFt||q.wallBandFt)||
     q.wallAreaFt&&!(q.wallAreaFt[0]<q.wallAreaFt[2]&&q.wallAreaFt[1]<q.wallAreaFt[3])||
     q.wallBandFt&&q.wallBandFt[0]>=q.wallBandFt[1])throw Error("Check wall pages.");
  const paper=q.scale/12; // model ft per plotted inch
  const step=paper/32,reach=maxShiftIn*paper;
  // Match view coordinates to the horizontal frame of the measured walls.
  const walls=q.wallsFt?.map(([id,x,y,X,Y,w]):[string,number,number,number,number,number]=>
    [id,x*u+y*v,x*s+y*t,X*u+Y*v,X*s+Y*t,w]);
  function screened(b:Rect){
    if(!q.wallAreaFt)return true;
    return coversRoute([[b[0],b[1]],[b[0],b[3]],[b[2],b[1]],[b[2],b[3]]]
      .map(([x,y])=>[x*u+y*s,x*v+y*t]),0,q.wallAreaFt);
  }
  const devices=[...labels.map(l=>l[4]),...q.nearby];
  const occupied=[...devices,...q.fixed,...labels.map(l=>l[3]),...q.leaderEstimates.map(v=>v[3])];
  const seen=new Set<number>();
  const leaderIssues:number[]=[];
  for(const [tag,,b,whole]of q.leaderEstimates){
    if(seen.has(tag)||!q.leaders.includes(tag)||q.turned.includes(tag)||
        b[0]<whole[0]-.002||b[1]<whole[1]-.002||b[2]>whole[2]+.002||b[3]>whole[3]+.002||
        Math.min(Math.abs(b[0]-whole[0]),Math.abs(b[2]-whole[2]))>.002||
        Math.min(Math.abs(b[1]-whole[1]),Math.abs(b[3]-whole[3]))>.002)
      throw Error("Use one consistent measured envelope per horizontal leader.");
    seen.add(tag);
    if(occupied.some(p=>p!==whole&&near(p,b)))leaderIssues.push(tag);
  }
  const leaderReview=q.leaders.length?{
    estimated:[...seen],possibleOverlap:leaderIssues,unmeasured:q.leaders.filter(k=>!seen.has(k)),
    limit:"Advisory host screen only. Estimated head size from at least three consistent same-view examples of this tag type and text pattern. Review all leaders visually, including walls, tips and crossings. No moves for held labels."
  }:undefined;

  const onWall:number[]=[],collision:number[]=[];
  const proposals=labels.flatMap(([tag,owner,head,b,target])=>{
    if(gap(head,b)>eps)throw Error("Use leaderless tag heads within the measured label body.");
    const collisionHere=occupied.some(o=>o!==b&&near(o,b));
    if(collisionHere)collision.push(tag);
    // No proposal may require a neighbour to move first. This lets an
    // independent batch commit even if an unrelated tag becomes blocked.
    const blockers=occupied.filter(o=>o!==b&&near(o,b,reach+step));
    const rivals=devices.filter(o=>o!==target&&near(o,target,paper));
    const [a,d]=mid(target);
    const [x,y,X,Y]=target;
    const candidates:{score:number;delta:Pair;area:Rect;leader:boolean}[]=[];
    const local=walls?.filter(([,a,d,A,D,w])=>
      Math.max(a,A)+w/24>b[0]-reach&&Math.min(a,A)-w/24<b[2]+reach&&
      Math.max(d,D)+w/24>b[1]-reach&&Math.min(d,D)-w/24<b[3]+reach);
    // A square crossing is good for a rigid duct, but even that would
    // obscure a label. The line of association matters for a bare tag.
    function touch(p:Rect,pos:Pair){
      if(!walls)return {text:false,line:false};
      const m=(p[1]+p[3])/2;
      const w=wallCheck(local,[{id:1,parent:0,a:[p[0],m],b:[p[2],m],size:[12*(p[3]-p[1])]}],[])!;
      if(w.issues||w.square)return {text:true,line:false};
      const axis=wallCheck(local,[{id:1,parent:0,a:pos,b:[a,d],size:[0]}],[])!;
      return {text:false,line:!!(axis.square||axis.issues)};
    }
    const within=screened(target)&&screened(b);
    const initial=touch(b,head);
    if(initial.text||initial.line)onWall.push(tag);
    if(!collisionHere&&!initial.text&&!initial.line)return [];
    function offer(dx:number,dy:number,pad:number){
      const delta:Pair=[round(dx),round(dy)];
      if(mag(delta)>reach||!Number.isFinite(dx+dy))return;
      const p=shift(b,delta);
      if(blockers.some(o=>near(o,p,pad*.45)))return;
      const pos:Pair=[head[0]+delta[0],head[1]+delta[1]];
      const distance=gap(pos,target);
      if(distance>paper*.54||!screened(p))return;
      const contact=touch(p,pos);
      if(contact.text)return;
      const leader=contact.line||distance>paper*.41||rivals.some(o=>gap(pos,o)<distance+step*.35);
      const score=(leader?40:0)+(contact.line?5:0)+(pad<step?3:0)+
        (distance*3+mag(delta)*.42+Math.min(Math.abs(pos[0]-a),Math.abs(pos[1]-d))*.14)/paper;
      candidates.push({score,delta,area:p,leader});
    }
    for(const pad of [step,step*.375]){
      for(let n=0;n<=5;n++){
        const off=pad+n*step;
        for(const j of [0,-1,1,-2,2,-3,3,-4,4,-5,5,-6,6,-7,7,-8,8,-9,9,-10,10]){
          const ty=d+j*step-head[1],tx=a+j*step-head[0];
          offer(X+off-b[0],ty,pad);offer(x-off-b[2],ty,pad);
          offer(tx,Y+off-b[1],pad);offer(tx,y-off-b[3],pad);
        }
      }
    }
    candidates.sort((a,b)=>a.score-b.score);
    return [{tag,owner,head,candidates,within,options:candidates.filter(c=>!c.leader).length}];
  });
  const taken:Rect[]=[],unresolved:number[]=[],review:number[]=[];
  const moves:number[][]=[],leaderOptions:number[][]=[];
  // Place the most constrained labels first. Never displace a clear tag.
  for(const p of proposals.sort((a,b)=>Number(!a.options)-Number(!b.options)||a.options-b.options||a.tag-b.tag)){
    const pick=p.candidates.find(a=>taken.every(r=>!near(r,a.area,step*.15)));
    if(!pick){unresolved.push(p.tag);continue;}
    taken.push(pick.area);
    if(!p.within||q.wallHeld)review.push(p.tag);
    const [dx,dy]=pick.delta;
    const action=[p.tag,p.owner,round(dx*u+dy*s),round(dx*v+dy*t)];
    if(pick.leader){unresolved.push(p.tag);leaderOptions.push(action);}
    else moves.push(action);
  }
  return {view:q.viewId,scale:q.scale,total,offset,next:offset+count===total?null:offset+count,
    inspected:labels.length,held:q.held,turned:q.turned,leaders:q.leaders,leaderReview,missingBounds:q.missing,overlap:proposals.length,markOverlap:collision.length,wallOverlap:onWall.length,
    proposed:moves.length,moves,unresolved,leaderOptions,wallReview:review,wallSource:walls?(q.wallHeld?"partial":"supplied"):"none",
    key:"Moves [tag,host,dx,dy] in model feet relative to current TagHeadPosition. Never move the device. Keep air device symbols and airflow values horizontal. Keep Z, leader state, owner, tag type and clear labels. Turned and leader IDs are held for separate review. If authorized, restore horizontal orientation and remeasure before fitting. In a tight spot use a short clear leader instead of rotating. Re-read the next group after changes. Leader options are unexecuted alternatives in the same format, included in unresolved. Check leader path, ownership and permission separately. Never move these as bare tags.",
    limits:"Conservative plan bounds only. Check linked annotations, overridden graphics, crop, omitted items and actual rendered association before claiming legibility. Wall review is optional when a survey is attached."};
}

export const tagFitStudy={input,calculate:report,maxBatch:1,
  note:"Use tag_fit on measured plan labels after duct edits. Supply readOperationId or readOperationIds [tag_fit,duct_walls,...] at the same revision. Check affected regions in the named view. Keep air device bubbles and values horizontal. Review turned and leader tags separately."};
