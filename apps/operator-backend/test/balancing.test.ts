import assert from "node:assert/strict";
import test from "node:test";
import {
  balancingInput, balancingStudy, evaluateBalancing, guidance,
  type BalancingInput, type BalancingNode, type BalancingPort
} from "../src/balancing/index.js";

type Kind = BalancingNode["kind"];

// Terminal -> service equipment order. IDs describe physical connectivity only.
function graph(...chains: number[][]) {
  const map = new Map<number, BalancingNode>();
  function node(id: number, kind?: Kind, family?: string) {
    const n: BalancingNode = map.get(id) ?? { id, kind: "duct", ports: [] };
    if (kind) n.kind = kind;
    if (family) n.family = family;
    map.set(id, n);
    return n;
  }
  function wire(a: BalancingNode, b: BalancingNode) {
    const i = a.ports.length, j = b.ports.length;
    a.ports.push({ id:i, refs:[{ id:b.id, port:j }] });
    b.ports.push({ id:j, refs:[{ id:a.id, port:i }] });
  }
  for (const chain of chains) {
    for (let i=1; i<chain.length; i++) wire(node(chain[i-1]), node(chain[i]));
  }
  function port(id: number, neighbor: number): BalancingPort {
    return node(id).ports.find(p => p.refs[0]?.id === neighbor)!;
  }
  function input(options: Partial<BalancingInput> = {}) {
    return { nodes:[...map.values()], ...options };
  }
  function run(options: Partial<BalancingInput> = {}) {
    return evaluateBalancing(balancingInput.parse(input(options)));
  }
  return { node, port, map, input, run, one:(options?:Partial<BalancingInput>) => run(options).terminals[0] };
}

function branch() {
  const g = graph([1,3,4,10,11,90],[2,5,10]);
  g.node(1, "terminal");
  g.node(2, "terminal");
  g.node(10, "fitting", "Tee");
  g.node(90, "equipment", "Supply fan");
  return g;
}

const criteria = { upstreamClearanceIn: 6, downstreamClearanceIn: 3, damperLengthIn: 8 };
const note = (text: string) => ({ terminalIds:[1], ref:"Device schedule, specific row", text });

test("a shared trunk damper serves neither independent run and unselected devices still affect the boundary", () => {
  const g = branch();
  g.node(11,"accessory","Manual volume damper");
  const out = g.run();
  assert.equal(out.summary.missing, 2);
  assert.equal(out.summary.proposedQuantity, 2);
  assert.equal(out.summary.distinctManual, 0);
  assert.deepEqual(out.terminals.map(t => t.suggestion?.segmentId),[4,5]);
  const one = g.one({terminalIds:[1]});
  assert.deepEqual(one.path,[1,3,4,10]);
  assert.equal(one.boundary.siblingId,2);
  assert.equal(one.boundary.feederId,90);
  assert.equal(one.suggestion?.pointFt,undefined);
  assert.equal(g.run({terminalIds:[1]}).summary.requested,1);
});

test("upstream means toward the junction, including a return or exhaust device", () => {
  const g=branch();
  g.node(4).lengthFt=4;
  Object.assign(g.port(4,10),{x:5,y:-1,z:2,direction:"Out",system:"ExhaustAir"});
  Object.assign(g.port(4,3),{x:1,y:-1,z:2,direction:"In",system:"ExhaustAir"});
  Object.assign(g.port(10,4),{direction:"In",system:"ExhaustAir"});
  Object.assign(g.port(10,5),{direction:"In",system:"ExhaustAir"});
  Object.assign(g.port(10,11),{direction:"Out",system:"ExhaustAir"});
  const a=g.one({criteria});
  assert.equal(a.status,"missing");
  assert.equal(a.suggestion?.upstreamPort,g.port(4,10).id);
  assert.deepEqual(a.suggestion?.pointFt,[5-10/12,-1,2]);
  assert.equal(g.one({criteria,incomplete:true}).suggestion?.pointFt,undefined);
  g.node(4).lengthFt=6;
  assert.equal(g.one({criteria}).suggestion?.pointFt,undefined);
  g.node(4).lengthFt=1;
  assert.equal(g.one({criteria}).suggestion?.segmentId,3);
  g.node(3,"flex");
  assert.equal(g.one({criteria}).suggestion,undefined);
  assert.equal(g.one({criteria}).quantity,1);
});

