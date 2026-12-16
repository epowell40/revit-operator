import { z } from "zod";
import { at, type Edge, type Point, shape } from "./geometry.js";
import { key, loops, point } from "./schema.js";
import { requireUnique } from "./output.js";
import { travelCheck, travelSchema } from "./landing_route.js";

const inch=z.number().min(-1e8).max(1e8);
const range=z.tuple([inch,inch]);
const axis=z.number().min(-1e7).max(1e7);
const sectionSchema=z.strictObject({
  originFt:z.tuple([axis,axis,axis]), along:point, inward:point,
  offset:z.int().nonnegative(), next:z.int().nonnegative().nullable(),
  geometryGaps:z.int().nonnegative(), bodies:z.int().nonnegative(),
  scope:z.string().max(500).optional(), detailLevel:z.string().max(80).optional(),
  obstacles:z.array(z.strictObject({
    id:key, alongIn:range, affIn:range, depthIn:range, source:z.string().max(240).optional(),
    kind:z.enum(["hard","heat","wallFeature","doorClearance"]).optional()
      .describe("Default hard. Identify only verified thin wall features, heat sources and paired door clearance envelopes. Retain separate bodies even when nested.")
  })).max(512)
});

export const landingSchema=z.strictObject({
  room:key, wall:key, loops,
  spanIn:range.describe("Continuous interior opaque face interval along the section axis. Verify full support across faceAffIn and exclude openings."),
  faceAffIn:range.describe("Measured continuous face heights in inches above finish floor."),
  section:sectionSchema.describe("operator_survey_design section in one frame, all pages and relevant sources combined. Use offset 0, next null and total gaps. Include full door clearances."),
  windowIn:z.tuple([inch,inch,inch]).describe("Surveyed width centered at the origin, height AFF and reach into the room, all in inches."),
  complete:z.boolean().describe("Confirm the wall and full aperture survey, including door operation, furniture, adjacent heat sources, glazing and interior equipment. Keep unresolved source gaps false."),
  plateIn:z.tuple([inch,inch,inch]).describe("Surface controller width, height and projection in inches."),
  centerIn:z.number().positive().max(144).describe("Trial mounting center AFF in inches. No default height."),
  gapIn:z.number().min(0).max(12).describe("Required clearance around the plate, inches."),
  approachIn:z.tuple([inch,inch,inch]).describe("Clear standing width, depth and obstruction buffer in inches. Depth must accept a circular footprint of that width."),
  heatGapIn:z.number().positive().max(120).describe("Additional minimum distance in plan from sensor center to measured heat sources, inches."),
  shallow:z.strictObject({
    offsetIn:z.number().positive().max(8), projectionIn:z.number().positive().max(3)
  }).optional().describe("Optional wall feature study. Shift the full standing space outward by offsetIn only if the intervening volume is clear except for shallow features wholly above or below the plate."),
  travel:travelSchema.optional().describe("Measured path context for this room, in host coordinates. Include actual physical panels and sweep shapes, not just symbolic clearances. Without it the result stays on hold.")
});

type Input=z.output<typeof landingSchema>;
type Body=Input["section"]["obstacles"][number];
type Span=[number,number];
type Feature={id:string,side:"above"|"below",gapIn:number};
const rounded=(n:number)=>Math.round(n*1e6)/1e6 || 0;

function checkInput(x:Input) {
  const {section:s, approachIn:[w,d,b], plateIn:[W,H,D], windowIn:[width,height,reach]}=x;
  if (!(w>=6 && w<=120 && w<=d && d<=180 && b>=0 && b<=36))
    throw Error("Invalid standing dimensions or obstruction buffer");
  if (!(W>0 && H>0 && D>0 && D<=d && W+2*x.gapIn<=w && H<=96))
    throw Error("Check surface controller dimensions against the approach");
  if (width<=0 || height<=0 || reach<=0 || x.spanIn[0]>=x.spanIn[1] || x.faceAffIn[0]>=x.faceAffIn[1])
    throw Error("Check measured face and section window bounds");
  if (Math.abs(Math.hypot(...s.inward)-1)>.0001 || Math.abs(s.along[0]-s.inward[1])>.0001 ||
      Math.abs(s.along[1]+s.inward[0])>.0001)
    throw Error("Use operator section axes, with along equal to inward cross up");
  if (x.shallow && x.shallow.offsetIn<x.shallow.projectionIn+b)
    throw Error("Keep the full standing space clear of shallow features and buffer");
  requireUnique(s.obstacles.map(q=>q.id),"body ID");
  for (const q of s.obstacles) {
    for (const [a,b] of [q.alongIn,q.affIn,q.depthIn])
      if (a>b) throw Error("Body bounds must be in ascending order");
  }
  if (x.travel) requireUnique(x.travel.barriers.map(q=>q.id),"travel barrier ID");
}

