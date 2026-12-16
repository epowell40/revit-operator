import { CodexJsonRpcError, type CodexAppServer } from "../codex/app_server.js";
import type { ChatRequest } from "../contracts.js";
import type { CodexMcpToolRuntime } from "../codex/mcp_tool_runtime.js";
import { getCodexProfilePaths } from "../codex/profile_environment.js";
import type { DynamicToolSpec } from "../codex/generated/app_server_0_157_0/v2/DynamicToolSpec.js";
import { appendEvent, assertCodexThreadMapping, getCodexThreadId, getCodexThreadCapabilities, bindCodexThreadCapabilities } from "../memory/sqlite_store.js";
import { taskCatalog, type AssignmentStudyTools } from "./codex_assignment_studies.js";
import { codexToolCatalogHash, codexCapabilityHandoff } from "./codex_tool_catalog.js";
import type { AgentModelSettings } from "../speed_config.js";
import { isMissingCodexThreadError } from "./codex_tool_observation.js";
import { codexTelemetryThreadKey } from "./codex_turn_model_telemetry.js";
import type { CodexThreadStartProfile } from "./codex_turn_profile.js";
import { assertConfiguredBenchmarkInstructions } from "../codex/instruction_binding.js";
import { codexResearchConfig } from "../codex/research_config.js";

/** Never infer a rejected turn from a transport failure or a partial message match. */
export function isExactMissingThreadRejection(error: unknown, threadId: string): boolean {
  return !!threadId && error instanceof CodexJsonRpcError && error.code === -32602
    && error.data == null && error.message === `thread not found: ${threadId}`;
}

export async function getOrCreateThreadId(
  req: ChatRequest,
  client: CodexAppServer,
  workspaceRoot: string,
  mcpRuntimesByWorkspace: ReadonlyMap<string, Pick<CodexMcpToolRuntime, "getDynamicToolNamespace">>,
  agent: AgentModelSettings,
  profile: CodexThreadStartProfile,
  monitoringOnly = false,
  rejectedStartFor?: string,
  assignmentStudies?: AssignmentStudyTools
): Promise<string> {
  const profilePaths = getCodexProfilePaths(workspaceRoot, profile);
  return getOrCreateCodexThread({
    sessionId: req.session_id,
    monitoringOnly,
    rejectedStartFor,
    client,
    profile,
    cwd: profilePaths.cwd,
    settings: agent,
    getDynamicTools: async () => {
      if (profile.dynamicToolMode !== "revit_runtime") return [];
      const runtime = mcpRuntimesByWorkspace.get(workspaceRoot);
      if (!runtime) throw new Error("Revit Operator MCP runtime is not configured for this workspace.");
      return [taskCatalog(await runtime.getDynamicToolNamespace(), assignmentStudies)];
    }
  });
}

