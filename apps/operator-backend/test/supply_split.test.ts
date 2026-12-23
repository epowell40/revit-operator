import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { supplySketchGuidance,supplySketchStudy } from "../src/air_layout/supply_sketch.js";
const box=(id:string,x:number,duty:number,fixed=0,max=duty)=>
  ({id,xy:[x,0],out:[0,1],designCfm:duty,maxCfm:max,otherCfm:fixed});
const outlet=(id:string,x:number,cfm:number)=>({id,xy:[x,4],cfm});
const area={ref:"Example, one area, cooling peak",areaCfm:500,
  boxes:[box("A",0,250,50,400),box("B",16,375,75,410)],fixed:[{id:"t5",box:"B"}]};
const points=[1,4,11,14,18].map((x,i)=>outlet("t"+(i+1),x,100));
const review={ref:"Alternative catalog screen",stepCfm:5,limitCfm:450};
const study=(q:object)=>supplySketchStudy.calculate(supplySketchStudy.input.parse(q));
function run(input:object=area,items:object[]=points){
  const row=study({split:input,terminals:items});
  assert.ok("ref" in row);
  return row;
}
type Result=ReturnType<typeof run>;
function verify(c:Result,items:typeof points){
  assert.ok(c.status!=="hold");
  const all=c.groups.flatMap(g=>g.terminals);
  assert.deepEqual(all.map(t=>t.id).sort(),items.map(t=>t.id).sort());
  for(const g of c.groups){
    const b:Result["rows"][number]=c.rows.find(r=>r.box===g.box)!;
    const picked=g.terminals.reduce((s,t)=>s+Math.round((t.trialCfm??t.cfm)*100),0);
    assert.equal(picked,Math.round(b.areaCfm*100));
    assert.equal(picked+Math.round(b.otherCfm*100),Math.round(b.designCfm*100));
    if(b.maxCfm!==null)assert.ok(b.designCfm<=b.maxCfm);
    for(const t of g.terminals) assert.equal(t.cfm,items.find(u=>u.id===t.id)!.cfm);
  }
}
function held(c:Result,reason:string){
  assert.equal(c.status,"hold");
  assert.equal(c.reason,reason);
  assert.ok(!("groups" in c));
}

test("preserve the single-discharge shape and prevent ambiguous routing and allocation requests",()=>{
  const box={id:"A",xy:[0,0],out:[0,1]};
  const terminals=points.slice(0,2);
  const direct=study({box,terminals});
  assert.equal(direct.status,"proposed");
  assert.ok("runs" in direct && direct.runs);
  assert.equal(direct.runs[0].cfm,200);
  assert.match(supplySketchGuidance("Connect the diffusers to their VAVs."),/split/);
  assert.equal(supplySketchGuidance("Check the reheat piping to VAVs."),"");
  for(const more of [{},{box,split:area},{split:area,spine:[[0,0],[2,0]]},{split:area,obstacles:[]}]){
    assert.throws(()=>study({terminals:points,...more}),/either one box/);
  }
  const schema=z.toJSONSchema(supplySketchStudy.input,{io:"input",target:"draft-7"});
  assert.equal(schema.additionalProperties,false);
  assert.ok(Buffer.byteLength(JSON.stringify(schema))<14000);
});

test("distinct design shares deduct external and fixed loads exactly once, independent of input order",()=>{
  const result=run();
  assert.equal(result.status,"comparison");
  verify(result,points);
  assert.deepEqual(result.groups.map(g=>[g.box,g.terminals.map(t=>t.id)]),[["A",["t1","t2"]],["B",["t3","t4","t5"]]]);
  assert.deepEqual(result.rows.map(r=>[r.headroomCfm,r.areaCfm,r.unfixedCfm]),[[150,200,200],[35,300,200]]);
  const reverse=run({...area,boxes:[...area.boxes].reverse(),review},[...points].reverse());
  assert.equal(reverse.status,"comparison");
  assert.deepEqual(reverse.groups,result.groups);
  assert.ok(!JSON.stringify(result).includes("trialCfm"));
});

