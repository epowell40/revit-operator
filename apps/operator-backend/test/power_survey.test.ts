import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { powerStudyGuidance } from "../src/equipment/analyze_power.js";
import { createGoal, __testOnlyResetGoalListCache } from "../src/goals/service.js";
import { __closeForTests } from "../src/memory/sqlite_store.js";
import { runWithRequestContext } from "../src/request_context.js";
import { createOperatorBackendAuth } from "../src/operator_backend_auth.js";
import { CodexMcpToolRuntime } from "../src/codex/mcp_tool_runtime.js";
import { beginTeammateLoopOwner, endTeammateLoopOwner, bindTeammateLoopOwnerTurn } from "../src/teammate_loop_runtime.js";
import { handleCodexDynamicToolCall } from "../src/brains/codex_dynamic_tool_handler.js";
import { createAssignmentKernelForGoalV2 } from "../src/assignments/assignment_kernel_v2_factory.js";
import { controlAssignmentExecutionV2 } from "../src/assignments/assignment_kernel_v2_controls.js";
import { getAssignmentKernelSnapshotV2 } from "../src/assignments/assignment_kernel_v2_store.js";
import { settleAssignmentKernelExecutionFailureV2 } from "../src/assignments/assignment_kernel_v2_execution_failure.js";
import { desktopNativeModelTools, desktopNativeToolContract } from "../src/assignments/desktop_native_tools.js";

import { powerScope } from "../src/equipment/power_scope.js";
import { POWER_SURVEY_TOOL as tool, expandPowerSurvey, surveyTools } from "../src/equipment/power_survey.js";
import Ajv from "ajv";
import { DESIGN_SURVEY_TOOL as designTool, expandDesignSurvey } from "../src/design/survey.js";

const execFile="desktop-native-program-contract293.json";
const fixture=[path.join(import.meta.dirname,"fixtures",execFile),
  path.resolve(import.meta.dirname,"../../test/fixtures",execFile)].find(f=>fs.existsSync(f));
assert(fixture);
const executor=JSON.parse(fs.readFileSync(fixture,"utf8")).tool;
const sources={step:"sources", target_revit_year:"2024"};
const contextRead={...sources,step:"room_context",source:91,level:4,phase:9,room_ids:[27],focus:"call"};
const tv={...sources,step:"televisions",source:91,level:4,room_source:27,room_phase:9};

