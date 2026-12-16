import fs from "node:fs";
import path from "node:path";
import { completionOutboxKeyV2, hydrateCompletionDeliveryV2, readCompletionOutboxV2 } from "@revitoperator/assignment-kernel-v2-contracts/completion-outbox";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { operatorBackendAuthRequestMeta, type OperatorBackendAuthV1 } from "../operator_backend_auth.js";
import { OperatorBackendAuthLeaseRegistry, type OperatorBackendAuthLease } from "./operator_backend_auth_lease.js";
import { AssignmentKernelTurnLeaseRegistryV2, type AssignmentKernelTurnLeaseV2 } from "./assignment_kernel_v2_lease.js";
import type { AssignmentKernelTurnBindingV2 } from "../assignments/assignment_kernel_v2_factory.js";
import type { AssignmentKernelOperationLeaseV2 } from "../assignments/assignment_kernel_v2_execution.js";
import { McpInputValidator } from "./mcp_input_validation.js";
import { POWER_SURVEY_TOOL, surveyTools } from "../equipment/power_survey.js";
import { ANALYZE_POWER_TOOL } from "../equipment/analyze_power.js";
import { DESIGN_SURVEY_TOOL } from "../design/survey.js";
import { DESIGN_STUDY_TOOL } from "../design/study.js";
import { studyIesAttachments } from "../assignments/lighting_upload.js";
import { analyzeDesignInput } from "../assignments/design_read_input.js";
import { analyzePowerInput } from "../assignments/power_read_input.js";
import { assignmentKernelV2ForBinding } from "../assignments/assignment_kernel_v2_factory.js";
import { READ_ATTACHMENT_TOOL, readRegisteredPdfAttachment } from "../attachments/read_attachment.js";
import {addDraftingReferenceTracking} from '../attachments/drafting_reference_tracking.js';
import {getAssignmentKernelSnapshotV2} from '../assignments/assignment_kernel_v2_store.js';
import { READ_OUTPUT_PDF_TOOL, readOutputPdf } from "../attachments/read_output_pdf.js";
import { describeCodeModeImageTool } from "./code_mode_images.js";
import { assignmentKernelV2Enabled } from "../domain/assignment-kernel/feature_flag.js";
import { assertMcpInventoryHandshake } from './mcp_inventory_handshake.js';

export const ASSIGNMENT_KERNEL_V2_META_KEY = "revit-operator/assignment-kernel-v2" as const;
export const ASSIGNMENT_KERNEL_V2_BINDING_META_KEY = "revit-operator/assignment-kernel-binding-v2" as const;

