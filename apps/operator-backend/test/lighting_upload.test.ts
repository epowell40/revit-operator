import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assignmentKernelV2ForBinding, createAssignmentKernelForGoalV2 } from "../src/assignments/assignment_kernel_v2_factory.js";
import { controlAssignmentExecutionV2 } from "../src/assignments/assignment_kernel_v2_controls.js";
import { prepareAssignmentStudies } from "../src/brains/codex_assignment_studies.js";
import { iesStudyGuidance } from "../src/assignments/lighting_upload.js";
import { desktopNativeModelTools,desktopNativeToolContract } from "../src/assignments/desktop_native_tools.js";
import { getAssignmentKernelSnapshotV2 } from "../src/assignments/assignment_kernel_v2_store.js";
import { storeAttachmentUpload } from "../src/attachments/upload_store.js";
import { handleCodexDynamicToolCall } from "../src/brains/codex_dynamic_tool_handler.js";
import { CodexMcpToolRuntime } from "../src/codex/mcp_tool_runtime.js";
import { analyzeDesignStudy, DESIGN_STUDY_TOOL } from "../src/design/study.js";
import { createGoal,__testOnlyResetGoalListCache } from "../src/goals/service.js";
import { decodeIesUpload } from "../src/lighting/attachment.js";
import { __closeForTests } from "../src/memory/sqlite_store.js";
import { createOperatorBackendAuth } from "../src/operator_backend_auth.js";
import { runWithRequestContext } from "../src/request_context.js";
import { beginTeammateLoopOwner,endTeammateLoopOwner,bindTeammateLoopOwnerTurn } from "../src/teammate_loop_runtime.js";

const web=["IESNA:LM-63-2002","[TEST] UNTRUSTED_HEADER","TILT=NONE",
  "1 -1 1 3 1 1 1 1 1 0","1 1 10","0 45 90","0","100 100 100"].join("\r\n");
test("admit bounded named IES data, rejecting unsupported sources and discarding header prose",()=>{
  const stripped=decodeIesUpload(Buffer.from(web));
  assert.doesNotMatch(stripped,/UNTRUSTED_HEADER/);
  assert.equal(decodeIesUpload(Buffer.from(web.replace("UNTRUSTED_HEADER","x".repeat(10_000)))),stripped);
  for(const invalid of [web.replace("NONE","other.ies"),web.replace("NONE","INCLUDE"),
    web.replace("TILT","TILT=NONE\nTILT"),web.replace("IESNA","UNKNOWN"),web+" extra",web.slice(0,-6),
    web.replace("HEADER","HEADER\0"),"x".repeat(131073)])
    assert.throws(()=>decodeIesUpload(Buffer.from(invalid)));
  assert.throws(()=>decodeIesUpload(Buffer.from([0xff,0xff])));
  assert.throws(()=>storeAttachmentUpload({filename:"bad.ies",data_base64:Buffer.from("text").toString("base64")}));
  assert.throws(()=>storeAttachmentUpload({filename:"bad.exe",mime:"application/x-ies",data_base64:"YWJj"}));
});