test("flex, elbow, transition and two-port takeoff with integral manual balancing trace as one dedicated path", () => {
  const g=graph([1,3,4,5,6,7,10,90],[2,10]);
  g.node(1,"terminal");
  g.node(2,"terminal");
  g.node(90,"equipment");
  g.node(3,"flex");
  g.node(4,"fitting","Elbow");
  g.node(5,"fitting","Transition");
  g.node(7,"fitting","Takeoff with manual balancing damper");
  // The tee is a side port on a duct, not a separate fitting.
  const out=g.run();
  assert.equal(out.terminals[0].status,"manual");
  assert.deepEqual(out.terminals[0].manualIds,[7]);
  assert.equal(out.terminals[1].status,"missing");
  assert.equal(out.terminals[1].suggestion,undefined);
  assert.equal(out.summary.proposedQuantity,1);
  g.node(7,"fitting","Takeoff");
  g.node(3,"accessory","MVD");
  assert.equal(g.one().checkUpstreamSegmentId,6);
  g.node(5,"accessory","Manual damper");
  const duplicate=g.run();
  assert.equal(duplicate.summary.manual,1);
  assert.equal(duplicate.summary.distinctManual,2);
  assert.equal(duplicate.terminals[0].quantity,0);
  assert.match(duplicate.terminals[0].reason,/duplication/);
});

test("damper function needs positive evidence and a fitting at a junction does not prove a particular leg", () => {
  const g=branch();
  for (const name of ["Fire Smoke Damper", "Control damper - motorized", "Backdraft Damper",
    "Combination FSD", "Pressure relief damper", "Isolation damper", "Automatic volume damper"]) {
    g.node(3,"accessory",name);
    assert.equal(g.one().status,"missing",name);
  }
  g.node(3,"accessory","Volume Damper");
  const claim = { id:3, ref:"Verified selected type detail", role:"manual" as const };
  assert.equal(g.one().status,"uncertain");
  assert.equal(g.one({evidence:[claim]}).status,"manual");
  assert.equal(g.one({evidence:[{...claim,role:"other"}]}).status,"missing");
  g.node(3,"accessory","Fire Damper");
  assert.equal(g.one({evidence:[claim]}).status,"uncertain");
  g.node(3,"accessory","Sound attenuator").mark="MVD";
  assert.equal(g.one().status,"missing");
  g.node(10,"fitting","Damped tee with manual balancing damper");
  assert.equal(g.one().status,"uncertain");
  assert.equal(g.one().junctionDevice?.id,10);
  assert.equal(g.one().quantity,null);
});

test("collapse a proven capped leg, never borrow a manual in a dead stub", () => {
  const g=graph([1,3,4,5,6,90],[4,7,8]);
  g.node(1,"terminal");
  g.node(90,"equipment");
  g.node(4,"fitting","Tee");
  g.node(7,"accessory","Balancing damper");
  g.node(8,"fitting","End cap");
  let t=g.one();
  assert.equal(t.cappedBranches,1);
  assert.deepEqual(t.path,[1,3,4,5,6,90]);
  assert.equal(t.status,"missing");
  assert.equal(t.suggestion?.segmentId,6);
  g.node(5,"accessory","MVD");
  assert.deepEqual(g.one().manualIds,[5]);
  g.node(8,"fitting","Tee");
  t=g.one();
  assert.equal(t.status,"uncertain");
  assert.equal(t.quantity,null);
});

test("separate networks with coincident endpoints, disconnected ends and mismatched systems", () => {
  const g=graph([1,3,4,90],[2,5,91]);
  g.node(1,"terminal");
  g.node(2,"terminal");
  g.node(90,"equipment");
  g.node(91,"equipment");
  g.node(5,"accessory","Manual volume damper");
  for (const n of g.map.values()) for (const p of n.ports) Object.assign(p,{x:0,y:0,z:0});
  assert.deepEqual(g.run().terminals.map(t => t.status),["missing","manual"]);
  g.port(3,4).system="ReturnAir";
  g.port(4,3).system="SupplyAir";
  assert.equal(g.one().boundary.kind,"conflict");
  g.port(4,3).system="ReturnAir";
  g.port(4,90).system="SupplyAir";
  assert.equal(g.one().status,"uncertain");
  g.port(3,4).refs=[];
  assert.equal(g.one().boundary.kind,"open");
  assert.equal(g.one().suggestion,undefined);
});

