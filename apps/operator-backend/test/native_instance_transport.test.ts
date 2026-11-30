import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { once } from "node:events";
import { nativeDiscoveryDirectory } from "@revitoperator/assignment-kernel-v2-contracts/native-instance";
import { sendNativeBridgeRequest, __testOnlyOpenNativeRequest, __testOnlyProtectNativeResponse } from "../src/brains/native_revit_transport.js";

test("backend selected instance binds its own workspace and never uses the held default", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "backend-instance-"));
  const token = "isolated-test-token-0123456789abcdef", epoch = Buffer.alloc(32, 4).toString("base64url");
  let calls = 0;
  const host = http.createServer(async (req, res) => {
    calls++; const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const opened = __testOnlyOpenNativeRequest(token, epoch, Buffer.concat(chunks).toString("utf8"));
    res.writeHead(200, { "content-type": "application/vnd.revit-operator.native-transport+json" });
    res.end(__testOnlyProtectNativeResponse(token, opened.protectedRequest, 200, '{"ok":true,"selected":true}', Date.now(), Buffer.alloc(16, 8)));
  });
  host.listen(0, "127.0.0.1"); await once(host, "listening");
  try {
    const address = host.address() as import("node:net").AddressInfo;
    const url = `http://127.0.0.1:${address.port}`;
    const env = { LOCALAPPDATA: root, REVIT_OPERATOR_MODE: "local", OPERATOR_WORKSPACE_ROOT: path.join(root, "workspace"),
      OPERATOR_NATIVE_INSTANCE_ID: "11111111-2222-3333-4444-555555555555" };
    const directory = nativeDiscoveryDirectory(env); fs.mkdirSync(directory, { recursive: true });
    const receipt = { version: "revit-operator.native-transport.v1", algorithm: "A256CBC-HS512",
      transport_path: "/revit/operator-transport/v1", url, server_epoch: epoch };
    fs.writeFileSync(path.join(root, "RevitOperator", "bridge_transport.v1.json"), JSON.stringify({ ...receipt, url: "http://127.0.0.1:1" }));
    const selectedPath = path.join(directory, "bridge_transport.v1.json"); fs.writeFileSync(selectedPath, JSON.stringify(receipt));
    fs.writeFileSync(path.join(directory, "bridge_authority.v1.json"), JSON.stringify({ schema: "revit-operator.native-instance-authority.v1",
      instance_id: env.OPERATOR_NATIVE_INSTANCE_ID, workspace_root: path.resolve(env.OPERATOR_WORKSPACE_ROOT).toLowerCase(), url, server_epoch: epoch }));
    const result = await sendNativeBridgeRequest("GET", "/revit/context", undefined, { token, env });
    assert.equal(result.statusCode, 200); assert.equal(JSON.parse(result.bodyText).selected, true);
    await assert.rejects(sendNativeBridgeRequest("GET", "/revit/context", undefined, { token, env: { ...env, OPERATOR_WORKSPACE_ROOT: path.join(root, "other") } }), /authority/);
    fs.unlinkSync(selectedPath);
    await assert.rejects(sendNativeBridgeRequest("GET", "/revit/context", undefined, { token, env }));
    assert.equal(calls, 1);
  } finally { await new Promise<void>(resolve => host.close(() => resolve())); fs.rmSync(root, { recursive: true, force: true }); }
});
