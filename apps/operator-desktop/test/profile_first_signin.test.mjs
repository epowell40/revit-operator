import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
function declaration(name) {
  const start = source.search(new RegExp("^(?:async )?function " + name + "\\(", "m"));
  const end = source.indexOf("\n}", start);
  assert.ok(start >= 0 && end > start, name);
  return source.slice(start, end + 2);
}

const empty = {authMode:"clashpilot", signInRequired:true, accessTokenCached:false, refreshTokenCached:false};
function fixture({mode="clashpilot", who=empty, stage="unavailable", open=false, offline=false}={}) {
  const seen = [];
  const state = {};
  let loggedIn = false;
  const fake = async path => {
    seen.push(path);
    if (path === "/api/config") return {backendConfigStatus: loggedIn && !offline ? "ready" : stage, backendAuthMode: mode};
    if (path === "/api/auth/status" && who === null) throw new Error("snapshot unavailable");
    if (path === "/api/auth/status") return loggedIn ? {authMode: mode, accessTokenCached:true} : who;
    if (path === "/api/auth/login") {
      loggedIn = true;
      return { authMode:mode, accessTokenCached:true };
    }
    assert.equal(path, "/api/backend/health");
    return {};
  };
  const env = {
    state, elements:{authDialog:{open}}, seen,
    ensureBackendRetryButton:()=>({}), renderRuntimeProfile:()=>{},
    clearTimeout:()=>seen.push("cancel"), setTimeout:()=>({}), BACKEND_BOOTSTRAP_RETRY_MS:15000,
    backendBootstrapPresentation: c=>({degraded:c.backendConfigStatus !== "ready"}),
    sidecarHealthStatusText: p=>p.degraded ? "offline" : "ready",
    refreshEnvironmentProfile:async()=>{seen.push("environment");return {environmentProfileStatus:"ready"};},
    fetchJson:fake, fetchJsonWithTimeout:fake, applySidecarConfig:c=>Object.assign(state,c),
    updateAuthBadge:()=>{}, syncAuthDialogContent:()=>{}, openAuthDialog:()=>seen.push("dialog"),
    setStatus:x=>seen.push(x), closeAuthDialog:()=>{}, setAuthDialogError:()=>{},
    setAuthDialogBusy:()=>{}, appendActivityEvent:()=>{}
  };
  const names = ["renderBackendBootstrapState","authNeedsSidecarSignIn","loadConfig","submitSidecarSignIn","retryBackendBootstrap"];
  runInNewContext(names.map(declaration).join("\n"), env);
  return env;
}

test("first sign-in is available even without a backend profile and rechecks the entire profile", async()=>{
  const x=fixture();
  assert.equal((await x.loadConfig()).frontendAuthBlocked,true);
  assert.deepEqual(x.seen,["/api/config","offline","/api/auth/status","cancel","Sign in needed.","dialog"]);
  assert.equal(x.state.backendBootstrapRetryTimer,null);
  await x.submitSidecarSignIn();
  assert.equal(x.seen.filter(v=>v==="dialog").length,1);
  assert.equal(x.seen.filter(v=>v==="/api/config").length,2);
  assert.equal(x.seen.filter(v=>v==="/api/backend/health").length,1);
  assert.ok(x.seen.includes("environment"));
  assert.equal(x.seen.at(-1),"ready");
});
test("a sign-in with a still unavailable profile must not claim readiness", async()=>{
  const x=fixture({offline:true});
  await x.loadConfig();
  await x.submitSidecarSignIn();
  assert.ok(!x.seen.includes("ready") && !x.seen.includes("Sidecar ready."));
  assert.ok(x.state.backendBootstrapRetryTimer);
});
test("a transient outage, a local runtime and a missing snapshot retain the retry without prompting", async()=>{
  for (const parameters of [
    {mode:"shared_token"}, {mode:"unknown"}, {who:null}, {who:{}}, {who:{...empty,authMode:"shared_token"}},
    {who:{...empty,signInRequired:false}}, {who:{...empty,refreshTokenCached:true}},
    {who:{...empty,accessTokenCached:true}}
  ]) {
    const x=fixture(parameters);
    await x.loadConfig();
    assert.ok(x.state.backendBootstrapRetryTimer);
    assert.ok(!x.seen.includes("dialog") && !x.seen.includes("/api/backend/health"));
    if (parameters.mode) assert.ok(!x.seen.includes("/api/auth/status"));
  }
});
test("a sign-in already on screen keeps its focus and draft", async()=>{
  const x=fixture({open:true});
  assert.equal((await x.loadConfig()).frontendAuthBlocked,true);
  assert.equal(x.state.backendBootstrapRetryTimer,null);
  assert.ok(!x.seen.includes("dialog"));
});
