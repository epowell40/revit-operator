import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import Ajv from "ajv";
import { DESIGN_SURVEY_TOOL as tool, expandDesignSurvey } from "../src/design/survey.js";
import { desktopNativeModelTools } from "../src/assignments/desktop_native_tools.js";
import { spaceInventory } from "../src/design/space_input.js";
import { analyzeDesignStudy } from "../src/design/study.js";

const file="desktop-native-program-contract293.json";
const fixture=[path.join(import.meta.dirname,"fixtures",file),
  path.resolve(import.meta.dirname,"../../test/fixtures",file)].find(f=>fs.existsSync(f));
assert(fixture);
const executor=JSON.parse(fs.readFileSync(fixture,"utf8")).tool;
const base={step:"rooms",target_revit_year:"2024",source:43,level:12,phase:15};
const survey={...base,step:"room_context",room_ids:[111,222]};
const panel={...base,step:"panel_faces",room_ids:[9],element_ids:[11]};
const rays={...base,step:"sightlines",walk_ft:[[9,11],[19,11],[19,30]],targets_ft:[[10,15,8],[20,30,8.5]],height_in:60};
const ceiling={...survey,step:"ceiling_context",height_in:150};
const zone={...survey,step:"zone_rooms",floor_number:2};
const openings={...base,step:"openings",room_ids:[111],element_ids:[7],anchor_id:31};
const section={...base,step:"section",element_ids:[7,8],origin_ft:[-1.2,6,12],inward:[.6,-.8]};

const mount={...section,step:"mount_face",width_in:4.5,height_in:5,clear_below_in:[46,2,3]};

const explore={...section,step:"mount_options",width_in:4,height_in:4.5,reach_in:12};

test("a current executor exposes room measurements on design requests only",()=>{
  for(const request of ["Design nurse call.","Lay out data outlets.","Propose thermal zones."]) {
    assert.ok(desktopNativeModelTools([tool,executor],request).some(t=>t.name==="native__"+tool.name),request);
    assert.ok(!desktopNativeModelTools([tool],request).some(t=>t.name==="native__"+tool.name));
  }
  assert.ok(!desktopNativeModelTools([tool,executor],"Move this tag.").some(t=>t.name==="native__"+tool.name));
});

