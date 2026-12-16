import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ensureWorkspaceLayout } from "../workspace.js";

type SqliteDb = {
  pragma: (s: string) => unknown;
  exec: (s: string) => unknown;
  prepare: (s: string) => { run: (...args: any[]) => any; get: (...args: any[]) => any; all: (...args: any[]) => any };
  close: () => void;
  transaction: <T>(fn: () => T) => () => T;
};

type DbState = {
  db: SqliteDb | null;
  initAttempted: boolean;
};

export type SessionOwner = {
  owner_user_id: string;
  owner_license_id: string;
};

const dbStates = new Map<string, DbState>();

function nowIso(): string {
  return new Date().toISOString();
}

function normalizeOwner(owner: Partial<SessionOwner> | null | undefined): SessionOwner | null {
  const owner_user_id = typeof owner?.owner_user_id === "string" ? owner.owner_user_id.trim() : "";
  const owner_license_id = typeof owner?.owner_license_id === "string" ? owner.owner_license_id.trim() : "";
  if (!owner_user_id || !owner_license_id) return null;
  return { owner_user_id, owner_license_id };
}

function dbFilePath(): string {
  const layout = ensureWorkspaceLayout();
  return path.join(layout.db, "operator.sqlite");
}

function getDbState(filePath: string): DbState {
  let state = dbStates.get(filePath);
  if (!state) {
    state = { db: null, initAttempted: false };
    dbStates.set(filePath, state);
  }
  return state;
}

function ensureSessionOwnerColumns(d: SqliteDb): void {
  try {
    const rows = d.prepare("PRAGMA table_info(sessions)").all() as Array<{ name?: unknown }>;
    const names = new Set(rows.map(r => String(r?.name ?? "").toLowerCase()).filter(Boolean));
    if (!names.has("owner_user_id")) d.exec("ALTER TABLE sessions ADD COLUMN owner_user_id TEXT");
    if (!names.has("owner_license_id")) d.exec("ALTER TABLE sessions ADD COLUMN owner_license_id TEXT");
  } catch {
    // ignore
  }
}