export async function getOrCreateCodexThread(args: {
  sessionId: string;
  client: CodexAppServer;
  profile: CodexThreadStartProfile;
  cwd: string;
  settings: AgentModelSettings;
  getDynamicTools: () => Promise<DynamicToolSpec[]>;
  monitoringOnly?: boolean;
  rejectedStartFor?: string;
}): Promise<string> {
  const { client, profile, settings } = args;
  if (!args.monitoringOnly) assertConfiguredBenchmarkInstructions(profile);
  const threadKey = codexTelemetryThreadKey(profile);
  const existing = getCodexThreadId(threadKey);
  const recheck = args.rejectedStartFor !== undefined;
  if (recheck && (!existing || args.monitoringOnly || args.rejectedStartFor !== existing))
    throw new Error("Cannot confirm the rejected turn against the current conversation thread.");
  if (args.monitoringOnly && !existing) throw new Error("There is no existing provider thread to monitor.");
  const tools = args.monitoringOnly ? null : await args.getDynamicTools();
  assertCodexThreadMapping(threadKey, existing);
  const toolHash = tools ? codexToolCatalogHash(tools) : null;
  const catalogChanged = Boolean(existing && toolHash && getCodexThreadCapabilities(existing)?.tool_sha256 !== toolHash);
  let previousThreadId: string | null = null;
  let handoffReason: "tool_catalog_changed" | "raw_events_unavailable" | "provider_thread_missing" = "tool_catalog_changed";
  if (existing) {
    if (!recheck && !catalogChanged && client.hasLoadedThread(existing) && (args.monitoringOnly || client.hasRawEventThread(existing))) {
      if (args.monitoringOnly) return existing;
      if (client.getThreadInstructionBinding(existing)) {
        client.assertThreadInstructions(existing, profile);
        return existing;
      }
      // Monitoring can load an active thread without establishing instruction
      // identity. Retry only metadata resume; never replay its previous turn.
    }
    try {
      const resumed = await client.resumeThread({
        threadId: existing,
        cwd: args.cwd,
        sandbox: profile.sandbox,
        approvalPolicy: profile.approvalPolicy,
        model: settings.model,
        config: { model_reasoning_effort: settings.reasoning_effort, ...codexResearchConfig(profile.certified) },
        baseInstructions: profile.baseInstructions,
        developerInstructions: profile.developerInstructions,
        excludeTurns: true
      });
      const resumedThreadId = resumed.thread.id;
      if (resumedThreadId !== existing) throw new Error("Provider returned a different conversation during resume.");
      assertCodexThreadMapping(threadKey, existing);
      const rawEventsUnavailable = !args.monitoringOnly && !client.hasRawEventThread(resumedThreadId);
      if (!args.monitoringOnly && (recheck || catalogChanged || rawEventsUnavailable) && resumed.thread.status?.type !== "idle") {
        throw new Error("The provider capabilities require an update while its prior thread is active. Finish or recover that turn before updating capabilities.");
      }
      if (!args.monitoringOnly) client.assertThreadInstructions(resumedThreadId, profile);
      if (recheck) throw new Error("The rejected thread still exists. Reconcile its status before continuing.");
      if (catalogChanged || rawEventsUnavailable) {
        previousThreadId = resumedThreadId;
        handoffReason = catalogChanged ? "tool_catalog_changed" : "raw_events_unavailable";
      } else {
        // Same thread. A late resume must never overwrite a newer durable mapping.
        try {
          appendEvent(args.sessionId, "assistant", "codex.thread.resume", profile.certified
            ? { thread_id: resumedThreadId, certified: true, host_instruction_binding: client.getThreadInstructionBinding(resumedThreadId) ?? null }
            : { thread_id: resumedThreadId, host_instruction_binding: client.getThreadInstructionBinding(resumedThreadId) ?? null });
        } catch {
          // The durable thread mapping remains authoritative.
        }
        return resumedThreadId;
      }
    } catch (error) {
      if (recheck ? !isExactMissingThreadRejection(error, existing) : !isMissingCodexThreadError(error)) throw error;
      if (args.monitoringOnly) throw error;
      // Keep the predecessor until the replacement and its durable handoff
      // are bound atomically. A failed start must not erase recovery context.
      previousThreadId = existing;
      handoffReason = "provider_thread_missing";
      try {
        appendEvent(args.sessionId, "assistant", "codex.thread.replace_missing", { thread_id: existing });
      } catch {
        // A replacement can still be created if event persistence is unavailable.
      }
    }
  }

  assertCodexThreadMapping(threadKey, existing);
  const response = await client.startThread({
    cwd: args.cwd,
    sandbox: profile.sandbox,
    approvalPolicy: profile.approvalPolicy,
    model: settings.model,
    config: { model_reasoning_effort: settings.reasoning_effort, ...codexResearchConfig(profile.certified) },
    baseInstructions: profile.baseInstructions,
    developerInstructions: profile.developerInstructions,
    dynamicTools: tools ?? await args.getDynamicTools(),
    experimentalRawEvents: true
  });
  const threadId = response.thread.id;
  if (recheck && (!threadId?.trim() || threadId === existing || response.thread.status?.type !== "idle"))
    throw new Error("Replacement thread identity or idle status was not confirmed.");
  bindCodexThreadCapabilities(threadKey, threadId, toolHash ?? codexToolCatalogHash([]), previousThreadId,
    previousThreadId ? codexCapabilityHandoff(args.sessionId, previousThreadId, handoffReason) : "");
  if (previousThreadId) appendEvent(args.sessionId, "assistant", "codex.thread.capabilities_updated", {
    previous_thread_id: previousThreadId, thread_id: threadId, tool_sha256: toolHash, reason: handoffReason,
    conversation_preserved: true, assignment_restarted: false
  });
  try {
    appendEvent(args.sessionId, "assistant", "codex.thread.start", profile.certified
      ? { thread_id: threadId, certified: true, host_instruction_binding: client.getThreadInstructionBinding(threadId) ?? null }
      : { thread_id: threadId, host_instruction_binding: client.getThreadInstructionBinding(threadId) ?? null });
  } catch {
    // The returned thread remains usable if event persistence is unavailable.
  }
  return threadId;
}
