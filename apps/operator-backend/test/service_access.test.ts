import assert from "node:assert/strict";
import test from "node:test";
import { accessInput, accessStudy, evaluateAccess, guidance, type AccessInput } from "../src/access/index.js";

type Option=AccessInput["options"][number];
type Hit=Option["layers"][number]["hits"][number];

function ceiling(type="Acoustical ceiling tile"):Hit {
  return {id:37,category:"Ceilings",family:"Compound ceiling",type,kind:"ceiling",
    impact:"solid",spanFt:[9,9.125],cover:"full"};
}

function duct():Hit {
  return {id:11,category:"Ducts",family:"Duct",type:"Rectangular",kind:"fixed",
    impact:"solid",spanFt:[9.25,10.25],cover:"partial"};
}

function position(x=0,type="ACT"):Option {
  return {
    pointFt:[x,0,11],floorFt:0,widthIn:24,depthIn:24,sideRef:"Lever side and underside",
    branchRef:x ? "Same load-side dedicated run" : undefined,
    layers:[
      { source:0,level:1,phase:2,cut:false,hits:[] },
      { source:5,level:11,phase:12,cut:false,hits:[ceiling(type)] }
    ]
  };
}

function item(...options:Option[]):AccessInput {
  return {device:{source:0,id:11,kind:"damper",duty:"manual_balance",ref:"Measured manual balancing device"},
    scope:{sources:[0,5],complete:true,ref:"Host and link"},options};
}

function study(...options:Option[]) {
  return evaluateAccess(accessInput.parse(item(...options)));
}

test("the removable surface, full service side, access width and phased link all matter",()=>{
  const o=position(0,"Acoustical ceiling tile");
  const baseline=study(o);
  assert.equal(baseline.decision,"clear");
  assert.equal(baseline.options[0].ceiling,"act");
  assert.equal(baseline.selected,0);
  o.widthIn=22;
  assert.equal(study(o).access,"unknown");
  assert.equal(evaluateAccess({...item(o),minimumIn:[22,24]}).access,"clear");
  o.widthIn=24;
  delete o.sideRef;
  assert.equal(study(o).decision,"review");
});

test("host and link IDs may collide. A duct crossing the rectangle blocks operation even above removable tile",()=>{
  const o=position();
  o.layers[0].hits.push(duct());
  assert.equal(study(o).access,"clear");
  o.layers[1].hits.push(duct());
  const r=study(o);
  assert.equal(r.access,"blocked");
  assert.equal(r.decision,"blocked");
  assert.equal(r.options[0].observed[0].source,5);
  assert.equal(r.options[0].observed[0].zone,"overhead");
  assert.equal(r.door,undefined);
});

test("a measured move on the same run beats cutting an opening. Missing support, repeated points and changed phases never win",()=>{
  const o=position(0,"Gypsum board");
  const pending=position(.5), wrongPhase=position(.75);
  delete pending.branchRef;
  wrongPhase.layers[1].phase++;
  const repeat=position();
  repeat.branchRef="Same branch";
  const r=study(o,pending,wrongPhase,repeat,position(4),position(2));
  assert.equal(r.access,"blocked");
  assert.equal(r.decision,"move");
  assert.equal(r.selected,5);
  assert.equal(r.options[5].moveFt,2);
  assert.equal(r.summary.clearAlternatives,2);
  assert.equal(r.door,undefined);
  const conflicting=study(o,position(3),position(3,"GWB"));
  assert.equal(conflicting.summary.clearAlternatives,0);
  const unknown=position(0,"Unresolved");
  assert.equal(study(unknown,position(2)).decision,"review");
  assert.equal(study(position(),position(2)).decision,"clear");
});

test("architect markup fits only an otherwise clear path to a single fixed ceiling",()=>{
  const o=position(0,"GWB");
  const r=study(o);
  assert.equal(r.decision,"access_door");
  assert.deepEqual(r.door?.ceiling,{source:5,id:37});
  assert.deepEqual(r.door?.centerFt,[0,0,9.0625]);
  assert.deepEqual(r.door?.minimumClearIn,[24,24]);
  const q=duct();
  o.layers[1].hits.push(q);
  assert.equal(study(o).decision,"blocked");
  assert.equal(study(o).door,undefined);
  q.impact="box";
  assert.equal(study(o).door,undefined);
  assert.equal(study(o).options[0].holds.length,1);
  q.impact="solid";
  q.category="Casework";
  q.spanFt=[0,4];
  assert.equal(study(o).options[0].observed[0].zone,"room");
  q.kind="movable";
  assert.equal(study(o).door,undefined);
  o.layers[1].hits[0]=ceiling();
  assert.equal(study(o).decision,"review");
});

test("open plenum needs evidence. Ignore positive-volume hits entirely above service or below floor",()=>{
  const o=position();
  o.layers[1].hits=[];
  assert.equal(study(o).access,"unknown");
  o.ceiling="open";
  assert.equal(study(o).access,"unknown");
  o.ceilingRef="Reflected plan shows no ceiling";
  o.layers[1].hits=[{...duct(),spanFt:[11,12]},{...duct(),id:12,spanFt:[-1,0]}];
  assert.equal(study(o).access,"clear");
  o.layers[1].hits[0].spanFt=[10,12];
  assert.equal(study(o).access,"blocked");
  o.layers[1].hits=[ceiling()];
  assert.equal(study(o).access,"unknown");
  o.floorFt=11;
  assert.equal(study(o).decision,"review");
});