function openDb(): SqliteDb | null {
  const filePath = dbFilePath();
  const state = getDbState(filePath);
  if (state.db) return state.db;
  if (state.initAttempted) return null;
  state.initAttempted = true;

  try {
    const require = createRequire(import.meta.url);
    const mod: any = require("better-sqlite3");
    const Database = mod?.default ?? mod;
    // Keep the ordinary workspace path as the cache key. Windows SQLite also
    // needs room for the journal suffix, even when the main DB still opens.
    const instance: SqliteDb = new Database(path.toNamespacedPath(filePath));
    instance.pragma("journal_mode = WAL");
    instance.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        last_active_at TEXT NOT NULL,
        pinned_goal TEXT,
        metadata_json TEXT,
        owner_user_id TEXT,
        owner_license_id TEXT
      );
      CREATE TABLE IF NOT EXISTS codex_threads (
        session_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS codex_thread_capabilities (
        thread_id TEXT PRIMARY KEY,
        tool_sha256 TEXT NOT NULL,
        previous_thread_id TEXT,
        handoff_text TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        kind TEXT NOT NULL,
        payload_json TEXT
      );
      CREATE TABLE IF NOT EXISTS conversation_archive (
        session_id TEXT PRIMARY KEY,
        archived_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events(session_id, ts);
      CREATE TABLE IF NOT EXISTS steps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        session_id TEXT NOT NULL,
        root_message_id TEXT,
        message_id TEXT NOT NULL,
        step_index INTEGER,
        user_text TEXT,
        planned_actions_json TEXT,
        tool_results_json TEXT,
        verification_artifacts_json TEXT,
        stop_reason TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_steps_session_message ON steps(session_id, message_id);
      CREATE TABLE IF NOT EXISTS action_map (
        action_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS facts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        scope TEXT NOT NULL,
        key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        confidence REAL,
        expires_at TEXT,
        source TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_facts_scope_key ON facts(scope, key);
    `);
    ensureSessionOwnerColumns(instance);

    state.db = instance;
    return state.db;
  } catch {
    state.db = null;
    return null;
  }
}

function readOwnerFromRow(row: any): SessionOwner | null {
  const owner = normalizeOwner({
    owner_user_id: typeof row?.owner_user_id === "string" ? row.owner_user_id : "",
    owner_license_id: typeof row?.owner_license_id === "string" ? row.owner_license_id : ""
  });
  return owner;
}

export function ensureSessionRow(sessionId: string, owner?: Partial<SessionOwner> | null): void {
  const d = openDb();
  if (!d) return;
  const ts = nowIso();
  const normalizedOwner = normalizeOwner(owner);
  d.prepare(
    `INSERT INTO sessions(session_id, created_at, last_active_at, owner_user_id, owner_license_id)
      VALUES(?,?,?,?,?)
      ON CONFLICT(session_id) DO UPDATE SET
        last_active_at=excluded.last_active_at,
        owner_user_id=CASE WHEN sessions.owner_user_id IS NULL OR sessions.owner_user_id='' THEN excluded.owner_user_id ELSE sessions.owner_user_id END,
        owner_license_id=CASE WHEN sessions.owner_license_id IS NULL OR sessions.owner_license_id='' THEN excluded.owner_license_id ELSE sessions.owner_license_id END`
  ).run(sessionId, ts, ts, normalizedOwner?.owner_user_id ?? null, normalizedOwner?.owner_license_id ?? null);
}

export function getSessionOwner(sessionId: string): SessionOwner | null {
  const d = openDb();
  if (!d) return null;
  const row = d.prepare("SELECT owner_user_id, owner_license_id FROM sessions WHERE session_id=?").get(sessionId);
  return readOwnerFromRow(row);
}

export function setSessionOwner(sessionId: string, owner: Partial<SessionOwner> | null | undefined): void {
  const d = openDb();
  if (!d) return;
  const normalizedOwner = normalizeOwner(owner);
  if (!normalizedOwner) return;
  d.prepare("UPDATE sessions SET owner_user_id=?, owner_license_id=?, last_active_at=? WHERE session_id=?").run(
    normalizedOwner.owner_user_id,
    normalizedOwner.owner_license_id,
    nowIso(),
    sessionId
  );
}

export function ensureSessionOwnership(
  sessionId: string,
  owner: Partial<SessionOwner> | null | undefined
): { ok: true; owner?: SessionOwner } | { ok: false; owner?: SessionOwner } {
  const normalizedOwner = normalizeOwner(owner);
  if (!normalizedOwner) return { ok: true };

  ensureSessionRow(sessionId, normalizedOwner);
  const existing = getSessionOwner(sessionId);
  if (!existing) {
    setSessionOwner(sessionId, normalizedOwner);
    const afterSet = getSessionOwner(sessionId);
    if (!afterSet) return { ok: true, owner: normalizedOwner };
    return { ok: true, owner: afterSet };
  }

  if (existing.owner_user_id === normalizedOwner.owner_user_id && existing.owner_license_id === normalizedOwner.owner_license_id) {
    return { ok: true, owner: existing };
  }

  return { ok: false, owner: existing };
}

export function setPinnedGoal(sessionId: string, goal: string): void {
  const d = openDb();
  if (!d) return;
  d.prepare("UPDATE sessions SET pinned_goal=?, last_active_at=? WHERE session_id=?").run(goal, nowIso(), sessionId);
}

export function getPinnedGoal(sessionId: string): string | null {
  const d = openDb();
  if (!d) return null;
  const row = d.prepare("SELECT pinned_goal FROM sessions WHERE session_id=?").get(sessionId);
  const v = row?.pinned_goal;
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
}

export function getCodexThreadId(sessionId: string): string | null {
  const d = openDb();
  if (!d) return null;
  const row = d.prepare("SELECT thread_id FROM codex_threads WHERE session_id=?").get(sessionId);
  const v = row?.thread_id;
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export function assertCodexThreadMapping(key: string, expected: string | null): void {
  if (getCodexThreadId(key) !== expected) throw new Error("Conversation thread mapping changed. No new turn was dispatched.");
}

export function setCodexThreadId(sessionId: string, threadId: string): void {
  const d = openDb();
  if (!d) return;
  const ts = nowIso();
  d.prepare(
    "INSERT INTO codex_threads(session_id, thread_id, created_at, updated_at) VALUES(?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET thread_id=excluded.thread_id, updated_at=excluded.updated_at"
  ).run(sessionId, threadId, ts, ts);
}

export function getCodexThreadCapabilities(threadId: string): { tool_sha256: string; previous_thread_id: string | null; handoff_text: string } | null {
  const d = openDb();
  if (!d) throw new Error("Provider capability binding storage is unavailable.");
  return d.prepare("SELECT tool_sha256, previous_thread_id, handoff_text FROM codex_thread_capabilities WHERE thread_id=?").get(threadId) ?? null;
}

/** Commit the acknowledged tool catalog and conversation mapping together. */
export function bindCodexThreadCapabilities(key: string, threadId: string, toolSha256: string, previousThreadId: string | null, handoffText: string): void {
  const d = openDb();
  if (!d) throw new Error("Provider capability binding storage is unavailable.");
  const ts = nowIso();
  d.transaction(() => {
    // Selection can race a later binding while thread/start is pending.
    assertCodexThreadMapping(key, previousThreadId);
    d.prepare("INSERT INTO codex_thread_capabilities(thread_id,tool_sha256,previous_thread_id,handoff_text) VALUES(?,?,?,?)").run(threadId, toolSha256, previousThreadId, handoffText);
    d.prepare("INSERT INTO codex_threads(session_id,thread_id,created_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET thread_id=excluded.thread_id,updated_at=excluded.updated_at").run(key,threadId,ts,ts);
  })();
}

export function getPendingCodexThreadHandoff(threadId: string): string {
  const binding = getCodexThreadCapabilities(threadId);
  if (!binding?.handoff_text) return "";
  const d = openDb()!;
  const started = d.prepare("SELECT 1 FROM events WHERE kind='codex.turn.start' AND json_valid(payload_json) AND json_extract(payload_json,'$.thread_id')=? LIMIT 1").get(threadId);
  return started ? "" : binding.handoff_text;
}

/** A fresh provider thread needs bounded source pixels; an ongoing one already has them. */
export function hasCodexThreadStartedTurn(threadId: string): boolean {
  const d = openDb();
  if (!d) throw new Error("Provider thread history is unavailable.");
  return Boolean(d.prepare("SELECT 1 FROM events WHERE kind='codex.turn.start' AND json_valid(payload_json) AND json_extract(payload_json,'$.thread_id')=? LIMIT 1").get(threadId));
}

export function appendEvent(sessionId: string, role: string, kind: string, payload: unknown): boolean {
  const d = openDb();
  if (!d) return false;
  const payload_json = payload === undefined ? null : JSON.stringify(payload);
  d.prepare("INSERT INTO events(ts, session_id, role, kind, payload_json) VALUES(?,?,?,?,?)").run(
    nowIso(),
    sessionId,
    role,
    kind,
    payload_json
  );
  d.prepare("UPDATE sessions SET last_active_at=? WHERE session_id=?").run(nowIso(), sessionId);
  return true;
}

/** A command receipt is looked up by its exact conversation and identity. */
export function latestCommandEvent(sessionId: string, kind: string, commandId: string): unknown | null {
  const d = openDb();
  if (!d) throw new Error("Command history is unavailable.");
  const row = d.prepare("SELECT payload_json FROM events WHERE session_id=? AND kind=? AND json_valid(payload_json) AND json_extract(payload_json,'$.command_id')=? ORDER BY id DESC LIMIT 1").get(sessionId,kind,commandId);
  return row ? JSON.parse(row.payload_json) : null;
}

export function recentCommandEvents(sessionId: string, kind: string, limit = 64): unknown[] {
  // Looking for a retained receipt must not create/open an empty database in
  // a conversation that has never persisted one. A later append still opens
  // storage normally; no missing-history result is cached.
  if (!fs.existsSync(dbFilePath())) return [];
  const d = openDb();
  if (!d) throw new Error("Command history is unavailable.");
  return (d.prepare("SELECT payload_json FROM events WHERE session_id=? AND kind=? AND json_valid(payload_json) ORDER BY id DESC LIMIT ?").all(sessionId,kind,Math.max(1,Math.min(256,limit))) as Array<{payload_json: string}>).map(row => JSON.parse(row.payload_json));
}

/** Exact-message admission receipts must survive unrelated conversation turns. */
export function latestMessageEvent(sessionId: string, kind: string, messageId: string): unknown | null {
  if (!fs.existsSync(dbFilePath())) return null;
  const d = openDb();
  if (!d) throw new Error("Conversation classification history is unavailable.");
  const row = d.prepare("SELECT payload_json FROM events WHERE session_id=? AND kind=? AND json_valid(payload_json) AND json_extract(payload_json,'$.message_id')=? ORDER BY id DESC LIMIT 1").get(sessionId,kind,messageId);
  return row ? JSON.parse(row.payload_json) : null;
}

export function readCodexInstructionTurns(sessionId: string, startedAt = ""): { turns: unknown[]; complete: boolean } {
  const d = openDb();
  if (!d) return { turns: [], complete: false };
  const rows = d.prepare("SELECT payload_json FROM events WHERE session_id=? AND kind='codex.turn.start' AND ts>=? ORDER BY id ASC LIMIT 10001").all(sessionId, startedAt);
  let complete = rows.length <= 10000;
  const turns = rows.slice(0, 10000).flatMap((row: { payload_json: string }) => {
    try {
      const value = JSON.parse(row.payload_json);
      const binding = value.host_instruction_binding;
      const runtime = binding?.benchmark_runtime;
      return [{ session_id: value.session_id, message_id: value.message_id, thread_id: value.thread_id, turn_id: value.turn_id,
        host_instruction_binding: binding ? {
          schema: binding.schema, source: binding.source, prompt_sha256: binding.prompt_sha256,
          system_instruction_sha256: binding.system_instruction_sha256,
          ...(runtime ? { benchmark_runtime: {
            schema: runtime.schema, configured: runtime.configured, status: runtime.status,
            backend_instance_id: runtime.backend_instance_id, process_id: runtime.process_id,
            envelope_sha256: runtime.envelope_sha256, run_id: runtime.run_id,
            prompt_sha256: runtime.prompt_sha256, system_instruction_sha256: runtime.system_instruction_sha256
          } } : {})
        } : null }];
    } catch { complete = false; return []; }
  });
  return { turns, complete };
}

export type StoredMessage = { role: "user" | "assistant" | "tool"; text: string };

export type StoredNotification = {
  id: number;
  ts: string;
  type: string;
  text: string;
  payload?: unknown;
};

export function appendNotification(sessionId: string, type: string, text: string, payload?: unknown): void {
  const t = (type ?? "").trim();
  const msg = (text ?? "").trim();
  if (!t || !msg) return;
  appendEvent(sessionId, "assistant", "notification", { type: t, text: msg, payload });
}

export function getNotificationsAfter(sessionId: string, afterId: number, limit: number): StoredNotification[] {
  const d = openDb();
  if (!d) return [];
  const safeAfter = Number.isFinite(afterId) ? Math.max(0, Math.floor(afterId)) : 0;
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(200, Math.floor(limit))) : 50;
  const rows = d
    .prepare("SELECT id, ts, payload_json FROM events WHERE session_id=? AND kind='notification' AND id>? ORDER BY id ASC LIMIT ?")
    .all(sessionId, safeAfter, safeLimit);

  const out: StoredNotification[] = [];
  for (const r of rows) {
    const id = typeof r?.id === "number" ? r.id : Number.parseInt(String(r?.id ?? ""), 10);
    const ts = typeof r?.ts === "string" ? r.ts : "";
    const payloadRaw = typeof r?.payload_json === "string" ? r.payload_json : "";
    if (!Number.isFinite(id) || id <= 0) continue;
    if (!ts) continue;
    if (!payloadRaw) continue;
    try {
      const p = JSON.parse(payloadRaw) as any;
      const type = typeof p?.type === "string" ? p.type.trim() : "";
      const text = typeof p?.text === "string" ? p.text.trim() : "";
      if (!type || !text) continue;
      const payload = p?.payload;
      out.push({ id, ts, type, text, ...(payload !== undefined ? { payload } : {}) });
    } catch {
      continue;
    }
  }
  return out;
}

export function getRecentMessages(sessionId: string, limit: number, requireAvailable = false): StoredMessage[] {
  const d = openDb();
  if (!d) {
    if (requireAvailable) throw new Error("Conversation history is unavailable.");
    return [];
  }
  const rows = d
    .prepare("SELECT role, kind, payload_json FROM events WHERE session_id=? AND kind='chat.message' ORDER BY id DESC LIMIT ?")
    .all(sessionId, Math.max(1, Math.min(500, limit)));
  const out: StoredMessage[] = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    const role = r?.role;
    const payloadRaw = typeof r?.payload_json === "string" ? r.payload_json : null;
    if (role !== "user" && role !== "assistant" && role !== "tool") continue;
    if (!payloadRaw) continue;
    try {
      const p = JSON.parse(payloadRaw) as any;
      const text = typeof p?.text === "string" ? p.text : "";
      if (!text) continue;
      out.push({ role, text });
    } catch {
      continue;
    }
  }
  return out;
}

export type ConversationDisplay = {
  source?: "ui_context" | "assistant_intake" | "desktop_executor";
  message_id: string;
  text: string;
  attachments?: Array<{ id: string; name: string }>;
};

export type ConversationEntry = ConversationDisplay & { role: "user" | "assistant"; created_at: string };

/** Reversible navigation preference. Never delete history or settle a task. */
export function archivedConversationIds(): Set<string> {
  const d = openDb(); if (!d) throw Error('Conversation history is unavailable.');
  return new Set((d.prepare('SELECT session_id FROM conversation_archive').all() as Array<{session_id:string}>).map(row=>row.session_id));
}
export function setConversationsArchived(ids: readonly string[], archived: boolean): void {
  const d = openDb(); if (!d) throw Error('Conversation history is unavailable.');
  const statement = d.prepare(archived ? 'INSERT OR REPLACE INTO conversation_archive(session_id,archived_at) VALUES (?,?)' : 'DELETE FROM conversation_archive WHERE session_id=?');
  d.transaction(()=>{ for (const id of ids) archived ? statement.run(id,nowIso()) : statement.run(id); })();
}
export function navigationConversationIds(): string[] {
  const d = openDb(); if (!d) throw Error('Conversation history is unavailable.');
  return (d.prepare("SELECT DISTINCT session_id FROM events WHERE kind='chat.message' AND json_valid(payload_json) AND json_type(payload_json, '$.display.text')='text'").all() as Array<{session_id:string}>).map(row=>row.session_id);
}

/** Navigation exposes explicitly saved display text only, never raw prompts.
 * Ownership is filtered before the presentation limit, including old work. */
export function listConversationNavigation(allowed: (sessionId: string) => boolean, limit = 200): Array<{session_id: string; title: string; updated_at: string}> {
  const d = openDb();
  if (!d) throw new Error("Conversation history is unavailable.");
  const rows = d.prepare("SELECT session_id, MAX(id) AS last_id, MAX(ts) AS updated_at FROM events WHERE kind='chat.message' AND json_valid(payload_json) AND json_type(payload_json, '$.display.text')='text' GROUP BY session_id ORDER BY last_id DESC").all();
  const selected = (rows as Array<{session_id: string; updated_at: string}>).filter(row => typeof row.session_id === "string" && allowed(row.session_id)).slice(0, Math.max(1, Math.min(200, limit)));
  const first = d.prepare("SELECT json_extract(payload_json, '$.display.text') AS text FROM events WHERE session_id=? AND role='user' AND kind='chat.message' AND json_valid(payload_json) AND json_type(payload_json, '$.display.text')='text' ORDER BY id ASC LIMIT 1");
  return selected.map(row => ({session_id: row.session_id, updated_at: row.updated_at,
    title: String(first.get(row.session_id)?.text || "Conversation").replace(/\s+/g, " ").trim().slice(0, 180) || "Conversation"}));
}

// Only explicitly recorded display text is exposed to the browser. Provider
// prompts and tool summaries may contain attachment machinery or internal data.
export function getConversationHistory(sessionId: string, limit = 80): ConversationEntry[] {
  const d = openDb();
  if (!d) throw new Error("Conversation history is unavailable.");
  const rows = d.prepare("SELECT role, ts, payload_json FROM events WHERE session_id=? AND kind='chat.message' AND json_valid(payload_json) AND json_type(payload_json, '$.display')='object' ORDER BY id DESC LIMIT 1000").all(sessionId);
  return conversationRows(rows, limit);
}

export function getUiContextConversationHistory(sessionId: string): ConversationEntry[] {
  if (!fs.existsSync(dbFilePath())) return [];
  const d = openDb();
  if (!d) throw new Error("Conversation history is unavailable.");
  const rows = d.prepare("SELECT role, ts, payload_json FROM events WHERE session_id=? AND kind='chat.message' AND json_valid(payload_json) AND json_extract(payload_json, '$.display.source') IN ('ui_context','assistant_intake') ORDER BY id DESC LIMIT 40").all(sessionId);
  return conversationRows(rows, 8);
}

export function getConversationTurn(sessionId: string, messageId: string): ConversationEntry[] {
  const d = openDb();
  if (!d) throw new Error("Conversation history is unavailable.");
  const rows = d.prepare("SELECT role, ts, payload_json FROM events WHERE session_id=? AND kind='chat.message' AND json_valid(payload_json) AND json_extract(payload_json, '$.display.message_id')=? ORDER BY id DESC LIMIT 20").all(sessionId, messageId);
  return conversationRows(rows, 2);
}

function conversationRows(rows: any[], limit: number): ConversationEntry[] {
  const result: ConversationEntry[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.role !== "user" && row.role !== "assistant") continue;
    try {
      const display = JSON.parse(row.payload_json).display;
      if (typeof display?.message_id !== "string" || typeof display?.text !== "string") continue;
      const key = `${row.role}:${display.message_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ role: row.role, message_id: display.message_id, text: display.text,
        attachments: Array.isArray(display.attachments) ? display.attachments : [], created_at: row.ts });
      if (result.length >= Math.max(1, Math.min(200, limit))) break;
    } catch { /* Ignore a malformed historical event without exposing raw data. */ }
  }
  return result.reverse();
}

