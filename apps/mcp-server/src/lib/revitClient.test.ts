import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { callRevit, RevitBridgeCallError, revitBridgeFailurePayload } from "./revitClient.js";
import { runWithRevitToolAlias, ToolExposurePolicyError } from "./toolExposurePolicy.js";
import {
  NATIVE_TRANSPORT_ALGORITHM,
  NATIVE_TRANSPORT_PATH,
  NATIVE_TRANSPORT_VERSION
} from "./nativeTransport.js";
import {
  ASSIGNMENT_KERNEL_OPERATION_CONTEXT_V2_SCHEMA,
  ASSIGNMENT_KERNEL_V2_META_KEY,
  runWithAssignmentKernelV2
} from "./assignmentKernelV2.js";

const sourcePolicyPath = process.env.OPERATOR_TEST_TOOL_EXPOSURE_POLICY_PATH
  ? path.resolve(process.env.OPERATOR_TEST_TOOL_EXPOSURE_POLICY_PATH)
  : path.resolve(process.cwd(), "../operator-backend/config/tool_exposure_policy.v1.json");
const sourcePolicyHash = (JSON.parse(fs.readFileSync(sourcePolicyPath, "utf8")) as { policy_hash: string }).policy_hash;

function rejectedCollectorDetails(overrides: Record<string, unknown> = {}) {
  return {code:"invalid_revit_tool_request", phase:"request_validation", request_dispatched:false,
    outcome_unknown:false, retryable:false, error:"Native API operation 'elements' failed: The collector does not have a filter applied. Extraction or iteration of elements is not permitted without a filter.",
    canonical_attempt_settlement:{schema:"revit-operator.native-attempt-settlement.v1", requested_effect:"read",
      method:"POST",path:"/revit/native-api-ops",request_dispatched:false,effect_state:"none",effect_authority:"schema_validator"}, ...overrides};
}

test("rejected collector read gets actionable correction without retry, authority or changed failure flags", async () => {
  let requests=0;
  const server=http.createServer((_request,response)=>{requests++;response.statusCode=400;response.setHeader("content-type","application/json");response.end(JSON.stringify(rejectedCollectorDetails()));});
  const port=await listen(server),restore=setTestEnvironment(`http://127.0.0.1:${port}`,2000);
  try {
    await assert.rejects(callRevit("/revit/native-api-ops","POST",{operations:[
      {id:"collector",op:"construct",memberId:"ctor:Autodesk.Revit.DB.FilteredElementCollector(Autodesk.Revit.DB.Document)",args:[{$ref:"active_document"}]},
      {id:"elements",op:"call",target:"$collector",memberId:"method:Autodesk.Revit.DB.FilteredElementCollector.ToElements()",args:[]}],returns:["elements"]}), (error:unknown)=>{
      assert(error instanceof RevitBridgeCallError);const p=revitBridgeFailurePayload(error);
      assert.match(p.error,/Read-only request correction/);
      assert.match(p.error,/apply a supported filter before extraction/);
      assert.match(p.error,/not authorization or verification/);
      assert.equal(p.retryable,false);assert.equal(p.request_dispatched,false);assert.equal(p.outcome_unknown,false);
      assert.equal(p.status,400);assert.equal(p.bridge_code,"invalid_revit_tool_request");
      assert.equal(error.message.includes("Read-only request correction"),false,"original error remains unchanged");return true;
    });
    assert.equal(requests,1,"diagnostic must never execute a corrected or identical request");
  } finally {restore();await close(server);}
});

test("correction hint stays absent for unknown, foreign, contradictory, non-validation or mutation failures",()=>{
  const base={code:"revit_bridge_http_error" as const,message:"The collector does not have a filter applied.",retryable:false,
    requestDispatched:false,outcomeUnknown:false,method:"POST",path:"/revit/native-api-ops",status:400,bridgeDetails:rejectedCollectorDetails()};
  const details=base.bridgeDetails,settlement=details.canonical_attempt_settlement;
  for(const change of [
    {outcomeUnknown:true},{requestDispatched:true},{status:500},{status:403},{code:"revit_bridge_timeout"},
    {path:"/revit/native-api-mutation-ops"},{method:"GET"},{bridgeDetails:undefined},
    {bridgeDetails:{...details,phase:"dispatch"}},{bridgeDetails:{...details,code:"policy_denied"}},
    {bridgeDetails:{...details,outcome_unknown:true}},{bridgeDetails:{...details,request_dispatched:true}},
    {bridgeDetails:{...details,retryable:true}},{bridgeDetails:{...details,reconciliation_required:true}},
    {bridgeDetails:{...details,opens_circuit:true}},
    ...[undefined,{...settlement,path:"/revit/other"},{...settlement,method:"GET"},{...settlement,requested_effect:"apply"},
      {...settlement,effect_state:"applied"},{...settlement,effect_state:"unknown"},{...settlement,request_dispatched:true},
      {...settlement,effect_authority:"untrusted"}].map(s=>({bridgeDetails:{...details,canonical_attempt_settlement:s}}))
  ]) {
    const e=new RevitBridgeCallError({...base,...change} as ConstructorParameters<typeof RevitBridgeCallError>[0]);
    assert.equal(revitBridgeFailurePayload(e).error,e.message,JSON.stringify(change));
  }
});

test("other valid readonly composition errors get bounded generic correction, never an invented collector diagnosis",()=>{
  const details=rejectedCollectorDetails({error:"Native property was not found."});
  const e=new RevitBridgeCallError({code:"revit_bridge_http_error",message:"Native property was not found.",retryable:false,
    requestDispatched:false,outcomeUnknown:false,method:"POST",path:"/revit/native-api-ops",status:400,bridgeDetails:details});
  const p=revitBridgeFailurePayload(e);assert.match(p.error,/Read-only request correction/);assert(!p.error.includes("apply a supported filter"));
});