test("bounded design survey compiles to ordinary read requests with no user source strings",()=>{
  const ajv=new Ajv({strict:false});
  const valid=ajv.compile(executor.inputSchema);
  const advertised=ajv.compile(tool.inputSchema);
  for (const target_revit_year of ["2023","2024","2025","2026","2027"])
    for (const shape of [{step:"sources"},base,survey,panel,ceiling,rays,{...survey,focus:"call"},{...survey,element_ids:[18]},
      {...survey,focus:"data"},openings,{...base,step:"openings",room_ids:[111],element_ids:[7],inward:[1,0]},zone,{...zone,series:33,page:2,pages:2},section,mount,explore,{...mount,clear_below_in:undefined}]) {
      const args={...shape,target_revit_year};
      assert.ok(advertised(args),JSON.stringify(advertised.errors));
      const read=expandDesignSurvey(args);
      assert.ok(valid(read),JSON.stringify(valid.errors));
      assert.equal(read.mode,"read");
      assert.equal(read.target_revit_year,target_revit_year);
      assert.equal(read.native_program.deadline_ms,10000);
      assert.doesNotMatch(read.source,/Transaction|\.Set\(|\.CreateNew\(|\.Save|System\.IO|System\.Net|System\.Reflection|OpenDocument|\.Delete\(/);
      // Model reads must also satisfy the worker's source lifetime and mutation policy.
      assert.doesNotMatch(read.source,/static\s+readonly|\.SpatialElementBoundaryLocation\s*=(?!=)|\b(?:DetailLevel|IncludeNonVisibleObjects)\s*=(?!=)/);
      assert.equal(read.source.includes("id.IntegerValue"),target_revit_year==="2023");
    }
  const src=expandDesignSurvey({...survey,focus:"call"}).source;
  for(const term of ["GetTotalTransform","RoomPhase","GetBoundarySegments","GetPhaseStatus","IsPointInRoom","get_FromRoom","get_ToRoom","edgeOwners","screened"])
    assert.ok(src.includes(term),term);
  const face=expandDesignSurvey(openings).source;
  for(const term of ["GetSymbolGeometry","GetEdgesAsCurveLoops","frame.BasisY","roomAt6in","Inside(room","face","geometryGaps"])
    assert.ok(face.includes(term),term);
  assert.doesNotMatch(face,/\.Volume|\.Take\(/);
  const patch=expandDesignSurvey(mount).source;
  for(const term of ["GetInstanceGeometry","Triangulate","mesh.get_Triangle","Drop=46d","PathWidth=2d","PathDepth=3d","candidates","surfaceIn","belowHits","hold"])
    assert.ok(patch.includes(term));
  const faces=expandDesignSurvey(panel).source;
  for(const term of ["operator.design-input.v1","call_backing","GetSideFaces","Current(wall,phase)",
    "InScope(room)","GetEdgesAsCurveLoops","new int[]{24,48,72}","map.OfVector","ShapeFrom(room,map,opt","missingOwners"])
    assert.ok(faces.includes(term),term);
  const search=expandDesignSurvey(explore).source;
  for (const term of ["OptionsAtHeight","CrossSection","PolygonArea","supports=names.Count","if(owners[i]<supports)",
    "Mark(v[0],v[1],v[2])","Unobstructed","W=4d","Reach=12d","H=4.5d","nearbyFaces","mount_face"])
    assert.ok(search.includes(term),term);
  assert.ok(!patch.includes("OptionsAtHeight")&&!search.includes("depths.Max()"));
  assert.ok(!search.includes("static readonly"));
  const sec=expandDesignSurvey(section).source;
  for (const term of ["GetInstanceGeometry","Triangulate","map.OfPoint","vertices","geometryGaps","CrossProduct"])
    assert.ok(sec.includes(term),term);
});

test("reject scope and geometry substitutions before native admission",()=>{
  for(const bad of [null,[],{}, {...base,step:"sources"},{...base,step:"room_context"},
    {...base,source:undefined},{...base,level:0},{...base,phase:0},{...base,focus:"call"},
    {...survey,focus:"x"},{...survey,focus:"call",element_ids:[12]},{...survey,room_ids:[3,3]},
    {...survey,room_ids:Array.from({length:13},(_,i)=>i+1)},{...survey,room_ids:[2**31],target_revit_year:"2023"},
    {...survey,mode:"apply"},{...survey,source:"using System"},{...base,source:1e19},
    {...zone,floor_number:undefined},{...zone,series:1,page:2},{...zone,series:1,pages:2,page:3},
    {...openings,anchor_id:7},{...openings,anchor_id:undefined},{...openings,anchor_id:undefined,inward:[0,0]},
    {...openings,room_ids:[2,5]},{...openings,element_ids:[7,9]},{...openings,inward:[1,0]},
    {...panel,room_ids:[9,10]},{...panel,element_ids:[9]},{...panel,element_ids:[]},{...panel,width_in:3},
    {...explore,reach_in:18.1},{...explore,reach_in:.1},{...explore,reach_in:undefined},
    {...explore,width_in:24.01},{...explore,height_in:48.01},{...explore,width_in:undefined},
    {...explore,clear_below_in:[1,1,1]},{...explore,inward:[1,1]},{...explore,offset:0},
    {...explore,element_ids:[7,7]},{...explore,element_ids:[]},{...explore,element_ids:undefined},
    {...mount,reach_in:25},{...mount,offset:0},{...mount,height_in:undefined},{...mount,width_in:49},
    {...mount,clear_below_in:[1,1]},{...mount,inward:[1,1]},{...mount,clear_below_in:[12,2,NaN]},
    {...mount,clear_below_in:[0,1,2]},{...section,clear_below_in:[6,6,6]},
    {...section,element_ids:[1,1]},{...section,element_ids:[1,2,3,4,5,6,7,8,9]},
    {...section,element_ids:undefined},{...section,inward:[0,0]},{...section,inward:[0,2]},
    {...section,origin_ft:[1,2,NaN]}, {...section,reach_in:-1}, {...section,width_in:181}])
      assert.throws(()=>expandDesignSurvey(bad));
});
const footprint=(id:number,name:string,x:number)=>({
  id,number:String(id),name,department:"",areaSqFt:100,
  ringsFt:[[[x,0],[x+10,0],[x+10,10],[x,10]]],edgeOwners:[[41,[45,321],43,-1]]
});
const fixtureAt=(id:number,label:string,x:number,patch:object={})=>({
  id,label,type:1234,description:"",facing:[0,1],position:[x,5,1],center:[x,5,1],
  category:"Specialty Equipment",parent:-1,joins:null,...patch
});
const packet={
  schema:"operator.space-survey.v1",source:43,level:12,phase:15,floorFt:0,
  rooms:[footprint(1,"Patient Room",0),footprint(2,"PAT TLT",10)],
  adjacent:[{id:3,name:"Corridor"}],
  instances:[
    fixtureAt(5,"Hospital Bed",5), fixtureAt(6,"Headwall",5),
    fixtureAt(7,"Patient Toilet Counter",13),fixtureAt(8,"Water Closet",18),
    fixtureAt(9,"Shower Base",14),fixtureAt(10,"Shower Head",15),
    fixtureAt(11,"Entrance",0,{category:"Doors",joins:[1,3]}),
    fixtureAt(12,"Slider",10,{category:"Doors",joins:[1,2]}),
    fixtureAt(13,"Television",1,{position:null})
  ],
  focus:"call",excluded:3,screened:4,outside:6,restricted:false
};

test("adjacent names support door inference. Counters, headwalls and handpieces never inflate service count",()=>{
  const p=spaceInventory("call_inventory",packet);
  const result:any=analyzeDesignStudy(p.input);
  const [care,bath]=result.rows[0].rooms;
  assert.equal(care.room,"43:1");
  assert.deepEqual(care.anchors.map((a:any)=>a.at).sort(),["bed","entry","television"]);
  assert.deepEqual(bath.anchors.map((a:any)=>a.at).sort(),["shower","toilet"]);
  assert.equal(bath.connectedPatientRoom,"43:1");
  assert.equal(result.rows[0].rooms.length,2);
  assert.deepEqual(p.context.centerOnly,["43:13"]);
  assert.equal(p.context.screened,4);
});

test("data uses distinct candidates. Plate appearance cannot order wiring or turn a nested screen into a second station",()=>{
  const p=spaceInventory("data_inventory",{...packet,focus:"data",instances:[
    fixtureAt(6,"Television",1),fixtureAt(7,"Computer",8),fixtureAt(8,"TV Outlet",1,{category:"Data Devices"}),
    fixtureAt(9,"TV",1,{parent:6})
  ]});
  const result:any=analyzeDesignStudy(p.input);
  assert.deepEqual(result.rows.map((r:any)=>r.duty),["likely","likely","hold","skip"]);
});

test("a retained packet cannot overwrite settings, replace the source or cross focus",()=>{
  for (const patch of [{method:"call_inventory"},{schema:"other"},{phase:0},{source:null},{focus:"data"},
    {restricted:true},{focus:"all"},{shared:{}},{items:[]},{adjacent:[]},
    {rooms:[]},{rooms:[packet.rooms[0],packet.rooms[0]]},
    {rooms:[{...packet.rooms[0],edgeOwners:[[3]]}]},
    {instances:[packet.instances[0],packet.instances[0]]},
    {instances:[{...packet.instances[0],position:null,center:null}]},
    {instances:[{...packet.instances[0],kind:"bed"}]}])
      assert.throws(()=>spaceInventory("call_inventory",{...packet,...patch}));
  assert.throws(()=>spaceInventory("call_plan",packet));
  assert.throws(()=>spaceInventory("data_inventory",{...packet,focus:"data",instances:[]}));
});
test("closed shell recovers the plan only. It cannot attribute a missing boundary to any host",()=>{
  const r={...packet.rooms[0],footprintSource:"closed_shell",edgeOwners:[[-1,-1,-1,-1]]};
  const read=(patch:object)=>spaceInventory("call_inventory",{...packet,rooms:[{...r,...patch},packet.rooms[1]]});
  assert.deepEqual(read({}).context.withoutEdgeOwners,["43:1"]);
  assert.throws(()=>read({edgeOwners:[[1,-1,-1,-1]]}));
  assert.throws(()=>read({edgeOwners:[[-1,-1,[2,3],-1]]}));
  assert.throws(()=>read({footprintSource:"bridged"}));
  for(const step of [zone,survey]){
    const src=expandDesignSurvey(step).source;
    for(const term of ["room.ClosedShell","GetEdgesAsCurveLoops","bottom!=null","SameArea(bottom.Area,room.Area)",
      "areas[main]-areas.Sum()","ShortCurveTolerance","1.0/384.0","last.DistanceTo(first)>join","closed_shell"])assert.ok(src.includes(term));
  }
});

test("ceiling evidence comes from bounded source, phase and underside geometry",()=>{
  const {source}=expandDesignSurvey(ceiling);
  for(const term of ["GetBottomFaces","GetEdgesAsCurveLoops","GetPhaseStatus","InScope(r)","operator.ceiling-survey.v1","150d/12"])
    assert(source.includes(term),term);
  for(const patch of [{focus:"call"},{room_ids:[]},{room_ids:[11,11]},{room_ids:[1,2,3,4,5]},
    {room_ids:undefined},{height_in:71},{height_in:241},{element_ids:[9]},{origin_ft:[0,0,0]}])
    assert.throws(()=>expandDesignSurvey({...ceiling,...patch}));
});

test("sampled sightlines are scoped, bounded and keep possible glazing separate",()=>{
  const {source}=expandDesignSurvey({...rays,element_ids:[609],spacing_in:6});
  for(const term of ["walk","GetPhaseStatus","609L","Crosses(",".Triangulate()","MaterialElementId",
    "operator.sightlines.v1","selectedOnly","geometryGaps"])
    assert(source.includes(term),term);
  for(const patch of [{focus:"call"},{room_ids:[12]},{height_in:0},{height_in:121},{height_in:undefined},
    {walk_ft:[[0,1]]},{walk_ft:[[0,1],[0,1]]},{walk_ft:[[0,0],[0,121]]},
    {walk_ft:[[0,0],[100,0]],spacing_in:3},{targets_ft:[[1,2,3],[1,2,3]]},{targets_ft:[]},
    {targets_ft:[[1,2,"text"]]},{spacing_in:2},{element_ids:[7,7]},{element_ids:Array.from({length:33},(_,i)=>86+i)}])
    assert.throws(()=>expandDesignSurvey({...rays,...patch}));
});

test("a height selection always keeps the measured source, level and phase",()=>{
  for (const step of ["air_devices","air_floor","air_branch"]){
    const q={target_revit_year:"2024",step,source:0,level:19,phase:42,band_ft:[20,35],
      ...step==="air_branch"?{element_ids:[11]}:{}};
    assert.ok(expandDesignSurvey(q).source);
    for (const field of ["source","level","phase"])
      assert.throws(()=>expandDesignSurvey({...q,[field]:undefined}),/band_ft keep source, level and phase/);
  }
});

test("Codex can register design surveys without draft-7 tuple syntax, retaining strict admission",()=>{
  // A single unsupported tuple disabled all tools, including unrelated requests.
  JSON.stringify(tool.inputSchema,(key,value)=>{
    if(key==="items") assert.ok(!Array.isArray(value),"array-shaped items rejected by Codex");
    return value;
  });
  const valid=new Ajv({strict:false}).compile(tool.inputSchema);
  const pose={...base,step:"inline_fit",source:0,element_ids:[14,222],port_id:0,example_port_id:1,poses:[[7,0],[7,-90],[11,180]]};
  assert.ok(valid(pose)&&valid(mount)&&valid(rays));
  assert.equal(expandDesignSurvey(pose).mode,"read");
  for(const bad of [{...pose,poses:[[5]]},{...rays,walk_ft:[[1,2,3],[2,3]]},
    {...mount,origin_ft:[1,"two",3]},{...mount,clear_below_in:[3,5,1,2]}]) assert.equal(valid(bad),false);
  // Each value could occupy some position in a pair. The order still matters.
  for(const bad of [{...pose,poses:[[-90,7]]},{...pose,poses:[[7,7]]},
    {...mount,clear_below_in:[3,5,100]},{...survey,step:"air_context",overlays:[[5,0]]}])
    assert.throws(()=>expandDesignSurvey(bad));
});