export type StopReason = "NO_ACTIONS" | "AWAITING_APPROVAL" | "MAX_STEPS" | "ERROR" | "USER_CANCELLED";

function parseStepInfo(messageId: string): { root_message_id: string | null; step_index: number | null } {
  const m = (messageId || "").trim();
  const marker = ":assistant:";
  const idx = m.indexOf(marker);
  if (idx >= 0) {
    const root = m.slice(0, idx).trim();
    const tail = m.slice(idx + marker.length).trim();
    const n = Number.parseInt(tail, 10);
    return { root_message_id: root || null, step_index: Number.isFinite(n) ? n : null };
  }
  return { root_message_id: null, step_index: null };
}

function normalizeArtifactsFromToolResult(tr: any): string[] {
  try {
    const attachments = tr?.attachments;
    if (!Array.isArray(attachments)) return [];
    const out: string[] = [];
    for (const a of attachments) {
      const lp = a?.local_path;
      if (typeof lp === "string" && lp.trim()) out.push(lp.trim());
    }
    return out;
  } catch {
    return [];
  }
}

function appendJsonArray(existingJson: unknown, add: unknown[]): string {
  let arr: unknown[] = [];
  try {
    if (typeof existingJson === "string" && existingJson.trim()) {
      const parsed = JSON.parse(existingJson);
      if (Array.isArray(parsed)) arr = parsed;
    }
  } catch {
    arr = [];
  }
  arr.push(...add);
  return JSON.stringify(arr);
}