function canonicalTestValue(value: unknown): unknown {
  if (typeof value === "string") return value.replace(/\r\n?/g, "\n").normalize("NFC");
  if (Array.isArray(value)) return value.map(canonicalTestValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => [key.replace(/\r\n?/g, "\n").normalize("NFC"), item] as const)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, item]) => [key, canonicalTestValue(item)]));
  }
  return value;
}

function canonicalTestDigest(value: unknown): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(canonicalTestValue(value)), "utf8").digest("hex")}`;
}

function writePingExposurePolicy(): { policyPath: string; policyHash: string } {
  const policy = JSON.parse(fs.readFileSync(sourcePolicyPath, "utf8"));
  const ping = policy.records.find((record: any) => record.method === "GET" && record.path === "/revit/ping");
  ping.channels.typed_mcp = { exposed: true, required_level: "L4", reason_codes: ["CERTIFIED"] };
  for (const record of policy.records) {
    const { policy_record_hash: _oldRecordHash, ...recordPayload } = record;
    record.policy_record_hash = canonicalTestDigest(recordPayload);
  }
  const { policy_hash: _oldPolicyHash, ...policyPayload } = policy;
  policy.policy_hash = canonicalTestDigest(policyPayload);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "revit-client-policy-"));
  const policyPath = path.join(root, "tool_exposure_policy.v1.json");
  fs.writeFileSync(policyPath, `${JSON.stringify(policy, null, 2)}\n`, "utf8");
  return { policyPath, policyHash: policy.policy_hash };
}

async function listen(server: http.Server): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : 0);
    });
  });
}

async function close(server: http.Server): Promise<void> {
  await new Promise<void>(resolve => server.close(() => resolve()));
}

function setTestEnvironment(url: string, timeoutMs: number): () => void {
  const previous = {
    url: process.env.REVIT_BRIDGE_URL,
    timeout: process.env.OPERATOR_REVIT_REQUEST_TIMEOUT_MS,
    workspace: process.env.OPERATOR_WORKSPACE_ROOT,
    token: process.env.OPERATOR_TOKEN,
    transport: process.env.OPERATOR_REVIT_TRANSPORT,
    runtimeMode: process.env.REVIT_OPERATOR_MODE,
    exposureProfile: process.env.OPERATOR_TOOL_EXPOSURE_PROFILE,
    localAppData: process.env.LOCALAPPDATA,
    exposurePolicyPath: process.env.OPERATOR_TOOL_EXPOSURE_POLICY_PATH,
    exposurePolicyHash: process.env.OPERATOR_TOOL_EXPOSURE_POLICY_SHA256,
    protectedLaboratory: process.env.OPERATOR_CERTIFICATION_PROTECTED_LABORATORY,
    unsafeLegacyPlaintext: process.env.OPERATOR_UNSAFE_LEGACY_PLAINTEXT_REVIT_TRANSPORT,
  };
  process.env.REVIT_BRIDGE_URL = url;
  process.env.OPERATOR_REVIT_REQUEST_TIMEOUT_MS = String(timeoutMs);
  process.env.OPERATOR_WORKSPACE_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "revit-client-test-"));
  process.env.OPERATOR_TOKEN = "r".repeat(32);
  process.env.LOCALAPPDATA = fs.mkdtempSync(path.join(os.tmpdir(), "revit-client-localappdata-"));
  process.env.OPERATOR_REVIT_TRANSPORT = "direct";
  process.env.REVIT_OPERATOR_MODE = "development";
  process.env.OPERATOR_TOOL_EXPOSURE_PROFILE = "laboratory";
  process.env.OPERATOR_UNSAFE_LEGACY_PLAINTEXT_REVIT_TRANSPORT = "1";
  delete process.env.OPERATOR_TOOL_EXPOSURE_POLICY_PATH;
  return () => {
    for (const [name, value] of Object.entries({
      REVIT_BRIDGE_URL: previous.url,
      OPERATOR_REVIT_REQUEST_TIMEOUT_MS: previous.timeout,
      OPERATOR_WORKSPACE_ROOT: previous.workspace,
      OPERATOR_TOKEN: previous.token,
      OPERATOR_REVIT_TRANSPORT: previous.transport,
      REVIT_OPERATOR_MODE: previous.runtimeMode,
      OPERATOR_TOOL_EXPOSURE_PROFILE: previous.exposureProfile,
      LOCALAPPDATA: previous.localAppData,
      OPERATOR_TOOL_EXPOSURE_POLICY_PATH: previous.exposurePolicyPath,
      OPERATOR_TOOL_EXPOSURE_POLICY_SHA256: previous.exposurePolicyHash,
      OPERATOR_CERTIFICATION_PROTECTED_LABORATORY: previous.protectedLaboratory,
      OPERATOR_UNSAFE_LEGACY_PLAINTEXT_REVIT_TRANSPORT: previous.unsafeLegacyPlaintext,
    })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
}

function writeNativeTransportReceipt(url: string): void {
  const directory = path.join(process.env.LOCALAPPDATA!, "RevitOperator");
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "bridge_transport.v1.json"), JSON.stringify({
    version: NATIVE_TRANSPORT_VERSION,
    algorithm: NATIVE_TRANSPORT_ALGORITHM,
    transport_path: NATIVE_TRANSPORT_PATH,
    url,
    server_epoch: Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString("base64url")
  }), "utf8");
}

test("generic Revit dispatch hard-rejects the reserved certified namespace for direct and courier transport", async () => {
  let requests = 0;
  const server = http.createServer((_request, response) => {
    requests += 1;
    response.end("{}");
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    for (const transport of ["direct", "courier"] as const) {
      process.env.OPERATOR_REVIT_TRANSPORT = transport;
      for (const reservedPath of [
        "/revit/certified/sheets/count",
        "/REVIT/CERTIFIED/sheets/count",
        "/revit/certified/sheets/count?attempt=2",
        "/revit/certified%2fsheets/count",
        "/revit/certified%252fsheets/count",
        "/revit/certified%25252fsheets/count",
        "/revit/%63ertified/sheets/count",
        "/revit/certified\\sheets\\count",
        "//revit/certified/sheets/count",
        "/revit//certified///sheets/count",
        "/revit/x/../certified/sheets/count",
        "/revit/x/%2e%2e/certified/sheets/count",
        "/revit/certified"
      ]) {
        await assert.rejects(
          callRevit(reservedPath, "POST", { schema: "bypass" }),
          /reserved for the direct attested SafeRead microhost client/
        );
      }
      for (const invalidPath of [
        "/revit/certified%2fsheets/count%zz",
        "/revit/certified%25252525252525252fsheets/count"
      ]) {
        await assert.rejects(
          callRevit(invalidPath, "POST", { schema: "bypass" }),
          /malformed percent encoding|did not converge within the safety bound/
        );
      }
    }
    assert.equal(requests, 0);
  } finally {
    restore();
    await close(server);
  }
});

test("non-exact production admission denies unknown, uncertified, generic schedule, and grant-backed writes before bridge dispatch", async () => {
  let requests = 0;
  const server = http.createServer((_request, response) => {
    requests += 1;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ unexpected: true }));
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  process.env.REVIT_OPERATOR_MODE = "production ";
  delete process.env.OPERATOR_TOOL_EXPOSURE_PROFILE;
  process.env.OPERATOR_TOOL_EXPOSURE_POLICY_PATH = process.env.OPERATOR_TEST_TOOL_EXPOSURE_POLICY_PATH
    ? path.resolve(process.env.OPERATOR_TEST_TOOL_EXPOSURE_POLICY_PATH)
    : path.resolve(process.cwd(), "../operator-backend/config/tool_exposure_policy.v1.json");
  process.env.OPERATOR_TOOL_EXPOSURE_POLICY_SHA256 = sourcePolicyHash;
  fs.writeFileSync(path.join(process.env.OPERATOR_WORKSPACE_ROOT!, "write_grant.json"), JSON.stringify({
    token: "cannot-override-certification",
    expires_at_utc: new Date(Date.now() + 60_000).toISOString()
  }), "utf8");
  try {
    const calls = [
      callRevit("/revit/not-certified", "GET"),
      callRevit("/revit/ping", "GET"),
      callRevit("/revit/schedules", "POST", { action: "list", max: 10, query: "" }, { channel: "generic_call" }),
      callRevit("/revit/update-schedule-cell", "POST", {
        apply: false,
        dryRun: true,
        rowKey: "$fixture.row_key",
        targetField: "$fixture.target_field",
        value: "$fixture.value"
      }, { channel: "generic_call", workflow: "schedule_cell_update_runtime" })
    ];
    for (const call of calls) {
      await assert.rejects(call, (error: unknown) => error instanceof ToolExposurePolicyError);
    }
    assert.equal(requests, 0, "certification must run before token/grant creation or bridge fetch");

    process.env.OPERATOR_REVIT_TRANSPORT = "courier";
    await assert.rejects(callRevit("/revit/ping"), (error: unknown) => error instanceof ToolExposurePolicyError);
    assert.equal(requests, 0, "courier selection must not bypass certified admission");
  } finally {
    restore();
    await close(server);
  }
});

test("non-exact production callRevit admits only the actual bound typed alias before direct dispatch", async () => {
  let requests = 0;
  let observed: http.IncomingMessage | undefined;
  const server = http.createServer((request, response) => {
    requests += 1;
    observed = request;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ status: "ok" }));
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  const variant = writePingExposurePolicy();
  process.env.REVIT_OPERATOR_MODE = "production ";
  delete process.env.OPERATOR_TOOL_EXPOSURE_PROFILE;
  process.env.OPERATOR_TOOL_EXPOSURE_POLICY_PATH = variant.policyPath;
  process.env.OPERATOR_TOOL_EXPOSURE_POLICY_SHA256 = variant.policyHash;
  writeNativeTransportReceipt(`http://127.0.0.1:${port}`);
  try {
    await assert.rejects(
      runWithRevitToolAlias("revit_get_context", async () => await callRevit("/revit/ping")),
      (error: unknown) => error instanceof ToolExposurePolicyError
        && error.code === "CERT_TYPED_ALIAS_MISMATCH"
    );
    assert.equal(requests, 0);
    await assert.rejects(
      runWithRevitToolAlias("revit_ping", async () => await callRevit("/revit/ping")),
      (error: unknown) => error instanceof RevitBridgeCallError
        && error.code === "revit_bridge_invalid_response"
        && error.retryable === true
    );
    assert.equal(requests, 1);
    assert.equal(observed?.method, "POST");
    assert.equal(observed?.url, NATIVE_TRANSPORT_PATH);
    assert.equal(observed?.headers["x-operator-token"], undefined);
    assert.equal(observed?.headers["x-operator-correlation-id"], undefined);
    assert.equal(observed?.headers["x-operator-write-grant"], undefined);
  } finally {
    restore();
    await close(server);
    fs.rmSync(path.dirname(variant.policyPath), { recursive: true, force: true });
  }
});

