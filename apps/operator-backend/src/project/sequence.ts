import { createHash } from "node:crypto";
import { z } from "zod";

// A planning aid for one package. Caller evidence is a claim to verify against
// the current project, never a permission, a transaction receipt or a signature.
const key = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/);
const revision = z.string().trim().min(1).max(128).regex(/^[^\u0000-\u001f\u007f]+$/);
const stamp = z.string().regex(/^[a-f0-9]{64}$/);
const refs = z.array(key).max(12);
const task = z.strictObject({
  key, lane:key, kind:z.enum(["read","draft","model","decision","release"]),
  deliverable:revision, sources:refs, after:refs,
  evidence:z.strictObject({ basis:stamp, output:revision, checkedAgainst:revision }).optional(),
  effect:z.enum(["pending","unknown"]).optional()
});
const input = z.strictObject({
  job:key,
  scope:revision,
  // A null revision means the source has been requested but is not available.
  sources:z.array(z.strictObject({key, revision:revision.nullable()})).max(64),
  tasks:z.array(task).min(1).max(48)
});

type Package = z.infer<typeof input>;
type Task = Package["tasks"][number];
type State = "needs_source"|"waiting"|"reported"|"stale"|"review_effect"|"human"|"candidate";
type Entry = { key:string; state:State; basis:string|null; missing?:string[]; waitingFor?:string[] };
const hash=(x:unknown)=>createHash("sha256").update(JSON.stringify(x)).digest("hex");

function distinct(keys:string[],where:string) {
  if(new Set(keys.map(k=>k.toLowerCase())).size!==keys.length) throw Error("Duplicate key or case alias in "+where);
}

function sequence(p:Package) {
  distinct([...p.tasks,...p.sources].map(x=>x.key),"package");
  const sources=new Map(p.sources.map(x=>[x.key,x.revision]));
  const tasks=new Map(p.tasks.map(t=>[t.key,t]));
  const pending=new Set<string>();
  const result=new Map<string,Entry>();
  const modelUnresolved=p.tasks.some(t=>t.kind==="model"&&t.effect!==undefined);
  function visit(t:Task):Entry {
    const done=result.get(t.key);
    if(done) return done;
    if(pending.has(t.key)) throw Error("Circular dependency at "+t.key);
    pending.add(t.key);
    if(!t.sources.length&&!t.after.length) throw Error("Identify a source or predecessor for "+t.key);
    distinct(t.sources.concat(t.after),t.key);
    if(t.effect!==undefined&&t.kind!=="model") throw Error("Only a model step can carry an unresolved effect");
    const facts=[...t.sources].sort().map(k=>{
      if(!sources.has(k)) throw Error("Undeclared source for "+t.key);
      return [k,sources.get(k)!] as const;
    });
    const missing=facts.filter(([,r])=>r===null).map(([k])=>k);
    const waitingFor:string[]=[];
    const parents=[...t.after].sort().map(k=>{
      const parent=tasks.get(k);
      if(!parent) throw Error("Unknown predecessor for "+t.key);
      const row=visit(parent);
      if(row.state!=="reported") waitingFor.push(k);
      // Recheck all dependents when input, result or review changes.
      return [k,row.basis,parent.evidence?.output,parent.evidence?.checkedAgainst] as const;
    });
    const basis=missing.length||waitingFor.length?null:
      hash(["project-sequence-v1",p.job,p.scope,t.key,t.lane,t.kind,t.deliverable,facts,parents]);
    const same=t.evidence?.basis===basis && t.evidence.output!==t.evidence.checkedAgainst;
    const human=t.kind==="decision"||t.kind==="release";
    const state:State=t.effect?"review_effect":missing.length?"needs_source":waitingFor.length?"waiting":
       same?"reported":human?"human":t.evidence?"stale":"candidate";
    const row:Entry={key:t.key,state,basis,...(missing.length?{missing}:{}),...(waitingFor.length?{waitingFor}:{})};
    result.set(t.key,row);
    pending.delete(t.key);
    return row;
  }

  const rows=p.tasks.map(visit);
  const parallel:string[]=[],human:string[]=[],lanes=new Set<string>();
  let nextModelReview:string|null=null;
  for(const [i,r] of rows.entries()) {
    const t=p.tasks[i];
    if(r.state==="human") {human.push(t.key);continue;}
    if(r.state!=="candidate"&&r.state!=="stale") continue;
    if(t.kind==="model") {
      // A stale draft can be recomputed. A stale model change must first
      // inspect the current state, never automatically repeat a write.
      if(!modelUnresolved&&nextModelReview===null) nextModelReview=t.key;
    } else if(parallel.length<3&&!lanes.has(t.lane)) {
      parallel.push(t.key);
      lanes.add(t.lane);
    }
  }
  const survey={rows,parallel,human,nextModelReview,modelUnresolved,
    posture:"planning_only",authorization:"none",publicationAllowed:false,
    limits:"Reported evidence is unverified. Check each source, output and independent review in the current scope. Parallel means independent desk work only. Review any prior effects before planning one model action. Never infer permission, sign-off or issue."};
  if(Buffer.byteLength(JSON.stringify(survey))>23*1024) throw Error("Split the package into complete smaller scopes. No rows were dropped.");
  return survey;
}

export const projectSequenceStudy={
  input,calculate:sequence,single:true,
  note:"Rehearse one milestone on supplied facts only. Use stable short keys. Include sources with revision=null for missing inputs. State direct sources and predecessor task keys. Keep a stable job and scope. Use distinct lane names for independent desk work. For a prior result give its original basis digest plus separate output and check identifiers. Do not invent evidence or replace an old digest. An edit with unclear outcome needs effect=unknown. A reported result carries no authority. Decisions and release remain human. Input order sets priority among peers."
};
