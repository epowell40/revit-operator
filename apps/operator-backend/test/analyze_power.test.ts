import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DESIGN_STUDY_TOOL as design } from "../src/design/study.js";
import { ANALYZE_POWER_TOOL as tool, analyzePower, powerStudyGuidance } from "../src/equipment/analyze_power.js";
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

const point={x:0,y:0};
const surface={state:"open"};
const plate={method:"plate", shared:{surface,standardLow:18},items:[
  {aff:46,use:"equipment",provisionalCross:true}, {aff:18,use:"wall"}]};
function calculate(q:unknown) {
  const result=analyzePower(q);
  assert.ok("rows" in result);
  return result.rows;
}

test("power study advertises only bounded stateless methods with their actual schemas and units",()=>{
  for (const method of tool.inputSchema.properties.method.enum) {
    const spec=analyzePower({method});
    assert.ok("note" in spec && spec.note.length>20);
    assert.equal(spec.itemSchema.type,"object");
    assert.equal(spec.itemSchema.additionalProperties,false);
    assert.throws(()=>calculate({method,items:[{unrelated:true}]}));
  }
  assert.equal(powerStudyGuidance("Edit the family label",true),"");
  assert.match(powerStudyGuidance("Plan receptacles",false),/operator_analyze_power/);
  assert.match(powerStudyGuidance("Design power for the floor",true),/native__invoke/);
  assert.throws(()=>analyzePower({method:"constructor"}));
  assert.throws(()=>analyzePower({method:"plate",file_path:"elsewhere"}));
  assert.throws(()=>analyzePower({...plate,shared:null}));
  assert.throws(()=>analyzePower({...plate,items:[]}));
  assert.throws(()=>analyzePower({...plate,items:Array(65).fill({})}));
  assert.throws(()=>analyzePower({...plate,items:Array(64).fill({}),shared:{name:"x".repeat(5000)}}),/256 KiB/);
  assert.throws(()=>analyzePower({...plate,shared:{surface,use:"below"}}),/distinct/);
  assert.throws(()=>analyzePower({...plate,items:[...plate.items,{aff:10,use:"bogus"}]}),/item 2/);
  assert.throws(()=>analyzePower({...plate,items:[{aff:Infinity,use:"wall"}]}));
  assert.throws(()=>analyzePower(JSON.parse('{"method":"plate","items":[{"__proto__":{}}]}')));
  assert.throws(()=>analyzePower({...plate,items:[{aff:12,use:"wall",scope:{}}]}),/unrecognized/);
  assert.throws(()=>analyzePower({method:"span",items:[{lengthIn:100,maxShiftIn:30,rows:[]}]}));
});

test("same-wall obligations retain unmatched requests, explicit annotation wins and a gap holds a strip",()=>{
  const duty={...point,aff:18,kind:"duplex"};
  assert.deepEqual(calculate({method:"match_roles",items:[{
    roles:[duty,duty], requests:[duty,{...duty,kind:"quad"}],radius:2
  }]}),[{requestByRole:[0,null],unmatched:[1]}]);
  assert.deepEqual(calculate(plate).map((r:any)=>[r.aboveCounter,r.heightNote]),[[false,46],[false,null]]);
  const [symbol]:any=calculate({method:"plate",items:[{
    aff:18,use:"unspecified",surface:{state:"counter",height:34},explicitCross:true,explicitHeight:44
  }]});
  assert.equal(symbol.aboveCounter,true);
  assert.equal(symbol.heightNote,44);
  assert.ok(symbol.issues.length);
  assert.deepEqual(calculate({method:"span",shared:{lengthIn:60,maxShiftIn:2},
    items:[{rows:[[[1,63]],[[0,66]]]},{rows:[[[0,66]],[[0,40],[42,66]]]}]}).map((r:any)=>r.status),
    ["supported","held"]);
});

test("walking reach keeps disconnected samples and outlet lead, room side respects recessed bodies",()=>{
  const nodes=[point,{x:3,y:4},{x:3,y:8},{x:1,y:0}];
  assert.deepEqual(calculate({method:"routes",items:[{
    nodes,edges:[[0,1],[1,2]],sources:[{node:0,lead:3}],cordFt:10
  }]}),[{distanceFt:[3,8,12,null],uncovered:[2,3]}]);
  const rooms=[-5,5].map(x=>({id:String(x),loops:[[{x:0,y:-5},{x:0,y:5},{x,y:5},{x,y:-5}]]}));
  assert.deepEqual(calculate({method:"room_side",shared:{rooms,origin:point,body:{x:.1,y:0}},
    items:[{sense:"toward"},{sense:"recessed"}]}).map((q:any)=>q.room),["5","-5"]);
  assert.throws(()=>calculate({method:"routes",items:[{nodes,edges:[[0,9]],sources:[],cordFt:10}]}),/index/);
});

