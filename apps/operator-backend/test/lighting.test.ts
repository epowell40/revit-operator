import { expandDesignSurvey } from "../src/design/survey.js";
import { webFromReads } from "../src/design/light_input.js";
import test from "node:test";
import assert from "node:assert/strict";
import { analyzeDesignStudy,designStudyGuidance } from "../src/design/study.js";
import { lightingStudy } from "../src/lighting/index.js";
import { parseWeb,sampleCd } from "../src/lighting/web.js";

const web=(h=[0],s=[100],m=1)=>["IESNA:LM-63-2002","TILT=NONE",
  "1 -1 "+m+" 3 "+h.length+" 1 1 1 1 0","1 1 10","0,45,90",h.join(" "),...s.map(c=>"100 "+c+" 100")].join("\n");
const lamp={id:"S",source:"a",xyzFt:[0,0,10] as [number,number,number],turnDeg:0,loss:1};
const data=(ies=web())=>({sources:[{id:"a",basis:"analytical",ies,verified:false}],fixtures:[lamp],
  pointsFt:[[0,0,0],[10,0,0]] as [number,number,number][]});
test("direct estimates include cosine, distance, multiplier and losses once, even with multiple fixtures",()=>{
  const q=data(web([0],[100],2));
  q.fixtures.push({...lamp,id:"2",loss:.5});
  const x=lightingStudy.calculate(q);
  assert.equal(x.samples[0].fc,3);
  assert.ok(Math.abs(x.samples[0].lux-3/(.3048**2))<1e-6);
  assert.ok(Math.abs(x.samples[1].fc-3/Math.sqrt(8))<1e-6);
  assert.ok(Math.abs(x.sources[0].tableLumensEstimate-400*Math.PI)<1e-6);
  assert.ok(x.review.includes("unverified_optics"));
  assert.ok(x.review.includes("check_coincident_optics_or_duplicate_loads"));
  assert.equal(x.nearPairs,0);
});
test("file coordinate planes, symmetry and rotation",()=>{
  const q=data(web([0,90,180,270,360],[0,100,300,50,0]));
  q.fixtures[0]={...lamp,turnDeg:-90};
  assert.equal(lightingStudy.calculate(q).samples[1].fc,Number((1/Math.sqrt(8)).toFixed(7)));
  for(const [h,s,a,expected] of [
    [[0],[50],-15,50],[[0,90],[10,100],225,55],
    [[0,180],[30,210],-90,120],[[90,270],[30,210],0,120],
    [[90,270],[30,210],315,165],[[0,90,180,270,360],[0,100,300,50,0],315,25]
  ] as const){
    const w=parseWeb(web([...h],[...s]));
    assert.equal(sampleCd(w,45,a),expected);
    assert.equal(sampleCd(w,22.5,a),50+expected/2);
  }
});
test("reject inconsistent modes, unsupported optics, broken counts, injection and invalid geometry",()=>{
  const base=web();
  for(const ies of ["a.ies",base.replace("NONE","extra.ies"),base.replace("NONE","INCLUDE"),base.replace("3 1 1","3 1 2"),
    base.replace("1 1 10","0.8 1 10"),base.replace("0,45","0,0"),base.replace(",90",",60"),base.replace("100","-1"),
    base+" 0",base.replace("100","NaN"),base.replace("100","0x50"),base.slice(0,-4),web([0,270],[100,100])]){
    assert.throws(()=>parseWeb(ies));
  }
  const q=data();
  for(const problem of [{fixtures:[lamp,lamp]},{fixtures:[{...lamp,source:"b"}]},{pointsFt:[[1,2,10]]},{pointsFt:[[0,0,0],[0,0,0]]},
    {sources:[...q.sources,...q.sources]}, {fixtures:[{...lamp,loss:0}]}]){
    assert.throws(()=>analyzeDesignStudy({method:"lighting_grid",items:[{...q,...problem}]}));
  }
  assert.throws(()=>analyzeDesignStudy({method:"lighting_grid",items:[q,q]}));
});
test("method discovery, measurements and near-field limits are visible",()=>{
  const q=data(web([0,360],[1,40]));
  q.fixtures[0]={...lamp,xyzFt:[0,0,3]};
  const output=analyzeDesignStudy({method:"lighting_grid",items:[q]});
  assert.match(JSON.stringify(output),/downward_seam/);
  assert.match(JSON.stringify(output),/check_point_source_distance/);
  assert.match(JSON.stringify(analyzeDesignStudy({method:"lighting_grid"})),/xyzFt/);
  assert.match(designStudyGuidance("Show the photometrics for this room",true),/light_types/);
  assert.equal(designStudyGuidance("Change the photo in my title block",true),"");
});