test("aggregate spare capacity cannot cover insufficient outlet count at individual boxes",()=>{
  const shared={...area,fixed:[],boxes:[box("A",0,850),box("B",16,850)],areaCfm:1700};
  const devices=points.map(t=>({...t,cfm:340}));
  const baseline=run(shared,devices);
  held(baseline,"insufficient_count_at_limits");
  assert.deepEqual(baseline.rows.map(b=>b.minCount),[3,3]);
  const option=run({...shared,review},devices);
  assert.equal(option.status,"review");
  verify(option,devices);
  assert.deepEqual(option.groups.map(g=>g.terminals.map(t=>t.trialCfm)),[[425,425],[285,285,280]]);
  assert.deepEqual(option.groups[0].terminals.map(t=>[t.officeBeforeIn,t.officeTrialIn]),[[10,12],[10,12]]);
  assert.equal(option.changedOutlets,5);
  assert.match(option.scope,/noise/);
  assert.match(option.warning,/runout/);
  assert.ok(devices.every(p=>p.cfm===340));
  held(run({...shared,limitCfm:400,review:{...review,limitCfm:400}},devices),"insufficient_count_at_limits");
  assert.throws(()=>run({...shared,limitCfm:400,review},devices),/explicit outlet limit/);
});

test("keep connected owners and duties immutable when redistributing in whole increments",()=>{
  const a={...area,areaCfm:600,boxes:[box("A",0,300),box("B",16,300)],
    fixed:[{id:"a",box:"A"},{id:"d",box:"B"}]};
  const devices=[outlet("a",1,180),outlet("b",4,100),outlet("c",11,130),outlet("d",15,190)];
  held(run(a,devices),"no_contiguous_candidate_in_two_sweeps");
  const c=run({...a,review},devices);
  assert.equal(c.status,"review");
  verify(c,devices);
  assert.deepEqual(c.groups.map(g=>g.terminals.map(t=>[t.id,t.trialCfm??t.cfm])),[[["a",180],["b",120]],[["c",110],["d",190]]]);
  held(run({...a,review:{...review,stepCfm:25}},devices),"no_contiguous_candidate_in_two_sweeps");
  held(run({...a,review,fixed:[...a.fixed,{id:"c",box:"A"}]},devices),"fixed_load_exceeds_design");
  held(run({...area,fixed:[{id:"t1",box:"B"},{id:"t5",box:"A"}],review}),"no_contiguous_candidate_in_two_sweeps");
});

test("preserve unchanged flows before trying a redistribution and surface a reviewed cap",()=>{
  const a={...area,areaCfm:500,boxes:[box("A",0,425),box("B",16,75)],fixed:[{id:"a",box:"A"}]};
  const devices=[outlet("a",0,425),outlet("b",18,75)];
  held(run(a,devices),"fixed_outlet_over_limit");
  const c=run({...a,review},devices);
  assert.equal(c.status,"review");
  assert.equal(c.changedOutlets,0);
  verify(c,devices);
});

test("resolve spatial ties using discharge direction and the second sweep",()=>{
  const a={...area,boxes:[{...box("A",0,200),out:[1,0]},{...box("B",16,200),xy:[0,10],out:[1,0]}],areaCfm:400,fixed:[]};
  const devices=[1,9,2,8].map((y,i)=>({id:"o"+i,xy:[i+1,y],cfm:100}));
  const c=run(a,devices);
  assert.equal(c.status,"comparison");
  verify(c,devices);
  assert.deepEqual(c.groups.map(g=>g.terminals.map(t=>t.id).sort()),[["o0","o2"],["o1","o3"]]);
});