function stringEnvironment(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

function toolTimeoutMs(env: NodeJS.ProcessEnv): number {
  const parsed = Number.parseInt(env.OPERATOR_MCP_TOOL_TIMEOUT_MS ?? "", 10);
  if (!Number.isFinite(parsed)) return 240_000;
  return Math.max(1_000, Math.min(30 * 60_000, parsed));
}

export function resolveOperatorMcpServerSpec(backendCwd: string): { serverJs: string; cwd: string } {
  const candidates = [
    path.resolve(backendCwd, "..", "mcp-server", "dist", "server.js"),
    path.resolve(backendCwd, "..", "apps", "mcp-server", "dist", "server.js")
  ];
  const serverJs = candidates.find(candidate => fs.existsSync(candidate));
  if (!serverJs) throw new Error(`Could not locate the Revit Operator MCP server. Checked: ${candidates.join(", ")}`);
  return { serverJs, cwd: path.dirname(path.dirname(serverJs)) };
}

export const EAGER_OPERATOR_MCP_TOOLS = new Set([
  "operator_run_dynamic_revit_program",
  // Native result projections name this bounded, scope-checked expansion edge.
  // It must remain callable even when deferred capability search is unavailable.
  "operator_retrieve_evidence",
  "operator_request_clarification",
  "operator_request_assignment_input",
  "operator_evaluate_assignment_criteria",
  "operator_manage_work_plan",
  "revit_get_context",
  // Keep recovery and ordinary sheet navigation one call away. C# cannot
  // open a document, and these small host contracts avoid discovery round trips.
  "revit_open_model",
  "revit_close_doc",
  "revit_list_views",
  "revit_list_sheets",
  "revit_activate_view",
  "revit_create_sheet",
  "revit_create_drafting_view",
  "revit_place_view",
  "revit_export_pdf",
  "revit_capture_sheet_region",
  "revit_write_grant_status",
  "revit_search_tools",
  "revit_tool_doc",
  "revit_call_tool"
]);

export class CodexMcpToolRuntime {
  private client: Client | null = null;
  private transport: StdioClientTransport | null = null;
  private starting: Promise<void> | null = null;
  private stderrTail = "";
  private dynamicNamespace: unknown | null = null;
  private readonly inputValidator = new McpInputValidator();
  private readonly backendAuthLeases = new OperatorBackendAuthLeaseRegistry();
  private readonly assignmentKernelV2Leases = new AssignmentKernelTurnLeaseRegistryV2();
  private readonly assignmentKernelV2TurnStops = new Map<string, {
    handler?: (reason: string) => void;
    pending_reason?: string;
    wait_for_tool_completion?: boolean;
    dispatched?: boolean;
  }>();

  constructor(private readonly opts: {
    backendCwd: string;
    workspaceRoot: string;
    codexHome: string;
    spawnEnv: NodeJS.ProcessEnv;
  }) {}

  private async ensureStarted(): Promise<void> {
    if (this.client) return;
    if (this.starting) return await this.starting;
    this.starting = this.start();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  private async start(): Promise<void> {
    const spec = resolveOperatorMcpServerSpec(this.opts.backendCwd);
    const env = stringEnvironment({
      ...this.opts.spawnEnv,
      OPERATOR_WORKSPACE_ROOT: this.opts.workspaceRoot,
      OPERATOR_ASSIGNMENT_COMPLETION_OUTBOX_KEY: completionOutboxKeyV2(this.opts.workspaceRoot),
      CODEX_HOME: this.opts.codexHome
    });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [spec.serverJs],
      cwd: spec.cwd,
      env,
      stderr: "pipe"
    });
    transport.stderr?.on("data", chunk => {
      this.stderrTail = `${this.stderrTail}${chunk.toString()}`.slice(-16_384);
    });
    const client = new Client({ name: "revit-operator-backend-mcp-adapter", version: "1.0.0" }, { capabilities: {} });
    try {
      await client.connect(transport);
      const timeout = toolTimeoutMs(this.opts.spawnEnv);
      assertMcpInventoryHandshake(await client.callTool({ name: 'operator_runtime_probe', arguments: {} }, undefined,
        { timeout, maxTotalTimeout: timeout }));
      this.transport = transport;
      this.client = client;
    } catch (error) {
      try { await transport.close(); } catch {}
      if (error instanceof Error && error.message.startsWith('operator_mcp_inventory_mismatch:')) throw error;
      const detail = this.stderrTail.trim();
      throw new Error(`Could not start the Revit Operator MCP runtime.${detail ? ` stderr: ${detail}` : ""}`, { cause: error });
    }
  }

  beginBackendAuthLease(sessionId: string, auth: OperatorBackendAuthV1): OperatorBackendAuthLease {
    return this.backendAuthLeases.begin(sessionId, auth);
  }

  bindBackendAuthLeaseTurn(lease: OperatorBackendAuthLease, turnId: string): void {
    this.backendAuthLeases.bindTurn(lease, turnId);
  }

  endBackendAuthLease(lease: OperatorBackendAuthLease | null): void {
    this.backendAuthLeases.end(lease);
  }

  beginAssignmentKernelV2Lease(binding: AssignmentKernelTurnBindingV2): AssignmentKernelTurnLeaseV2 {
    return this.assignmentKernelV2Leases.begin(binding);
  }

  bindAssignmentKernelV2LeaseTurn(lease: AssignmentKernelTurnLeaseV2, turnId: string): void {
    this.assignmentKernelV2Leases.bindTurn(lease, turnId);
  }

  endAssignmentKernelV2Lease(lease: AssignmentKernelTurnLeaseV2 | null): void {
    this.assignmentKernelV2Leases.end(lease);
  }

  assignmentKernelV2Binding(turnId: unknown, sessionId: unknown): AssignmentKernelTurnBindingV2 | null {
    return this.assignmentKernelV2Leases.resolve(turnId, sessionId);
  }

  hasAssignmentKernelV2Lease(): boolean { return this.assignmentKernelV2Leases.hasActiveLease(); }

  bindAssignmentKernelV2TurnStop(turnId: string, handler: (reason: string) => void): void {
    const id = String(turnId || "").trim();
    if (!id) throw new Error("assignment_kernel_v2_turn_stop_identity_missing");
    const current = this.assignmentKernelV2TurnStops.get(id) ?? {};
    const next = { ...current, handler };
    if (next.pending_reason && next.wait_for_tool_completion !== true && next.dispatched !== true) {
      next.dispatched = true;
      this.assignmentKernelV2TurnStops.set(id, next);
      handler(next.pending_reason);
      return;
    }
    this.assignmentKernelV2TurnStops.set(id, next);
  }

  requestAssignmentKernelV2TurnStop(turnId: unknown, reason: string): void {
    const id = typeof turnId === "string" ? turnId.trim() : "";
    if (!id) return;
    const normalized = String(reason || "assignment_progress_controller_stop").slice(0, 240);
    const current = this.assignmentKernelV2TurnStops.get(id) ?? {};
    const next = {
      ...current,
      pending_reason: current.pending_reason ?? normalized,
      wait_for_tool_completion: false
    };
    if (next.handler && next.dispatched !== true) {
      next.dispatched = true;
      this.assignmentKernelV2TurnStops.set(id, next);
      next.handler(next.pending_reason);
      return;
    }
    this.assignmentKernelV2TurnStops.set(id, next);
  }

  queueAssignmentKernelV2TurnStop(turnId: unknown, reason: string): void {
    const id = typeof turnId === "string" ? turnId.trim() : "";
    if (!id) return;
    const normalized = String(reason || "assignment_progress_controller_stop").slice(0, 240);
    const current = this.assignmentKernelV2TurnStops.get(id) ?? {};
    this.assignmentKernelV2TurnStops.set(id, {
      ...current,
      pending_reason: current.pending_reason ?? normalized,
      wait_for_tool_completion: true
    });
  }

  flushAssignmentKernelV2TurnStop(turnId: unknown): void {
    const id = typeof turnId === "string" ? turnId.trim() : "";
    if (!id) return;
    const current = this.assignmentKernelV2TurnStops.get(id);
    if (!current?.pending_reason || current.dispatched === true) return;
    const pendingReason = current.pending_reason;
    const next = { ...current, wait_for_tool_completion: false };
    if (next.handler) {
      next.dispatched = true;
      this.assignmentKernelV2TurnStops.set(id, next);
      next.handler(pendingReason);
      return;
    }
    this.assignmentKernelV2TurnStops.set(id, next);
  }

  clearAssignmentKernelV2TurnStop(turnId: unknown): void {
    const id = typeof turnId === "string" ? turnId.trim() : "";
    if (id) this.assignmentKernelV2TurnStops.delete(id);
  }

  recoverCompletion(lease: AssignmentKernelOperationLeaseV2): unknown | null {
    return readCompletionOutboxV2(this.opts.workspaceRoot, completionOutboxKeyV2(this.opts.workspaceRoot), lease);
  }

  async callTool(tool: string, args: unknown, binding?: {
    turnId?: unknown;
    sessionId?: unknown;
    assignmentKernelV2?: AssignmentKernelOperationLeaseV2;
    assignmentKernelV2Binding?: AssignmentKernelTurnBindingV2;
    onMcpAccepted?: () => void;
  }): Promise<any> {
    if (String(tool)===DESIGN_SURVEY_TOOL.name) throw Error("Design surveys require the host native executor.");
    if (String(tool)===POWER_SURVEY_TOOL.name) throw Error("Power surveys require the host native executor.");
    if (String(tool)===DESIGN_STUDY_TOOL.name) throw Error("Design studies only run on the assignment host.");
    if (String(tool)===ANALYZE_POWER_TOOL.name) throw Error("Power analysis only runs on the assignment host.");
    await this.ensureStarted();
    const client = this.client;
    if (!client) throw new Error("Revit Operator MCP runtime is not connected.");
    const timeout = toolTimeoutMs(this.opts.spawnEnv);
    try {
      const auth = this.backendAuthLeases.resolve(binding?.turnId, binding?.sessionId);
      const authMeta = operatorBackendAuthRequestMeta(auth);
      const meta = {
        ...authMeta,
        ...(binding?.assignmentKernelV2 ? { [ASSIGNMENT_KERNEL_V2_META_KEY]: structuredClone(binding.assignmentKernelV2) } : {}),
        ...(binding?.assignmentKernelV2Binding ? {
          [ASSIGNMENT_KERNEL_V2_BINDING_META_KEY]: structuredClone(binding.assignmentKernelV2Binding)
        } : {})
      };
      binding?.onMcpAccepted?.();
      const result = await client.callTool(
        {
          name: tool,
          arguments: args && typeof args === "object" ? args as Record<string, unknown> : {},
          _meta: meta
        },
        undefined,
        { timeout, maxTotalTimeout: timeout }
      );
      return hydrateCompletionDeliveryV2(this.opts.workspaceRoot, completionOutboxKeyV2(this.opts.workspaceRoot), binding?.assignmentKernelV2, result);
    } catch (error) {
      throw new Error(
        `[operator_mcp_tool_error] ${tool} failed and was not automatically replayed because its outcome may be unknown: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      );
    }
  }

  async validateToolArguments(tool: string, args: unknown): Promise<void> {
    const namespace = await this.getDynamicToolNamespace();
    this.inputValidator.validate(tool, args, namespace.tools);
  }

  analyzeDesignForTurn(args:unknown, binding:{turnId:unknown; sessionId:string}) {
    this.backendAuthLeases.resolve(binding.turnId,binding.sessionId);
    const current=()=>{
      const task=this.assignmentKernelV2Binding(binding.turnId,binding.sessionId);
      return task?.session_id===binding.sessionId ? assignmentKernelV2ForBinding(task) : null;
    };
    const result=args && typeof args==="object" && Object.hasOwn(args,"iesAttachmentIds")
      ? studyIesAttachments(args,current())
      : analyzeDesignInput(args,()=>current()?.snapshot??null);
    return {content:[{type:"text",text:JSON.stringify(result)}]};
  }

  analyzePowerForTurn(args:unknown, binding:{turnId:unknown; sessionId:string}) {
    this.backendAuthLeases.resolve(binding.turnId,binding.sessionId);
    const result=analyzePowerInput(args,()=>{
      const task=this.assignmentKernelV2Binding(binding.turnId,binding.sessionId);
      return task?.session_id===binding.sessionId ? assignmentKernelV2ForBinding(task)?.snapshot??null : null;
    });
    return {content:[{type:"text",text:JSON.stringify(result)}]};
  }

  async readAttachmentForTurn(args: unknown, binding: { turnId: unknown; sessionId: string }): Promise<unknown> {
    // Host-owned file reads have no MCP/native dependency, but retain the same
    // authenticated turn/session lifetime as every other backend capability.
    this.backendAuthLeases.resolve(binding.turnId, binding.sessionId);
    const result = await readRegisteredPdfAttachment(binding.sessionId, args);
    this.backendAuthLeases.resolve(binding.turnId, binding.sessionId);
    const task=this.assignmentKernelV2Binding(binding.turnId,binding.sessionId);
    return addDraftingReferenceTracking(result,task?getAssignmentKernelSnapshotV2(task.assignment_id):null);
  }

  async readOutputPdfForTurn(args: unknown, binding: { turnId: unknown; sessionId: string }): Promise<unknown> {
    this.backendAuthLeases.resolve(binding.turnId, binding.sessionId);
    const result = await readOutputPdf(args);
    this.backendAuthLeases.resolve(binding.turnId, binding.sessionId);
    return result;
  }

  async getDynamicToolNamespace(): Promise<any> {
    if (this.dynamicNamespace) return this.dynamicNamespace;
    await this.ensureStarted();
    const client = this.client;
    if (!client) throw new Error("Revit Operator MCP runtime is not connected.");
    const timeout = toolTimeoutMs(this.opts.spawnEnv);
    const listed = await client.listTools(undefined, { timeout, maxTotalTimeout: timeout });
    const survey=surveyTools(listed.tools);
    this.dynamicNamespace = {
      type: "namespace",
      name: "revit_operator",
      description: "Use native Revit C# for custom reads and useful edit batches. Basic document, navigation, sheet/view creation and PDF export tools remain directly available. For saving, printing and other supported native operations, use revit_tool_doc and revit_call_tool with the exact route, including POST /revit/save-as, /revit/print or /revit/create-view. Supported native API and MCP tools remain available; retrieve other exact contracts on demand. Inspect actual results and correct remaining discrepancies. No separate execution strategy declaration or task-specific planning program is required. Existing authorization, settlement, review and task-completion rules still apply.",
      tools: [READ_ATTACHMENT_TOOL, READ_OUTPUT_PDF_TOOL, ANALYZE_POWER_TOOL, DESIGN_STUDY_TOOL, ...survey,
        ...(survey.length?[DESIGN_SURVEY_TOOL]:[]), ...listed.tools.filter(tool =>
        tool.name !== DESIGN_SURVEY_TOOL.name && tool.name !== POWER_SURVEY_TOOL.name && tool.name !== ANALYZE_POWER_TOOL.name && tool.name !== DESIGN_STUDY_TOOL.name && tool.name !== READ_ATTACHMENT_TOOL.name && tool.name !== READ_OUTPUT_PDF_TOOL.name
        && !(assignmentKernelV2Enabled(this.opts.spawnEnv)
          && ["operator_submit_read_completion", "operator_submit_noop_completion"].includes(tool.name))).map(tool => ({
        type: "function",
        name: tool.name,
        description: describeCodeModeImageTool(tool.name, tool.description ?? "Revit Operator tool"),
        inputSchema: tool.inputSchema,
        deferLoading: !EAGER_OPERATOR_MCP_TOOLS.has(tool.name)
      }))]
    };
    return this.dynamicNamespace;
  }

  stop(): void {
    const client = this.client;
    const transport = this.transport;
    this.client = null;
    this.transport = null;
    this.dynamicNamespace = null;
    this.inputValidator.clear();
    this.backendAuthLeases.clear();
    this.assignmentKernelV2Leases.clear();
    this.assignmentKernelV2TurnStops.clear();
    void (async () => {
      try { await client?.close(); } catch {}
      try { await transport?.close(); } catch {}
    })();
  }
}

export type { OperatorBackendAuthLease } from "./operator_backend_auth_lease.js";
export type { AssignmentKernelTurnLeaseV2 } from "./assignment_kernel_v2_lease.js";