function frame(s:Input["section"]) {
  const [x,y,z]=s.originFt, mag=Math.hypot(...s.inward);
  const dx=s.inward[0]/mag,dy=s.inward[1]/mag;
  const host=(u:number,v=0):Point=>[x+(u*dy+v*dx)/12,y+(v*dy-u*dx)/12];
  const local=([a,b]:Point):Point=>[12*((a-x)*dy-(b-y)*dx),12*((a-x)*dx+(b-y)*dy)];
  return {host,local,z};
}

function surface(edges:Edge[],loc:(p:Point)=>Point,[a,b]:Span) {
  // Outer loops are oriented with the room on the left. A reversed survey
  // normal or an interior partition that is not a boundary must not match.
  return edges.some(e=>{
    const [u,v]=loc(e.a),[p,q]=loc(e.b);
    return Math.max(Math.abs(v),Math.abs(q))<=.025 && u<=a+.025 && p>=b-.025;
  });
}

function intrusion(e:Edge,loc:(p:Point)=>Point,depth:number,half:number):Span|undefined {
  const [[a,b],[u,v]]=[loc(e.a),loc(e.b)].sort((a,b)=>a[1]-b[1]);
  if (v<.026 || b>depth) return;
  const atHeight=(h:number)=>a+(u-a)*(h-b)/(v-b);
  const s=b<.026?atHeight(.026):a, t=v>depth?atHeight(depth):u;
  return [Math.min(s,t)-half,Math.max(s,t)+half];
}

function relation(q:Body,x:Input):Feature|undefined {
  if (!x.shallow || q.kind!=="wallFeature" || q.depthIn[0]<-.5 ||
      q.depthIn[1]>x.shallow.projectionIn) return;
  const above=q.affIn[0]-x.centerIn-x.plateIn[1]/2;
  const below=x.centerIn-x.plateIn[1]/2-q.affIn[1];
  if (Math.max(above,below)<x.gapIn) return;
  return {id:q.id,side:above>below?"above":"below",gapIn:Math.floor(Math.max(above,below)*1000)/1000};
}

// Compute free center intervals continuously. One exclusion can contain
// another of a different class. Never collapse them into a single body.
function free([a,b]:Span,cuts:Span[]) {
  const spans:Span[]=[];
  let p=a;
  for (const [u,v] of cuts.sort((q,r)=>q[0]-r[0])) {
    if (v<p || u>b) continue;
    if (u>p+.001) spans.push([p,u-.001]);
    p=Math.max(p,v+.001);
    if (p>b) break;
  }
  if (p<=b) spans.push([p,b]);
  return spans.sort(([a,b],[u,v])=>(v-u)-(b-a) || a-u);
}

