import test from "node:test";
import assert from "node:assert/strict";
import { nativeDiscoveryDirectory } from "@revitoperator/assignment-kernel-v2-contracts/native-instance";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createCipheriv, createDecipheriv, createHmac, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  callNativeTransport,
  NATIVE_TRANSPORT_ALGORITHM,
  NATIVE_TRANSPORT_CONTENT_TYPE,
  NATIVE_TRANSPORT_PATH,
  NATIVE_TRANSPORT_VERSION,
  NativeTransportProtocolError,
  isExactDevelopmentLaboratory,
  openNativeTransportResponse,
  protectNativeTransportRequest,
  readNativeTransportReceipt
} from "./nativeTransport.js";
import { issueLaboratoryEvidenceDispatch } from "./laboratoryEvidenceDispatch.js";

const TOKEN = "0123456789abcdef0123456789abcdef";
const EPOCH = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const REQUEST_ID = "fedcba9876543210fedcba9876543210";
const REQUEST_TIME = 1785345600123;
const RESPONSE_TIME = 1785345600456;
const REQUEST_ENVELOPE = "{\"v\":\"revit-operator.native-transport.v1\",\"alg\":\"A256CBC-HS512\",\"epoch\":\"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8\",\"dir\":\"request\",\"iv\":\"QEFCQ0RFRkdISUpLTE1OTw\",\"ciphertext\":\"-W4DbKOCrKPoTdu_C_RlTcOB46_wzvZLmTwyt-G9MtdwXRHa_K5YmNUYaSyQE40-TbRQhBilL1OWTfaT9Bnoei9oYhkPOUH4WHVBnDK8gw-MJq0Ugb-XlzUOvoBXTVnplMUawAdKNb39SPpOr1TTBi4SuzUoryj4OQKiK-LywJDwlBRYe5zyLRA02sXXPJixzdoqsm91yK19boib1EHXePWdCcYmRKbTbDNAg5E0NlqsGiHdWTMgg9ZkSKHBxkTNfitSDttCWQyzM4xqWCv6ryxU51iIJ65_31zhMEeuZtXHJ5c3WsqkEN7jSAw4MM8N_4xfPcStHgMSaiBtDWFQi_2uHVgUhsv2zc6Efsou06GPkeMOAnillQUMJ9xLqXCgaAt3HROqMFOF1X1_Owy49PhS1hGWmElOqcYo_wUTXpyh3t-mmOaVghkw6GZ7vZD-bAk1OggasGYWyq3I4rFtSg\",\"tag\":\"8RGpK29AhveBYF5zxYcHWQqVRo2TsAqdvaICDxtS-sM\"}";
const RESPONSE_ENVELOPE = "{\"v\":\"revit-operator.native-transport.v1\",\"alg\":\"A256CBC-HS512\",\"epoch\":\"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8\",\"dir\":\"response\",\"iv\":\"YGFiY2RlZmdoaWprbG1ubw\",\"ciphertext\":\"pEM9pnNnjmvYWJnT02ktf4OIzoNFGl_uT1bILY8oUY6eqnDGE4zu78JxJ3-jJIJdTKiP-azhpHsvVhIOFMBOLh9Qsr-cBK6dXMFQBYWXYTH62yp_oGZnq4O9Ec8m-2o2mP0z--f5YkB3xpHLtmp77La0DJn9PgizHml0jYZ1m9yBpbSZjSUCdvxMfcg6zIYZI0KCXAsmZ69jbh3S1N1zKdqscXy0WG3rTHWB3pUoyZWgkDeKF34DyBMaeoB76zG2hVA68O9tLXt4y2OkchJfwn3aiZ1FbsMhalbdG8XY9TUw_807F-xLxhOjL8cKG2SG\",\"tag\":\"drUlfD17QYEhMihSyLNVUvhUuBZEbcKIIMIehfYM5zg\"}";

function sequence(start: number, length: number): Buffer {
  return Buffer.from(Array.from({ length }, (_, index) => start + index));
}