test("explicit certification laboratory evidence uses protected native transport without claiming certified policy", async () => {
  let observed: http.IncomingMessage | undefined;
  const server = http.createServer((request, response) => {
    observed = request;
    response.setHeader("content-type", "application/json");
    response.end("{}");
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  process.env.OPERATOR_CERTIFICATION_PROTECTED_LABORATORY = "1";
  writeNativeTransportReceipt(`http://127.0.0.1:${port}`);
  try {
    await assert.rejects(
      runWithRevitToolAlias("revit_ping", async () => await callRevit("/revit/ping", "GET")),
      (error: unknown) => error instanceof RevitBridgeCallError
        && error.code === "revit_bridge_invalid_response"
    );
    assert.equal(observed?.method, "POST");
    assert.equal(observed?.url, NATIVE_TRANSPORT_PATH);
    assert.equal(observed?.headers["content-type"], "application/vnd.revit-operator.native-transport+json");
    assert.equal(observed?.headers["x-operator-token"], undefined);
    assert.equal(observed?.headers["x-operator-write-grant"], undefined);
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit returns JSON from a responsive bridge", async () => {
  const server = http.createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok: true }));
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    assert.deepEqual(await callRevit("/revit/ping"), { ok: true });
  } finally {
    restore();
    await close(server);
  }
});

