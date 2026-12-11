import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { acquireCodexIsolation } from './isolation_lifecycle.js';

function ensureDir(p: string): void {
  try {
    fs.mkdirSync(p, { recursive: true });
  } catch {
    // ignore
  }
}

function resolveAppsRoot(candidate: string): string | null {
  const direct = path.resolve(candidate);
  if (fs.existsSync(path.join(direct, "operator-backend")) && fs.existsSync(path.join(direct, "mcp-server"))) return direct;
  const nested = path.join(direct, "apps");
  if (fs.existsSync(path.join(nested, "operator-backend")) && fs.existsSync(path.join(nested, "mcp-server"))) return nested;
  return null;
}

function findRepoRoot(startDir: string): string {
  let cur = path.resolve(startDir);
  for (let i = 0; i < 8; i++) {
    const appsRoot = resolveAppsRoot(cur);
    if (appsRoot) return appsRoot;
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  // Fallback: assume we started in operator-backend.
  return path.resolve(startDir, "..");
}

function normalizePathForTomlArg(p: string): string {
  const normalized = path.normalize(p);
  if (process.platform === "win32") return normalized.replace(/\//g, "\\");
  return normalized.replace(/\\/g, "/");
}

function renderMcpServerBlock(opts: { repoRoot: string; workspaceRoot: string; codexHome: string }): string {
  const serverJs = normalizePathForTomlArg(path.join(opts.repoRoot, "mcp-server", "dist", "server.js"));
  const serverCwd = normalizePathForTomlArg(path.dirname(path.dirname(serverJs)));
  const workspaceRoot = normalizePathForTomlArg(opts.workspaceRoot);
  const codexHome = normalizePathForTomlArg(opts.codexHome);
  const requestedTransport = (process.env.OPERATOR_REVIT_TRANSPORT || "direct").trim().toLowerCase();
  const transport = requestedTransport === "courier" ? "courier" : "direct";
  const envInline = `env = { OPERATOR_WORKSPACE_ROOT = ${JSON.stringify(workspaceRoot)}, CODEX_HOME = ${JSON.stringify(codexHome)}, OPERATOR_REVIT_TRANSPORT = ${JSON.stringify(transport)} }`;
  return [
    "# BEGIN RevitOperator (managed)",
    "# The embedded app-server receives Operator tools through thread/start.dynamicTools.",
    "# Keep this definition disabled so Codex does not add a second approval layer around the same MCP runtime.",
    "[mcp_servers.revit_operator]",
    "enabled = false",
    "command = \"node\"",
    `args = [${JSON.stringify(serverJs)}]`,
    `cwd = ${JSON.stringify(serverCwd)}`,
    envInline,
    "startup_timeout_sec = 20",
    // Codex defaults tool_timeout_sec=60. Revit exports + family reloads can exceed that.
    "tool_timeout_sec = 240",
    "# Inherit environment (OPERATOR_TOKEN is read from the Workspace token file as well).",
    "# END RevitOperator (managed)",
    ""
  ].join("\n");
}

function upsertManagedBlock(existing: string, block: string): string {
  const begin = "# BEGIN RevitOperator (managed)";
  const end = "# END RevitOperator (managed)";
  const b = existing.indexOf(begin);
  const e = existing.indexOf(end);
  if (b >= 0 && e > b) {
    const afterEnd = existing.indexOf("\n", e);
    const tail = afterEnd >= 0 ? existing.slice(afterEnd + 1) : "";
    return (existing.slice(0, b) + block + tail).trimEnd() + "\n";
  }
  const trimmed = existing.trimEnd();
  if (!trimmed) return block;
  return trimmed + "\n\n" + block;
}

export function ensureCodexHomeConfig(opts: { codexHome: string; repoRoot?: string }): void {
  const codexHome = path.resolve(opts.codexHome);
  ensureDir(codexHome);

  const requestedRoot = opts.repoRoot ? path.resolve(opts.repoRoot) : findRepoRoot(process.cwd());
  const repoRoot = resolveAppsRoot(requestedRoot) ?? requestedRoot;
  const workspaceRoot = path.resolve(codexHome, "..");
  const configPath = path.join(codexHome, "config.toml");

  let existing = "";
  try {
    existing = fs.readFileSync(configPath, "utf8");
  } catch {
    existing = "";
  }

  const block = renderMcpServerBlock({ repoRoot, workspaceRoot, codexHome });
  const next = upsertManagedBlock(existing, block);

  try {
    fs.writeFileSync(configPath, next, "utf8");
  } catch {
    // ignore
  }
}

// A configured service key must never replace a user's desktop account.
// Keep the same parent so managed MCP paths resolve to the real workspace.
export function workspaceCodexHome(root: string): string {
  return path.join(root, process.env.OPERATOR_CODEX_AUTH_FILE?.trim() ? ".codex-operator" : ".codex");
}

export function ensureCodexHomeAuth(opts: { codexHome: string }): void {
  // Explicit local installation credentials take precedence over an unrelated
  // desktop Codex account. A broken explicit file must never fall back silently.
  const explicit = process.env.OPERATOR_CODEX_AUTH_FILE?.trim();
  if (explicit) {
    let contents: string;
    try {
      contents = fs.readFileSync(path.resolve(explicit), "utf8").replace(/^\uFEFF/, "");
      const auth = JSON.parse(contents);
      if (typeof auth.OPENAI_API_KEY !== "string" || !auth.OPENAI_API_KEY.trim()) throw new Error();
    } catch {
      throw new Error("The configured Operator API-key file is missing or invalid. Check OpenCore.settings.txt and restart Operator.");
    }
    ensureDir(opts.codexHome);
    const dst = path.join(opts.codexHome, "auth.json");
    if (fs.existsSync(dst) && fs.readFileSync(dst, "utf8") === contents) return;
    // A Windows hidden auth file cannot be opened for truncation. Publish
    // complete credentials atomically, including during key rotation.
    const staging = path.join(opts.codexHome, ".auth-" + randomUUID());
    fs.writeFileSync(staging, contents, { mode: 0o600, flag: "wx" });
    try { fs.renameSync(staging, dst); }
    finally { fs.rmSync(staging, {force:true}); }
    return;
  }
  try {
    ensureDir(opts.codexHome);
    const dst = path.join(opts.codexHome, "auth.json");
    const defaultHome = path.join(os.homedir(), ".codex");
    const src = path.join(defaultHome, "auth.json");
    if (!fs.existsSync(src)) return;

    const srcStat = fs.statSync(src);
    const dstStat = fs.existsSync(dst) ? fs.statSync(dst) : null;
    const shouldCopy = !dstStat || srcStat.mtimeMs > dstStat.mtimeMs || srcStat.size !== dstStat.size;
    if (!shouldCopy) return;

    fs.copyFileSync(src, dst);
  } catch {
    // ignore
  }
}

export type CertifiedCodexIsolation = { codexHome: string; cwd: string; release?:()=>void|Promise<void> };

export function prepareCertifiedCodexIsolation(opts: { workspaceRoot: string; isolationRoot?: string; ephemeral?:boolean }): CertifiedCodexIsolation {
  const workspaceRoot = path.resolve(opts.workspaceRoot);
  const workspaceHash = createHash("sha256").update(workspaceRoot).digest("hex").slice(0, 24);
  const baseRoot = path.resolve(opts.isolationRoot ?? path.join(os.tmpdir(), "revit-operator-certified-codex-v1"));
  const lease=opts.ephemeral?acquireCodexIsolation(baseRoot,workspaceHash):null;
  const runtimeRoot = lease?.root??path.join(baseRoot, workspaceHash);
  const codexHome = path.join(runtimeRoot, "home");
  const cwd = path.join(runtimeRoot, "cwd");
  try {
  ensureDir(codexHome);
  ensureDir(cwd);
  ensureCodexHomeAuth({ codexHome });
  // Replace, rather than merge, configuration so no unmanaged MCP entry can
  // survive in this home. The external cwd keeps project-level config outside
  // the app-server's configuration ancestry.
  fs.writeFileSync(path.join(codexHome, "config.toml"), "# Revit Operator certified-v1: MCP servers are intentionally absent.\n", "utf8");
  return { codexHome, cwd, ...(lease?{release:lease.release}:{}) };
  } catch (error) {
    void lease?.release().catch(()=>{}); // Preserve initialization error; stale leases are reclaimed later.
    throw error;
  }
}