function testKeys(token: string, epoch: string, direction: "request" | "response") {
  const prk = createHmac("sha512", Buffer.from(epoch, "base64url")).update(token, "utf8").digest();
  const info = Buffer.from(`${NATIVE_TRANSPORT_VERSION}\0${direction}\0${NATIVE_TRANSPORT_ALGORITHM}`, "utf8");
  const okm = createHmac("sha512", prk).update(Buffer.concat([info, Buffer.from([1])])).digest();
  return { mac: okm.subarray(0, 32), enc: okm.subarray(32, 64) };
}

function testTag(key: Buffer, epoch: string, direction: "request" | "response", iv: Buffer, ciphertext: Buffer): Buffer {
  const aad = Buffer.from(`${NATIVE_TRANSPORT_VERSION}\n${NATIVE_TRANSPORT_ALGORITHM}\n${epoch}\n${direction}\nPOST\n${NATIVE_TRANSPORT_PATH}`, "utf8");
  const bits = Buffer.alloc(8);
  bits.writeBigUInt64BE(BigInt(aad.length) * 8n);
  return createHmac("sha512", key).update(Buffer.concat([aad, iv, ciphertext, bits])).digest().subarray(0, 32);
}

function testProtectedResponse(requestEnvelopeJson: string, statusCode: number, bodyJson: string) {
  const envelope = JSON.parse(requestEnvelopeJson);
  const requestIv = Buffer.from(envelope.iv, "base64url");
  const requestCiphertext = Buffer.from(envelope.ciphertext, "base64url");
  const requestKeys = testKeys(TOKEN, envelope.epoch, "request");
  const requestTag = Buffer.from(envelope.tag, "base64url");
  assert.equal(timingSafeEqual(requestTag, testTag(requestKeys.mac, envelope.epoch, "request", requestIv, requestCiphertext)), true);
  const decipher = createDecipheriv("aes-256-cbc", requestKeys.enc, requestIv);
  const innerRequest = JSON.parse(Buffer.concat([decipher.update(requestCiphertext), decipher.final()]).toString("utf8"));
  const innerResponse = Buffer.from(JSON.stringify({
    request_id: innerRequest.request_id,
    request_nonce: innerRequest.request_nonce,
    issued_at_unix_ms: Date.now(),
    status_code: statusCode,
    body_json: bodyJson
  }), "utf8");
  const responseIv = randomBytes(16);
  const responseKeys = testKeys(TOKEN, envelope.epoch, "response");
  const cipher = createCipheriv("aes-256-cbc", responseKeys.enc, responseIv);
  const responseCiphertext = Buffer.concat([cipher.update(innerResponse), cipher.final()]);
  return {
    innerRequest,
    envelopeJson: JSON.stringify({
      v: NATIVE_TRANSPORT_VERSION,
      alg: NATIVE_TRANSPORT_ALGORITHM,
      epoch: envelope.epoch,
      dir: "response",
      iv: responseIv.toString("base64url"),
      ciphertext: responseCiphertext.toString("base64url"),
      tag: testTag(responseKeys.mac, envelope.epoch, "response", responseIv, responseCiphertext).toString("base64url")
    })
  };
}

function vectorRequest() {
  return protectNativeTransportRequest({
    operatorToken: TOKEN,
    serverEpoch: EPOCH,
    method: "POST",
    path: "/revit/set-parameter",
    bodyJson: "{\"elementId\":42,\"value\":\"AHU-1\"}",
    writeGrant: "grant-v1-test",
    issuedAtUnixMs: REQUEST_TIME,
    requestId: REQUEST_ID,
    requestNonce: sequence(0x20, 32),
    iv: sequence(0x40, 16)
  });
}