test("normal development laboratory keeps the Candidate 20 schedule request inside the protected native contract", async () => {
  let observed: http.IncomingMessage | undefined;
  const server = http.createServer((request, response) => {
    observed = request;
    response.setHeader("content-type", "application/vnd.revit-operator.native-transport+json");
    response.end("{}");
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  delete process.env.OPERATOR_UNSAFE_LEGACY_PLAINTEXT_REVIT_TRANSPORT;
  writeNativeTransportReceipt(`http://127.0.0.1:${port}`);
  try {
    await assert.rejects(
      runWithRevitToolAlias("revit_list_schedules", async () => await callRevit(
        "/revit/schedules",
        "POST",
        { action: "list", query: "", exact: false, max: 200 }
      )),
      (error: unknown) => error instanceof RevitBridgeCallError
        && error.code === "revit_bridge_invalid_response"
    );
    assert.equal(observed?.method, "POST");
    assert.equal(observed?.url, NATIVE_TRANSPORT_PATH);
    assert.equal(observed?.headers["x-operator-token"], undefined);
    assert.equal(observed?.headers["x-operator-correlation-id"], undefined);
    assert.equal(observed?.headers["x-operator-write-grant"], undefined);
  } finally {
    restore();
    await close(server);
  }
});

test("Candidate 21 OperationV2 identity uses its distinct kernel request ID on protected native transport", async () => {
  let requests = 0;
  const server = http.createServer((_request, response) => {
    requests += 1;
    response.setHeader("content-type", "application/vnd.revit-operator.native-transport+json");
    response.end("{}");
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  delete process.env.OPERATOR_UNSAFE_LEGACY_PLAINTEXT_REVIT_TRANSPORT;
  writeNativeTransportReceipt(`http://127.0.0.1:${port}`);
  const binding = {
    assignment_id: "assignment-candidate-21",
    run_id: "run-candidate-21",
    generation: 1,
    session_id: "session-candidate-21",
    principal_id: "principal-candidate-21",
    document_fingerprint: "document-candidate-21"
  };
  const parentOperationId = "opv2_97a00c041c27db421c7e2b59aef277ad4320ec069c7f289a99b5a5ee7756e918";
  const childOperationId = "opv2_d6103499d77a170bf141377fcdc77d8584ea35453cbd9363d64fb563aa159545";
  const edge = {
    async openChild(input: any) {
      return {
        schema: ASSIGNMENT_KERNEL_OPERATION_CONTEXT_V2_SCHEMA,
        assignment_id: binding.assignment_id,
        binding,
        operation_id: childOperationId,
        capability_id: input.capability_id,
        requested_effect: input.classified_effect,
        purpose: "work" as const,
        operation_role: input.operation_role,
        fulfillment_role: input.fulfillment_role,
        ...(input.delegation_authority_id ? { delegation_authority_id: input.delegation_authority_id } : {}),
        eligible_criterion_ids: input.eligible_criterion_ids,
        parent_operation_id: parentOperationId,
        root_operation_id: parentOperationId,
        blocks_parent_settlement: input.blocks_parent_settlement,
        request_identity: {
          capability_id: input.capability_id,
          method: input.method,
          path: input.path,
          request_signature: "candidate-21-native-schedule-request"
        },
        opened_at: "2026-08-29T06:08:23.000Z",
        deadline_at: "2026-08-29T06:12:23.000Z"
      };
    },
    async markDispatch() {},
    async settle() { return { settled: true }; }
  };
  try {
    await assert.rejects(
      runWithAssignmentKernelV2({
        [ASSIGNMENT_KERNEL_V2_META_KEY]: {
          schema: ASSIGNMENT_KERNEL_OPERATION_CONTEXT_V2_SCHEMA,
          assignment_id: binding.assignment_id,
          binding,
          operation_id: parentOperationId,
          capability_id: "revit_list_schedules",
          requested_effect: "read",
          purpose: "work",
          operation_role: "root",
          fulfillment_role: "delegated_task_execution",
          delegation_authority_id: `delegation:${parentOperationId}`,
          eligible_criterion_ids: ["criterion-inventory"],
          root_operation_id: parentOperationId,
          blocks_parent_settlement: false,
          request_identity: {
            capability_id: "revit_list_schedules",
            method: "POST",
            path: "/revit/schedules",
            request_signature: "candidate-21-schedule-request"
          },
          opened_at: "2026-08-29T06:08:23.000Z",
          deadline_at: "2026-08-29T06:12:23.000Z"
        }
      }, async () => await runWithRevitToolAlias("revit_list_schedules", async () => await callRevit(
        "/revit/schedules",
        "POST",
        { action: "list", query: "", exact: false, max: 200 }
      )), edge),
      (error: unknown) => error instanceof RevitBridgeCallError
        && error.code === "revit_bridge_invalid_response"
    );
    assert.equal(requests, 1, "the protected request must reach the native transport instead of failing on the OperationV2 ID format");
  } finally {
    restore();
    await close(server);
  }
});

test("explicit unsafe development laboratory opt-in preserves the legacy raw credential contract", async () => {
  let headers: http.IncomingHttpHeaders | undefined;
  const server = http.createServer((request, response) => {
    headers = request.headers;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok: true }));
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  process.env.OPERATOR_UNSAFE_LEGACY_PLAINTEXT_REVIT_TRANSPORT = "1";
  fs.writeFileSync(path.join(process.env.OPERATOR_WORKSPACE_ROOT!, "write_grant.json"), JSON.stringify({
    token: "legacy-grant",
    expires_at_utc: new Date(Date.now() + 60_000).toISOString()
  }), "utf8");
  try {
    assert.deepEqual(await callRevit("/revit/ping"), { ok: true });
    assert.equal(headers?.["x-operator-token"], "r".repeat(32));
    assert.equal(headers?.["x-operator-write-grant"], "legacy-grant");
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit marks a timed-out mutating request as non-retryable with an unknown outcome", async () => {
  const server = http.createServer(() => {
    // Deliberately leave the response open until the client deadline aborts it.
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 250);
  const started = Date.now();
  try {
    await assert.rejects(
      callRevit("/revit/create-view", "POST", { action: "create" }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.code, "revit_bridge_timeout");
        assert.equal(error.transportCode, "revit_bridge_timeout");
        assert.equal(error.retryable, false);
        assert.equal(error.outcome_unknown, true);
        assert.equal(error.outcomeUnknown, true);
        assert.match(error.message, /POST \/revit\/create-view exceeded 250 ms/);
        assert.match(error.message, /may already have started/);
        return true;
      },
    );
    assert.ok(Date.now() - started < 2_000);
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit preserves structured outcome-unknown bridge errors", async () => {
  const bridgeError = {
    ok: false,
    error: "The Revit action deadline elapsed after execution may have started.",
    code: "revit_action_deadline_elapsed_outcome_unknown",
    retryable: false,
    phase: "revit_external_event",
    host_health: "degraded",
    opens_circuit: true,
    outcome_unknown: true,
    correlation_id: "correlation-408",
    deadline_class: "write",
    deadline_ms: 30_000,
  };
  const server = http.createServer((_request, response) => {
    response.statusCode = 408;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(bridgeError));
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/create-view", "POST", { action: "create" }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.code, "revit_bridge_http_error");
        assert.equal(error.transportCode, "revit_bridge_http_error");
        assert.equal(error.status, 408);
        assert.equal(error.bridgeCode, bridgeError.code);
        assert.equal(error.retryable, false);
        assert.equal(error.outcome_unknown, true);
        assert.equal(error.phase, bridgeError.phase);
        assert.equal(error.host_health, bridgeError.host_health);
        assert.equal(error.opens_circuit, bridgeError.opens_circuit);
        assert.equal(error.correlation_id, bridgeError.correlation_id);
        assert.equal(error.deadline_class, bridgeError.deadline_class);
        assert.equal(error.deadline_ms, bridgeError.deadline_ms);
        assert.deepEqual(error.bridgeDetails, bridgeError);
        return true;
      },
    );
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit keeps legacy unstructured HTTP errors compatible", async () => {
  const server = http.createServer((_request, response) => {
    response.statusCode = 503;
    response.end("bridge unavailable");
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/ping"),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.code, "revit_bridge_http_error");
        assert.equal(error.transportCode, "revit_bridge_http_error");
        assert.equal(error.status, 503);
        assert.equal(error.retryable, true);
        assert.equal(error.outcome_unknown, false);
        assert.equal(error.bridgeDetails, undefined);
        assert.match(error.message, /bridge unavailable/);
        return true;
      },
    );
  } finally {
    restore();
    await close(server);
  }
});

for (const status of [500, 502, 503]) {
  test(`callRevit settles an unstructured mutation HTTP ${status} as outcome unknown`, async () => {
    const server = http.createServer((_request, response) => {
      response.statusCode = status;
      response.end("legacy bridge failure");
    });
    const port = await listen(server);
    const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
    try {
      await assert.rejects(
        callRevit("/revit/create-view", "POST", { action: "create" }),
        (error: unknown) => {
          assert.ok(error instanceof RevitBridgeCallError);
          assert.equal(error.status, status);
          assert.equal(error.retryable, false);
          assert.equal(error.outcome_unknown, true);
          assert.match(error.message, /legacy bridge failure/);
          return true;
        },
      );
    } finally {
      restore();
      await close(server);
    }
  });
}

test("callRevit does not replay an unstructured mutation rejection", async () => {
  let requests = 0;
  const server = http.createServer((_request, response) => {
    requests += 1;
    response.statusCode = 403;
    response.end("write requires approval; X-Operator-Write-Grant missing");
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/create-view", "POST", { action: "create" }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.status, 403);
        assert.equal(error.retryable, false);
        assert.equal(error.outcome_unknown, true);
        return true;
      },
    );
    assert.equal(requests, 1);
  } finally {
    restore();
    await close(server);
  }
});

test("known pre-dispatch busy requests retry identical bytes; edits require native no-effect settlement", async () => {
  const requests: string[] = [];
  let busy: Record<string, unknown> = { ok: false, code: "revit_external_event_busy", phase: "revit_external_event",
    request_dispatched: false, outcome_unknown: false, retryable: true };
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(body);
    response.setHeader("content-type", "application/json");
    response.statusCode = requests.length === 1 ? 409 : 200;
    response.end(JSON.stringify(requests.length === 1 ? busy : { ok: true, text: "saved wording" }));
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    assert.deepEqual(await callRevit("/revit/find-text-notes", "POST", { elementIds: [1478627], max: 1 }), { ok: true, text: "saved wording" });
    assert.equal(requests.length, 2);
    assert.equal(requests[0], requests[1]);
    requests.length = 0;
    await assert.rejects(callRevit("/revit/create-view", "POST", { action: "create" }));
    assert.equal(requests.length, 1, "an edit without native no-effect settlement is never retried");
    busy.canonical_attempt_settlement = { request_dispatched: false, effect_state: "none", effect_authority: "native_host" };
    for (const body of [
      { elementId: 1478627, newText: "saved wording", dryRun: true, apply: false },
      { elementId: 1478627, newText: "saved wording", dryRun: false, apply: true },
    ]) {
      requests.length = 0;
      assert.deepEqual(await callRevit("/revit/replace-text-note", "POST", body), { ok: true, text: "saved wording" });
      assert.equal(requests.length, 2);
      assert.equal(requests[0], requests[1]);
    }
    for (const change of [{ request_dispatched: true }, { outcome_unknown: true }, { code: "other_conflict" }, { retryable: false },
      { canonical_attempt_settlement: { request_dispatched: true, effect_state: "none", effect_authority: "native_host" } },
      { canonical_attempt_settlement: { request_dispatched: false, effect_state: "unknown", effect_authority: "native_host" } },
      { canonical_attempt_settlement: { request_dispatched: false, effect_state: "applied", effect_authority: "native_host" } },
    ]) {
      requests.length = 0;
      const original = busy;
      busy = { ...busy, ...change };
      await assert.rejects(callRevit("/revit/find-text-notes", "POST", { elementIds: [1478627] }));
      assert.equal(requests.length, 1);
      requests.length = 0;
      await assert.rejects(callRevit("/revit/replace-text-note", "POST", { elementId: 1478627, newText: "saved wording", apply: true }));
      assert.equal(requests.length, 1);
      busy = original;
    }
  } finally { restore(); await close(server); }
});

test("callRevit honors a structured pre-dispatch rejection for a mutation", async () => {
  const bridgeError = {
    ok: false,
    code: "request_validation_failed",
    phase: "pre_dispatch",
    outcome_unknown: false,
    retryable: true,
  };
  const server = http.createServer((_request, response) => {
    response.statusCode = 422;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(bridgeError));
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/create-view", "POST", { action: "create" }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.status, 422);
        assert.equal(error.retryable, true);
        assert.equal(error.outcome_unknown, false);
        assert.equal(error.request_dispatched, false);
        assert.equal(error.phase, "pre_dispatch");
        assert.deepEqual(error.bridgeDetails, bridgeError);
        assert.deepEqual(revitBridgeFailurePayload(error), {
          schema: "revit-operator.revit-bridge-failure.v1",
          ok: false,
          code: "revit_bridge_http_error",
          transport_code: "revit_bridge_http_error",
          bridge_code: "request_validation_failed",
          phase: "pre_dispatch",
          retryable: true,
          request_dispatched: false,
          outcome_unknown: false,
          method: "POST",
          path: "/revit/create-view",
          status: 422,
          error: error.message
        });
        return true;
      },
    );
  } finally {
    restore();
    await close(server);
  }
});