test("host studies use current-task upload pins, never a caller path, header, cross-task file or write",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"ies-study-"));
  const env={OPERATOR_WORKSPACE_ROOT:root,REVIT_OPERATOR_MODE:"local",OPERATOR_ASSIGNMENT_KERNEL_V2:"1",
    OPERATOR_BRAIN:"codex",OPERATOR_TOOL_EXPOSURE_PROFILE:"laboratory",OPERATOR_HOSTED_ENABLED:"0"};
  const old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  const context={operator_backend_auth:createOperatorBackendAuth("shared_token","test-only",{OPERATOR_API_BASE_URL:"http://127.0.0.1:7007"})};
  Object.assign(process.env,env);
  __testOnlyResetGoalListCache();
  try {
    await runWithRequestContext(context,async()=>{
      const session_id="lighting",turnId="bound-turn",task="Compare direct illuminance for this office.";
      const upload=(id:string,source=web,session=session_id,filename="opaque.IES")=>storeAttachmentUpload({
        id,session_id:session,filename,mime:"text/plain",data_base64:Buffer.from(source).toString("base64")});
      const a=upload("one",web.replace("UNTRUSTED_HEADER","UNTRUSTED_HEADER".repeat(208))),b=upload("two",web.replace("100 100 100","200 200 200"));
      const files=[a,b,upload("foreign",web,"another"),upload("plain",web,session_id,"wrong.txt")];
      upload("previous-task");
      assert.equal(a.mime,"application/x-ies");
      const goal=createGoal({title:"Lighting",objective:task,acceptance_criteria:["Compare the samples"],status:"active",
        related_session_id:session_id,created_by:"local-host",work_budget:{requested_effect:"read",document_fingerprint:"sample",
          mode:"sidecar_computer",source:"operator_desktop",execution_substrate:"operator_desktop_outer_agent",
          attachment_ids:files.map(r=>r.id),ies_attachments:files.map(({id,sha256})=>({id,sha256}))}});
      const binding=createAssignmentKernelForGoalV2({goal,run_id:"active-run"});
      const runtime=new CodexMcpToolRuntime({backendCwd:process.cwd(),workspaceRoot:root,codexHome:root,spawnEnv:{}});
      (runtime as any).ensureStarted=async()=>{};
      (runtime as any).client={listTools:async()=>({tools:[]}),close:async()=>{}};
      const owner=beginTeammateLoopOwner(runtime,{version:"operator.backend.v1",session_id,message_id:"study",
        user_text:task,assignment_id:goal.id,assignment_run_id:binding.run_id,assignment_generation:binding.generation},
        {canonicalSupervisionOnly:true});
      const lease=runtime.beginAssignmentKernelV2Lease(binding),auth=runtime.beginBackendAuthLease(session_id,context.operator_backend_auth);
      runtime.bindAssignmentKernelV2LeaseTurn(lease,turnId);
      runtime.bindBackendAuthLeaseTurn(auth,turnId);
      bindTeammateLoopOwnerTurn(owner,turnId);
      let sends=0,seq=0;
      runtime.callTool=async()=>{sends++;throw Error("Unexpected MCP dispatch");};
      const dispatch=(args:unknown,turn=turnId):Promise<any>=>handleCodexDynamicToolCall(runtime,{id:String(++seq),method:"item/tool/call",
        params:{namespace:"revit_operator",turnId:turn,tool:DESIGN_STUDY_TOOL.name,arguments:args}} as any);
      const fixture={id:"A",source:"ies/1",xyzFt:[0,0,10],turnDeg:0,loss:1};
      const shared={fixtures:[fixture],pointsFt:[[0,0,0],[10,0,0]]};
      const input={method:"lighting_grid",iesAttachmentIds:["one"],shared};
      const before=getAssignmentKernelSnapshotV2(goal.id)!;
      try {
        assert.throws(()=>analyzeDesignStudy(input));
        // Short wording has no lighting keyword. Metadata, not user prose,
        // should surface the path while leaving other uploads and tools alone.
        const current=assignmentKernelV2ForBinding(binding)!;
        const desktop=iesStudyGuidance(current,"desktop"),codex=iesStudyGuidance(current,"codex");
        for(const hint of [desktop,codex]){
          assert.match(hint,/\["one","two"\].*lighting_grid.*iesAttachmentIds.*ies\/1/);
          assert.doesNotMatch(hint,/opaque|UNTRUSTED|foreign|previous-task|plain|artifacts|[a-f0-9]{64}/);
        }
        assert.match(desktop,/native__operator_design_study.*native__describe_tool.*native__invoke/);
        assert.match(codex,/operator_design_study directly in revit_operator/);
        assert.doesNotMatch(codex,/with tool search|revit_search_tools/);
        assert.doesNotMatch(codex,/native__/);
        const hostInput: Parameters<typeof prepareAssignmentStudies>[0] = [];
        assert.equal(prepareAssignmentStudies(hostInput,current,{scope:"delegated"}),undefined);
        assert.equal(prepareAssignmentStudies(hostInput,null,false),undefined);
        assert.deepEqual(hostInput,[]);
        assert.equal(prepareAssignmentStudies(hostInput,current,false)?.operator_design_study,true);
        assert.deepEqual(hostInput,[{type:"text",text:codex,text_elements:[]}]);
        for(const change of [{attachment_ids:[]},{ies_attachments:[]},{attachment_ids:["one","one"]},
          {ies_attachments:[{id:"one",sha256:"0".repeat(64)}]},{mode:"chat"}]){
          assert.equal(iesStudyGuidance({...current,goal:{...current.goal,work_budget:{...current.goal.work_budget,...change}}},"desktop"),"");
        }
        const program={name:"operator_run_dynamic_revit_program",description:"read",inputSchema:{type:"object"}};
        const tools=(await runtime.getDynamicToolNamespace()).tools;
        const short="Compare these options at the work surface.";
        const exposed=(catalog:Parameters<typeof desktopNativeModelTools>[0],hasIes=false)=>desktopNativeModelTools(catalog,short,hasIes).filter(t=>t.name==="native__operator_design_study");
        assert.equal(exposed([...tools,program]).length,0);
        assert.equal(exposed([program],true).length,0);
        assert.equal(exposed([...tools,program,DESIGN_STUDY_TOOL],true).length,0);
        assert.deepEqual(exposed([...tools,program],!!desktop).map(t=>t.parameters),[DESIGN_STUDY_TOOL.inputSchema]);
        assert.equal(exposed(tools,true).length,0);
        assert.equal(desktopNativeToolContract(tools,{tool:DESIGN_STUDY_TOOL.name}).tool,DESIGN_STUDY_TOOL);
        for(const args of [{mode:"text"},{pages:[1]},{mode:"vector",pages:[1]}]){
          const reader=await handleCodexDynamicToolCall(runtime,{id:String(++seq),method:"item/tool/call",
            params:{namespace:"revit_operator",turnId,tool:"operator_read_attachment",arguments:{attachment_id:"one",...args}}} as any);
          assert.ok(reader && typeof reader==="object" && "success" in reader);
          assert.equal(reader.success,false);
          assert.match(JSON.stringify(reader),/operator_design_study.*lighting_grid.*iesAttachmentIds/);
          assert.doesNotMatch(JSON.stringify(reader),/UNTRUSTED|opaque|artifacts|100 100 100/);
        }
        assert.throws(()=>runtime.analyzeDesignForTurn(input,{turnId,sessionId:"another"}));
        assert.equal((await dispatch(input,"wrong-turn")).success,false);
        const reply=await dispatch(input);
        assert.ok(reply.success,JSON.stringify(reply));
        const output=JSON.parse(reply.contentItems[0].text);
        assert.deepEqual(output.context.uploads,[{source:"ies/1",attachmentId:a.id,sha256:a.sha256}]);
        assert.equal(output.rows[0].samples[0].fc,1);
        assert.equal(output.rows[0].sources[0].verified,false);
        assert.ok(output.rows[0].review.includes("unverified_optics"));
        assert.doesNotMatch(JSON.stringify(output),/UNTRUSTED_HEADER|opaque\.IES|100 100 100|artifacts/);
        const both=await dispatch({...input,iesAttachmentIds:["one","two"],
          shared:{...shared,fixtures:[fixture,{...fixture,id:"B",source:"ies/2",loss:.5}]}});
        assert.equal(JSON.parse(both.contentItems[0].text).rows[0].samples[0].fc,2);
        for(const id of ["foreign","previous-task","plain","unknown","../one","file.ies","https://example.invalid"])
          assert.equal((await dispatch({...input,iesAttachmentIds:[id]})).success,false);
        for(const extra of [{iesAttachmentIds:["one","one"]},{readOperationId:"one"},{method:"air_floor"},
          {verified:true},{sessionId:"lighting"},{items:[{}]},{shared:{...shared,sources:[]}},
          {shared:{...shared,fixtures:[{...fixture,source:"ies/2"}]}}])
          assert.equal((await dispatch({...input,...extra})).success,false);
        const saved=path.join(root,a.relative_path);
        fs.writeFileSync(saved,fs.readFileSync(saved,"utf8").replace("100 100 100","600 600 600"));
        assert.equal((await dispatch(input)).success,false);
        upload("one",web.replace("100 100 100","900 900 900"));
        assert.doesNotMatch(iesStudyGuidance(assignmentKernelV2ForBinding(binding),"desktop"),/"one"/);
        assert.equal((await dispatch(input)).success,false);
        assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id),before);
        controlAssignmentExecutionV2({binding,command_id:"pause",expected_command_id:null,action:"pause"});
        assert.equal(iesStudyGuidance(assignmentKernelV2ForBinding(binding),"codex"),"");
        assert.equal((await dispatch({...input,iesAttachmentIds:["two"]})).success,false);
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
});
