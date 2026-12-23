import test from "node:test";
import assert from "node:assert/strict";
import Ajv from "ajv";
import {observationHints} from "../src/assignments/observation_hints.js";
import {expandDesignSurvey,DESIGN_SURVEY_TOOL} from "../src/design/survey.js";
import {analyzeDesignStudy} from "../src/design/study.js";

const args={step:"tag_fit",source:0,level:5,phase:6,view_id:7,target_revit_year:"2024"};
const a=[101,21,[0,2.5],[-1,1.5,2.5,3.5],[-1,-1,1,1]];
const b=[102,22,[6,-3],[5,-4,8.5,-2],[5,-1,7,1]];
const obs={source:"device_tags",levelId:5,phaseId:6,viewId:7,right:[1,0],up:[0,1],scale:96,
  offset:0,total:3,missing:0,labels:[a,b],held:[],nearby:[],fixed:[[-5,2,3,3]]};
const report=(item:object={})=>(analyzeDesignStudy({method:"tag_fit",items:[{...obs,...item}]})as any).rows[0];

test("read only host air device tags in one named plan with current plotted bounds",()=>{
  const valid=new Ajv({strict:false}).compile(DESIGN_SURVEY_TOOL.inputSchema);
  assert.equal(valid(args),true);
  assert.match(DESIGN_SURVEY_TOOL.description,/tag_fit: source 0/);
  for(const y of ["2023","2024","2025","2026","2027"]){
    const p=expandDesignSurvey({...args,target_revit_year:y});
    assert.equal(p.mode,"read");
    assert.match(p.source,/GetTaggedLocalElementIds/);
    assert.match(p.source,/tag\.Pinned/);
    assert.match(p.source,/get_BoundingBox\(v\)/);
    assert.match(p.source,/VIEW_PHASE/);
    assert.doesNotMatch(p.source,/Transaction|\.Set\(|\.Delete\(|\.Create\(/);
  }
  for(const bad of [{source:4},{view_id:5},{view_id:undefined},{room_ids:[2]},{limit:65},
    {element_ids:[19,19]},{element_ids:[19],offset:0},{offset:5001},{target_revit_year:"2023",view_id:2**32}])
    assert.throws(()=>expandDesignSurvey({...args,...bad}));
  assert.throws(()=>expandDesignSurvey({...args,step:"duct_fit",element_ids:[22]}));
});

test("retains clear tags and proposes model-foot shifts from the actual label footprint",()=>{
  const row=report();
  assert.equal(row.proposed,1);assert.equal(row.inspected,2);assert.equal(row.overlap,1);
  const [tag,owner,dx,dy]=row.moves[0];
  assert.equal(tag,101);assert.equal(owner,21);
  assert.ok(2.5+dx<=-5||-1+dx>=3||3.5+dy<=2||1.5+dy>=3);
  assert.equal(row.next,2);
  const rot=report({right:[0,1],up:[-1,0]});
  assert.deepEqual(rot.moves[0],[tag,owner,-dy||0,dx]);
  const final=report({total:3,offset:1,labels:[b],held:[104],missing:2});
  assert.equal(final.next,null);assert.deepEqual(final.held,[104]);assert.equal(final.missingBounds,2);
  assert.equal(final.proposed,0);
  assert.deepEqual(report({fixed:[[-15,-15,15,15]]}).unresolved.sort(),[101,102]);
  for(const bad of [{offset:2},{right:[0,-1]},{held:[102]},{labels:[a,a]},{labels:[a,[105,...a.slice(1)]]},
    {missing:-1},{fixed:[[3,2,1,4]]},{wallHeld:true}])assert.throws(()=>report(bad));
});

test("reserved positions, adjacent tags and other devices all block a proposal",()=>{
  const twins=[a,[103,23,[-4,2.5],[-5,1.5,-1.5,3.5],[-5,-1,-3,1]]];
  const res=report({labels:twins,nearby:[[-4,-4,-1,-3]]});
  assert.equal(res.overlap,2);
  assert.equal(res.proposed,2);
  const moved=res.moves.map(([k,,dx,dy]:number[])=>((twins.find(v=>v[0]===k)![3] as number[]).map((n,i)=>n+(i%2?dy:dx))));
  const [p,q]=moved;
  assert.ok(p[0]>=q[2]||p[1]>=q[3]||p[2]<=q[0]||p[3]<=q[1]);
  const row=report({wallsFt:[["a",0,-10,0,10,6]],wallAreaFt:[-12,-12,12,12],wallBandFt:[0,18]});
  assert.equal(row.wallSource,"supplied");
  assert.equal(row.wallReview.length,0);
  assert.equal(row.proposed,0);
  assert.ok(row.leaderOptions.length>0);
});

test("can switch sides while retaining a close and unambiguous owner",()=>{
  const tag=[101,21,[-4,0],[-5,-1,-1.25,1],[-1,-1,1,1]];
  const left=[-5.1,-5,-1.2,5];
  const blocks=[left,[-1.25,1.2,6,6],[-1.25,-6,6,-1.2]];
  const q={total:1,labels:[tag],fixed:blocks};
  const row=report(q);
  assert.equal(row.moves[0][0],101);assert.ok(row.moves[0][2]>6);
  const tight=report({...q,nearby:[[2.5,-.5,4,.5]]});
  assert.deepEqual(tight.unresolved,[101]);
  assert.throws(()=>report({labels:[[101,21,[0,0],[-5,-1,-1.25,1],[-1,-1,1,1]]]}));
});
test("reject all contacts with text, including normal crossings and labels across headers",()=>{
  const u=report({labels:[a],fixed:[],wallsFt:[["w",1.35,-6,1.35,6,4]],wallAreaFt:[-8,-8,8,8],wallBandFt:[0,18]});
  assert.equal(u.wallOverlap,1);
  assert.equal(u.markOverlap,0);
  assert.equal(u.proposed,1);
  const [,,dx]=u.moves[0];
  assert.ok(2.5+dx<1.35-4/24);
  const v=report({labels:[a],fixed:[],wallsFt:[["h",-4,1.25,5,1.25,3]],wallAreaFt:[-8,-8,8,8],wallBandFt:[0,18]});
  assert.equal(v.wallOverlap,1);
  assert.equal(v.proposed,1);
  assert.ok(v.moves[0][3]<-2);
});

test("record sideways and leader tags separately from movable horizontal labels",()=>{
  const x=report({labels:[b],held:[103,101],turned:[101],leaders:[101,103]});
  assert.deepEqual(x.turned,[101]);assert.deepEqual(x.leaders,[101,103]);
  assert.equal(x.proposed,0);assert.equal(x.inspected,1);assert.equal(x.next,null);
  assert.match(x.key,/horizontal/);
  assert.throws(()=>report({turned:[101]}));
  assert.throws(()=>report({held:[103],leaders:[103,103]}));
  const q=expandDesignSurvey({...args,element_ids:[72,73]}).source;
  assert.match(q,/BoundingBoxIntersectsFilter/);
  assert.match(q,/LogicalOrFilter\(notes,/);
  assert.match(q,/tag.TagOrientation!=TagOrientation.Horizontal/);
  assert.match(q,/tag.HasLeader\)leaders.Add/);
  assert.ok(q.indexOf("var tag=tags[k]")<q.indexOf("filter=Candidates("));
  const hint=observationHints("Lay out the air device tags on the supply duct plan.","apply").join(" ");
  assert.match(hint,/air device tags horizontal/);
  assert.match(hint,/short readable leader/);
  assert.doesNotMatch(observationHints("Rotate that plain text note on the piping plan.","apply").join(" "),/air device tags horizontal/);
});

test("leader head estimates are advisory and the full leader remains an obstacle",()=>{
  const record=[103,3,[1,3,3,4],[1,0,6,4]];
  const base={held:[103],leaders:[103],leaderEstimates:[record],labels:[],total:1};
  const review=report({...base,fixed:[[0,3.9,4,4.1]]});
  assert.deepEqual(review.leaderReview.estimated,[103]);
  assert.deepEqual(review.leaderReview.possibleOverlap,[103]);
  assert.equal(review.inspected,0);
  assert.deepEqual(review.moves,[]);
  const line=report({...base,fixed:[[5,0,6,1]]});
  assert.deepEqual(line.leaderReview.possibleOverlap,[]);
  assert.deepEqual(report({...base,leaderEstimates:[]}).leaderReview.unmeasured,[103]);
  const both=report({...base,labels:[a],total:2,fixed:[]});
  assert.equal(both.markOverlap,1);
  assert.ok([...both.moves,...both.leaderOptions].every(v=>v[0]===101));
  for(const bad of [{leaders:[]},{turned:[103]},{leaderEstimates:[record,record]},
      {leaderEstimates:[[103,1,record[2],record[3]]]},{leaderEstimates:[[103,3,record[2],[1,0,2,4]]]}])
    assert.throws(()=>report({...base,...bad}));
  const survey=expandDesignSurvey({...args,element_ids:[103]}).source;
  assert.match(survey,/n<3\|\|varied/);
  assert.match(survey,/leaderEstimates/);
  assert.doesNotMatch(survey,/HasLeader\s*=|Transaction\b/);
});