test("missing family close session retains native no-effect refusal without retry or false success", async () => {
  const session = "4e462ecb6fad44da870cac8b02624191";
  let requests = 0;
  let legacy = false;
  const refusal = {ok:false,closed:false,saved:false,code:"family_session_unavailable",familyDocumentId:session,
    family_close_receipt:{schema:"revit-operator.family-session-close.v1",status:"lookup_rejected",session_id:session,
      session_lookup_succeeded:false,native_save_started:false,native_close_started:false,save_requested:false},
    canonical_attempt_settlement:{schema:"revit-operator.native-attempt-settlement.v1",requested_effect:"apply",
      method:"POST",path:"/revit/close-doc",request_dispatched:true,effect_state:"none",effect_reason:"family_session_unavailable",effect_authority:"native_receipt"}};
  const server = http.createServer((_request,response)=>{
    requests++;
    response.statusCode=legacy?500:200; response.setHeader("content-type","application/json");
    response.end(JSON.stringify(legacy?{error:"Family edit session not found (expired or closed).",request_dispatched:true,outcome_unknown:true}:refusal));
  });
  const port=await listen(server), restore=setTestEnvironment(`http://127.0.0.1:${port}`,2000);
  try {
    const result=await callRevit("/revit/close-doc","POST",{docId:session,saveChanges:false});
    assert.deepEqual(result,refusal); assert.equal(requests,1);
    assert.equal(result.ok,false); assert.equal(result.closed,false);
    legacy=true;
    await assert.rejects(callRevit("/revit/close-doc","POST",{docId:session,saveChanges:false}), (error:unknown)=>{
      assert.ok(error instanceof RevitBridgeCallError);assert.equal(error.outcome_unknown,true);return true;
    });
    assert.equal(requests,2,"neither rejected request is retried");
  } finally {restore();await close(server);}
});

