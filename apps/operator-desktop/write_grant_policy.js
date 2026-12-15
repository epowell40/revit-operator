import fs from "node:fs";
import path from "node:path";

const USER_OVERRIDE_MODES = new Set(["off", "once", "session", "yolo"]);

export function activeSessionTokenForRenewal({ grant, signatureValid, nowMs = Date.now() } = {}) {
  if (signatureValid !== true || grant?.version !== 1 || grant?.mode !== "session"
      || grant?.uses_remaining != null || typeof grant?.token !== "string" || !grant.token.trim()) return null;
  const expiresAt = Date.parse(`${grant.expires_at_utc || ""}`);
  return Number.isFinite(expiresAt) && expiresAt > nowMs ? grant.token : null;
}

function normalizedOverrideMode(value) {
  if (value == null) return null;
  const mode = `${value}`.trim().toLowerCase();
  return USER_OVERRIDE_MODES.has(mode) ? mode : "invalid";
}

export function decideWriteGrantRefresh({
  generalAgent,
  userOverrideMode = null,
  status,
  nowMs = Date.now(),
  refreshThresholdMs = 2 * 60 * 1000
} = {}) {
  if (generalAgent !== true) {
    return Object.freeze({ refresh: false, mode: null, reason: "general_agent_unavailable" });
  }

  const overrideMode = normalizedOverrideMode(userOverrideMode);
  if (overrideMode === "invalid") {
    return Object.freeze({ refresh: false, mode: null, reason: "invalid_user_override" });
  }
  if (overrideMode && overrideMode !== "session") {
    return Object.freeze({ refresh: false, mode: null, reason: `explicit_${overrideMode}` });
  }

  const expiresAt = Date.parse(`${status?.expires_at_utc || ""}`);
  const expiresSoon = status?.active !== true
    || !Number.isFinite(expiresAt)
    || expiresAt <= nowMs + refreshThresholdMs;
  const explicitSessionModeMismatch = overrideMode === "session"
    && `${status?.mode || ""}`.trim().toLowerCase() !== "session";
  if (!expiresSoon && !explicitSessionModeMismatch) {
    return Object.freeze({ refresh: false, mode: null, reason: "current_grant_sufficient" });
  }
  return Object.freeze({
    refresh: true,
    mode: "session",
    reason: explicitSessionModeMismatch ? "explicit_session_mode_mismatch" : "session_lease_expiring"
  });
}

// This marker only suppresses automatic Session issuance. Grant validity,
// lifetime and consumption still belong to the signed grant and native bridge.
// No marker preserves the existing first-run General Agent default.
export function createWriteGrantPreference({ workspaceRoot, setGrant }) {
  const marker = () => path.join(workspaceRoot(), "disable_automatic_write_grant");
  let override = null;

  function hasMarker(file) {
    const entry = fs.lstatSync(file, { throwIfNoEntry: false });
    if (entry && (!entry.isFile() || entry.size !== 0)) throw new Error("Unexpected preference file.");
    return Boolean(entry);
  }

  function readOverrideMode() {
    try {
      // Recheck after a backend wait and after other Sidecars change the choice.
      if (hasMarker(marker())) return "off";
    } catch { return "off"; }
    return override;
  }

  function suppressAutomaticSession() {
    override = "off";
    const file = marker();
    try {
      if (hasMarker(file)) return;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // Presence is the entire preference. Never follow or overwrite an existing path.
      fs.writeFileSync(file, "", { flag: "wx", mode: 0o600 });
    } catch {
      throw new Error("Could not save Read only for future starts. Check the Operator workspace before restarting.");
    }
  }

  function select(rawMode) {
    if (typeof rawMode !== "string") throw new Error("Select a write permission.");
    const value = rawMode.trim().toLowerCase();
    const mode = ["", "none", "safe"].includes(value) ? "off" : value;
    if (!USER_OVERRIDE_MODES.has(mode)) throw new Error("Select a write permission.");
    if (mode !== "session") {
      try {
        // Save the restriction first. A consumed or expired Once grant leaves
        // no signed file from which a later process could infer the choice.
        suppressAutomaticSession();
        if (mode !== "off") return setGrant(mode);
      } catch (error) {
        // A failed preference write must not silently retain a broader grant.
        setGrant("off");
        throw error;
      }
      return setGrant("off");
    }
    const file = marker();
    let prior;
    try { prior = hasMarker(file); }
    catch { throw new Error("Could not read the write preference. Check the Operator workspace."); }
    const status = setGrant("session");
    if (status?.active !== true || status.mode !== "session") return status;
    try {
      if (prior && hasMarker(file)) fs.unlinkSync(file);
    } catch {
      override = "off";
      setGrant("off");
      throw new Error("Could not restore automatic writes. Check the Operator workspace and select Session again.");
    }
    override = "session";
    return status;
  }

  function ensureDefault(status, profile) {
    const decision = decideWriteGrantRefresh({
      generalAgent: profile?.general_agent === true,
      userOverrideMode: readOverrideMode(),
      status
    });
    return decision.refresh ? setGrant(decision.mode, { renewSession: true }) : status;
  }

  return { readOverrideMode, select, suppressAutomaticSession, ensureDefault };
}

// A long backend delegation must not depend on a visible browser polling the
// grant endpoint. This pulse extends only an existing, valid Session lease;
// expired/revoked authority requires the normal user admission path.
export async function renewForegroundSessionLease({
  isWorkActive, readRuntimeProfile, readStatus, readOverrideMode, renew, now = Date.now
}) {
  if (!isWorkActive()) return false;
  const profile = await readRuntimeProfile();
  // Recheck after the network wait: Pause/Off or expiry can occur meanwhile.
  if (!isWorkActive()) return false;
  const status = readStatus();
  if (status?.active !== true || status?.mode !== "session" || status?.uses_remaining != null) return false;
  if (!(Date.parse(`${status.expires_at_utc || ""}`) > now())) return false;
  const decision = decideWriteGrantRefresh({
    generalAgent: profile?.general_agent === true,
    userOverrideMode: readOverrideMode(), status, nowMs: now()
  });
  if (!decision.refresh) return false;
  renew();
  return true;
}

// Status only. The native write fence still verifies and consumes every grant.
export function confirmedWriteStatus(local, native, now = Date.now()) {
  if (!local.active) return local;
  if (native?.active === true && native.write_ready === true && native.mode === local.mode
      && Date.parse(native.expires_at_utc) === Date.parse(local.expires_at_utc)
      && Date.parse(local.expires_at_utc) > now && native.uses_remaining === local.uses_remaining) return local;
  return {active:false, mode:"off", write_ready:false, requested_mode:local.mode,
    error:native ? "Revit did not confirm the desktop permission. Check that both use the same workspace and refresh."
                 : "Could not confirm write permission with Revit. Check the Revit connection."};
}