test("loops, incomplete reciprocal ports, multiple feeds and unproven tees are not quantity decisions", () => {
  const ring=graph([1,3,4,5,6,3],[4,90]);
  ring.node(1,"terminal");
  ring.node(90,"equipment");
  assert.equal(ring.one().boundary.kind,"loop");
  assert.equal(ring.one().quantity,null);
  const g=branch();
  g.node(2,"equipment");
  assert.equal(g.one().boundary.kind,"conflict");
  g.node(2,"terminal");
  g.node(90,"terminal");
  assert.equal(g.one().boundary.kind,"unwitnessed");
  g.node(90,"equipment");
  g.port(3,1).refs[0].port=99;
  assert.equal(g.one().boundary.kind,"conflict");
  g.port(3,1).incomplete=true;
  assert.equal(g.one().boundary.kind,"incomplete");
});

test("retain a witnessed damper on a directional partial read but hold a missing addition until the feeder is known", () => {
  const g=branch();
  g.map.delete(90);
  assert.equal(g.one().boundary.kind,"incomplete");
  g.port(10,4).direction="Out";
  g.port(10,5).direction="Out";
  g.port(10,11).direction="In";
  assert.equal(g.one().boundary.kind,"partial");
  assert.equal(g.one().boundary.cutId,90);
  assert.equal(g.one().quantity,null);
  g.node(3,"accessory","Manual balancing damper");
  assert.equal(g.one().status,"manual");
  assert.equal(g.one().routeComplete,false);
  assert.equal(g.one().suggestion,undefined);
});

test("scope face-adjustable provisions by air device, guard negations and do not label them installed", () => {
  const g=branch();
  for (const text of ["OBD","O.B.D.","Provide opposed blade damper","FACE ADJUSTABLE DAMPER"]) {
    const out=g.run({notes:[note(text)]});
    assert.equal(out.summary.obd,1,text);
    assert.equal(out.summary.manual,0);
    assert.equal(out.summary.missing,1);
    assert.equal(out.terminals[0].quantity,0);
    assert.equal(out.terminals[1].quantity,1);
  }
  for (const text of ["No OBD","OBD where indicated","OBD or branch damper","OBD optional","OBD motorized","See schedule"]) {
    assert.equal(g.one({notes:[note(text)]}).status,"uncertain", text);
  }
  assert.equal(g.one({notes:[note("OBD"),note("Provide manual balancing damper")]}).status,"uncertain");
  g.node(1,"terminal","Grille with OBD");
  assert.equal(g.one().status,"uncertain");
  g.node(3,"accessory","Manual duct balancing damper");
  const t=g.one({notes:[note("OBD")]});
  assert.equal(t.status,"manual");
  assert.match(t.reason,/Reconcile/);
  assert.equal(t.notes?.[0].clause,"face");
});

test("single outlet defaults to terminal-unit balancing with scope-specific overrides", () => {
  const g=graph([1,3,90],[90,91]);
  g.node(1,"terminal");
  g.node(90,"equipment","Single duct VAV");
  g.port(90,3).direction="Out";
  g.port(90,3).system="SupplyAir";
  g.port(90,91).direction="In";
  const notes=[note("Balancing dampers are not required downstream of terminal units serving a single air device.")];
  assert.equal(g.one().status,"exception");
  assert.deepEqual(g.one().terminalUnitBalance,{id:90,basis:"one_device"});
  assert.equal(g.one().quantity,0);
  assert.equal(g.one().suggestion,undefined);
  assert.equal(g.one({singleUnitPolicy:"note_only"}).status,"missing");
  assert.equal(g.one({singleUnitPolicy:"require_damper"}).status,"missing");
  assert.equal(g.one({notes:[note("Provide a manual balancing damper.")]}).status,"missing");
  assert.equal(g.one({notes,singleUnitPolicy:"require_damper"}).status,"uncertain");
  assert.equal(g.one({notes}).status,"exception");
  assert.deepEqual(g.one({notes}).terminalUnitBalance,{id:90,basis:"scoped_note"});
  assert.equal(g.one({notes}).quantity,0);
  g.port(90,91).direction="Bidirectional";
  assert.equal(g.one({notes}).status,"uncertain");
  g.port(90,91).direction="Out";
  assert.equal(g.one({notes}).status,"uncertain");
  g.port(90,91).direction="In";
  g.node(90,"equipment","Air handling unit");
  assert.equal(g.one({notes}).status,"uncertain");
  const b=branch();
  b.node(90,"equipment","VAV terminal");
  assert.equal(b.one({notes}).status,"missing");
});