function familyReadDeadlineDetails() {
  const code = "revit_action_deadline_elapsed_outcome_unknown";
  return {
    ok: false, error: "The Revit action exceeded its bounded_read local deadline of 60000 ms; the outcome is unknown.",
    code, retryable: false, phase: "revit_external_event", host_health: "unavailable", opens_circuit: true,
    request_dispatched: true, outcome_unknown: true, correlation_id: "family-read-test", deadline_class: "bounded_read", deadline_ms: 60000,
    canonical_attempt_settlement: {
      schema: "revit-operator.native-attempt-settlement.v1", assignment_id: null, attempt_id: "family-read-test",
      run_id: null, generation: null, requested_effect: "read", method: "POST", path: "/revit/inspect-family-content",
      action_signature: null, target_fingerprint: null, request_dispatched: true, effect_state: "unknown",
      effect_reason: code, effect_authority: "native_host", affected_target_identities: [], receipt_refs: [],
      evidence_refs: [], settled_at_utc: "2026-01-01T00:00:00.0000000+00:00"
    }
  };
}

test("dispatched family read timeout retains native ambiguity and gives a passive diagnostic without replay", async () => {
  const details = familyReadDeadlineDetails();
  let requests = 0;
  const server = http.createServer((_request, response) => {
    requests++;
    response.writeHead(408, {"content-type": "application/json"});
    response.end(JSON.stringify(details));
  });
  const port = await listen(server), restore = setTestEnvironment('http://127.0.0.1:' + port, 2000);
  try {
    await assert.rejects(callRevit("/revit/inspect-family-content", "POST", {elementId: 42}), (e: unknown) => {
      assert(e instanceof RevitBridgeCallError);
      const p = revitBridgeFailurePayload(e);
      assert.deepEqual(e.bridgeDetails, details);
      assert.equal(e.outcomeUnknown, false);
      assert.deepEqual({...p, error: e.message}, {
        schema: "revit-operator.revit-bridge-failure.v1", ok: false, code: "revit_bridge_http_error",
        transport_code: "revit_bridge_http_error", bridge_code: details.code, phase: details.phase,
        retryable: false, request_dispatched: true, outcome_unknown: false, method: "POST",
        path: "/revit/inspect-family-content", status: 408, correlation_id: details.correlation_id, error: e.message
      });
      assert.ok(p.error.startsWith(e.message + "\nFamily inspection timed out after dispatch."));
      assert.match(p.error, /may still be waiting for a dialog/);
      assert.match(p.error, /Do not repeat it, issue edits or dismiss warnings/);
      assert.match(p.error, /Ask the user to check Revit/);
      assert.match(p.error, /native outcome remains unknown/);
      assert.doesNotMatch(p.error, /Read-only request correction/);
      return true;
    });
    assert.equal(requests, 1);
  } finally { restore(); await close(server); }
});

