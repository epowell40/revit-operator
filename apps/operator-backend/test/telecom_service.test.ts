import assert from "node:assert/strict";
import test from "node:test";
import { analyzeDesignStudy, designStudyGuidance, DESIGN_STUDY_TOOL } from "../src/design/study.js";
import { spaceInventory, catalogFromRooms } from "../src/design/space_input.js";
import { analyzeDesignInput } from "../src/assignments/design_read_input.js";
import { desktopNativeModelTools, desktopNativeToolContract } from "../src/assignments/desktop_native_tools.js";
import { POWER_SURVEY_TOOL } from "../src/equipment/power_survey.js";
import { studies } from "../src/telecom/index.js";

const box = (ports: string[] | null, patch: object = {}) => ({ role: "outlet", ports, ...patch });
const power = box(["PowerCircuit"], { label: "Wall-mounted TV" });
const data = box(["Data"], { label: "Standard wall connection" });
const document = (service: string) => [{ source: "detail", ref: "Install detail 7", service }];
const review = (required: string, family: object) => studies.data_service.calculate(
  studies.data_service.input.parse({ key: "host:34", required, family }));

test("family function takes precedence over a service label or the connected device", () => {
  for (const label of ["TV", "Workstation - data outlet", "Projector A/V", "RJ45", "Panel", "Read me as data"]) {
    const f = { ...power, label };
    assert.equal(review("power", f).basis, "typed_port");
    for (const duty of ["av", "data"]) {
      assert.equal(review(duty, f).supported, false);
      assert.equal(review(duty, f).basis, "power_only");
      const conflict = review(duty, { ...f, documented: document(duty) });
      assert.equal(conflict.supported, false);
      assert.equal(conflict.basis, "resolve_conflict");
    }
  }
  for (const role of ["equipment", "annotation", "unknown"]) {
    const f = box(["PowerCircuit", "Data"], { role, documented: document("av") });
    for (const duty of ["av", "data", "power"]) assert.equal(review(duty, f).supported, false);
  }
});

test("only an identified provision supports the requested service, including documented empty boxes", () => {
  for (const source of ["legend", "detail", "active_parameter", "schedule"]) {
    const documented = [{ service: "av", ref: "A6", source }];
    for (const ports of [[], ["Communication"]]) {
      const f = box(ports, { documented });
      assert.equal(review("av", f).basis, "documented_rough_in");
      assert.equal(review("av", f).ref, "A6");
      assert.equal(review("data", f).supported, false);
      assert.equal(review("power", f).supported, false);
    }
  }
  assert.equal(review("data", box([], { documented: document("data") })).supported, true);
  assert.equal(review("power", box([], { documented: document("power") })).supported, true);
  assert.equal(review("data", box(null, { documented: document("data") })).supported, false);
  assert.equal(review("data", box(["Data"], { portCount: 8 })).basis, "incomplete_ports");
  assert.equal(review("data", box(["Data"], { disabled: ["data"] })).basis, "inactive_service");
  assert.equal(review("av", box([], { disabled: ["av"], documented: document("av") })).supported, false);
  assert.equal(review("data", box([], { label: "DATA JACK" })).supported, false);
  for (const tag of ["Communication", "Controls", "NurseCall", "Telephone", "Data port", "system=Data"]) {
    assert.equal(review("data", box([tag])).supported, false);
  }
  for (const tag of ["PowerCircuit", "PowerBalanced", "PowerUnBalanced"]) {
    const f = box([tag, "Data"]);
    assert.equal(review("power", f).supported, true);
    assert.equal(review("data", f).supported, true);
    assert.equal(review("av", f).supported, false);
  }
});

test("service study is discoverable, bounded and inert", () => {
  assert.ok(DESIGN_STUDY_TOOL.inputSchema.properties.method.enum.includes("data_service"));
  const method = "data_service";
  const schema: any = analyzeDesignStudy({ method });
  assert.match(schema.note, /No route/);
  const item = { key: "service point", required: "data", family: data };
  const result: any = analyzeDesignInput({ method, items: [item, { ...item, key: "other", family: power }] },
    () => { throw Error("No native action or retained model read expected."); });
  assert.deepEqual(result.rows.map((r: any) => r.supported), [true, false]);
  for (const family of [box(["Data"], { active: true }), box([], { documented: [{ service: "data", source: "label", ref: "A" }] }),
    box([], { documented: [{ service: "data", source: "legend", ref: " " }] }), box(Array(65).fill("Data"))]) {
    assert.throws(() => analyzeDesignStudy({ method, items: [{ ...item, family }] }));
  }
  assert.throws(() => analyzeDesignStudy({ method, items: [item], shared: { required: "power" } }));
});

