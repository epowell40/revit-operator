import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleEvidenceHttpRoute } from "../src/evidence/evidence_http_routes.js";
import { storeEvidence } from "../src/evidence/evidence_store.js";

test('actual maintenance route yields to control callbacks while discovering retained history',{concurrency:false},async()=>{
 const prior=process.env.OPERATOR_WORKSPACE_ROOT,root=fs.mkdtempSync(path.join(os.tmpdir(),'operator-maintenance-control-'));
 process.env.OPERATOR_WORKSPACE_ROOT=root;
 let finished=false,controlDuringMaintenance=false;
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/control-health'){res.end('responsive');return;}
  setImmediate(()=>{controlDuringMaintenance=!finished;});
  await handleEvidenceHttpRoute(req,res,new URL(req.url||'/','http://localhost'));
  finished=true;
 });
 try{
  for(let i=0;i<96;i++)storeEvidence({scope:{session_id:'session'},source:'text',raw:'history '+i,media_type:'text/plain',trust_level:'untrusted_caller'});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address();assert(address&&typeof address==='object');
  const response=await fetch(`http://127.0.0.1:${address.port}/evidence/image-maintenance`,{method:'POST'});
  assert.equal(response.status,200);assert.equal((await response.json() as any).capacity.objects,0);
  assert(controlDuringMaintenance);assert(finished);
  assert.equal(await (await fetch(`http://127.0.0.1:${address.port}/control-health`)).text(),'responsive');
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));if(prior===undefined)delete process.env.OPERATOR_WORKSPACE_ROOT;else process.env.OPERATOR_WORKSPACE_ROOT=prior;fs.rmSync(root,{recursive:true,force:true});}
});

test('capacity endpoint reports bounded host policy read-only and ignores caller policy overrides',{concurrency:false},async()=>{
 const keys=['OPERATOR_WORKSPACE_ROOT','OPERATOR_IMAGE_EVIDENCE_MAX_OBJECTS'],prior=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'operator-capacity-http-'));process.env.OPERATOR_WORKSPACE_ROOT=root;process.env.OPERATOR_IMAGE_EVIDENCE_MAX_OBJECTS='10';
 const server=http.createServer(async(req,res)=>{if(!await handleEvidenceHttpRoute(req,res,new URL(req.url||'/','http://localhost'))){res.statusCode=404;res.end();}});
 try{
  await new Promise<void>((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));const address=server.address();assert(address&&typeof address==='object');
  const response=await fetch(`http://127.0.0.1:${address.port}/evidence/image-capacity?max_objects=99999`),body=await response.json() as any;
  assert.equal(response.status,200);assert.equal(body.capacity.max_objects,10);assert.equal(body.capacity.objects,0);assert.equal(body.capacity.ready_for_task,false);assert.equal(body.capacity.reservation,false);
  assert(!fs.existsSync(path.join(root,'evidence','image-retention.jsonl')));
  const maintained=await fetch(`http://127.0.0.1:${address.port}/evidence/image-maintenance?max_objects=99999`,{method:'POST'}),maintenance=await maintained.json() as any;
  assert.equal(maintained.status,200);assert.equal(maintenance.capacity.max_objects,10);assert.equal(maintenance.cleanup.dryRun,false);assert.equal(maintenance.cleanup.removedObjects,0);
  process.env.OPERATOR_IMAGE_EVIDENCE_MAX_OBJECTS='unlimited';
  const invalid=await fetch(`http://127.0.0.1:${address.port}/evidence/image-capacity`);assert.equal(invalid.status,503);assert.match(JSON.stringify(await invalid.json()),/invalid_image_retention_configuration/);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));for(const k of keys){if(prior[k]===undefined)delete process.env[k];else process.env[k]=prior[k];}fs.rmSync(root,{recursive:true,force:true});}
});