test("only relevant assignments promote the survey. It never expands a local edit into floor work",()=>{
  const cases:[string|undefined,string[]][]=[
    ["televisions",["Find the TVs and circuit them up.","Where are the televisions?","Provide receptacles behind every TV",
      "Find the TV's on the second floor","Review the circuits for the wall-mounted TVs", "Lay out power for the TVs"]],
    ["layout",["Lay out power","Lay out power for Level 4","Design the clinical power for this building",
      "Draft the receptacle layout for the ward", "Plan outlets for the whole floor, including all televisions."]],
    ["equipment",["Survey the equipment on level 3","Determine what needs power here","Check receptacles for the ice machines",
      "Inventory the headwalls and their power","Connect all the water coolers","Which equipment needs power?"]],
    ["explicit",["Run operator_survey_power step service on one level.", "Read only. Use native__operator_survey_power."]],
    ["services",["How many power and data outlets are left in the office?", "List the data jacks in the wing.",
      "Count receptacles after renovation.", "Find the existing data drops.", "Where are the duplexes?", "List receptacles for the vacuum cleaner."]],
    [undefined,["", "Count the outlet tags", "How many receptacles are required by code?", "Count the air outlets",
      "List the oxygen outlets", "How many medical gas outlets?", "Count outlet symbols on this sheet.", "Run operator_survey_power_extra.", "Move one receptacle 3 inches", "Rotate the TV at the desk", "How many TV tags are there?",
      "Add a TV bracket","Show me the panel schedule","Find the TV family","Locate the power sheet",
      "Draft a power legend","Find monitor labels on sheet 122","Rename the power layout",
      "Change the type of this receptacle","Update the equipment schedule","Add a receptacle symbol to the detail",
      "Show me the door schedule","Lay out lighting on the third floor","Is there a power plan view?"]]
  ];
  for(const [scope,queries] of cases)for(const q of queries) {
    assert.equal(powerScope(q),scope,q);
    const guidance=powerStudyGuidance(q,true);
    const catalog=desktopNativeModelTools([executor,tool],q);
    assert.equal(catalog.some(x=>x.name==="native__"+tool.name),!!scope,q);
    assert.equal(guidance.includes(tool.name),!!scope,q);
    if(scope==="services" || scope==="explicit"){
      assert.match(powerStudyGuidance(q,false),/operator_survey_power/);
      assert.doesNotMatch(guidance,/operator_analyze_power|room_access|corridor|lay out|layout options/);
      if(scope==="services")assert.match(guidance,/retained from new/);
    }
    if(scope==="televisions")assert.doesNotMatch(guidance,/corridor|room_access|seat|layout options/);
  }
  const circuit=powerStudyGuidance("Find the TVs and circuit them",false);
  assert.match(circuit,/current memberships/);
  assert.match(circuit,/Never infer element IDs/);
  assert.match(circuit,/Leave panel configuration intact/);
  assert.doesNotMatch(powerStudyGuidance("Find the TV screens",false),/panel configuration/i);
  assert.match(powerStudyGuidance("Lay out power",true),/required service/);
  assert.deepEqual(surveyTools([]),[]);
  assert.equal(desktopNativeModelTools([tool],"Find all TVs").some(x=>x.name==="native__"+tool.name),false);
});