export function landing(x:Input) {
  checkInput(x);
  const {room,wall,section:s,travel}=x;
  const hold=(reason:string)=>({room,wall,status:"hold" as const,reason});
  if (!x.complete || s.geometryGaps || s.next!==null || s.offset || s.bodies<s.obstacles.length)
    return hold("Incomplete measured section or source coverage");
  const [w,d,buffer]=x.approachIn, half=w/2, [width,height,reach]=x.windowIn;
  const low=x.centerIn-x.plateIn[1]/2-x.gapIn, high=x.centerIn+x.plateIn[1]/2+x.gapIn;
  if (low<0 || low<x.faceAffIn[0] || high>x.faceAffIn[1]) return hold("Insufficient continuous wall height");
  const margin=Math.max(half+buffer,x.heatGapIn);
  const [start,end]=x.spanIn;
  const fullDepth=d+(x.shallow?.offsetIn??0);
  if (height<high || reach<Math.max(fullDepth+buffer,x.heatGapIn) ||
      width/2<Math.max(-start,end)-half+margin)
    return hold("Expand the measured window through the complete approach and heat review area");
  const {host,local,z}=frame(s);
  const plan=shape(x.loops);
  if (!surface(plan.outer,local,x.spanIn)) return hold("Check room-side face, span and section orientation");
  if (!travel?.complete) return hold("Missing measured entry or travel obstacles");
  const traced=new Set(travel.barriers.map(q=>q.id));
  const measured=new Set(s.obstacles.map(q=>q.id));
  if (s.obstacles.some(q=>q.kind==="doorClearance" && !traced.has(q.id)))
    return hold("Pair door clearances to measured physical leaf outlines by ID");
  const physical=travel.barriers.slice();
  for (const q of s.obstacles) {
    if (traced.has(q.id) || q.depthIn[1]<=0 || q.affIn[1]<0 || q.affIn[0]>height) continue;
    const [a,b]=q.alongIn,[c,e]=q.depthIn;
    const p=Math.max(0,c);
    // Small stand-ins for zero-thickness measured parts never erase a face.
    const u=Math.max(b,a+.01),v=Math.max(e,p+.01);
    physical.push({id:q.id,footprints:[[...host(a,p),...host(u,p),...host(u,v),...host(a,v)]]});
  }
  const reaches=travelCheck(plan,{...travel,barriers:physical},w);
  let tried=false;
  for (const shift of x.shallow?[0,x.shallow.offsetIn]:[0]) {
    const depth=d+shift,cuts:Span[]=[];
    const thin:{span:Span,feature:Feature}[]=[];
    // A return can put a heat source behind the projected plane but still
    // close to the sensor. Check the full room independently of that slice.
    for (const b of travel.barriers) for (let ring of b.footprints) {
      if (!b.heat && measured.has(b.id)) continue;
      const [x0,y0,x1,y1]=ring;
      if (ring.length===4) ring=[x0,y0,x0,y1,x1,y1,x1,y0];
      const u:number[]=[],v:number[]=[];
      for (let i=0;i<ring.length;i+=2) {
        const [a,b]=local([ring[i],ring[i+1]]);
        u.push(a);v.push(b);
      }
      const gap=x.heatGapIn;
      if (b.heat && Math.min(...v)<=gap && Math.max(...v)>=-gap)
        cuts.push([Math.min(...u)-gap,Math.max(...u)+gap]);
      // The forward section may omit a door, joint or panel just behind
      // its origin. Unpaired physical outlines remain hard near the plate.
      if (!measured.has(b.id) && Math.min(...v)<=depth+buffer && Math.max(...v)>=-buffer)
        cuts.push([Math.min(...u)-half-buffer,Math.max(...u)+half+buffer]);
    }
    for (const e of plan.edges) {
      const span=intrusion(e,local,depth,half);
      if (span) cuts.push(span);
    }
    for (const q of s.obstacles) {
      const hot=q.kind==="heat";
      if (q.depthIn[1]<(hot?-x.heatGapIn:-buffer) || q.affIn[1]<0 || q.affIn[0]>height) continue;
      const dist=hot?Math.max(x.heatGapIn,half+buffer):half+buffer;
      if (q.depthIn[0]>Math.max(depth+buffer,hot?x.heatGapIn:0)) continue;
      const span:Span=[q.alongIn[0]-dist,q.alongIn[1]+dist];
      const feature=shift?relation(q,x):undefined;
      if (feature) thin.push({span,feature});
      else cuts.push(span);
    }
    for (const [lo,hi] of free([start+half,end-half],cuts)) {
      for (const f of [.5,.25,.75,.05,.95]) {
        const u=lo+(hi-lo)*f, point=host(u,shift+d/2);
        tried=true;
        if (!reaches(point)) continue;
        const features=thin.filter(({span:[a,b]})=>a<=u && b>=u).map(q=>q.feature);
        if (shift && !features.length) continue;
        return {
          room,wall, status:shift?"height-review" as const:"provisional" as const,
          xy:host(u).map(rounded),zFt:rounded(z+x.centerIn/12),inward:s.inward,
          centerIn:x.centerIn,alongIn:rounded(u),standingOffsetIn:shift,landingCenterFt:point.map(rounded),
          intervalIn:[rounded(lo),rounded(hi)],entry:travel.entry,featureCount:features.length,
          features:features.slice(0,8),
          verify:"Geometric trial only. Check actual height, service, heat, door operation, reach, finish, backing, switches and wiring."
        };
      }
    }
  }
  return hold(tried?"No entry route demonstrated to an open landing":"No clear mounting and standing interval");
}

export const landingStudy={
  input:landingSchema,calculate:landing,single:true,
  note:"Refine one interior opaque wall after zone_sensor. Use the operator section axes at finish floor, full room loops, all measured body intervals and a verified entry. Host XY is in feet. Section, plate and standing dimensions are in inches. Keep hard obstacles, heat, door clearance envelopes and nested objects separate. Only classify thin measured wall features for optional height review. For travel pair clearances by ID with physical open entry panels or neighboring sweeps. A route miss or incomplete read stays on hold."
} as const;
