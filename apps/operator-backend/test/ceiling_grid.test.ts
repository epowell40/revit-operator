import {test} from "node:test";
import assert from "node:assert/strict";
import {ceilingGridStudy as study} from "../src/project/ceiling_grid.js";
import {designScope, analyzeDesignStudy, boundedStudy} from "../src/design/study.js";
import type {z} from "zod";

type Q=z.infer<typeof study.input>;
const room=():Q=>({
  units:"in",room:[-66,-11,102,109],gridOrigin:[-66,-11],module:[24,24],
  reservations:[["light",-42,13,-18,61],["light",30,13,54,61],["sensor",-6,13,18,37],
    ["supply",-66,-11,-42,13],["return",54,61,78,85]],
  airGap:{measure:"edges",inches:32},movable:[2],
  projections:[["task",-56,16,-28,36],["swing",62,74,101,108]]
});
const run=(q:Q)=>study.calculate(study.input.parse(q));

test("a half-module displacement stays a finding until the changed array is rechecked",()=>{
 const q=room(),original=structuredClone(q),r=run(q);
 assert.deepEqual(q,original);
 assert.equal(r.state,"HOLD");
 assert.deepEqual(r.problems,[{code:"off_grid",rows:[2]}]);
 assert.deepEqual(r.projected.examples,[{row:0,projection:0,spanIn:[14,20]},{row:4,projection:1,spanIn:[16,11]}]);
 assert.deepEqual(r.trial!.problems,[]);
 assert.deepEqual(r.trial!.changed,[{row:2,reservation:["sensor",-18,13,6,37]}]);
 q.reservations[2]=r.trial!.changed[0].reservation;
 assert.equal(run(q).state,"REVIEW");
 assert.equal(run(q).trial,undefined);
 delete original.movable;
 assert.equal(run(original).trial,undefined);
 assert.equal(JSON.stringify(run(original)).includes("permitted"),false);
});

test("exclude blocked cells and new shadow overlaps, never resize a nonmodular device",()=>{
 const q=room();
 q.excluded=[[-18,13,6,37]];
 const b=run(q);
 assert.deepEqual(b.trial!.changed[0].reservation,["sensor",6,13,30,37]);
 q.projections!.push(["high-cabinet",6,13,30,37]);
 // The original mark already touches that envelope. New context must remain visible.
 const p=run(q);
 assert.ok(p.trial!.projected.examples.some(x=>x.row===2&&x.projection===2));
 q.projections![2]=["high-cabinet",18,13,30,37];
 assert.equal(run(q).trial!.projected.examples.some(x=>x.row===2&&x.projection===2),false);
 q.reservations[2][3]=19;
 assert.deepEqual(run(q).trial!.changed,[]);
 q.reservations[2]=["sensor",-18,13,-18+1e-9,37];
 assert.equal(run(q).state,"HOLD");
 q.reservations[2][3]=-18;
 assert.ok(run(q).problems.some(v=>v.code==="invalid_extent"));
});

test("different devices sharing cells, exterior rectangles and exclusions survive the report",()=>{
 const q=room();
 q.reservations[2]=["sensor",-42,13,-18,37];
 q.reservations[4]=["return",102,61,126,85];
 q.excluded=[[-60,0,-54,12]];
 const r=run(q);
 assert.deepEqual(r.problems.map(p=>p.code).sort(),["excluded_area","outside_field","overlap"]);
 assert.deepEqual(r.problems.find(p=>p.code==="overlap")?.rows,[0,2]);
 assert.deepEqual(r.trial!.problems.map(p=>p.code).sort(),["excluded_area","outside_field"]);
 q.movable=[2,0];
 assert.deepEqual(run(q).trial!.changed.map(v=>v.row),[2]);
});

test("air separation checks every pair on the stated basis without inventing an air target",()=>{
 const q=room();
 q.reservations.push(["return",-18,-11,6,13]);
 q.airGap={measure:"edges",inches:25};
 assert.deepEqual(run(q).problems.find(x=>x.code==="air_spacing")?.rows,[3,5]);
 assert.equal(run(q).air?.minimumIn,24);
 q.airGap.measure="centers";
 assert.equal(run(q).air?.minimumIn,48);
 assert.ok(!run(q).problems.some(x=>x.code==="air_spacing"));
 q.airGap.inches=55;q.movable=[5];
 const check=run(q).trial!;
 assert.ok(check.changed.length&&check.air!.minimumIn!>=55);
 delete q.airGap;
 assert.equal(run(q).air,undefined);
});