test("only a bounded nonmutating native read can be generated, same contract on all target years",()=>{
  const ajv=new Ajv({strict:false});
  const valid=ajv.compile(executor.inputSchema);
  const advertised=ajv.compile(tool.inputSchema);
  for(const target_revit_year of ["2023","2024","2025","2026","2027"])for(const step of [sources,tv,
      {...sources,step:"types",source:0,offset:6}, {...tv,step:"instances",element_ids:[8,6]},
      {...tv,step:"instances",type_ids:[8,6]}, {...sources,step:"service",element_ids:[121]},
      {...sources,step:"panels"}]) {
    const args={...step,target_revit_year};
    assert.ok(advertised(args),JSON.stringify(advertised.errors));
    const read=expandPowerSurvey(args);
    assert.ok(valid(read),JSON.stringify(valid.errors));
    assert.equal(read.mode,"read");
    assert.equal(read.target_revit_year,target_revit_year);
    assert.deepEqual(read.native_program,{entry_type:"OperatorPowerSurvey",deadline_ms:10000});
    assert.doesNotMatch(read.source,/Transaction|\.Set\(|\.CreateNew\(|\.Save|System\.IO|System\.Net|System\.Reflection|OpenDocument|\.Delete\(/);
    assert.ok(read.source.includes('const string Step="'+args.step+'";'));
    assert.equal(read.source.includes("id.IntegerValue"),target_revit_year==="2023");
  }
  assert.match(expandPowerSurvey(tv).source,/GetTotalTransform\(\)/);
  assert.match(expandPowerSurvey(tv).source,/RoomPhase=9L/);
  const index=expandPowerSurvey(sources).source;
  assert.match(index,/type\.GetPhaseMap\(\)/);
  assert.match(index,/map=hostPhase>linkPhase/);
  assert.match(expandPowerSurvey(tv).source,/GetElectricalSystems/);
  const generated=expandPowerSurvey(tv).source;
  assert.match(generated,/center\+dir\*\.25/);
  assert.match(generated,/center-dir\*\.25/);
  assert.match(generated,/3in hint: /);
  assert.match(generated,/face\.LinkedElementId/);
  assert.match(generated,/WhereElementIsViewIndependent\(\)/);
  assert.match(generated,/fields\[t\]=Duties\(e.Symbol\)/);
  assert.doesNotMatch(generated,/foreach\(string w in words\)|char.IsLetterOrDigit/);
  const panel=expandPowerSurvey({...sources,step:"panels"}).source;
  assert.match(panel,/N\(ln\.ActualValue\)/);
  assert.match(panel,/RBS_ELEC_MAX_POLE_BREAKERS/);
  assert.match(panel,/GetAssignedElectricalSystems\(\)/);
  assert.doesNotMatch(panel,/ConvertFromInternalUnits/);
  for(const bad of [null,{}, {...tv,source:"0"}, {...tv,step:'";return;'}, {...tv,source:undefined},
      {...sources,level:2},{...tv,limit:81},{...tv,step:"service"},{...tv,step:"panels"},
      {...tv,source:Number.MAX_SAFE_INTEGER+1},{...tv,source:2147483648,target_revit_year:"2023"},
      {...tv,source:1.5},{...tv,step:"instances"},{...tv,step:"types"},
      {...tv,step:"instances",type_ids:[1],element_ids:[234]}, {...tv,step:"instances",type_ids:[3,3]},
      {...tv,step:"instances",element_ids:Array.from({length:65},(_,i)=>i+1)},
      {...tv,room_source:undefined},{...tv,mode:"apply"},{...tv,native_program:{}},{...tv,element_ids:[1]}])
    assert.throws(()=>expandPowerSurvey(bad));
});

test("television discovery keeps named DirectShapes separate from connectable family instances",()=>{
  assert.match(tool.description,/DirectShape centers are bounds hints/);
  for(const source of [0,91]){
    const read=expandPowerSurvey({...tv,source,phase:8,offset:3,limit:7});
    assert.equal(read.mode,"read");
    const code=read.source;
    assert.match(code,/if\(Step=="televisions"\)\{\s*var displayCats=[\s\S]*?new FilteredElementCollector\(src\)\.OfClass\(typeof\(DirectShape\)\)\s*\.WhereElementIsViewIndependent/);
    assert.match(code,/string role=TV\(name,true\)/);
    assert.match(code,/return "DirectShape "\+role/);
    for(const token of [" KIT "," NOTE "," MOUNTING "," POWER "," TAG "," BACKBOX "," RECEPTACLE "," BRACKET "," NIC "])assert.ok(code.includes('"'+token+'"'));
    assert.match(code,/phased && Key\(shape.DemolishedPhaseId\)>0/);
    assert.match(code,/Created>0 && \(!phased \|\| Key\(shape.CreatedPhaseId\)!=Created\)/);
    assert.match(code,/heldShapes\+\+;continue/);
    assert.match(code,/Reconcile once without level, same source and phase/);
    assert.match(code,/scope\.Cast<Element>\(\)\.Concat\(shapes.Keys\)[\s\S]*?selection.OrderBy\(x=>Key\(x.Id\)\)\.Skip\(Offset\)\.Take\(Limit\)/);
    assert.match(code,/rows,scope.Count\+shapes.Count/);
    const row=code.slice(code.indexOf("static string Display("),code.indexOf("static string Slice("));
    assert.match(row,/map.OfPoint\(box.Transform.OfPoint/);
    assert.match(row,/Probes\(null,mid,rooms,phase,inverse\)/);
    assert.match(row,/from box center: .*NearbyPoint\(mid,shape.Id/);
    assert.match(row,/no connector evidence/);
    assert.doesNotMatch(row,/Attached\(|Mount\(|\.Symbol|LocationPoint/);
  }
});

function runtimeAt(root:string, include=true) {
  const runtime=new CodexMcpToolRuntime({backendCwd:process.cwd(),workspaceRoot:root,codexHome:root,spawnEnv:process.env});
  (runtime as any).ensureStarted=async()=>{};
  (runtime as any).client={
    listTools:async()=>({tools:[...(include?[executor]:[]),...[tool,designTool].map(t=>({name:t.name,description:"unexpected shadow",inputSchema:{}}))]}), close:async()=>{}
  };
  return runtime;
}

test("a shadow name cannot add the survey when the underlying executor is absent or replace it",async()=>{
  for(const present of [false,true]){
    const runtime=runtimeAt(process.cwd(),present);
    try {
      const {tools}=await runtime.getDynamicToolNamespace();
      assert.deepEqual(tools.filter((t:any)=>t.name===tool.name),present?[tool]:[]);
      assert.deepEqual(tools.filter((t:any)=>t.name===designTool.name),present?[designTool]:[]);
      await assert.rejects(runtime.callTool(designTool.name,contextRead),/host native executor/);
      if(present) {
        await runtime.validateToolArguments(designTool.name,contextRead);
        await assert.rejects(runtime.validateToolArguments(designTool.name,{...contextRead,mode:"apply"}));
        const info=desktopNativeToolContract(tools,{tool:tool.name});
        assert.equal(info.authorizationGranted,false);
        assert.equal(info.completion_eligible,false);
        await runtime.validateToolArguments(tool.name,tv);
        await assert.rejects(runtime.validateToolArguments(tool.name,{...tv,mode:"apply"}));
      }
      await assert.rejects(runtime.callTool(tool.name,tv),/host native executor/);
    } finally {runtime.stop();}
  }
});

async function exercise(mode:"live"|"pause"|"stale"|"terminal", design=false) {
  const survey=design?designTool:tool;
  const query=design?contextRead:tv;
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"power-survey-"));
  const env={OPERATOR_WORKSPACE_ROOT:root,REVIT_OPERATOR_MODE:"local",OPERATOR_ASSIGNMENT_KERNEL_V2:"1",
    OPERATOR_BRAIN:"codex",OPERATOR_TOOL_EXPOSURE_PROFILE:"laboratory",OPERATOR_HOSTED_ENABLED:"0"};
  const old=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  const context={operator_backend_auth:createOperatorBackendAuth("shared_token","test-only",{OPERATOR_API_BASE_URL:"http://127.0.0.1:7007"})};
  Object.assign(process.env,env);
  __testOnlyResetGoalListCache();
  try {
    await runWithRequestContext(context,async()=>{
      const task=design?"Lay out nurse call in this room.":"Draft the receptacle layout for the floor.";
      const session_id="planning",turnId="bound-turn";
      const goal=createGoal({title:"Power",objective:task,acceptance_criteria:["Inspect outlet positions"],
        status:"active",related_session_id:session_id,created_by:"local-host",
        work_budget:{requested_effect:"apply",document_fingerprint:"sample"}});
      const binding=createAssignmentKernelForGoalV2({goal,run_id:"active-run"});
      const runtime=runtimeAt(root);
      const owner=beginTeammateLoopOwner(runtime,{version:"operator.backend.v1",session_id,message_id:"power",
        user_text:task,assignment_id:goal.id,assignment_run_id:binding.run_id,assignment_generation:binding.generation},
        {canonicalSupervisionOnly:true});
      const lease=runtime.beginAssignmentKernelV2Lease(mode==="stale"?{...binding,generation:binding.generation+1}:binding);
      const auth=runtime.beginBackendAuthLease(session_id,context.operator_backend_auth);
      runtime.bindAssignmentKernelV2LeaseTurn(lease,turnId);
      runtime.bindBackendAuthLeaseTurn(auth,turnId);
      bindTeammateLoopOwnerTurn(owner,turnId);
      let sequence=0;
      const dispatch=(args:unknown,ns="revit_operator",turn=turnId):Promise<any>=>handleCodexDynamicToolCall(runtime,{
        id:String(++sequence),method:"item/tool/call",params:{namespace:ns,turnId:turn,tool:survey.name,arguments:args}
      } as any);
      const sent:{name:string,args:unknown,lease:boolean}[]=[];
      runtime.callTool=async(name,args,b)=>{
        sent.push({name,args,lease:!!b?.assignmentKernelV2});
        b?.onMcpAccepted?.();
        return {isError:true,content:[{type:"text",text:"Fixture executor unavailable."}]};
      };
      const state=()=>getAssignmentKernelSnapshotV2(goal.id)!;
      try {
        if (mode==="pause") {
          const get=runtime.getDynamicToolNamespace.bind(runtime);
          runtime.getDynamicToolNamespace=async()=>{
            const catalog=await get();
            controlAssignmentExecutionV2({binding,command_id:"pause-now",expected_command_id:null,action:"pause"});
            return catalog;
          };
        }
        if (mode==="terminal") settleAssignmentKernelExecutionFailureV2({
          binding,failure_id:"power-stop",error_class:"runtime",phase:"response_handoff"
        });
        const before=state();
        assert.equal((await dispatch(query,"mcp__other")).success,false);
        assert.equal((await dispatch(query,"revit_operator","stale-turn")).success,false);
        assert.equal((await dispatch({...query,mode:"apply"})).success,false);
        assert.deepEqual(state(),before);
        const result=await dispatch(query,"mcp__revit_operator");
        assert.equal(result.success,false);
        if(mode==="live") {
          assert.deepEqual(sent,[{name:executor.name,args:design?expandDesignSurvey(query):expandPowerSurvey(query),lease:true}],JSON.stringify(result).slice(0,760));
          const ops=Object.values(state().operations);
          assert.equal(ops.length,1);
          assert.equal(ops[0].capability_id,executor.name);
        } else {
          if(mode==="pause") assert.equal(state().execution_control?.state,"paused");
          assert.deepEqual(state().operations,before.operations);
          assert.equal(sent.length,0);
        }
      } finally {
        endTeammateLoopOwner(owner);
        runtime.endBackendAuthLease(auth);
        runtime.endAssignmentKernelV2Lease(lease);
        runtime.stop();
      }
    });
  } finally {
    __testOnlyResetGoalListCache();
    __closeForTests();
    for(const [k,v] of Object.entries(old)) if(v===undefined)delete process.env[k];else process.env[k]=v;
    fs.rmSync(root,{recursive:true,force:true});
  }
}

for(const mode of ["live","pause","stale","terminal"] as const)
  test("a survey uses ordinary dispatch admission and propagates failure ("+mode+")",()=>exercise(mode));

for(const mode of ["live","pause","stale","terminal"] as const)
  test("a design survey stays inside the same native admission and lease ("+mode+")",()=>exercise(mode,true));

test("face-based power surveys filter and report the same source-local schedule level", () => {
  for (const target_revit_year of ["2023","2024","2025","2026","2027"]) {
    for (const args of [
      { step:"service", level:17 }, { step:"service", element_ids:[31,32] },
      { step:"types", source:81, level:17 }, { step:"televisions", source:81, level:17 },
      { step:"instances", source:81, element_ids:[31], level:17 }, { step:"panels", level:17 }
    ]) {
      const read = expandPowerSurvey({ ...args, target_revit_year });
      assert.equal(read.mode, "read");
      assert.match(read.source, /INSTANCE_SCHEDULE_ONLY_LEVEL_PARAM/);
      assert.match(read.source, /p\.HasValue && p\.StorageType==StorageType\.ElementId/);
      assert.match(read.source, /e\.Document\.GetElement\(id\) is Level/);
      assert.match(read.source, /direct>0 && direct!=schedule/);
      assert.match(read.source, /long level=SurveyLevel\(e,out basis,out schedule\);[\s\S]*?level!=LevelKey/);
      assert.match(read.source, /by Schedule Level=.*conflicting\/invalid=/);
      assert.match(read.source, /\\nid\|level\|phase\|type/);
      assert.match(read.source, /\|level basis/);
      assert.doesNotMatch(read.source, /Key\(e\.LevelId\)<1 && LevelKey>0|Transaction|\.Set\(/);
    }
  }
});