test("family read timeout hint requires a matching native deadline and dispatched unknown read settlement", () => {
  const d = familyReadDeadlineDetails(), s = d.canonical_attempt_settlement;
  const base = {code: "revit_bridge_http_error" as const, method: "POST", path: s.path, status: 408,
    message: d.error, requestDispatched: true, outcomeUnknown: false, retryable: false, bridgeDetails: d};
  for (const change of [
    {method: "GET"}, {path: "/revit/get-parameters"}, {status: 500}, {status: 409},
    {code: "revit_bridge_timeout"}, {transportCode: "revit_bridge_timeout"},
    {outcomeUnknown: true}, {requestDispatched: false}, {retryable: true}, {bridgeDetails: undefined},
    ...[{ok: true}, {error: ""}, {code: "other"}, {phase: "pre_dispatch"}, {host_health: "healthy"},
      {opens_circuit: false}, {request_dispatched: false}, {dispatched: false}, {retryable: true},
      {outcome_unknown: false}, {deadline_class: "model_mutation"}, {deadline_ms: 0},
      {correlation_id: undefined}, {canonical_attempt_settlement: undefined}]
      .map(fields => ({bridgeDetails: {...d, ...fields}})),
    ...[{schema: "unknown"}, {attempt_id: "different"}, {method: "GET"}, {path: "/revit/other"},
      {requested_effect: "apply"}, {requested_effect: "preview"}, {request_dispatched: false},
      {effect_state: "none"}, {effect_state: "applied"}, {effect_reason: "other"}, {effect_authority: "schema_validator"},
      {settled_at_utc: undefined}, {affected_target_identities: ["target"]}, {receipt_refs: ["receipt"]}, {evidence_refs: undefined}]
      .map(fields => ({bridgeDetails: {...d, canonical_attempt_settlement: {...s, ...fields}}}))
  ]) {
    const e = new RevitBridgeCallError({...base, ...change} as ConstructorParameters<typeof RevitBridgeCallError>[0]);
    assert.equal(revitBridgeFailurePayload(e).error, e.message, JSON.stringify(change));
  }
});

test("family inspection refusal preserves read failure without unknown mutation or retry", async () => {
  const errorText = "The family is already open for editing. Close the existing edit session before inspecting loaded project content; this read did not close the editor or discard its edits.";
  let requests = 0;
  const server = http.createServer((_request, response) => {
    requests++; response.statusCode = 500; response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({error:errorText,request_dispatched:true,outcome_unknown:false,
      canonical_attempt_settlement:{schema:"revit-operator.native-attempt-settlement.v1",requested_effect:"read",
        method:"POST",path:"/revit/inspect-family-content",request_dispatched:true,effect_state:"none",
        effect_reason:"read_has_no_persistent_effect",effect_authority:"native_host"}}));
  });
  const port=await listen(server), restore=setTestEnvironment(`http://127.0.0.1:${port}`,2000);
  try {
    await assert.rejects(callRevit("/revit/inspect-family-content","POST",{elementId:1709388}), (error:unknown)=>{
      assert.ok(error instanceof RevitBridgeCallError); assert.equal(error.outcome_unknown,false);
      assert.equal(error.status,500); assert.match(error.message,/already open for editing/); return true;
    });
    assert.equal(requests,1,"inspection refusal is retained, not silently retried");
  } finally {restore();await close(server);}
});

test("family connector observations reach the model unchanged without hiding unavailable native facts", async () => {
  const available=(value:unknown)=>({available:true,value,reason:null,error:null});
  const payload:any={ok:true,observational:true,mutated:false,source:{elementId:42,uniqueId:'symbol-42',runtimeType:'FamilySymbol',familyId:9,typeId:42},
    currentTypeName:'Standard',closedWithoutSaving:true,otherElements:[{elementId:123,uniqueId:'connector-123',runtimeType:'ConnectorElement',name:'Global',category:'Connector Element',
      connector:{coordinateSpace:'family_document_current_type',lengthUnit:'feet',shape:available('Round'),domain:available('DomainHvac'),origin:available([0,0,0]),
        radius:{available:false,value:null,reason:'getter_failed',error:'native radius unavailable'}}}],inventory:{scannedElementCount:1,returnedElementCount:1,truncated:false,maxElements:500}};
  let requests=0;
  const server=http.createServer((_request,response)=>{requests++;response.statusCode=200;response.setHeader('content-type','application/json');response.end(JSON.stringify(payload));});
  const port=await listen(server),restore=setTestEnvironment(`http://127.0.0.1:${port}`,2000);
  try {
    const loaded=await callRevit('/revit/inspect-family-content','POST',{elementId:42,includeOtherElements:true});
    assert.deepEqual(loaded,payload);
    assert.equal(loaded.otherElements[0].connector.radius.available,false);
    payload.source={scope:'external_file',filePath:'artifacts/vendor.rfa',sha256:'a'.repeat(64)};
    const external=await callRevit('/revit/inspect-family-content','POST',{filePath:'artifacts/vendor.rfa',includeOtherElements:true});
    assert.deepEqual(external,payload);
    assert.equal(external.source.scope,'external_file');
    assert.equal(external.currentTypeName,'Standard');
    assert.equal(requests,2,'One observation request per source; no retry or mutation fallback');
  } finally {restore();await close(server);}
});