export function upsertStepPlanned(sessionId: string, messageId: string, userText: string | null, plannedActions: unknown[]): void {
  const d = openDb();
  if (!d) return;
  const ts = nowIso();
  const info = parseStepInfo(messageId);

  const planned = plannedActions && plannedActions.length > 0 ? JSON.stringify(plannedActions) : "[]";

  d.prepare(
    `INSERT INTO steps(created_at, updated_at, session_id, root_message_id, message_id, step_index, user_text, planned_actions_json)
     VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(session_id, message_id) DO UPDATE SET
       updated_at=excluded.updated_at,
       user_text=COALESCE(excluded.user_text, steps.user_text),
       planned_actions_json=COALESCE(excluded.planned_actions_json, steps.planned_actions_json)`
  ).run(ts, ts, sessionId, info.root_message_id, messageId, info.step_index, userText, planned);

  for (const a of plannedActions ?? []) {
    const actionId = (a as any)?.action_id;
    if (typeof actionId !== "string" || !actionId.trim()) continue;
    d.prepare("INSERT OR REPLACE INTO action_map(action_id, session_id, message_id, created_at) VALUES(?,?,?,?)").run(
      actionId.trim(),
      sessionId,
      messageId,
      ts
    );
  }
}

export function getPersistedPlannedAction(sessionId: string, actionId: string): unknown | null {
  const d = openDb();
  if (!d || !sessionId.trim() || !actionId.trim()) return null;
  const row = d.prepare(
    `SELECT s.planned_actions_json
       FROM action_map a
       JOIN steps s ON s.session_id=a.session_id AND s.message_id=a.message_id
      WHERE a.action_id=? AND a.session_id=?`
  ).get(actionId.trim(), sessionId.trim());
  if (typeof row?.planned_actions_json !== "string") return null;
  try {
    const actions = JSON.parse(row.planned_actions_json);
    return Array.isArray(actions)
      ? actions.find(value => value && typeof value === "object" && (value as any).action_id === actionId.trim()) ?? null
      : null;
  } catch {
    return null;
  }
}