test("explicitly reserved service, sparse examples and missing demand cannot seed speculative placements",()=>{
  const key="Target",level="Upper";
  const target={key,level,name:"Electrical Room",occupiedOrReserved:true,areaFt2:40};
  assert.deepEqual(calculate({method:"support",items:[{target,examples:[]}]}),[null]);
  assert.deepEqual(calculate({method:"typical",items:[{
    target:{room:key,familyType:"Equipment",use:"Monitor"},examples:[]
  }]}),[null]);
  assert.deepEqual(calculate({method:"appliance",items:[{
    target:{key,level,space:"Break",identity:{family:"Kitchen",type:"Unit",description:"Microwave",category:"Specialty Equipment"}},
    service:"direct",occupied:false,examples:[]
  }]}),[null]);
  assert.deepEqual(calculate({method:"storage",items:[{
    target:{key,level,name:"Equipment Storage",area:140,furnished:false,reserved:true,hasSpecificService:false,entry:[]},
    examples:[],runs:[]
  }]}),[null]);
  assert.deepEqual(calculate({method:"worktop",items:[{
    target:{space:key,floor:level,marks:[],desktopCount:1,printerCount:0,singleWorktop:false,placeholders:[]},examples:[]
  }]}),[null]);
  const noSeats={floor:level,key,area:140,seats:[],fixed:[],options:[],peers:[]};
  assert.deepEqual((calculate({method:"seats",items:[noSeats]})[0] as any).picks,[]);
  const measurements={floor:level,cordFt:48,samples:3,contourFt:70};
  assert.deepEqual(calculate({method:"corridor_targets",items:[{target:measurements,examples:[]}]}),[null]);
  const corridor={...measurements,existing:[],candidates:[],allowReview:false};
  assert.deepEqual((calculate({method:"corridor",items:[{target:corridor,examples:[]}]})[0] as any).selected,[]);
});

test("full floor run encoding preserves sparse indices, zeros, routing gaps, picks and review flags",()=>{
  const floor={floor:"Here",samples:9,cordFt:50,contourFt:60,allowReview:true};
  const examples=["First","Middle","Last"].map(k=>({
    floor:k,samples:9,cordFt:50,contourFt:60,available:2,halfReach:8,secondLocation:6
  }));
  const calculateWith=(input:number[],compact=true)=>{
    const item={target:{...floor,sampleEncoding:compact?"gap_length":"indices",
      existing:[{id:"p",...point,full:input,half:[],specialReview:false}],
      candidates:[{id:"q",x:12,y:0,specialReview:true,full:input,half:input}]},examples};
    return calculate({method:"corridor",items:[item]})[0];
  };
  const expected=calculateWith([2,3,4,6,7],false);
  assert.deepEqual(calculateWith([2,3,1,2]),expected);
  assert.deepEqual((expected as any).review,["q"]);
  assert.deepEqual((expected as any).after,{short:5,alternative:5,nominal:5});
  assert.deepEqual((calculateWith([0,1,7,1]) as any).before,{short:0,alternative:0,nominal:2});
  assert.throws(()=>calculateWith([2,3,1]),/gap and a length/);
  for(const q of [[0,0],[10,1],[2,3,2,3],[-1,2],[0,0.5]]) assert.throws(()=>calculateWith(q));
  assert.throws(()=>calculate({method:"corridor",items:[{},{}]}),/one corridor/);
  const many=Array.from({length:52},(_,i)=>({id:"c"+i,x:i,y:i,specialReview:false,full:[0,20000],half:[]}));
  assert.throws(()=>calculate({method:"corridor",items:[{target:{...floor,samples:20000,sampleEncoding:"gap_length",
    existing:[],candidates:many},examples:[]}]}),/subdivide/i);
});

function runtimeAt(root:string) {
  const runtime=new CodexMcpToolRuntime({backendCwd:process.cwd(),workspaceRoot:root,codexHome:root,spawnEnv:process.env});
  (runtime as any).ensureStarted=async()=>{};
  (runtime as any).client={
    listTools:async()=>({tools:[tool,design].map(t=>({name:t.name,description:"unexpected shadow",inputSchema:{}}))}), close:async()=>{}
  };
  return runtime;
}

