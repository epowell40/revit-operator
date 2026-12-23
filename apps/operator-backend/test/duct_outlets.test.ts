import test from "node:test";
import assert from "node:assert/strict";
import {expandDesignSurvey} from "../src/design/survey.js";
import {analyzeDesignStudy} from "../src/design/study.js";

const a=[10,"S",0,0,9,8,"flex",22,30,31,32,"acoustic tile"];
const b=[11,"S",4,0,9,8,"open",0,33,36,32,"GWB"];
const path=[22,"S",3,8,0,[[0,0,9],[0,0,12]]];
const loose=[23,"S",3,8,1,[[4,0,12],[4,0,9]]];
const policy={ref:"checked project details",services:["S","R"],accessible:[[30,32]],hard:[[33,32]]};
const item={source:"duct_ends",levelId:3,phaseId:4,devices:[a,b],
  cuts:[],held:[],turns:[],other:0,uncertain:[],flex:[path,loose],flexEnds:[[23,2]],flexPolicy:policy,
  wallsFt:[["wall",8,-5,8,6,6]],wallAreaFt:[-10,-10,10,12],wallBandFt:[0,15]};
function check(extra:object={}){
  return (analyzeDesignStudy({method:"duct_fit",items:[{...item,...extra}]})as any).rows[0].outlets;
}
test("duct_fit reads the actual ceiling host and terminal port",()=>{
  const r=expandDesignSurvey({step:"duct_fit",source:0,level:3,phase:4,element_ids:[10,11],target_revit_year:"2024"});
  assert.match(r.source,/face.LinkedElementId/);
  assert.match(r.source,/GetLinkDocument/);
  assert.match(r.source,/OST_DuctTerminal/);
  assert.equal(r.mode,"read");
  const x=check();
  assert.equal(x.count,2);
  assert.equal(x.directFlex,1);
  assert.equal(x.rigid,1);
  assert.equal(x.shortFlex,1);
  assert.equal(x.possibleEnds,1);
  assert.deepEqual(x.flags,[[11,"S","open",0,23,"rigid",["open","replace_flex","open_flex"]]]);
});
test("link-specific types, no inferred access, missing evidence stays open",()=>{
  const noRules=check({flexPolicy:undefined});
  assert.equal(noRules.shortFlex,0);
  assert.ok(noRules.flags.every((r:any[])=>r[6].includes("project")));
  const unknown=check({devices:[[10,...a.slice(1,8),0,0,0,"?"]]});
  assert.deepEqual(unknown.unhosted,[10]);
  assert.equal(unknown.shortFlex,0);
  const doubtful=check({flexPolicy:{...policy,hard:[],accessible:[[33,32]]}});
  assert.equal(doubtful.shortFlex,0);
  assert.ok(doubtful.flags[1][6].includes("hard_cue"));
  const noPeer=check({flex:[loose]});
  assert.ok(noPeer.flags[0][6].includes("measure_flex"));
  assert.throws(()=>check({flexPolicy:{...policy,hard:[[30,32]]}}));
  assert.throws(()=>check({flexPolicy:{...policy,maxFt:6.1}}));
});
test("wall contact, stricter project limit, and non-flex services are distinct",()=>{
  const cross=check({wallsFt:[["header",0,-1,0,1,5]],flexPolicy:{...policy,maxFt:2}});
  assert.ok(cross.flags[0][6].includes("wall")&&cross.flags[0][6].includes("length"));
  const ex=check({devices:[[10,"E",...a.slice(2)]],flex:[[22,"E",...path.slice(2)]],flexEnds:[]});
  assert.equal(ex.rigid,1);
  assert.ok(ex.flags[0][6].includes("replace_flex"));
  assert.ok(check({wallHeld:true}).flags[0][6].includes("coverage"));
  assert.throws(()=>check({flexEnds:[[22,3]]}));
});
test("never use the connected end, a different diameter, or an ambiguous free end as a match",()=>{
  assert.equal(check({flexEnds:[[23,1]]}).possibleEnds,0);
  assert.equal(check({devices:[[11,"S",4,0,9,6,...b.slice(6)]]}).possibleEnds,0);
  const r=check({devices:[b,[14,...b.slice(1)]]});
  assert.equal(r.possibleEnds,0);
  assert.ok(r.flags.every((f:any[])=>f[6].includes("ambiguous")));
  assert.throws(()=>check({devices:[b,[23,...b.slice(1)]]}));
});

test("project permits hard ceilings with actual device-specific panel evidence",()=>{
  const c={...policy,hardWithPanel:true};
  const r=check({flexPolicy:c});
  assert.equal(r.panelCheck,1);
  assert.equal(r.rigid,0);
  assert.equal(r.shortFlex,1);
  assert.deepEqual(r.flags[0].slice(-2),["panel_check",["open","confirm_panel","open_flex"]]);
  const panel={device:11,source:33,ceilingId:36,panelId:44,ref:"verified opening and reach"};
  const policyWith={...c,panels:[panel]};
  const x=check({flexPolicy:policyWith});
  assert.equal(x.shortFlex,2);
  assert.equal(x.panelCheck,0);
  assert.deepEqual(x.panelEvidence,[[11,33,36,44]]);
  assert.deepEqual(x.flags[0].slice(-2),["short_flex",["open","open_flex"]]);
  for(const row of [{...panel,source:30},{...panel,device:10},{...panel,ceilingId:35}]){
    assert.throws(()=>check({flexPolicy:{...c,panels:[row]}}));
  }
  const ex=check({devices:[[11,"E",...b.slice(2)]],flexPolicy:c});
  assert.equal(ex.rigid,1);assert.equal(ex.panelCheck,0);
  assert.throws(()=>check({flexPolicy:{...policy,panels:[panel]}}));
});
test("a rectangular inlet is not a direct round flex match",()=>{
  const x=check({devices:[[10,"R",0,0,10,0,"rigid",73,30,31,32,"tile"]]});
  assert.deepEqual(x.flags[0].slice(-2),["short_flex",["check_connector_or_boot","rigid_at_device"]]);
});

test("project grille alternatives preserve service exclusions, access and transition review",()=>{
  const devices=[
    [50,"R",0,0,9,0,"rigid",51,30,31,32,"tile"],
    [52,"E",1,0,9,0,"trace",53,30,31,32,"tile"],
    [54,"R",2,0,9,8,"rigid",55,30,31,32,"tile"],
    [56,"S",3,0,9,0,"rigid",57,30,31,32,"tile"],
    [58,"E",4,0,9,0,"flex",59,33,36,32,"GWB"],
    [60,"R",5,0,9,0,"open",0,33,36,32,"GWB"]
  ];
  assert.deepEqual(check({devices}).rectangularOrBoot,[]);
  const x=check({devices,flexPolicy:{...policy,rectangularGrilles:true,hardWithPanel:true}});
  assert.deepEqual(x.rectangularOrBoot,[50,52,58,60]);
  assert.equal(x.rigid,2);
  assert.equal(x.shortFlex,2);
  assert.equal(x.flags.some((v:any)=>v[0]===50),false);
  for(const [id,message]of [[52,"trace"],[54,"rigid_at_device"],[56,"check_connector_or_boot"],
      [58,"replace_flex"],[60,"open"]]){
    assert.ok(x.flags.find((v:any)=>v[0]===id)[6].includes(message));
  }
});
