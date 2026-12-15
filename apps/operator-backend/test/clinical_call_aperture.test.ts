import assert from "node:assert/strict";
import test from "node:test";
import { analyzeDesignStudy } from "../src/design/study.js";

const cut = (width:number,depth=0,x=6,facing=true) =>
  [x,48,width,5,1,[12-x/12,11+depth/12,24],facing];
const survey={
  source:22,element:55,room:77,floorOriginFt:[12,11,20],right:[-1,0],inward:[0,1],
  solids:1,smallLoops:0,geometryGaps:0,columns:"measured",limits:"bounds",
  planes:[{depthIn:0,cuts:[cut(4),cut(8,0,17),cut(2,0,27)]},
    {depthIn:-1,cuts:[cut(3.5,-1),cut(4,-1,17)]}]
};
const probe={role:"station",association:"supported",front:0,deeper:[[1,0]]};
const item={survey,plane:0,evidence:"measured flush mount",coverIn:[6,6],
  through:{sizeIn:[3,3,2],offsetIn:[0,0]},edgeIn:.1,gapIn:.1,probes:[probe]};
const run=(extra:object={})=>{
  const result=analyzeDesignStudy({method:"call_aperture",items:[{...item,...extra}]});
  assert.ok("rows" in result);
  return result.rows[0] as any;
};

test("trim and measured rear body use the same center across explicit layers",()=>{
  const check=run();
  assert.equal(check.frontOnly.impossible,2);
  assert.equal(check.frontOnly.cover,1);
  assert.equal(check.frontOnly.body,1);
  assert.equal(check.alternatives[0].status,"inspect");
  assert.equal(check.alternatives[0].checkedLayers,2);
  const moved=run({probes:[{...probe,levelIn:54}]}).alternatives[0];
  assert.ok(moved.issues.includes("proposed_center_outside"));
  const long={sizeIn:[3.6,3,1.2],offsetIn:[0,0]};
  assert.equal(run({through:long}).alternatives[0].status,"eliminated");
  assert.equal(run({through:{...long,sizeIn:[3.6,3,.6]}}).alternatives[0].status,"inspect");
  const all=run({through:{...long,sizeIn:[4.5,3,1.5]},probes:[]});
  assert.equal(all.frontOnly.impossible,3);
  assert.match(all.action,/assembly variant/);
});
test("unverified mounting conditions cannot recommend a cut by proximity",()=>{
  const unknown=run({through:undefined}).alternatives[0];
  assert.equal(unknown.status,"hold");
  assert.ok(unknown.issues.includes("verify_throat"));
  for(const patch of [{association:"unverified"},{association:"reserved"},{deeper:[]}]){
    const a=run({probes:[{...probe,...patch}]});
    assert.equal(a.alternatives[0].status,"hold");
  }
  assert.equal(run({survey:{...survey,geometryGaps:1}}).status,"hold");
  for(const patch of [{front:4},{deeper:[[1,1]]},{deeper:[[0,0]]},{deeper:[[1,0],[1,0]]}])
    assert.throws(()=>run({probes:[{...probe,...patch}]}));
  for(const q of [{inward:[1,0]},{right:[1,0]},{floorOriginFt:[0,0,0]},
      {planes:survey.planes.slice().reverse()},{freeCut:0}])
    assert.throws(()=>run({survey:{...survey,...q}}));
});
