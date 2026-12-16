import { isHeating, key, type IsolationInput, type Outlet, type Service, type Target } from "./schema.js";
import type { Branch, Survey } from "./network.js";

export type Purpose = "ahu" | "major" | "riser" | "detail" | "multi_room" | "fixtures" | "vav_group" | "inspect" | "review";
export type Pick = { outlet:Outlet; branch?:Branch; purpose:Purpose; target?:Target };

export function counts(b: Branch) {
  const roomKeys = b.loads.filter(a => a.room).map(a => JSON.stringify([a.level,a.room]));
  const ahus = b.loads.filter(a => a.kind === "ahu").length;
  const vavs = b.loads.filter(a => a.kind === "vav").length;
  return {
    rooms: new Set(roomKeys).size, unknownRoom:b.loads.length-roomKeys.length,
    ahus, vavs, fixtures:b.loads.length-ahus-vavs
  };
}

function substantial(b:Branch) {
  const { fixtures,vavs,ahus }=counts(b);
  return fixtures >= 2 || vavs >= 3 || ahus > 0;
}

function purpose(b:Branch):Purpose | undefined {
  if (b.closed) return;
  const { fixtures,vavs,rooms,ahus } = counts(b);
  if (ahus === 1 && b.loads.length === 1 && !b.children.length) return "ahu";
  if (b.riser === "floor") return "riser";
  if (b.riser === "continuation" || b.children.some(child => child.riser === "floor")) return;
  if (b.parent && substantial(b) && b.parent.children.some(q => q !== b && substantial(q) && q.riser !== "continuation")) {
    return "major";
  }
  if (fixtures < 2 && vavs < 3) return;
  // Do not request a valve at every tee along the same run. Prefer independent
  // child groups over the common feed and expose nested branches on demand.
  if (!b.parent && b.children.some(substantial)) return;
  if (b.parent?.parent && substantial(b.parent) && !b.parent.riser) return;
  return fixtures >= 2 ? rooms > 1 ? "multi_room" : "fixtures" : "vav_group";
}

function signature(service:Service,b:Branch) {
  return [service,...b.loads.map(q => q.id).sort((x,y) => x-y)].join("/");
}

export function select(surveys:Survey[], input:IsolationInput) {
  const all = surveys.flatMap(s => s.branches);
  const map = new Map(all.map(b => [key(b.outlet),b]));
  const candidate = new Map<string,Pick>();
  const targets = new Map<string,Target>();
  for (const t of input.targets ?? []) {
    if (targets.has(key(t))) throw new Error("Use one cited requirement per outward port.");
    targets.set(key(t),t);
  }
  const signatures = new Map<string,Branch[]>();
  for (const b of all) {
    const q=purpose(b);
    if (q) candidate.set(key(b.outlet),{ outlet:b.outlet, branch:b, purpose:q });
    if (isHeating(b.outlet.service) && b.loads.length && !b.issue) {
      const k=signature(b.outlet.service,b);
      signatures.set(k,[...(signatures.get(k) ?? []),b]);
    }
  }
  function partner(b:Branch) {
    if (!isHeating(b.outlet.service) || b.issue || !b.loads.length) return;
    const other=b.outlet.service === "heating_supply" ? "heating_return" : "heating_supply";
    const peers=signatures.get(signature(other,b));
    return peers?.length === 1 ? peers[0] : undefined;
  }
  for (const [k,t] of targets) {
    const { service,id,port }=t;
    candidate.set(k,{ outlet:{service,id,port},branch:map.get(k),purpose:t.reason,target:t });
  }
  // Promote only the exact same downstream set. Never match by branch name,
  // shared room, count or proximity.
  for (const p of [...candidate.values()]) {
    const peer=p.branch && partner(p.branch);
    if (peer && !candidate.has(key(peer.outlet))) {
      candidate.set(key(peer.outlet),{outlet:peer.outlet,branch:peer,purpose:p.purpose});
    }
  }
  const suppressed=all.filter(b => !candidate.has(key(b.outlet)) && substantial(b) && b.riser !== "continuation");
  const focus = input.focus;
  if (focus && new Set(focus.map(key)).size !== focus.length) throw new Error("Use distinct focus ports.");
  const picks:Pick[] = focus ? focus.map(outlet => {
    const b=map.get(key(outlet));
    if (candidate.has(key(outlet))) return candidate.get(key(outlet))!;
    const {fixtures,vavs,rooms} = b ? counts(b) : {fixtures:0,vavs:0,rooms:0};
    const q:Purpose = !b || b.closed || b.issue ? "review"
      : fixtures >= 2 ? rooms > 1 ? "multi_room" : "fixtures" : vavs >= 3 ? "vav_group" : "inspect";
    return {outlet,branch:b,purpose:q};
  }) : [...candidate.values()];
  return { picks,partner,suppressed };
}