test("HTTP retrieval exposes grounded summary counts, missing fields and byte-limited page continuation", { concurrency: false }, async () => {
  const prior=process.env.OPERATOR_WORKSPACE_ROOT;
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"operator-inventory-http-"));
  process.env.OPERATOR_WORKSPACE_ROOT=root;
  const server=http.createServer(async(request,response)=>{
    if(!await handleEvidenceHttpRoute(request,response,new URL(request.url||"/","http://localhost"))){response.statusCode=404;response.end();}
  });
  try {
    await new Promise<void>((resolve,reject)=>server.listen(0,"127.0.0.1",resolve).once("error",reject));
    const address=server.address(); assert.ok(address&&typeof address==="object");
    const scope={session_id:"inventory-session"};
    const items=Array.from({length:80},(_,i)=>({elementId:i+1,category:"Equipment",familyName:"Example",typeName:"Unit",description:"x".repeat(300)}));
    const stored=storeEvidence({scope,source:"native:inventory",trust_level:"authoritative_native",raw:{count:80,itemsComplete:true,items,actualNull:null}},4096);
    const retrieve=async(selector:Record<string,unknown>,requestedScope=scope)=>fetch(`http://127.0.0.1:${address.port}/evidence/retrieve`,{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({scope:requestedScope,evidence_id:stored.ref.evidence_id,purpose:"Inspect next equipment evidence",...selector})});
    const countResponse=await retrieve({fields:["inventory.total","inventory.complete","actualNull","missing"]});
    assert.equal(countResponse.status,200);
    const counts=await countResponse.json() as any;
    assert.deepEqual(counts.result.selection,{"inventory.total":80,"inventory.complete":true,actualNull:null,missing:null});
    assert.deepEqual(counts.result.missing_fields,["missing"]);
    const pageResponse=await retrieve({item_range:{path:"items",start:0,count:80},max_bytes:4096});
    assert.equal(pageResponse.status,200);
    const page=(await pageResponse.json() as any).result;
    assert.ok(page.pagination.byte_limited); assert.ok(page.pagination.has_more);
    assert.equal(page.pagination.next_start,page.selection.length);
    const nextResponse=await retrieve({item_range:{path:"items",start:page.pagination.next_start,count:80},max_bytes:4096});
    const next=(await nextResponse.json() as any).result;
    assert.equal(next.selection[0].elementId,page.selection.at(-1).elementId+1);
    const projectedResponse=await retrieve({item_range:{path:"items",start:17,count:4,fields:["elementId","category","absent"]},max_bytes:4096});
    assert.equal(projectedResponse.status,200);
    const projected=(await projectedResponse.json() as any).result;
    assert.equal(projected.complete,false);
    assert.deepEqual(projected.pagination.fields,["elementId","category","absent"]);
    assert.deepEqual(projected.selection,Array.from({length:4},(_,i)=>({row_index:17+i,values:{elementId:18+i,category:"Equipment",absent:null},missing_fields:["absent"]})));
    assert.ok(!JSON.stringify(projected.selection).includes("description"));
    const invalidProjection=await retrieve({item_range:{path:"items",start:0,count:4,fields:[]}});
    assert.equal(invalidProjection.status,400);
    const wrongScope=await retrieve({fields:["inventory.total"]},{session_id:"other-session"});
    assert.equal(wrongScope.status,400);
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    if(prior===undefined)delete process.env.OPERATOR_WORKSPACE_ROOT;else process.env.OPERATOR_WORKSPACE_ROOT=prior;
    fs.rmSync(root,{recursive:true,force:true});
  }
});

test("evidence HTTP endpoints remain behind the shared-token authentication boundary", () => {
  const source = fs.readFileSync(path.resolve("src", "index.ts"), "utf8");
  const policy = source.slice(
    source.indexOf("function requiresOperatorToken(pathname: string): boolean {"),
    source.indexOf("function sessionOwnerForPrincipal(")
  );
  assert.match(policy, /pathname\.startsWith\("\/evidence\/"\)/);
});

test("caller evidence route cannot forge trust and stores admitted bytes as untrusted", { concurrency: false }, async () => {
  const prior = process.env.OPERATOR_WORKSPACE_ROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-evidence-http-"));
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  const server = http.createServer(async (request, response) => {
    const handled = await handleEvidenceHttpRoute(request, response, new URL(request.url || "/", "http://localhost"));
    if (!handled) { response.statusCode = 404; response.end(); }
  });
  try {
    await new Promise<void>((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const endpoint = `http://127.0.0.1:${address.port}/evidence/store`;
    const forged = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: { session_id: "session-http" }, source: "caller", trust_level: "authoritative_native", raw_json: { count: 1 } })
    });
    assert.equal(forged.status, 400);
    assert.match(JSON.stringify(await forged.json()), /always untrusted/);

    const admitted = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: { session_id: "session-http" }, source: "caller", raw_json: { count: 1 } })
    });
    assert.equal(admitted.status, 201);
    const body = await admitted.json() as any;
    assert.equal(body.ref.trust_level, "untrusted_caller");
    assert.equal(body.projection.trust_level, "untrusted_caller");
    // A client may lose the successful store response and resend the same
    // immutable bytes. It must get the original reference, not new evidence.
    const replay = await fetch(endpoint, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: { session_id: "session-http" }, source: "caller", raw_json: { count: 1 } })
    });
    assert.equal(replay.status, 201);
    const repeated = await replay.json() as any;
    assert.deepEqual(repeated.ref, body.ref);
    assert.equal(repeated.stored_unique_bytes, 0);
    assert.equal(repeated.duplicate_bytes_avoided, body.ref.byte_count);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (prior === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT = prior;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
