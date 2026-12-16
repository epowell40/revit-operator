import assert from "node:assert/strict";
import test from "node:test";
import { expandDesignSurvey } from "../src/design/survey.js";
import { spaceInventory } from "../src/design/space_input.js";
import { readContext } from "../src/air_layout/measure.js";

const request={target_revit_year:"2024",step:"room_shapes",source:42,level:13,phase:17,room_ids:[19,23]};

test("room shapes expands into an ordinary bounded read, separate from family evidence",()=>{
  for(const target_revit_year of ["2023","2024","2025","2026","2027"]){
    for(const scope of [{source:0},{source:42,element_ids:[29,37]}]){
      const r=expandDesignSurvey({...request,target_revit_year,...scope});
      assert.equal(r.mode,"read");
      assert.equal(r.native_program.entry_type,"OperatorDesignSurvey");
      assert.equal(r.target_revit_year,target_revit_year);
      assert.equal(r.source.includes("id.IntegerValue"),target_revit_year==="2023");
      for(const term of ["operator.room-shapes.v1","DirectShape","ImportInstance","OST_Furniture",
        "OST_FurnitureSystems","OST_Casework","OST_GenericModel","IsPointInRoom","GetTotalTransform",
        "GetPhaseMap","GetPhaseStatus","hostBoundsFt","planEnvelopeFt","roomProbes","boundsOnlyRooms",
        "importAggregates","No complete packet","Bound("])
        assert.ok(r.source.includes(term),term);
      assert.doesNotMatch(r.source,/operator\.space-survey|Transaction|OpenDocument|GetExternalFileReference|System\.(IO|Net|Reflection)|\.Set\(|\.Save|\.Delete\(/);
    }
  }
  const ordinary=expandDesignSurvey({...request,step:"room_context",focus:"all"}).source;
  assert.ok(ordinary.includes("operator.space-survey.v1"));
  assert.doesNotMatch(ordinary,/operator\.room-shapes|importAggregates/);
});

test("reject out-of-scope, ambiguous and unsafe shape survey arguments",()=>{
  for(const patch of [
    {source:undefined},{level:undefined},{phase:undefined},{room_ids:undefined},{room_ids:[]},
    {room_ids:[1,2,3,4,5]},{room_ids:[1,1]},{room_ids:[0]},{element_ids:[]},{element_ids:[2,2]},
    {element_ids:Array.from({length:65},(_,i)=>i+1)},{target_revit_year:"2023",element_ids:[2**31]},
    {element_ids:["load this file"]},{focus:"all"},{overlays:[[51,13]]},{band_ft:[0,10]},
    {offset:1},{limit:1},{mode:"write"}
  ])assert.throws(()=>expandDesignSurvey({...request,...patch}));
});

test("shape observations cannot be consumed as family or air inventory",()=>{
  const evidence={schema:"operator.room-shapes.v1",source:42,level:13,phase:17,
    directShapes:[{id:29,name:"TV / Patient Bed / RJ45",level:null,phaseEvidence:"unphased"}],
    importAggregates:[{id:37,linked:true,boundsOnlyRooms:[19,23]}]};
  for(const name of ["call_inventory","data_inventory"])assert.throws(()=>spaceInventory(name,evidence));
  assert.throws(()=>readContext(evidence));
});

test("a loaded unphased link can supply source evidence, separate from positive host status",()=>{
  const src=expandDesignSurvey(request).source;
  assert.doesNotMatch(src,/Current\(link,p\)/);
  assert.match(src,/Key\(pair\.Value\)!=PhaseKey/);
  assert.match(src,/link\.HasPhases\(\)/);
  assert.match(src,/hasStatus\?link\.GetPhaseStatus\(p\.Id\):ElementOnPhaseStatus\.None/);
  assert.match(src,/else if\(state==ElementOnPhaseStatus\.None\)mappedOnly\.Add/);
  assert.match(src,/hostPhases\.Count\+mappedOnly\.Count/);
  assert.match(src,/mappedOnlyHostPhaseIds/);
  assert.match(src,/Host visibility is unverified/);
  // A missing map or an excluded member in the source still fails closed.
  assert.match(src,/eligible==0\|\|eligible>64/);
  assert.match(src,/if\(phased&&state!=ElementOnPhaseStatus.New&&state!=ElementOnPhaseStatus.Existing\)/);
});
