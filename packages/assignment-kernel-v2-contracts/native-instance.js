import path from "node:path";
import fs from "node:fs";

// Selection is configuration, never authority. Existing receipt, OS-owner,
// authentication, epoch and document checks still apply to the selected host.
export function nativeInstanceId(env = process.env) {
  const id = env.OPERATOR_NATIVE_INSTANCE_ID;
  if (id === undefined) return null;
  if (id.length !== 36 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))
    throw new Error("OPERATOR_NATIVE_INSTANCE_ID must be an exact lowercase UUID.");
  const root = env.OPERATOR_WORKSPACE_ROOT;
  if (!root || root !== root.trim() || !path.isAbsolute(root))
    throw new Error("Selected native instance requires an explicit absolute OPERATOR_WORKSPACE_ROOT.");
  const token = env.OPERATOR_TOKEN_FILE;
  if (token !== undefined && (token !== token.trim() || !path.isAbsolute(token) ||
      path.resolve(token).toLowerCase() !== path.join(path.resolve(root), "operator_token.txt").toLowerCase()))
    throw new Error("Selected native instance token authority must match OPERATOR_WORKSPACE_ROOT.");
  return id;
}

export function nativeDiscoveryDirectory(env = process.env) {
  const local = env.LOCALAPPDATA;
  if (!local || local !== local.trim() || !path.isAbsolute(local))
    throw new Error("Native discovery requires an exact absolute LOCALAPPDATA path.");
  const id = nativeInstanceId(env);
  const root = path.join(local, "RevitOperator");
  if (id === null) return root;
  const selected = path.join(root, "instances", id);
  for (const directory of [root, path.join(root, "instances"), selected]) {
    const info = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new Error("Native instance discovery must use regular directories.");
  }
  return selected;
}

export function assertNativeInstanceAuthority(receipt, env = process.env) {
  const id = nativeInstanceId(env);
  if (id === null) return;
  const file = path.join(nativeDiscoveryDirectory(env), "bridge_authority.v1.json");
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 16384) throw new Error("Invalid native instance authority receipt file.");
  const bytes = fs.readFileSync(file);
  if (bytes.length > 16384) throw new Error("Native instance authority receipt exceeds its limit.");
  const value = JSON.parse(bytes.toString("utf8"));
  if (value.schema !== "revit-operator.native-instance-authority.v1" || value.instance_id !== id
      || value.workspace_root !== path.resolve(env.OPERATOR_WORKSPACE_ROOT).toLowerCase()
      || value.url !== receipt.url || value.server_epoch !== receipt.server_epoch)
    throw new Error("Selected native instance and workspace authority do not match.");
}

export function readNativeInstanceToken(env = process.env) {
  if (nativeInstanceId(env) === null) throw new Error("An explicit native instance is required.");
  const token = fs.readFileSync(path.join(env.OPERATOR_WORKSPACE_ROOT, "operator_token.txt"), "utf8").trim();
  if (token.length < 32 || token.length > 4096) throw new Error("Selected native instance token is unavailable or invalid.");
  return token;
}
