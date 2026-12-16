import fs from "node:fs";
import readline from "node:readline";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("codex-cli 0.157.0\n");
  process.exit(0);
}
if (args[0] !== "app-server") throw new Error(`Unexpected fixture command: ${args.join(" ")}`);

const statePath = process.env.CODEX_FIXTURE_STATE_PATH;
const tracePath = process.env.CODEX_FIXTURE_TRACE_PATH;
if (!statePath || !tracePath) throw new Error("Fixture state and trace paths are required.");

function loadState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
    return { threads: Array.isArray(parsed.threads) ? parsed.threads : [], nextTurn: parsed.nextTurn ?? 1 };
  } catch {
    return { threads: [], nextTurn: 1 };
  }
}
function saveState(state) {
  fs.writeFileSync(statePath, JSON.stringify(state));
}
function trace(direction, method, details = {}) {
  fs.appendFileSync(tracePath, `${JSON.stringify({ pid: process.pid, direction, method, ...details })}\n`);
}
function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}
function notify(method, params) {
  if (method === "turn/completed" && activeTurns.get(params.threadId) === params.turn?.id) activeTurns.delete(params.threadId);
  trace("out", method);
  send({ method, params });
}

const state = loadState();
const pendingToolTimers = new Map();
const activeTurns = new Map();
let initialized = false;
const input = readline.createInterface({ input: process.stdin });
input.on("line", line => {
  const message = JSON.parse(line);
  trace("in", message.method, { params: message.params });
  if (message.id !== undefined && !message.method) {
    trace("server-response", String(message.id), { result: message.result, error: message.error });
    return;
  }
  if (message.method === "initialized") return;
  const respond = result => send({ id: message.id, result });
  if (message.method === "initialize") {
    if (initialized) {
      send({ id: message.id, error: { code: -32600, message: "initialize called more than once" } });
      return;
    }
    initialized = true;
    respond({ userAgent: "fixture/0.157.0", codexHome: process.cwd(), platformFamily: "windows", platformOs: "windows" });
    return;
  }
  if (!initialized) throw new Error(`Method ${message.method} arrived before initialize.`);
  if (message.method === "thread/start") {
    const threadId = `thread-fixture-${state.threads.length + 1}`;
    state.threads.push(threadId);
    saveState(state);
    respond({ thread: { id: threadId, status: { type: "idle" } } });
    return;
  }
  if (message.method === "thread/resume") {
    const threadId = String(message.params?.threadId ?? "");
    if (!state.threads.includes(threadId)) {
      send({ id: message.id, error: { code: -32602, message: `thread not found: ${threadId}` } });
      return;
    }
    const resumeStatus = process.env.CODEX_FIXTURE_RESUME_STATUS_PATH
      ? fs.readFileSync(process.env.CODEX_FIXTURE_RESUME_STATUS_PATH, "utf8").trim()
      : process.env.CODEX_FIXTURE_RESUME_ACTIVE === "1" ? "active" : "idle";
    respond({ thread: { id: threadId, status: { type: resumeStatus }, turns: JSON.parse(process.env.CODEX_FIXTURE_RESUME_TURNS || "[]") } });
    return;
  }
  if (process.env.CODEX_FIXTURE_PROGRESS_TURN === "1" && message.method === "fixture/progress") {
    const { threadId, step } = message.params;
    const turnId = activeTurns.get(threadId);
    if (!turnId) throw new Error("Progress requires an active fixture turn.");
    if (step === "other") notify("item/started", { threadId, turnId: "another-turn", item: { id: "wrong", type: "agentMessage" } });
    else if (step === "matching") notify("item/started", { threadId, turnId, item: { id: "right", type: "agentMessage" } });
    else if (step === "complete") notify("turn/completed", { threadId, turn: { id: turnId, status: "completed", error: null } });
    else throw new Error("Unexpected progress step.");
    respond({}); // Same pipe, after the notification has been sent.
    return;
  }
  if (message.method === "turn/start") {
    if (process.env.CODEX_FIXTURE_REUSE_ACTIVE_TURN === "1" && activeTurns.has(message.params.threadId)) {
      respond({ turn: { id: activeTurns.get(message.params.threadId) } });
      return;
    }
    const turnId = `turn-fixture-${state.nextTurn++}`;
    activeTurns.set(message.params.threadId, turnId);
    saveState(state);
    if (process.env.CODEX_FIXTURE_COMPLETED_ADMISSION === "1") {
      const request = (id, selectedTurn) => ({ id, method: "item/tool/call", params: {
        threadId: message.params.threadId, turnId: selectedTurn, callId: id, tool: "fixture-only", arguments: {} } });
      // One stdout write deliberately prevents promise cleanup between these lines.
      process.stdout.write([
        request("admitted-before", turnId),
        { method: "turn/completed", params: { threadId: message.params.threadId,
          turn: { id: turnId, status: "failed", error: { message: "Injected usage", codexErrorInfo: "usageLimitExceeded" } } } },
        request("late-after-completion", turnId),
        { ...request("missing-thread", turnId), params: { turnId, tool: "fixture-only", arguments: {} } },
        { ...request("missing-turn", turnId), params: { threadId: message.params.threadId, tool: "fixture-only", arguments: {} } },
        request("other-turn", "unrelated-turn"),
        { id: message.id, result: { turn: { id: turnId } } }
      ].map(value => JSON.stringify(value) + "\n").join(""));
      return;
    }
    if (process.env.CODEX_FIXTURE_TURN_ERROR) {
      const failed = { threadId: message.params.threadId, turn: { id: turnId, status: "failed", error: JSON.parse(process.env.CODEX_FIXTURE_TURN_ERROR) } };
      const notifyFailure = () => {
        notify("turn/completed", failed);
        if (process.env.CODEX_FIXTURE_DUPLICATE_TURN_ERROR) {
          notify("turn/completed", { ...failed, turn: { ...failed.turn, error: JSON.parse(process.env.CODEX_FIXTURE_DUPLICATE_TURN_ERROR) } });
        }
      };
      if (process.env.CODEX_FIXTURE_COMPLETE_BEFORE_START_ACK === "1") {
        notifyFailure();
        respond({ turn: { id: turnId } });
      } else {
        respond({ turn: { id: turnId } });
        setTimeout(notifyFailure, 20);
      }
      return;
    }
    if (process.env.CODEX_FIXTURE_COMPLETE_BEFORE_START_ACK === "1") {
      notify("turn/completed", { threadId: message.params.threadId, turn: { id: turnId, status: "completed", error: null } });
      respond({ turn: { id: turnId } });
      return;
    }
    respond({ turn: { id: turnId } });
    if (process.env.CODEX_FIXTURE_PROGRESS_TURN === "1") return;
    const shouldWaitForInterrupt = JSON.stringify(message.params?.input ?? []).includes("interrupt-me");
    if (shouldWaitForInterrupt) {
      pendingToolTimers.set(turnId, setTimeout(() => {
        pendingToolTimers.delete(turnId);
        notify("item/completed", { threadId: message.params.threadId, turnId, item: { type: "dynamicToolCall", tool: "forbidden_after_interrupt" } });
      }, 120));
    } else {
      setTimeout(() => notify("turn/completed", {
        threadId: message.params.threadId,
        turn: { id: turnId, status: "completed", error: null }
      }), 20);
    }
    return;
  }
  if (message.method === "turn/interrupt") {
    const turnId = String(message.params?.turnId ?? "");
    if (activeTurns.get(message.params.threadId) === turnId) activeTurns.delete(message.params.threadId);
    const timer = pendingToolTimers.get(turnId);
    if (timer) clearTimeout(timer);
    pendingToolTimers.delete(turnId);
    if (process.env.CODEX_FIXTURE_INTERRUPT_BEFORE_ACK === "1") {
      notify("turn/completed", { threadId: message.params.threadId, turn: { id: turnId, status: "interrupted", error: null } });
      respond({});
      return;
    }
    respond({});
    setTimeout(() => notify("turn/completed", {
      threadId: message.params.threadId,
      turn: { id: turnId, status: "interrupted", error: null }
    }), 10);
    return;
  }
  if (message.method === "turn/get" || message.method === "turn/status") {
    send({ id: message.id, error: { code: -32601, message: "fixture does not implement polling" } });
    return;
  }
  send({ id: message.id, error: { code: -32601, message: `unsupported fixture method: ${message.method}` } });
});