const face = { room: "lab", face: "north", verified: true, lengthIn: 180, bottomIn: 0, topIn: 104, gapIn: 2, checkExistingIn: 10 };
const paired = { key: "P", kind: "power", xIn: 80, widthIn: 4, heightIn: 4, affIn: 57, family: power };
const serving = { ...paired, key: "S", kind: "data", xIn: 86, serves: "unit" };
const target = { endpoint: "unit", duty: "requested", power: "P", xIn: 80, widthIn: 4, heightIn: 4, reachIn: 16, mode: "align" };
const plan = (targets: object[], existing: object[]) => studies.data_rough_in.calculate(
  studies.data_rough_in.input.parse({ ...face, targets, existing }));

test("geometry cannot repair a wrong existing service or borrow the proposed family's ports", () => {
  assert.equal(plan([target], [paired, serving]).rows[0].action, "hold");
  assert.match(plan([{ ...target, family: data }], [paired, serving]).rows[0].reason!, /power_only/);
  const valid = plan([{ ...target, signal: "data", family: power }], [paired, { ...serving, family: data }]);
  assert.equal(valid.rows[0].action, "reuse");
  assert.equal(valid.rows[0].outletBasis, "typed_port");
  const candidate = plan([{ ...target, signal: "av", family: box([], { documented: document("av") }) }], [paired]);
  assert.equal(candidate.rows[0].action, "propose");
  assert.equal(candidate.rows[0].outletBasis, "documented_rough_in");
  for (const f of [data, undefined]) {
    assert.equal(plan([{ ...target, signal: "data", family: data }], [{ ...paired, family: f }]).rows[0].action, "hold");
  }
  assert.equal(plan([{ ...target, signal: "av" }], [paired]).rows[0].action, "hold");
  const untyped = plan([target], [paired, { ...serving, family: undefined }]);
  assert.equal(untyped.rows[0].action, "reuse");
  assert.equal(untyped.rows[0].outletBasis, "geometry_only");
  assert.deepEqual(untyped.geometryOnly, ["unit"]);
});

test("reject only unsupported selections and retain real obstacles", () => {
  const right = { ...target, family: data, signal: "data" };
  const left = { ...right, endpoint: "other", mode: "fixed", xIn: 74, affIn: 57, family: power };
  const rows = plan([left, right], [paired]).rows;
  assert.deepEqual(rows.map(r => r.action), ["hold", "propose"]);
  assert.equal(rows[1].xIn, 74);
  const blocked = plan([right], [paired, { ...serving, xIn: 74, serves: undefined }]);
  assert.equal(blocked.rows[0].xIn, 86);
  const unresolved = plan([right], [paired, { ...serving, xIn: 74, family: box(null), serves: undefined }]);
  assert.equal(unresolved.rows[0].action, "hold");
});

test("screen service evidence before spatial matching without hiding leftovers", () => {
  const point = { key: "need", side: "inside", role: "printer", room: "lab", x: 10, y: 5 };
  const expected = [point], observed = [
    { ...point, key: "a", family: power }, { ...point, key: "b", family: data, x: 10.2 }, { ...point, key: "c" }
  ];
  const compare = (requiredService?: string) => studies.data_reconcile.calculate(studies.data_reconcile.input.parse({
    scope: "south", maxIn: 12, tieIn: 6, expected, observed, requiredService
  }));
  const answer = compare();
  assert.equal(answer.rows[0].observed, "b");
  assert.equal(answer.rows[0].status, "candidate");
  assert.deepEqual(answer.leftOver, ["a", "c"]);
  assert.deepEqual(answer.withheld, [{ key: "a", reason: "power_only" }, { key: "c", reason: "uninspected" }]);
  assert.equal(compare("av").rows[0].status, "no_candidate");
  assert.equal(compare("power").rows[0].observed, "a");
});

const packet = {
  schema: "operator.space-survey.v1", source: 0, level: 1, phase: 4, floorFt: 0, focus: "data",
  screened: 0, outside: 0, excluded: 0, adjacent: [], restricted: false,
  rooms: [{ id: 90, name: "Studio", number: "A", department: "", areaSqFt: 120,
    ringsFt: [[[0, 0], [12, 0], [12, 10], [0, 10]]], edgeOwners: [[1, 2, 3, 4]] }]
};
const screen = { id: 200, type: 40, category: "Specialty Equipment", label: "Wall TV", description: "Display",
  position: [4, 0, 4], center: [4, 0.2, 5], parent: -1, facing: [0, -1], joins: null };

