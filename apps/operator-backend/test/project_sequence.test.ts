import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeDesignStudy, designScope, designStudyGuidance, DESIGN_STUDY_TOOL} from '../src/design/study.js';
import {projectSequenceStudy as study} from '../src/project/sequence.js';

type Step=ReturnType<typeof study.input.parse>["tasks"][number];
const step=(key:string,kind:Step['kind'],sources:string[]=[],after:string[]=[],lane=key):Step=>
  ({key,deliverable:key+" deliverable",kind,lane,sources,after});
const plan=()=>({job:"sandbox",scope:"office addendum 2",
  sources:[{key:"arc",revision:"A1" as string|null},{key:"fee",revision:"S1" as string|null}],
  tasks:[step("survey","read",["arc"]),step("brief","draft",["fee"]),step("notes","draft",["fee"],[],"brief"),
    step("owner","decision",[],["brief"]),step("layout","model",[],["owner","survey"]),
    step("print","draft",[],["layout"]),step("issue","release",[],["print"])]});
function run(p:ReturnType<typeof plan>){
  return study.calculate(study.input.parse(p));
}
function report(p:ReturnType<typeof plan>,key:string) {
  const r=run(p).rows.find(v=>v.key===key)!;
  assert.ok(r.basis,key);
  const task=p.tasks.find(t=>t.key===key)!;
  task.evidence={basis:r.basis,output:key+"-result-1",checkedAgainst:key+"-comparison-1"};
  if(task.kind==="decision"||task.kind==="release")task.evidence.disposition="cleared";
}
test("project setup methods are reachable, bounded and request scoped",()=>{
  for(const method of ["project_intake","project_sheets","project_sequence"]){
    assert.ok(DESIGN_STUDY_TOOL.inputSchema.properties.method.enum.includes(method));
    const schema=analyzeDesignStudy({method});
    assert.ok(Buffer.byteLength(JSON.stringify(schema))<24*1024);
    assert.throws(()=>analyzeDesignStudy({method,items:[{},{}]}),/1 to 1/);
  }
  assert.match(designScope("Check the template version before linking the architectural model"),/project_intake/);
  assert.match(designScope("Start a project from scratch in Revit"),/project_sequence/);
  assert.match(designScope("Lay out an MEP sheet set to match the architect"),/project_sheets/);
  assert.doesNotMatch(designStudyGuidance("Which Revit model is open?",true),/project_intake|project_sequence/);
  assert.doesNotMatch(designStudyGuidance("Check the title block and sheet fit",true),/room_context/);
  assert.doesNotMatch(designScope("Please set up a task reminder"),/project_/);
});
test("broad coordination, plain language and unrelated queries",()=>{
  for(const prompt of [
    "Lay out the mechanical and electrical design of an ordinary office",
    "Propose a coordinated MEP concept from scratch", "coordinate power & data rough-in",
    "study HVAC and lighting in this area"]){
    assert.match(designStudyGuidance(prompt,true),/casework supports/);
  }
  assert.match(designStudyGuidance("Layout power and data",true),/room_context/);
  assert.match(designScope("Propose a coordinated MEP concept from scratch"),/project_sequence/);
  for(const other of ["MEP list of active views","What are the electrical and mechanical system IDs?",
    "Review the company website design", "Prepare an agenda for a new hire", "List power and data families"]){
    assert.doesNotMatch(designScope(other),/casework supports/);
  }
});
test("separate decision, parallel work and model review, keep release human",()=>{
  const p=plan(),a=run(p);
  const direct=analyzeDesignStudy({method:"project_sequence",items:[p]});
  assert.ok("rows" in direct);
  assert.deepEqual(direct.rows[0],a);
  assert.deepEqual(a.parallel,["survey","brief"]);
  assert.equal(a.nextModelReview,null);
  report(p,"brief");report(p,"survey");
  assert.deepEqual(run(p).human,["owner"]);
  report(p,"owner");
  assert.equal(run(p).nextModelReview,"layout");
  report(p,"layout");report(p,"print");
  assert.deepEqual(run(p).human,["issue"]);
  report(p,"issue");
  assert.equal(run(p).authorization,"none");
  assert.equal(run(p).publicationAllowed,false);
});
test("reread only affected work and keep original revision and independent comparisons",()=>{
  const p=plan();
  for(const t of p.tasks)report(p,t.key);
  const shown=run(p);
  const byId=(k:string)=>run(p).rows.find(v=>v.key===k)!;
  p.tasks.reverse();p.sources.reverse();
  assert.deepEqual(shown.rows,run(p).rows.reverse());
  p.sources.find(s=>s.key==="arc")!.revision="A2";
  assert.equal(byId("survey").state,"stale");
  assert.equal(byId("layout").state,"waiting");
  assert.equal(byId("brief").state,"reported");
  report(p,"survey");
  assert.equal(byId("layout").state,"stale");
  assert.equal(byId("print").state,"waiting");
  report(p,"layout");
  assert.equal(byId("print").state,"stale");
  p.tasks.find(t=>t.key==="survey")!.evidence!.output="new survey";
  assert.equal(byId("layout").state,"stale");
  p.sources.find(s=>s.key==="arc")!.revision=null;
  assert.equal(byId("survey").state,"needs_source");
  assert.equal(byId("survey").basis,null);
  assert.deepEqual(byId("survey").missing,["arc"]);
  p.job="different";
  assert.equal(byId("brief").state,"stale");
});
test("recorded deferrals and ambiguous human decisions cannot release dependent work",()=>{
  const p=plan();
  for(const key of ["brief","survey","owner"])report(p,key);
  const decision=p.tasks.find(t=>t.key==="owner")!.evidence!;
  const owner=()=>run(p).rows.find(r=>r.key==="owner")!;
  const initial=run(p);
  delete decision.disposition;
  assert.equal(owner().state,"human");
  assert.equal(run(p).nextModelReview,null);
  decision.disposition="deferred";
  assert.equal(owner().held,true);
  assert.equal(run(p).nextModelReview,null);
  assert.deepEqual(run(p).parallel,["notes"]);
  assert.equal(run(p).authorization,"none");
  decision.disposition="cleared";
  assert.deepEqual(run(p),initial);
  p.tasks[0].evidence!.disposition="cleared";
  assert.throws(()=>run(p),/disposition/);
  delete p.tasks[0].evidence!.disposition;
  report(p,"layout");report(p,"print");report(p,"issue");
  p.tasks.at(-1)!.evidence!.disposition="deferred";
  assert.equal(run(p).rows.at(-1)!.state,"human");
  assert.equal(run(p).publicationAllowed,false);
  decision.disposition="deferred";
  assert.deepEqual(run(p).rows.slice(-3).map(r=>r.state),["waiting","waiting","waiting"]);
  assert.equal(run(p).nextModelReview,null);
});
test("same digest with another casing or SHA-256 prefix remains one artifact",()=>{
  const p=plan();report(p,"survey");
  const proof=p.tasks[0].evidence!;
  proof.output="aB".repeat(32);
  for(const spelling of ["ab".repeat(32),"sha256:"+"Ab".repeat(32)]){
    proof.checkedAgainst=spelling;
    assert.notEqual(run(p).rows[0].state,"reported");
  }
  proof.output="Record";proof.checkedAgainst="record";
  assert.equal(run(p).rows[0].state,"reported");
});
test("no ambiguous references, circular work, fabricated approval fields or self-check credit",()=>{
  const p=plan();
  const trial=(add:Step)=>()=>run({...p,tasks:p.tasks.concat(add)});
  assert.throws(trial(step("SURVEY","read",["arc"])),/alias/);
  assert.throws(trial(step("other","draft",["ARC"])),/Undeclared/);
  assert.throws(trial(step("other","draft",[],["miss"])),/Unknown/);
  assert.throws(trial(step("other","draft",[],["other"])),/Circular/);
  assert.throws(trial(step("nothing","read")),/Identify/);
  assert.throws(()=>study.input.parse({...p,approved:true}));
  report(p,"survey");
  p.tasks[0].evidence!.checkedAgainst=p.tasks[0].evidence!.output;
  assert.notEqual(run(p).rows[0].state,"reported");
});
test("unknown effects hold every model proposal while independent desk work can continue",()=>{
  const p=plan();
  p.tasks.unshift(step("earlier","model",["arc"]),step("alternate","model",["fee"]));
  report(p,"earlier");p.tasks[0].effect="unknown";
  assert.equal(run(p).nextModelReview,null);
  assert.equal(run(p).rows[0].state,"review_effect");
  assert.deepEqual(run(p).parallel,["survey","brief"]);
  delete p.tasks[0].effect;
  assert.equal(run(p).nextModelReview,"alternate");
});
test("sheet discovery uses the paper planning task, not a title block alone",()=>{
  for(const prompt of [
    "Replace the logo on my title block.",
    "Update the sheet numbers.",
    "Keep the title block and reuse the same photo.",
    "Change the photo in my title block",
    "Edit the title block contact information.",
    "Could you rename the title block family?",
    "Read the paper about increased HVAC ventilation rates."
  ])assert.doesNotMatch(designScope(prompt),/project_sheets|sheet_inventory|project_register/,prompt);
  for(const prompt of [
    "We have proposed sheets from Monday. Show the paper check using today's model inventory.",
    "Will both viewports fit if we keep the title strip on these sheets?",
    "What are the margins on the current title block?",
    "Can we reuse this old sheet number? Check the sheet inventory first."
  ])assert.match(designScope(prompt),/project_sheets/,prompt);
})