test("explicit instance discovery ignores default and rejects missing or mismatched authority", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-selection-"));
  try {
    const env = { LOCALAPPDATA: root, OPERATOR_WORKSPACE_ROOT: path.join(root, "workspace"),
      OPERATOR_NATIVE_INSTANCE_ID: "11111111-2222-3333-4444-555555555555" };
    writeReceipt(root, "http://127.0.0.1:5000");
    assert.throws(() => readNativeTransportReceipt(env));
    const directory = nativeDiscoveryDirectory(env); fs.mkdirSync(directory, { recursive: true });
    const selected = { version: NATIVE_TRANSPORT_VERSION, algorithm: NATIVE_TRANSPORT_ALGORITHM,
      transport_path: NATIVE_TRANSPORT_PATH, url: "http://127.0.0.1:5011", server_epoch: EPOCH };
    fs.writeFileSync(path.join(directory, "bridge_transport.v1.json"), JSON.stringify(selected));
    const authorityFile = path.join(directory, "bridge_authority.v1.json");
    const authority = { schema: "revit-operator.native-instance-authority.v1", instance_id: env.OPERATOR_NATIVE_INSTANCE_ID,
      workspace_root: path.resolve(env.OPERATOR_WORKSPACE_ROOT).toLowerCase(), url: selected.url, server_epoch: EPOCH };
    fs.writeFileSync(authorityFile, JSON.stringify(authority));
    assert.equal(readNativeTransportReceipt(env).url, selected.url);
    fs.writeFileSync(authorityFile, JSON.stringify({ ...authority, workspace_root: "wrong-root" }));
    assert.throws(() => readNativeTransportReceipt(env), /authority/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

function writeReceipt(root: string, url: string, overrides: Record<string, unknown> = {}): void {
  const directory = path.join(root, "RevitOperator");
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "bridge_transport.v1.json"), JSON.stringify({
    version: NATIVE_TRANSPORT_VERSION,
    algorithm: NATIVE_TRANSPORT_ALGORITHM,
    transport_path: NATIVE_TRANSPORT_PATH,
    url,
    server_epoch: EPOCH,
    ...overrides
  }), "utf8");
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

test("Node request and response exactly match the executable C# ROSB/1 vector", () => {
  const request = vectorRequest();
  assert.equal(request.envelopeJson, REQUEST_ENVELOPE);
  assert.doesNotMatch(request.envelopeJson, /set-parameter|AHU-1|grant-v1-test|fedcba/);

  const response = openNativeTransportResponse({
    operatorToken: TOKEN,
    request,
    envelopeBytes: Buffer.from(RESPONSE_ENVELOPE, "utf8"),
    nowUnixMs: RESPONSE_TIME
  });
  assert.deepEqual(response, {
    statusCode: 403,
    bodyJson: "{\"ok\":false,\"error\":\"approval required\"}",
    requestId: REQUEST_ID
  });
});

test("only exact raw development plus laboratory identifies the laboratory runtime", () => {
  assert.equal(isExactDevelopmentLaboratory({ REVIT_OPERATOR_MODE: "development", OPERATOR_TOOL_EXPOSURE_PROFILE: "laboratory" }), true);
  for (const env of [
    { REVIT_OPERATOR_MODE: "Development", OPERATOR_TOOL_EXPOSURE_PROFILE: "laboratory" },
    { REVIT_OPERATOR_MODE: "development ", OPERATOR_TOOL_EXPOSURE_PROFILE: "laboratory" },
    { REVIT_OPERATOR_MODE: "development", OPERATOR_TOOL_EXPOSURE_PROFILE: "LABORATORY" },
    { REVIT_OPERATOR_MODE: "local", OPERATOR_TOOL_EXPOSURE_PROFILE: "laboratory" }
  ]) assert.equal(isExactDevelopmentLaboratory(env), false);
});

test("protected request carries only a locally issued one-use laboratory evidence dispatch", () => {
  const env = { REVIT_OPERATOR_MODE: "development", OPERATOR_TOOL_EXPOSURE_PROFILE: "laboratory", OPERATOR_CERTIFICATION_PROTECTED_LABORATORY: "1" };
  const capability = issueLaboratoryEvidenceDispatch({
    evidenceRunId: "a".repeat(32), evidenceStep: "observation", workflow: "epic-0437-l3-observation", transportKind: "direct"
  }, env);
  const request = protectNativeTransportRequest({
    operatorToken: TOKEN, serverEpoch: EPOCH, method: "POST", path: "/revit/export-visible-elements",
    bodyJson: "{}", channel: "typed_mcp", alias: "revit_observe_model", laboratoryEvidenceDispatch: capability,
    laboratoryPolicyBinding: { policyHash: `sha256:${"1".repeat(64)}`, policyRecordHash: `sha256:${"2".repeat(64)}`, evidenceRecordHash: `sha256:${"3".repeat(64)}`, effectHash: `sha256:${"4".repeat(64)}` },
    env
  });
  const inner = testProtectedResponse(request.envelopeJson, 200, "{}").innerRequest;
  assert.deepEqual(inner.laboratory_evidence, {
    schema: "revit-operator.laboratory-evidence-dispatch.v2",
    candidate_source_hash: "sha256:daec4b624b7a0ca07d67fe78bd4f56bf5e5277e7254dfcddf0acc31c344604cc",
    policy_hash: `sha256:${"1".repeat(64)}`, policy_record_hash: `sha256:${"2".repeat(64)}`,
    evidence_record_hash: `sha256:${"3".repeat(64)}`, effect_hash: `sha256:${"4".repeat(64)}`,
    evidence_run_id: "a".repeat(32), evidence_step: "observation", transport_kind: "direct",
    job_id: null, correlation_id: null, workflow: "epic-0437-l3-observation",
    channel: "typed_mcp", alias: "revit_observe_model", production_certified: false
  });
  assert.equal(inner.certification_envelope, undefined);
  assert.throws(() => protectNativeTransportRequest({
    operatorToken: TOKEN, serverEpoch: EPOCH, method: "POST", path: "/revit/export-visible-elements",
    bodyJson: "{}", channel: "typed_mcp", alias: "revit_observe_model", laboratoryEvidenceDispatch: capability, env
  }), /consumed/);
  assert.throws(() => protectNativeTransportRequest({
    operatorToken: TOKEN, serverEpoch: EPOCH, method: "POST", path: "/revit/export-visible-elements",
    bodyJson: "{}", channel: "typed_mcp", alias: "revit_observe_model",
    laboratoryEvidenceDispatch: { evidenceRunId: "a".repeat(32), evidenceStep: "observation", workflow: "epic-0437-l3-observation", transportKind: "direct" } as never,
    laboratoryPolicyBinding: { policyHash: `sha256:${"1".repeat(64)}`, policyRecordHash: `sha256:${"2".repeat(64)}`, evidenceRecordHash: `sha256:${"3".repeat(64)}`, effectHash: `sha256:${"4".repeat(64)}` },
    env
  }), /not issued/);
});

test("request protection mirrors the native request fence for strict JSON, normalization, depth, and size", () => {
  const protectBody = (bodyJson: string) => protectNativeTransportRequest({
    operatorToken: TOKEN,
    serverEpoch: EPOCH,
    method: "POST",
    path: "/revit/ping",
    bodyJson
  });
  assert.throws(() => protectBody("{\"nested\":{\"a\":1,\"a\":2}}"), NativeTransportProtocolError);
  assert.throws(() => protectBody("{\"value\":\"e\\u0301\"}"), NativeTransportProtocolError);
  const domainLineEndings = JSON.stringify({
    expectedOldText: "Chase for Electrical Conduit\r",
    newText: "ISSUE\nVERIFY"
  });
  const protectedDomainLineEndings = protectBody(domainLineEndings);
  const openedDomainLineEndings = testProtectedResponse(
    protectedDomainLineEndings.envelopeJson,
    200,
    "{}"
  ).innerRequest;
  assert.equal(openedDomainLineEndings.body_json, domainLineEndings);
  assert.deepEqual(JSON.parse(openedDomainLineEndings.body_json), {
    expectedOldText: "Chase for Electrical Conduit\r",
    newText: "ISSUE\nVERIFY"
  });
  assert.throws(() => protectBody("{\r\n\"value\":\"line\"\n}"), NativeTransportProtocolError);
  assert.throws(() => protectBody(`${"[".repeat(64)}0${"]".repeat(64)}`), NativeTransportProtocolError);
  assert.throws(() => protectBody(JSON.stringify("x".repeat(2 * 1024 * 1024))), NativeTransportProtocolError);
  const exact = { operatorToken: TOKEN, serverEpoch: EPOCH, method: "GET", path: "/revit/context" } as const;
  assert.throws(() => protectNativeTransportRequest({ ...exact, channel: "typed_mcp", alias: "revit_call_tool" }), NativeTransportProtocolError);
  assert.throws(() => protectNativeTransportRequest({ ...exact, channel: "generic_call", alias: "revit_get_context" }), NativeTransportProtocolError);
  assert.throws(() => protectNativeTransportRequest({ ...exact, channel: "search", alias: "revit_call_tool" }), NativeTransportProtocolError);
});

test("response authentication rejects tamper, reflection, binding mismatch, stale data, plaintext, and oversize", () => {
  const request = vectorRequest();
  const tampered = JSON.parse(RESPONSE_ENVELOPE);
  tampered.tag = `${tampered.tag[0] === "A" ? "B" : "A"}${tampered.tag.slice(1)}`;
  const rejectsResponse = (envelope: Uint8Array, boundRequest = request, nowUnixMs = RESPONSE_TIME) => assert.throws(
    () => openNativeTransportResponse({ operatorToken: TOKEN, request: boundRequest, envelopeBytes: envelope, nowUnixMs }),
    (error: unknown) => error instanceof NativeTransportProtocolError && error.phase === "response"
  );

  rejectsResponse(Buffer.from(JSON.stringify(tampered), "utf8"));
  rejectsResponse(Buffer.from(REQUEST_ENVELOPE, "utf8"));
  rejectsResponse(Buffer.from(RESPONSE_ENVELOPE, "utf8"), { ...request, requestId: "a".repeat(32) });
  rejectsResponse(Buffer.from(RESPONSE_ENVELOPE, "utf8"), { ...request, requestNonce: Buffer.alloc(32, 9).toString("base64url") });
  rejectsResponse(Buffer.from(RESPONSE_ENVELOPE, "utf8"), { ...request, serverEpoch: Buffer.alloc(32, 10).toString("base64url") });
  rejectsResponse(Buffer.from(RESPONSE_ENVELOPE, "utf8"), request, RESPONSE_TIME + 30_001);
  rejectsResponse(Buffer.from("{\"ok\":true}", "utf8"));
  rejectsResponse(Buffer.alloc(48 * 1024 * 1024 + 1));
});

test("receipt discovery requires the exact schema, algorithm, path, canonical epoch, and loopback origin", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-transport-receipt-"));
  const env = { LOCALAPPDATA: root } as NodeJS.ProcessEnv;
  writeReceipt(root, "http://127.0.0.1:5000");
  assert.equal(readNativeTransportReceipt(env).url, "http://127.0.0.1:5000");

  for (const overrides of [
    { extra: true },
    { version: "v0" },
    { algorithm: "none" },
    { transport_path: "/revit/ping" },
    { url: "http://example.com:5000" },
    { url: "http://127.0.0.1:5000/path" },
    { server_epoch: `${EPOCH}=` }
  ]) {
    writeReceipt(root, "http://127.0.0.1:5000", overrides);
    assert.throws(() => readNativeTransportReceipt(env), NativeTransportProtocolError);
  }
});

test("protected call uses only the fixed outer route and content type with no raw credentials", async () => {
  let observed: { url?: string; method?: string; headers?: http.IncomingHttpHeaders; body?: string } = {};
  let openedRequest: Record<string, unknown> | undefined;
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", chunk => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      const protectedRequestBody = Buffer.concat(chunks).toString("utf8");
      observed = {
        url: request.url,
        method: request.method,
        headers: request.headers,
        body: protectedRequestBody
      };
      const protectedResponse = testProtectedResponse(protectedRequestBody, 403, "{\"ok\":false,\"error\":\"approval required\"}");
      openedRequest = protectedResponse.innerRequest;
      response.statusCode = 200;
      response.setHeader("content-type", NATIVE_TRANSPORT_CONTENT_TYPE);
      response.end(protectedResponse.envelopeJson);
    });
  });
  const port = await listen(server);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-transport-call-"));
  writeReceipt(root, `http://127.0.0.1:${port}`);
  try {
    const result = await callNativeTransport({
      operatorToken: TOKEN,
      method: "POST",
      path: "/revit/set-parameter",
      bodyJson: "{\"elementId\":42,\"value\":\"AHU-1\"}",
      writeGrant: "grant-v1-test",
      env: { LOCALAPPDATA: root }
    });
    assert.equal(result.statusCode, 403);
    assert.equal(observed.url, NATIVE_TRANSPORT_PATH);
    assert.equal(observed.method, "POST");
    assert.equal(observed.headers?.["content-type"], NATIVE_TRANSPORT_CONTENT_TYPE);
    assert.equal(observed.headers?.["x-operator-token"], undefined);
    assert.equal(observed.headers?.["x-operator-correlation-id"], undefined);
    assert.equal(observed.headers?.["x-operator-write-grant"], undefined);
    assert.doesNotMatch(observed.body ?? "", /set-parameter|AHU-1|grant-v1-test/);
    assert.equal(openedRequest?.method, "POST");
    assert.equal(openedRequest?.path, "/revit/set-parameter");
    assert.equal(openedRequest?.body_json, "{\"elementId\":42,\"value\":\"AHU-1\"}");
    assert.equal(openedRequest?.write_grant, "grant-v1-test");
  } finally {
    await close(server);
  }
});