test("separate invalid evidence, conflicting totals and unsupported cases",()=>{
  held(run({...area,boxes:[box("A",0,250,50,249),area.boxes[1]]}),"box_over_schedule");
  held(run({...area,boxes:[box("A",0,250,260),area.boxes[1]]}),"fixed_load_exceeds_design");
  held(run({...area,areaCfm:490,review}),"reconcile_area_demand");
  held(run({...area,boxes:[box("A",0,251,50),area.boxes[1]],review}),"reconcile_area_demand");
  held(run({...area,review},points.slice(1)),"reconcile_area_demand");
  for(const bad of [{fixed:undefined},{ref:""},{areaCfm:0},{otherCfm:0},{boxes:[area.boxes[0]]},
    {boxes:[{...area.boxes[0],otherCfm:undefined},area.boxes[1]]},{boxes:[...area.boxes,...area.boxes]},
    {boxes:[{...area.boxes[0],out:[1,1]},area.boxes[1]]},{boxes:Array(9).fill(area.boxes[1])},
    {boxes:[{...area.boxes[0],maxCfm:undefined},area.boxes[1]]},{review:{...review,stepCfm:0}},
    {review:{...review,limitCfm:451}},{review:{...review,ref:"  "}},{areaCfm:NaN},{areaCfm:1.001},
    {fixed:[...area.fixed,...area.fixed]},{fixed:[{id:"t1",box:"unknown"}]},{fixed:[{id:"other",box:"B"}]}])
    assert.throws(()=>run({...area,...bad}));
  for(const bad of [[],[...points,points[0]],[...points,{...points[0],id:"new"}],Array(25).fill(points[0]),
    [{...points[0],cfm:Infinity}],[{...points[0],id:"A"}],[{...points[0],cfm:.001}],[{...points[0],cfm:0}]])
    assert.throws(()=>run(area,bad));
});

test("bounded strips conserve every individual outlet and stay inside the reply budget",()=>{
  for(let count=2;count<=8;count++){
    const boxes=Array.from({length:count},(_,i)=>box("B"+i,10*i,350.05,50,355));
    const devices=boxes.flatMap((b,i)=>[100.01,100.02,100.02].map((n,j)=>outlet("d"+i+"-"+j,b.xy[0]+j,n)));
    const c=run({...area,boxes,fixed:[],areaCfm:Math.round(count*30005)/100,review},devices);
    assert.equal(c.status,"comparison");
    verify(c,devices);
    assert.ok(Buffer.byteLength(JSON.stringify(c))<22000);
  }
});

test("an unknown upper limit stays explicit and never supplies design duty",()=>{
  const unknown={...area,boxes:[{...area.boxes[0],maxCfm:null},area.boxes[1]]};
  const c=run(unknown);
  assert.equal(c.status,"comparison");
  verify(c,points);
  assert.deepEqual(c.unverifiedMax,["A"]);
  assert.equal(c.rows[0].maxCfm,null);
  assert.equal(c.rows[0].headroomCfm,null);
  assert.equal(c.rows[1].headroomCfm,35);
  assert.match(c.scope,/unverified/);
  assert.throws(()=>run({...unknown,boxes:[{...unknown.boxes[0],designCfm:undefined},area.boxes[1]]}));
  assert.throws(()=>run({...unknown,boxes:[{...unknown.boxes[0],maxCfm:0},area.boxes[1]]}));
  held(run({...unknown,boxes:[unknown.boxes[0],{...area.boxes[1],maxCfm:300}]}),"box_over_schedule");
});

test("a retained branch permits a flow comparison without transferring its outlet",()=>{
  const fixed=[{id:"t5",box:"B"}];
  const keepOwner=[{id:"t3",box:"A"}];
  const input={...area,fixed,keepOwner};
  held(run(input),"no_contiguous_candidate_in_two_sweeps");
  const c=run({...input,review});
  assert.equal(c.status,"review");
  verify(c,points);
  assert.deepEqual(c.groups.map(g=>g.terminals.map(t=>t.id)),[["t1","t2","t3"],["t4","t5"]]);
  assert.equal(c.groups[1].terminals[1].trialCfm,undefined);
  assert.equal(c.rows[0].minCount,1);
  assert.equal(c.rows[1].fixedCount,1);
  assert.ok(c.groups[0].terminals.every(t=>t.trialCfm));
  assert.throws(()=>run({...input,keepOwner:fixed}));
  assert.throws(()=>run({...input,keepOwner:[...keepOwner,...keepOwner]}));
  assert.throws(()=>run({...input,keepOwner:[{id:"t3",box:"Z"}]}));
  const tight=run({...input,keepOwner:["t1","t2","t3"].map(id=>({id,box:"A"})),review});
  assert.equal(tight.rows[0].minCount,3);
  assert.equal(tight.baselineMinimum,5);
});