test("the hatch has to be the measured opening at the right ceiling and contain the whole footprint",()=>{
  const o=position(0,"GWB");
  const door:Hit={...ceiling("Hatch"),id:9,kind:"hatch"};
  o.layers[1].hits.push(door);
  assert.equal(study(o).access,"unknown");
  o.hatch={source:5,id:9,ref:"Verified open clear dimension",clearIn:[24,24],centerFt:[0,0,9.05]};
  assert.equal(study(o).access,"clear");
  door.category="Duct Accessories";
  assert.equal(study(o).access,"unknown");
  door.category="Generic Models";
  o.hatch.source=0;
  assert.equal(study(o).access,"unknown");
  o.hatch.source=5;
  o.hatch.centerFt[0]=.25;
  assert.equal(study(o).access,"blocked");
  assert.equal(study(o).door,undefined);
  o.hatch.clearIn=[30,24];
  assert.equal(study(o).access,"clear");
  o.hatch.centerFt[2]=10;
  assert.equal(study(o).access,"unknown");
  o.hatch.centerFt[2]=9.05;
  door.impact="box";
  assert.equal(study(o).decision,"review");
});

test("mixed surfaces, weak type names, partial footprints and bounding boxes do not prove access",()=>{
  const o=position(0,"Suspended");
  const h=o.layers[1].hits[0];
  assert.equal(study(o).decision,"review");
  o.ceiling="act";
  o.ceilingRef="Ceiling schedule identifies removable tile";
  assert.equal(study(o).decision,"clear");
  for (const type of ["Gypsum","GWB and ACT","Glued acoustical tiles"]) {
    h.type=type;
    assert.equal(study(o).decision,"review",type);
  }
  h.type="Lay-in";
  h.cover="partial";
  assert.equal(study(o).decision,"review");
  h.cover="full";
  h.impact="box";
  assert.equal(study(o).decision,"review");
  h.impact="solid";
  o.layers[0].hits.push(ceiling("GWB"));
  assert.equal(study(o).decision,"review");
  o.layers[0].hits[0].type="ACT";
  assert.equal(study(o).decision,"review");
});

test("incomplete coverage never clears the device or authorizes an opening",()=>{
  for (const type of ["GWB","ACT"]) {
    const o=position(0,type);
    const input=item(o);
    input.scope.complete=false;
    assert.equal(evaluateAccess(input).decision,"review");
    input.scope.complete=true;
    o.layers[1].cut=true;
    assert.equal(study(o).decision,"review");
    o.layers[1].cut=false;
    o.layers[1].hits.push({...duct(),impact:"box"});
    const partial=study(o);
    assert.notEqual(partial.access,"clear");
    assert.equal(partial.door,undefined);
    o.layers[1].hits.pop();
    o.layers.shift();
    assert.equal(study(o).decision,"review");
    input.scope.sources=[5];
    input.device.source=5;
    assert.equal(evaluateAccess(input).decision,"review");
  }
});

test("strict layer and item contract, bounded dense evidence and focused guidance",()=>{
  const o=position();
  assert.equal(accessStudy.single,true);
  assert.throws(()=>accessInput.parse({...item(o),other:true}));
  assert.throws(()=>accessInput.parse(item(...Array(9).fill(o))));
  assert.throws(()=>evaluateAccess({...item(o),scope:{sources:[0,0,5],complete:true,ref:"Duplicate"}}));
  o.layers[0].phase=-1;
  assert.throws(()=>accessInput.parse(item(o)));
  const many=Array.from({length:8},(_,i)=>{
    const q=position(i);
    for(let n=0;n<32;n++) q.layers[1].hits.push({...duct(),id:n+50,type:"\u53f0".repeat(170)});
    return q;
  });
  const result=study(...many);
  assert.equal(result.options.length,8);
  assert.ok(result.options.every(q=>q.omitted+q.observed.length===33));
  assert.ok(Buffer.byteLength(JSON.stringify(result))<24000);
  for (const prompt of ["Are these dampers accessible?","Check maintenance access for the plumbing valves",
    "Is a ladder blocked below the VAV?","Find access doors for these shutoffs on piping"]) {
    assert.match(guidance(prompt),/access_path.*service_access/);
  }
  for (const prompt of ["Rename this valve","Access control schedule","Review accessibility at showers",
    "Show me the damper schedule","Add a pipe to my view"]) assert.equal(guidance(prompt),"");
});

test("rank what is directly below the point while preserving peripheral and incomplete holds",()=>{
  const pos=position();
  pos.layers[0].hits.push({...duct(),id:202,alignment:"edge"});
  const edge=study(pos);
  assert.equal(edge.options[0].screen,"edge_contact");
  assert.equal(edge.access,"blocked");
  pos.layers[0].hits.push({...duct(),id:409,alignment:"center"});
  delete pos.sideRef;
  const center=study(pos);
  assert.equal(center.access,"unknown");
  assert.equal(center.options[0].observed[0].id,409);
  assert.equal(center.options[0].centerHits,1);
  assert.equal(center.options[0].screen,"center_block");
  assert.equal(center.door,undefined);
  pos.layers[0].hits=[{...duct(),id:410,impact:"box",alignment:"center"}];
  assert.equal(study(pos).options[0].screen,"no_proven_block");
});

test("a clear point on a different or restricted duty cannot authorize a routine move",()=>{
  const q=item(position(0,"GWB"),position(3));
  for(const duty of ["unknown","restricted","water_isolation",undefined] as const){
    q.device.duty=duty;
    const r=evaluateAccess(accessInput.parse(q));
    assert.equal(r.summary.canShift,false);
    assert.equal(r.decision,"blocked");
    assert.equal(r.door,undefined);
  }
  q.device.kind="valve";q.device.duty="water_isolation";
  assert.equal(evaluateAccess(accessInput.parse(q)).decision,"move");
});