export function attachToolResultToPlannedStep(sessionId: string, toolResult: unknown): void {
  const d = openDb();
  if (!d) return;
  if (!toolResult || typeof toolResult !== "object") return;
  const tr: any = toolResult;
  const actionIdRaw = typeof tr.action_id === "string" ? tr.action_id.trim() : "";
  if (!actionIdRaw) return;

  const autoSuffix = ":__auto_capture";
  const actionId = actionIdRaw.endsWith(autoSuffix) ? actionIdRaw.slice(0, -autoSuffix.length) : actionIdRaw;
  if (!actionId) return;

  const mapRow = d.prepare("SELECT message_id FROM action_map WHERE action_id=? AND session_id=?").get(actionId, sessionId);
  const msgId = typeof mapRow?.message_id === "string" ? mapRow.message_id : "";
  if (!msgId) return;

  const row = d.prepare("SELECT tool_results_json, verification_artifacts_json FROM steps WHERE session_id=? AND message_id=?").get(sessionId, msgId);
  const existingTool = row?.tool_results_json;
  const existingArt = row?.verification_artifacts_json;

  const nextTool = appendJsonArray(existingTool, [toolResult]);
  const artifacts = normalizeArtifactsFromToolResult(tr);
  const nextArt = artifacts.length > 0 ? appendJsonArray(existingArt, artifacts) : typeof existingArt === "string" ? existingArt : "[]";

  d.prepare("UPDATE steps SET tool_results_json=?, verification_artifacts_json=?, updated_at=? WHERE session_id=? AND message_id=?").run(
    nextTool,
    nextArt,
    nowIso(),
    sessionId,
    msgId
  );
}

export function setStepStopReason(sessionId: string, messageId: string, stopReason: StopReason): void {
  const d = openDb();
  if (!d) return;
  d.prepare("UPDATE steps SET stop_reason=?, updated_at=? WHERE session_id=? AND message_id=?").run(
    stopReason,
    nowIso(),
    sessionId,
    messageId
  );
}

export function getRecentStepToolResults(sessionId: string, limit = 40): unknown[] {
  const d = openDb();
  if (!d) return [];
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(500, Math.floor(limit))) : 40;
  const rows = d
    .prepare("SELECT tool_results_json FROM steps WHERE session_id=? AND tool_results_json IS NOT NULL ORDER BY id DESC LIMIT ?")
    .all(sessionId, safeLimit);

  const out: unknown[] = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const raw = typeof rows[i]?.tool_results_json === "string" ? rows[i].tool_results_json : "";
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) out.push(...parsed);
    } catch {
      // ignore malformed rows
    }
  }
  return out;
}

// Test helper (not used by runtime).
export function __closeForTests(): void {
  for (const state of dbStates.values()) {
    try {
      state.db?.close();
    } catch {
      // ignore
    }
    state.db = null;
    state.initAttempted = false;
  }
  dbStates.clear();
}