test("numeric embedded tables stay unverified and belong to the selected fixture type",()=>{
  const q={target_revit_year:"2024",step:"light_web",source:0,level:5,phase:6,element_ids:[10],web_field:"cache"};
  assert.match(expandDesignSurvey(q).source,/FBX_LIGHT_PHOTOMETRIC_FILE_CACHE/);
  assert.doesNotMatch(expandDesignSurvey({...q,web_field:"project"}).source,/System\.IO|File\.Read|Process\.Start/);
  for(const patch of [{web_field:"any"},{element_ids:[1,2]},{element_ids:undefined},{page:7}])
    assert.throws(()=>expandDesignSurvey({...q,...patch}));
  const numbers=web().split("NONE")[1].trim().replace(/[,\s]+/g," ");
  const stamp=(q:string)=>[...q].reduce((a,c)=>(a*131+c.charCodeAt(0))%2147483647,1);
  const p={schema:"operator.light-web.v1",source:0,level:5,phase:6,bandFt:null,fixture:10,typeId:101,
    field:"cache",edition:"IESNA91",catalog:"Type 1",manufacturer:"",test:"",count:numbers.length,
    page:1,pages:1,numbers,stamp:stamp(numbers)};
  const shared={fixtures:[{...lamp,source:"0/101/cache"}],pointsFt:[[0,0,0]]};
  const r:any=analyzeDesignStudy(webFromReads([p],shared).input);
  assert.equal(r.rows[0].samples[0].fc,1);
  assert.equal(r.rows[0].sources[0].verified,false);
  for(const src of [[p,p],[{...p,stamp:0}],[{...p,page:2}],[{...p,numbers:"file://path"}]])
    assert.throws(()=>webFromReads(src,shared));
  assert.throws(()=>webFromReads([p],{...shared,sources:[]}));
});

test("fixture aiming needs source and host evidence, independent of a lighting calculation",()=>{
  for(const desktop of [true,false]){
    for(const ask of ["Is the Revit light source aimed down?", "One of these troffers is upside down.", "Verify the downlight beam direction."]){
      const hint=designStudyGuidance(ask,desktop);
      assert.match(hint,/housing against its host/);
      assert.match(hint,/mesh or available perpendicular sections/);
      assert.match(hint,/existing evidence on read-only/);
      assert.doesNotMatch(hint,/lighting_grid/);
    }
    assert.doesNotMatch(designStudyGuidance("Move the upside down room tag.",desktop),/light_web|housing against/);
    assert.doesNotMatch(designStudyGuidance("Confirm beam direction on the framing plan.",desktop),/light_web|housing against/);
    const check=designStudyGuidance("Check the photometrics for this room.",desktop);
    assert.match(check,/lighting_grid/);
    assert.match(check,/numerical web reads by ID/);
    assert.match(check,/tilt value or insertion axis alone/);
  }
});

test("a cache can be present and empty or hold two ASCII bytes per character",()=>{
  const q={target_revit_year:"2024",source:0,level:3,phase:4,band_ft:[8,13]};
  const inv=expandDesignSurvey({...q,step:"light_types"}).source;
  assert.match(inv,/cacheParameterHasValue/);
  assert.match(inv,/cacheCodeUnits/);
  assert.match(inv,/cached\.AsString\(\)/);
  const source=expandDesignSurvey({...q,step:"light_web",element_ids:[19]}).source;
  assert.match(source,/origin=="cache".*0xDFDF.*0x4549/);
  assert.match(source,/packed\?131072:262144/);
  assert.match(source,/raw\[i\/2\]>>\(8\*\(i%2\)\)/);
  assert.match(source,/b==0&&i==count-1/);
  assert.match(source,/b<32\|\|b>126/);
  assert.match(source,/end>0&&WebEdition/);
  assert.ok(source.indexOf("raw=UnpackWeb(raw)")<source.indexOf("var markers=lines"));
  assert.doesNotMatch(source,/System\.IO|File\.Read|Process\.Start/);
  assert.match(expandDesignSurvey({...q,step:"light_web",element_ids:[19],web_field:"project"}).source,/string origin="project"/);
});
