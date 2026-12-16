import { z } from "zod";
import { parseWeb, sampleCd } from "./web.js";

const id=z.string().trim().min(1).max(64);
const ft=z.number().min(-1e7).max(1e7);
const xyz=z.tuple([ft,ft,ft]);
const input=z.strictObject({
  sources:z.array(z.strictObject({id,ies:z.string().min(24).max(131072),basis:z.string().trim().min(1).max(360),verified:z.boolean()})).min(1).max(4),
  fixtures:z.array(z.strictObject({id,source:id,xyzFt:xyz,turnDeg:z.number().min(-360).max(360),loss:z.number().positive().max(1)})).min(1).max(64),
  pointsFt:z.array(xyz).min(1).max(96)
});
const luxPerFc=1/(.3048**2);
const round=(n:number)=>Number(n.toFixed(7));

function calculate(q:z.output<typeof input>){
  const webs=new Map(q.sources.map(s=>[s.id,parseWeb(s.ies)]));
  if(webs.size!==q.sources.length||new Set(q.fixtures.map(f=>f.id)).size!==q.fixtures.length)
    throw Error("Give each source and fixture a unique ID.");
  const fixtures=q.fixtures.map(f=>{
    const web=webs.get(f.source);
    if(!web)throw Error("Every fixture must refer to its measured web.");
    return {...f,web,near:0};
  });
  if(new Set(fixtures.map(f=>f.source)).size!==webs.size)throw Error("Remove unused sources.");
  if(new Set(q.pointsFt.map(p=>p.join(","))).size!==q.pointsFt.length)
    throw Error("Use distinct calculation points for unbiased statistics.");
  const warnings=new Set<string>();
  if(new Set(fixtures.map(f=>f.xyzFt.join(","))).size!==fixtures.length)warnings.add("check_coincident_optics_or_duplicate_loads");
  if(new Set(q.pointsFt.map(p=>p[2])).size>1)warnings.add("mixed_sample_elevations");
  if(q.sources.some(s=>!s.verified))warnings.add("unverified_optics");
  const sources=q.sources.map(s=>{
    const w=webs.get(s.id)!;
    for(const flag of w.warnings)warnings.add(flag);
    return {id:s.id,basis:s.basis,verified:s.verified,warnings:w.warnings,
      maxSizeFt:round(w.dimFt),tableLumensEstimate:round(w.integratedLm),multiplier:w.multiplier,
      verticalCount:w.vertical.length,horizontalCount:w.horizontal.length};
  });
  const values=q.pointsFt.map(([x,y,z])=>{
    let fc=0;
    for(const f of fixtures){
      const dx=x-f.xyzFt[0],dy=y-f.xyzFt[1],dz=f.xyzFt[2]-z;
      if(dz<=0)throw Error("Select optical centers strictly above all horizontal samples.");
      const d=Math.hypot(dx,dy,dz);
      if(d<.01)throw Error("Invalid optical distance.");
      if(d<5*f.web.dimFt)f.near++;
      const cd=sampleCd(f.web,Math.atan2(Math.hypot(dx,dy),dz)*180/Math.PI,
        Math.atan2(dy,dx)*180/Math.PI-f.turnDeg);
      fc+=cd*f.loss*(dz/d)/(d*d);
    }
    return fc;
  });
  const nearPairs=fixtures.reduce((total,f)=>total+f.near,0);
  if(nearPairs)warnings.add("check_point_source_distance");
  const min=Math.min(...values),max=Math.max(...values),mean=values.reduce((s,x)=>s+x,0)/values.length;
  const series=(scale:number)=>({min:round(min*scale),average:round(mean*scale),max:round(max*scale)});
  return {sources,samples:values.map(x=>({lux:round(x*luxPerFc),fc:round(x)})),
    stats:{points:values.length,fixtures:fixtures.length,lux:series(luxPerFc),fc:series(1),minToAverage:mean?round(min/mean):null},
    review:[...warnings],nearPairs,scope:"Direct horizontal point estimates, unweighted sample mean. No occlusion, bounce, glare, spectral or compliance analysis. Verify optical file, axis, mode, maintenance and task plane. Near screening uses five times the largest reported dimension."};
}

export const lightingStudy={
  input,calculate,single:true,
  note:"Direct horizontal illuminance screening. Provide the actual IES text for each upright Type C TILT=NONE distribution. Include the source basis and set verified only after checking exact catalog options, output and mode. Use optical centers and sample points in one feet frame. turnDeg is the counterclockwise plan angle of C0 from +X, viewed from above. Use loss 1 for initial output or one documented factor including dimming. Run separate scenes. Use uniformly spaced samples within one unobstructed space and check emitted lumens, near field and coverage independently. Never pass a file path or substitute the default family web silently."
};

export function guidance(request:string){
  const optics=/\b(?:illuminance|photometr(?:y|ics?)|lighting levels?|foot[ -]?candles?|lux|ies (?:file|web)s?|lighting (?:design|layout)|(?:lay out|design|check) (?:the )?(?:lights|lighting))\b/i.test(request);
  const aiming=/\b(?:photometric webs?|light sources?|luminaire aim|light distribution)\b/i.test(request) ||
    (/\b(?:lights?|lighting|luminaires?|ceiling fixtures?|troffers?|downlights?)\b/i.test(request) &&
     /\b(?:beam direction|aim(?:ed|ing)?|light (?:straight )?down|point(?:ing)? (?:up|down)|upside[ -]?down)\b/i.test(request));
  if(!aiming&&!optics)return "";
  const survey="Inspect light_types and light_instances by phase. When checking a model web, use light_web to read its actual distribution. Check other instances before editing a shared type.";
  const aim="For aim or placement, verify the housing against its host and the light source in model coordinates. Check the source mesh or available perpendicular sections showing the web. A tilt value or insertion axis alone is inconclusive. Use existing evidence on read-only tasks.";
  const study="Use lighting_grid only for direct horizontal screening. Pass available numerical web reads by ID. Confirm matching optics, transforms, task plane, units, repetition, modes, enlarged plans and schedule revisions. Flag provisional inputs and distinguish estimates from a full calculation.";
  return [survey,aim,optics?study:""].filter(Boolean).join(" ");
}