test("natural questions discover working studies without broadening scope",()=>{
  for(const [request,name] of [
    ["Did we miss any plumbing fixtures?","fixture_schedule"],
    ["Do our plumbing dots line up with the architect's sinks?","water_fixtures"],
    ["Did we get every plumbing fixture?","fixture_schedule"],
    ["Should we include all the sanitary fixtures?","fixture_schedule"],
    ["Check the plumbing fixture schedule against the electrical plans.","fixture_schedule"],
    ["Compare the PDF index with the actual plotted sheets.","project_register"],
    ["Which sheets in the PDF index are missing?","project_register"],
    ["What's different between the drawing index and the plots?","project_register"],
    ["Help me start a new Revit project with one office. No edits.","project_intake"],
    ["Set up our new MEP model","project_sequence"],
    ["Sketch the lights, air and outlets for this office.","office_concept"],
    ["Which PDF sheets are missing from the index?","project_register"],
    ["Are all the sinks accounted for on the plumbing plan?","fixture_schedule"],
    ["Could you help me get this Revit project started?","project_intake"],
    ["Check shared coordinates and look for duplicate links.","project_coordinates"],
    ["Does the architectural link line up with the host model?","project_coordinates"]
  ]){
    assert.ok(designScope(request).includes(name),request)
  }
  for(const request of ["Did we miss any lighting fixtures?","Do the dots on my sketch line up?",
    "Which entries in this PDF index are missing?","Start a new account.","Sketch one light for this office.",
    "Check the electrical panel schedule.","Check the domestic hot water schedule.",
    "Lay out the data outlets in the call center.","Start a meeting about an existing Revit project.",
    "Check for duplicate links on the project website.","Get our project manager started on invoicing."]){
    assert.doesNotMatch(designScope(request),/fixture_schedule|water_fixtures|project_register|project_intake|water_layout|office_concept/,request)
  }
  const office="Sketch the mechanical and electrical design for our office. Pair power and data at each station."
  assert.match(designScope(office),/office_concept/)
  assert.doesNotMatch(designScope(office),/data_catalog/)
  assert.match(designScope(office+" Include a telecom inventory."),/data_catalog/)
  const water="Lay out cold water distribution from the floor valve to the sinks."
  assert.match(designScope(water),/water_layout/)
  assert.doesNotMatch(designScope(water),/pipe_isolation/)
  assert.match(designScope(water+" Find missing isolation valves."),/pipe_isolation/)
  for(const brief of ["Check the title block margins for sheet fit. No prints.",
    "Lay out the sheet set using measured views. Don't create or print sheets."]){
    assert.doesNotMatch(designScope(brief),/project_register/)
    assert.match(designScope(brief),/project_sheets/)
  }
})

test("a complete package at the task bound fits or requests a smaller closed scope",()=>{
  const p=plan();
  p.tasks=Array.from({length:48},(_,i)=>step("r"+i,"read",["arc"]));
  const x=run(p);
  assert.equal(x.rows.length,48);
  assert.equal(x.parallel.length,3);
  const keys=Array.from({length:12},(_,i)=>"s".repeat(60)+i);
  p.sources=keys.map(key=>({key,revision:null}));
  p.tasks.forEach(t=>{t.sources=keys;});
  assert.throws(()=>run(p),/No rows were dropped/);
});