test("input bounds and method scoping protect incomplete and ambiguous requests", () => {
  const g=branch();
  assert.equal(balancingStudy.single,true);
  assert.equal(g.one({terminalIds:[309]}).status,"uncertain");
  assert.throws(()=>g.run({notes:[note("OBD")],terminalIds:[2]}),/Scope/);
  assert.throws(()=>g.run({terminalIds:[1,1]}),/distinct/);
  assert.throws(()=>g.run({evidence:[{id:3,role:"manual",ref:"check"}]}),/Cite/);
  assert.throws(()=>g.run({nodes:[g.node(1),g.node(1)]}),/unique/);
  assert.equal(balancingInput.safeParse({...g.input(),globalOBD:true}).success,false);
  assert.equal(balancingInput.safeParse(g.input({terminalIds:[1,2,3,4,5,6,7]})).success,false);
  assert.equal(balancingInput.safeParse(g.input({criteria:{...criteria,damperLengthIn:0}})).success,false);
  for (const text of ["Check balancing dampers","Check every diffuser for a damper","Add dampers to air devices",
    "Review the two groups of air devices for balancing", "Verify that each grille can be individually balanced",
    "Review balancing provisions at supply diffusers", "Which registers need an OBD?", "Find missing manual volume control dampers", "Check dampers at branch takeoffs"]) {
    assert.match(guidance(text), /air_balance/, text);
  }
  for (const text of ["Route domestic hot water", "Rename this damper", "Check fire smoke dampers",
    "Check fire dampers at diffusers", "Show me the damper schedule", "Rename all manual volume dampers",
    "Check the air devices in the balancing report", "Check diffusers and piping for balancing valves",
    "Check whether these air terminals have balanced CFM totals", "Add a supply diffuser", "Check smoke dampers in branched ducts", "Color the air devices"]) {
    assert.equal(guidance(text),"",text);
  }
});

test("six long traces keep a bounded answer and preserve both ends", () => {
  const paths = Array.from({length:6}, (_,i) => Array.from({length:90},(_,j) => i*100+j+1));
  const g=graph(...paths);
  for (const p of paths) {
    g.node(p[0],"terminal");
    g.node(p[89],"equipment");
    for (const id of p.slice(1,89)) g.node(id,"accessory","Manual volume damper");
  }
  const out=g.run();
  assert.ok(Buffer.byteLength(JSON.stringify(out)) <= 24*1024);
  assert.equal(out.summary.manual,6);
  assert.equal(out.summary.distinctManual,528);
  assert.equal(out.terminals[0].pathOmitted,66);
  assert.equal(out.terminals[0].path.at(-1),90);
});

test("unknown adapters cannot conceal a different system in series or at a split", () => {
  const g=branch();
  g.node(1).system="SupplyAir";
  g.node(90).system="ReturnAir";
  assert.equal(g.one().boundary.kind,"conflict");
  g.node(90).system="SupplyAir";
  assert.equal(g.one().status,"missing");
  g.node(4).system="ExhaustAir";
  assert.equal(g.one().boundary.kind,"conflict");
  assert.equal(g.one().quantity,null);
});