test("protected call rejects a plaintext or hostile outer response before interpreting it", async () => {
  const server = http.createServer((_request, response) => {
    response.statusCode = 200;
    response.setHeader("content-type", "application/json");
    response.end("{\"ok\":true,\"token\":\"attacker\"}");
  });
  const port = await listen(server);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-transport-hostile-"));
  writeReceipt(root, `http://127.0.0.1:${port}`);
  try {
    await assert.rejects(
      callNativeTransport({ operatorToken: TOKEN, method: "GET", path: "/revit/ping", env: { LOCALAPPDATA: root } }),
      (error: unknown) => error instanceof NativeTransportProtocolError && error.phase === "response"
    );
  } finally {
    await close(server);
  }
});


test("protected dispatch awaits durable exact identity and retention failure sends no request", async () => {
  let requests = 0, persisted = false, retained: any;
  const body = '{ "value": "é\\ntext", "elementId": 42 }';
  const server = http.createServer((request, response) => {
    requests++;
    const chunks: Buffer[] = [];
    request.on("data", chunk => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      const opened = testProtectedResponse(Buffer.concat(chunks).toString("utf8"), 200, '{"ok":true}');
      const sha = (value: string) => `sha256:${createHash("sha256").update(value, "utf8").digest("hex")}`;
      if (retained) {
      assert.equal(retained.request_id, opened.innerRequest.request_id);
      assert.equal(retained.request_nonce_sha256, sha(String(opened.innerRequest.request_nonce)));
      assert.equal(retained.source_body_sha256, sha(body));
      assert.equal(retained.server_epoch, EPOCH);
      assert.equal(retained.path, "/revit/set-parameter");
      assert.equal(retained.method, "POST");
      }
      response.setHeader("content-type", NATIVE_TRANSPORT_CONTENT_TYPE);
      response.end(opened.envelopeJson);
    });
  });
  const port = await listen(server), root = fs.mkdtempSync(path.join(os.tmpdir(), "native-dispatch-map-"));
  writeReceipt(root, `http://127.0.0.1:${port}`);
  try {
    await callNativeTransport({ operatorToken: TOKEN, method: "POST", path: "/revit/set-parameter", bodyJson: body,
      env: { LOCALAPPDATA: root }, beforeDispatch: async identity => {
        await Promise.resolve(); retained = identity; persisted = true;
      } });
    assert.equal(persisted, true);
    assert.equal(requests, 1);
    await assert.rejects(callNativeTransport({ operatorToken: TOKEN, method: "POST", path: "/revit/set-parameter", bodyJson: body,
      env: { LOCALAPPDATA: root }, beforeDispatch: () => { throw new Error("disk full"); } }),
      (error: any) => error instanceof NativeTransportProtocolError && error.phase === "pre_dispatch");
    assert.equal(requests, 1);
  } finally { await close(server); fs.rmSync(root, { recursive: true, force: true }); }
});