test("deferred host implementation wins over a duplicate name and never dispatches to MCP",async()=>{
  const runtime=runtimeAt(process.cwd());
  try {
    const {tools}=await runtime.getDynamicToolNamespace();
    assert.deepEqual(tools.filter((t:any)=>t.name===tool.name),[tool]);
    assert.deepEqual(tools.filter((t:any)=>t.name===design.name),[design]);
    await assert.rejects(runtime.callTool(design.name,{method:"data_inventory"}),/assignment host/);
    assert.equal(desktopNativeModelTools(tools).some(t=>t.name==="native__"+tool.name),false);
    const info=desktopNativeToolContract(tools,{tool:tool.name});
    assert.equal(info.completion_eligible,false);
    assert.equal(info.authorizationGranted,false);
    assert.equal(info.tool,tool);
    await runtime.validateToolArguments(tool.name,plate);
    await assert.rejects(runtime.validateToolArguments(tool.name,{...plate,mode:"apply"}));
    await assert.rejects(runtime.callTool(tool.name,plate),/assignment host/);
    const sessionId="test",turnId="example";
    const auth=runtime.beginBackendAuthLease(sessionId,createOperatorBackendAuth("shared_token","test-only"));
    runtime.bindBackendAuthLeaseTurn(auth,turnId);
    try {
      assert.throws(()=>runtime.analyzePowerForTurn(plate,{turnId,sessionId:"other"}));
      assert.throws(()=>runtime.analyzePowerForTurn(plate,{turnId:"wrong",sessionId}));
    } finally {runtime.endBackendAuthLease(auth);}
    assert.throws(()=>runtime.analyzePowerForTurn(plate,{turnId,sessionId}));
  } finally {runtime.stop();}
});

async function exercise(mode:"live"|"pause"|"stale"|"terminal",clinical=false) {
  const input=clinical ? {method:"call_plan",items:[
    {room:"test",name:"ICU",setting:"hospital",anchors:[{id:"b",at:"bed"}]}
  ]} : plate;
  const target=clinical ? design.name : tool.name;
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"power-study-"));
  const env={OPERATOR_WORKSPACE_ROOT:root,REVIT_OPERATOR_MODE:"local",OPERATOR_ASSIGNMENT_KERNEL_V2:"1",
    OPERATOR_BRAIN:"codex",OPERATOR_TOOL_EXPOSURE_PROFILE:"laboratory",OPERATOR_HOSTED_ENABLED:"0"};
  const old=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  const context={operator_backend_auth:createOperatorBackendAuth("shared_token","test-only",{OPERATOR_API_BASE_URL:"http://127.0.0.1:7007"})};
  Object.assign(process.env,env);
  __testOnlyResetGoalListCache();
  try {
    await runWithRequestContext(context,async()=>{
      const task=clinical ? "Plan nurse call for this floor." : "Draft the receptacle layout for the floor.";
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
      let sends=0,calls=0,sequence=0;
      const dispatch=(args:unknown,ns="revit_operator",turn=turnId):Promise<any>=>handleCodexDynamicToolCall(runtime,{
        id:String(++sequence),method:"item/tool/call",params:{namespace:ns,turnId:turn,tool:target,arguments:args}
      } as any);
      runtime.callTool=async()=>{sends++;throw Error("Unexpected dispatch");};
      const study=clinical ? "analyzeDesignForTurn" : "analyzePowerForTurn";
      const compute=runtime[study].bind(runtime);
      runtime[study]=(a,b)=>{calls++;return compute(a,b);};
      const state=()=>getAssignmentKernelSnapshotV2(goal.id)!;
      try {
        if (mode==="pause") {
          const check=runtime.validateToolArguments.bind(runtime);
          runtime.validateToolArguments=async(n,v)=>{
            await check(n,v);
            controlAssignmentExecutionV2({binding,command_id:"pause-now",expected_command_id:null,action:"pause"});
          };
        }
        if (mode==="terminal") settleAssignmentKernelExecutionFailureV2({
          binding,failure_id:"power-stop",error_class:"runtime",phase:"response_handoff"
        });
        const before=state();
        if (mode==="live") {
          assert.equal((await dispatch(input,"mcp__other")).success,false);
          assert.equal((await dispatch(input,"revit_operator","stale-turn")).success,false);
          assert.equal((await dispatch({...input,mode:"apply"})).success,false);
          const spec=await dispatch({method:input.method},"mcp__revit_operator");
          assert.ok(spec.success,JSON.stringify(spec));
          assert.match(spec.contentItems[0].text,/itemSchema/);
          const answer=await dispatch(input);
          assert.ok(answer.success,JSON.stringify(answer));
          assert.match(answer.contentItems[0].text,clinical ? /patient_call/ : /heightNote.\s*:\s*46/);
          assert.equal(calls,2);
        } else {
          assert.equal((await dispatch(input)).success,false);
          assert.equal(calls,0);
        }
        if (mode==="pause") assert.equal(state().execution_control?.state,"paused");
        else assert.deepEqual(state(),before);
        assert.deepEqual(state().operations,before.operations);
        assert.equal(sends,0);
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

for(const mode of ["live","pause","stale","terminal"] as const) {
  test("planning call respects host turn, authority and task state ("+mode+")",()=>exercise(mode));
  test("design study respects host turn, authority and task state ("+mode+")",()=>exercise(mode,true));
}