test("retain a possible manual device on a multiport assembly with a capped leg for review", () => {
  const g=graph([1,3,4,90],[4,5]);
  g.node(1,"terminal");
  g.node(4,"fitting","Splitter with manual damper");
  g.node(5,"fitting","EndCap");
  g.node(90,"equipment");
  assert.equal(g.one().quantity,null);
  assert.equal(g.one().junctionDevice?.id,4);
});

test("locally witnessed manual survives a distant disconnection but never a missing second peer",()=>{
  const g=graph([1,2,3,4]);
  g.node(1,"terminal");
  g.node(2,"fitting","Manual volume damper");
  g.node(4).ports.push({id:3,refs:[]});
  const r=g.one();
  assert.equal(r.status,"uncertain");
  assert.equal(r.quantity,null);
  assert.equal(r.provision,"manual");
  assert.equal(r.routeComplete,false);
  assert.equal(g.run().summary.localProvision,1);
  assert.equal(g.one({notes:[{terminalIds:[1],text:"OBD",ref:"Applicable row"}]}).provision,"manual_and_face");
  g.port(2,3).refs=[];
  assert.equal(g.one().provision,"unresolved");
});

test("do not credit a damper on a loop, crossed flow or open cap",()=>{
  const loop=graph([1,2,3,4,5,3]);
  loop.node(1,"terminal");
  loop.node(2,"fitting","Manual balancing damper");
  assert.equal(loop.one().provision,"unresolved");
  const g=graph([1,2,3]);
  g.node(1,"terminal");
  g.node(2,"accessory","Manual volume damper");
  g.node(3,"fitting","End Cap");
  assert.equal(g.one().provision,"unresolved");
  g.node(3,"duct");
  g.port(2,3).direction="In";
  g.port(3,2).direction="In";
  assert.equal(g.one().provision,"unresolved");
});

test("exhaust valve on a single verified air device and negative equipment and shared-leg controls",()=>{
  const g=graph([1,3,90],[90,91]);
  g.node(1,"terminal");
  g.node(90,"equipment","Exhaust VAV box");
  g.port(90,3).direction="In";
  g.port(90,3).system="ExhaustAir";
  g.port(90,91).direction="Out";
  g.port(90,91).system="ExhaustAir";
  assert.equal(g.one().status,"exception");
  g.port(90,91).refs=[];
  assert.equal(g.one().status,"uncertain");
  g.node(90,"equipment","Exhaust fan");
  assert.equal(g.one().status,"missing");
  const b=branch();
  b.node(90,"equipment","VAV terminal");
  assert.equal(b.one().status,"missing");
  assert.equal(b.one().nextCheck,"dedicated_run");
});

test("manual volume adjustment on a rated assembly needs option evidence and cannot be relabelled OBD",()=>{
  const g=branch();
  for(const wording of ["Volume adjustable link fire damper","VOLUME ADJUSTIBLE LINK FIRE DAMPER",
     "Fusible volume adjustment control","Radiation damper with a volume adjustable fusible link"]){
    const t=g.one({notes:[note(wording)]});
    assert.equal(t.status,"uncertain");
    assert.equal(t.volumeOption,"scoped_note");
    assert.equal(t.provision,"unresolved");
    assert.equal(t.nextCheck,"device_or_note");
    assert.equal(t.quantity,null);
  }
  for(const msg of ["Fusible link","Fire damper","No volume adjustable link fire damper",
      "Fusible volume adjustment control optional","Volume adjustable link fire damper where indicated",
      "Automatic volume adjustable link damper","Replace existing volume adjustable link fire damper"]){
    const t=g.one({notes:[note(msg)]});
    assert.equal(t.volumeOption,undefined);
    assert.equal(t.provision,"unresolved");
  }
  g.node(1).typeRemarks="Volume adjustable link fire damper";
  assert.equal(g.one().volumeOption,"type_remark");
  const conflict=g.one({notes:[note("OBD")]});
  assert.equal(conflict.status,"uncertain");
  assert.equal(conflict.volumeOption,undefined);
  assert.equal(conflict.provision,"unresolved");
  assert.equal(g.run().terminals[1].status,"missing");
  g.node(4,"accessory","Manual volume damper");
  assert.equal(g.one().provision,"manual");
  assert.equal(g.one().volumeOption,undefined);
});
