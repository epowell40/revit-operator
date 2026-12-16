/**
 * Reconcile proposed workstation duties with explicit power that is already on
 * an adjoining desk return. The station is one continuous, occupied worktop.
 * All offsets are measured in inches along the same continuous wall, relative
 * to a matched, already-reserved appliance receptacle. A matching arrangement
 * supplies a possible use, never a circuit, a route or a connection rating.
 */
type Duty = "workstation" | "desk access" | "printer";
export type BankMark = {
  key: string;
  along: number;
  aff: number;
  kind: "duplex" | "quad";
  source: "normal" | "emergency" | "unknown";
  usb: boolean;
  assigned?: Duty | "reserved";
};

interface Office {
  space: string;
  floor: string;
  desktopCount: number;
  printerCount: number;
  marks: readonly BankMark[];
}

export interface StationTarget extends Office {
  singleWorktop: boolean;
  /** Only provisional, uncommitted inferences are replaceable. Caller checks
   * room, height, requested type, equipment and desk connectivity first. */
  placeholders: readonly {
    key: string;
    duty: Exclude<Duty,"printer">;
    eligible: readonly string[];
  }[];
}

function validate(b:Office) {
  const named=(s:string)=>typeof s==="string" && s.trim().length>0 && s.length<=240;
  if(!named(b.space)||!named(b.floor)||!Number.isInteger(b.desktopCount)||b.desktopCount<0||
      !Number.isInteger(b.printerCount)||b.printerCount<0) throw Error("invalid station");
  const seen=new Set<string>();
  for(const m of b.marks){
    if(!named(m.key)||seen.has(m.key)||!Number.isFinite(m.along)||!Number.isFinite(m.aff)||m.aff<=0||
       typeof m.usb!=="boolean"||!["quad","duplex"].includes(m.kind)||
       !["normal","emergency","unknown"].includes(m.source)||
       (m.assigned!==undefined&&!["workstation","desk access","printer","reserved"].includes(m.assigned)))
      throw Error("invalid architectural group");
    seen.add(m.key);
  }
}

function single(b:Office){
  const printer=b.marks.filter(m=>m.assigned==="printer");
  return b.desktopCount===1 && b.printerCount===1 && b.marks.length>=3 && b.marks.length<=8 &&
    printer.length===1 && Math.abs(printer[0]!.along)<.1 && b.marks.every(m=>Math.abs(m.along)<=84);
}

function align(b:Office,ex:Office,sign:number) {
  const pairs=new Map<string,BankMark>();
  for(const m of ex.marks){
    const hits=b.marks.filter(q=>Math.abs(m.along*sign-q.along)<=2 && Math.abs(m.aff-q.aff)<=1 &&
      (q.assigned==="printer")===(m.assigned==="printer") && m.kind===q.kind && m.usb===q.usb &&
      m.source===q.source);
    if(hits.length!==1 || pairs.has(hits[0]!.key))return;
    pairs.set(hits[0]!.key,m);
  }
  if(pairs.size===b.marks.length)return pairs;
}

export function stationReconciliation(target:StationTarget,examples:readonly Office[]){
  validate(target);
  if(target.singleWorktop!==true || !single(target) || !target.placeholders.length)return null;
  const duties=new Set<string>(), keys=new Set(target.marks.map(q=>q.key));
  for(const p of target.placeholders){
    if(!p.key?.trim()||!["workstation","desk access"].includes(p.duty)||
       duties.has(p.duty)||keys.has(p.key)||!p.eligible.every(t=>target.marks.some(m=>m.key===t)))
      throw Error("invalid provisional service");
    if(target.marks.some(m=>m.assigned===p.duty))return null;
    duties.add(p.duty); keys.add(p.key);
  }
  const matched=new Set<string>();
  const results=new Map<string,{remove:string; use:string; duty:string}[]>();
  for(const peer of examples){
    validate(peer);
    if(peer.floor.trim().toUpperCase()===target.floor.trim().toUpperCase()||peer.space===target.space||
        peer.marks.some(m=>keys.has(m.key))) throw Error("station example from target");
    if(!single(peer) || peer.marks.length!==target.marks.length)continue;
    for(const sign of [1,-1]){
      const group=align(target,peer,sign);
      if(!group)continue;
      const change=[];
      for(const p of target.placeholders){
        const evidence=[...group].filter(([,m])=>m.assigned===p.duty);
        if(evidence.length!==1)return null;
        const key=evidence[0]![0];
        if(!p.eligible.includes(key)||target.marks.find(m=>m.key===key)?.assigned!==undefined)return null;
        change.push({remove:p.key,use:key,duty:p.duty});
      }
      if(new Set(change.map(q=>q.use)).size!==change.length)return null;
      results.set(JSON.stringify(change),change);
      matched.add(peer.space);
    }
  }
  if(results.size!==1)return null;
  return {changes:[...results.values()][0]!,examples:[...matched].sort(),review:"verify equipment and flexible leads" as const};
}