test("translations, different hands and modules do not change occupancy",()=>{
 for(const sx of [-1,1])for(const sy of [-1,1])for(const h of [12,24,48]){
   const q=room();
   const transform=([l,b,r,t]:Q["room"]):Q["room"]=>{
     const x=(a:number)=>a*sx+1.1234,y=(a:number)=>a*sy*h/24+7.75;
     return [Math.min(x(l),x(r)),Math.min(y(b),y(t)),Math.max(x(l),x(r)),Math.max(y(b),y(t))];
   };
   q.room=transform(q.room);q.gridOrigin=[q.room[2],q.room[1]];q.module=[24,h];
   q.reservations=q.reservations.map(([k,...b])=>[k,...transform(b)]);
   q.projections=q.projections!.map(([k,...b])=>[k,...transform(b)]);
   const x=run(q);
   assert.deepEqual(x.problems,[{code:"off_grid",rows:[2]}]);
   assert.equal(x.projected.count,2);
   assert.deepEqual(x.trial!.problems,[]);
 }
});

test("mixed case cannot hide the limiting air pair or shift a failure to review",()=>{
 const q=room();
 q.reservations[2]=["sensor",-18,13,6,37];
 q.reservations[3][0]="Supply";
 q.reservations[4][0]="RETURN";
 q.reservations.push(["supply",54,13,78,37]);
 const r=run(q);
 assert.deepEqual(r.air?.supplyRows,[3,5]);
 assert.deepEqual(r.air?.returnRows,[4]);
 assert.deepEqual(r.air?.limitingPair,[5,4]);
 assert.equal(r.air?.minimumIn,24);
 assert.deepEqual(r.problems,[{code:"air_spacing",rows:[4,5]}]);
 q.reservations.push(["unrelated",10,18,-4,62]);
 assert.equal(run(q).air?.minimumIn,24);
 q.reservations[5][3]=-68;
 assert.equal(run(q).air?.minimumIn,null);
 assert.equal(run(q).air?.limitingPair,null);
});
test("report the displacement without erasing a dimension or rounding up an approximate field",()=>{
 const q=room();
 assert.deepEqual(run(q).gridErrors,[{row:2,maxOffsetIn:12}]);
 q.reservations[2]=["sensor",-17.9999,13,6,37];
 assert.deepEqual(run(q).gridErrors,[{row:2,maxOffsetIn:0.0001}]);
 assert.deepEqual(run(q).trial?.changed,[]);
});
test("bounds, exact method schema, malformed fields and missing opposite air role",()=>{
 const q=room();
 const one=[["light",0,0,24,24]];
 for(const changed of [{units:"ft"},{module:[0,3]},{excluded:[[5,1,1,3]]},{projections:[["bad",2,1,0,6]]},
  {room:[0,0,10,0]},{reservations:[]},{reservations:one},{reservations:Array(61).fill(one[0])},
  {movable:[3,3]},{movable:[5]},{unverified:true},{placementVerified:true},{airGap:{measure:"centers",inches:-2}}]){
   assert.throws(()=>run({...q,...changed} as Q));
 }
 const dense=room();
 dense.projections=Array(48).fill(["desk",-66,-11,102,109]);
 dense.reservations=Array(60).fill(["light",-42,13,-18,37]);
 dense.movable=[0,1,2,3,4,5,6,7];delete dense.airGap;
 const x=run(dense);
 assert.equal(x.projected.count,60*48);
 assert.equal(x.projected.omitted,60*48-24);
 const result=boundedStudy(analyzeDesignStudy({method:"ceiling_grid",items:[q,dense]}));
 assert.ok("rows" in result);assert.deepEqual(result.rows,[run(q),x]);
 assert.ok(Buffer.byteLength(JSON.stringify(analyzeDesignStudy({method:"ceiling_grid"})))<16*1024);
});

test("discover a grid check on coordinated building layouts without triggering general graphics requests",()=>{
 for(const r of ["Check the diffuser and ceiling grid.", "Check all the tile centers on the RCP.",
   "Lay out the lights, air and power for both offices.","Coordinate the lay-in ceiling devices."]){
   assert.match(designScope(r),/ceiling_grid/,r);
 }
 for(const r of ["What color is this chair?","Edit the logo on my title block.","Check the closet floor tile.",
   "Move the office data jacks.","How do I see the thermostat in 3D?"]){
   assert.doesNotMatch(designScope(r),/ceiling_grid/,r);
 }
 const q=designScope("Start this small office project with the new template and plan the starter sheets.");
 assert.match(q,/project_intake/);assert.match(q,/project_sheets/);
});