test("callRevit settles a truncated mutation error body as outcome unknown", async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(503, {
      "content-type": "application/json",
      "content-length": "200",
    });
    response.write('{"ok":false,"code":');
    setImmediate(() => response.socket?.destroy());
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/create-view", "POST", { action: "create" }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.code, "revit_bridge_http_error");
        assert.equal(error.status, 503);
        assert.equal(error.retryable, false);
        assert.equal(error.outcome_unknown, true);
        assert.match(error.message, /response body was unavailable or incomplete/);
        return true;
      },
    );
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit keeps a known read-only POST safely retryable", async () => {
  const server = http.createServer((_request, response) => {
    response.statusCode = 503;
    response.end("bridge unavailable");
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/sheets", "POST", { action: "list" }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.retryable, true);
        assert.equal(error.outcome_unknown, false);
        return true;
      },
    );
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit treats native API policy GET as read and POST as mutating", async () => {
  let requests = 0;
  const server = http.createServer((_request, response) => {
    requests += 1;
    response.statusCode = 503;
    response.end("bridge unavailable");
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/native-api-policy", "GET"),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.retryable, true);
        assert.equal(error.outcome_unknown, false);
        return true;
      },
    );
    await assert.rejects(
      callRevit("/revit/native-api-policy", "POST", { policy: "certified" }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.retryable, false);
        assert.equal(error.outcome_unknown, true);
        return true;
      },
    );
    assert.equal(requests, 2);
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit classifies conditional POST bodies and never retries an unknown rollback preview", async () => {
  const server = http.createServer((_request, response) => {
    response.statusCode = 503;
    response.end("bridge unavailable");
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/fire-damper-audit", "POST", { command: "audit" }),
      (error: unknown) => error instanceof ToolExposurePolicyError && error.code === "PRODUCT_TOOL_NOT_SUPPORTED",
    );
    await assert.rejects(
      callRevit("/revit/move-elements", "POST", { dryRun: true }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.retryable, false);
        assert.equal(error.outcome_unknown, true);
        return true;
      },
    );
    await assert.rejects(
      callRevit("/revit/fire-damper-audit", "POST", { command: "fix", dryRun: true }),
      (error: unknown) => error instanceof ToolExposurePolicyError && error.code === "PRODUCT_TOOL_NOT_SUPPORTED",
    );
    await assert.rejects(
      callRevit("/revit/list-element-types", "POST", JSON.stringify({ action: "list" })),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.retryable, true);
        assert.equal(error.outcome_unknown, false);
        return true;
      },
    );
    await assert.rejects(
      callRevit("/revit/list-element-types", "POST", { action: "rename_types", dryRun: true }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.retryable, false);
        assert.equal(error.outcome_unknown, true);
        return true;
      },
    );
    await assert.rejects(
      callRevit("/revit/list-element-types", "POST", { action: "rename_types", dryRun: false }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.retryable, false);
        assert.equal(error.outcome_unknown, true);
        return true;
      },
    );
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit treats a pre-connect refusal for a mutation as proven safe to retry", async () => {
  const server = http.createServer();
  const port = await listen(server);
  await close(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/create-view", "POST", { action: "create" }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.code, "revit_bridge_unavailable");
        assert.equal(error.retryable, true);
        assert.equal(error.outcome_unknown, false);
        assert.match(error.message, /Revit may be closed or the bridge may not be listening/);
        return true;
      },
    );
  } finally {
    restore();
  }
});

test("callRevit marks a mutation socket reset after the server reads its body as outcome unknown", async () => {
  let receivedBody = "";
  const server = http.createServer((request) => {
    request.setEncoding("utf8");
    request.on("data", chunk => { receivedBody += chunk; });
    request.on("end", () => request.socket.destroy());
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/create-view", "POST", { action: "create" }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.code, "revit_bridge_unavailable");
        assert.equal(error.retryable, false);
        assert.equal(error.outcome_unknown, true);
        assert.match(error.message, /after dispatch could not be ruled out/);
        assert.match(error.message, /reconcile its outcome in Revit/);
        return true;
      },
    );
    assert.equal(receivedBody, JSON.stringify({ action: "create" }));
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit keeps a read-only socket reset retryable", async () => {
  const server = http.createServer(request => {
    request.on("end", () => request.socket.destroy());
    request.resume();
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/ping"),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.code, "revit_bridge_unavailable");
        assert.equal(error.retryable, true);
        assert.equal(error.outcome_unknown, false);
        return true;
      },
    );
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit marks invalid 2xx JSON for a mutation as outcome unknown", async () => {
  const server = http.createServer((_request, response) => {
    response.statusCode = 200;
    response.setHeader("content-type", "application/json");
    response.end("not-json");
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/create-view", "POST", { action: "create" }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.code, "revit_bridge_invalid_response");
        assert.equal(error.retryable, false);
        assert.equal(error.outcome_unknown, true);
        assert.match(error.message, /invalid or incomplete JSON response/);
        assert.match(error.message, /may already have completed/);
        return true;
      },
    );
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit marks truncated 2xx JSON for a mutation as outcome unknown", async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, {
      "content-type": "application/json",
      "content-length": "100",
    });
    response.write('{"ok":');
    setImmediate(() => response.socket?.destroy());
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/create-view", "POST", { action: "create" }),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.code, "revit_bridge_invalid_response");
        assert.equal(error.retryable, false);
        assert.equal(error.outcome_unknown, true);
        return true;
      },
    );
  } finally {
    restore();
    await close(server);
  }
});

test("callRevit keeps invalid 2xx JSON for a read-only call retryable", async () => {
  const server = http.createServer((_request, response) => {
    response.statusCode = 200;
    response.setHeader("content-type", "application/json");
    response.end("not-json");
  });
  const port = await listen(server);
  const restore = setTestEnvironment(`http://127.0.0.1:${port}`, 2_000);
  try {
    await assert.rejects(
      callRevit("/revit/ping"),
      (error: unknown) => {
        assert.ok(error instanceof RevitBridgeCallError);
        assert.equal(error.code, "revit_bridge_invalid_response");
        assert.equal(error.retryable, true);
        assert.equal(error.outcome_unknown, false);
        return true;
      },
    );
  } finally {
    restore();
    await close(server);
  }
});