test("retained room candidates do not promote service families to displays or new loads", () => {
  const items = [screen, ...["Electrical Fixtures", "OST_DataDevices", "Communication Devices", "Telephone Devices"]
    .map((category, i) => ({ ...screen, category, id: 201 + i }))];
  const survey = { ...packet, instances: items };
  const result: any = analyzeDesignStudy(spaceInventory("data_inventory", survey).input);
  assert.deepEqual(result.rows.map((r: any) => r.duty), ["likely", "hold", "hold", "hold", "hold"]);
  const schedule = { scope: "lab", revision: "1", rows: [{ ref: "L3", description: "Display", service: "wired" }] };
  const catalog: any = analyzeDesignStudy(catalogFromRooms([survey], schedule).input);
  assert.deepEqual(catalog.rows[0].totals, { requested: 1, likely: 0, hold: 4, skip: 0 });
  for (const label of ["TV outlet", "printer_receptacle", "Computer wall jack", "back-box for television"]) {
    const one = { endpoint: "work", observations: [{ ref: "x", source: "equipment", label }] };
    assert.equal(studies.data_inventory.calculate(studies.data_inventory.input.parse(one)).duty, "hold");
    const manual = { ...schedule, equipment: [{ ...one, description: "Display" }] };
    const { data_catalog } = studies;
    assert.equal(data_catalog.calculate(data_catalog.input.parse(manual)).groups[0].match, "check_endpoint");
  }
  const call = { endpoint: "bed", observations: [{ ref: "n", source: "plate", label: "TV control", service: "wired" }] };
  assert.equal(studies.data_inventory.calculate(studies.data_inventory.input.parse(call)).duty, "hold");
});

test("a genuine screen in an ambiguous category can be identified separately", () => {
  const profile = { type: screen.type, basis: "room sheet", widthIn: 48, heightIn: 24, bottomFromInsertionIn: 0,
    offsetIn: 8, affIn: 60, height: "fixed" };
  const display = (category: string, equipmentRef?: string) => {
    const item = { source: 0, surveys: [{ ...packet, instances: [{ ...screen, category }] }],
      profiles: [{ ...profile, equipmentRef }], reachIn: 12, plateIn: [4, 4] };
    const result: any = analyzeDesignStudy({ method: "data_display", items: [item] });
    return result.rows[0].candidates;
  };
  assert.equal(display("Specialty Equipment"), 1);
  assert.equal(display("Electrical Fixtures"), 0);
  assert.equal(display("Electrical Fixtures", "screen assembly section"), 1);
});

test("focused equipment service prompts get an early check, including single outlet requests", () => {
  for (const desktop of [false, true]) {
    for (const request of ["Add one data jack at this TV.", "Provide power and A/V behind the display.",
      "Mount a projector and coordinate its HDMI.", "Install power + data for each kiosk.", "Place a network outlet for the printer.",
      "Provide data behind the screen.", "Add a workstation with a power outlet and data."]) {
      assert.match(designStudyGuidance(request, desktop), /Before placing outlets.*data_service/);
    }
    for (const request of ["Export TV data.", "Find the televisions and circuit their power.",
      "Move this data outlet four inches.", "Place the low voltage lighting transformer.", "Add a TV schedule.", "Add a power and data legend.",
      "Place the data outlet label near the TV."]) {
      assert.equal(designStudyGuidance(request, desktop), "");
    }
  }
});

test("a short request retains deferred tool access and the exact service survey cue", () => {
  const request = "Add one data jack at this TV.";
  const runtime = { type: "function", name: "operator_run_dynamic_revit_program", inputSchema: {}, description: "executor" };
  const catalog = [DESIGN_STUDY_TOOL, POWER_SURVEY_TOOL, runtime] as any;
  const tools = desktopNativeModelTools(catalog, request);
  assert.ok(!tools.some(t => t.name === "native__operator_design_study"));
  assert.match(tools.find(t => t.name === "native__describe_tool")!.description!, /operator_design_study/);
  const describe = (tool: string) => desktopNativeToolContract(catalog, { tool });
  const service = describe("operator_survey_power");
  assert.equal(service.authorizationGranted, false);
  assert.match(service.tool.description!, /Schedule Level.*level basis.*without the level filter/);
  assert.equal(describe("operator_design_study").authorizationGranted, false);
  assert.equal(describe("operator_design_study").completion_eligible, false);
  assert.match(describe("operator_survey_power").tool.description!, /data_service.*power-only port list/);
});

test("brief pairs get fit guidance without adding service to a data-only assignment", () => {
  for (const desktop of [true, false]) {
    for (const request of ["Give the monitor power and data. Place it on the end wall.",
      "Provide data and power at these workstations.", "Add a TV with a duplex and a data jack."]) {
      const hint = designStudyGuidance(request, desktop);
      assert.match(hint, /prefer adjacent boxes at the same height/);
      assert.match(hint, /Respect specified locations and usable existing service/);
      assert.match(hint, /data_rough_in.*blockers.*plug depth/);
    }
    for (const request of ["Add a data outlet behind this TV.", "Put a receptacle at the printer.",
      "Place power and data labels for the TV.", "Provide a legend for workstations."]) {
      assert.doesNotMatch(designStudyGuidance(request, desktop), /prefer adjacent boxes/);
    }
  }
});
