import assert from "node:assert/strict";
import {test} from "node:test";
import {stationReconciliation, type BankMark,type StationTarget} from "../src/equipment/station_alignment.js";
import {generalPowerGuidance} from "../src/equipment/general_power.js";
import { analyzePower } from "../src/equipment/analyze_power.js";

const items:BankMark[]=[
 {key:"print",kind:"duplex",source:"normal",aff:16,along:0,usb:false,assigned:"printer"},
 {key:"low",kind:"quad",source:"normal",aff:16,along:9,usb:false},
 {key:"usb",kind:"duplex",source:"normal",aff:39,along:16,usb:true},
 {key:"other",kind:"duplex",source:"emergency",aff:39,along:26,usb:false}
];
const office:StationTarget={space:"east",floor:"A",printerCount:1,desktopCount:1,singleWorktop:true,marks:items,
  placeholders:[
   {key:"infer-low",duty:"workstation",eligible:["low"]},
   {key:"infer-high",duty:"desk access",eligible:["usb","other"]}
  ]};
const peer={...office,space:"west",floor:"B",marks:items.map((q,i):BankMark=>({
 ...q,key:q.key+"-example",along:-q.along,assigned:(["printer","workstation","desk access",undefined] as const)[i]
}))};

test("mirror a group once and claim only the two distinct unreserved points",()=>{
 const answer=stationReconciliation(office,[peer]);
 assert.deepEqual(answer?.changes,[
   {remove:"infer-low",use:"low",duty:"workstation"},
   {remove:"infer-high",use:"usb",duty:"desk access"}
 ]);
 assert.equal(office.marks.length,4);
 assert.match(generalPowerGuidance("Review workstation outlets"),/desk returns/i);
});

test("mixed service, reserved power, uncertain shape and isolated desks prevent transfer",()=>{
 for(const t of [{...office,singleWorktop:false},{...office,desktopCount:2},
  {...office,marks:items.slice(1)},{...office,marks:[...items,{...items[1]!,key:"extra"}]},
  {...office,marks:items.map(m=>({...m,usb:false}))},
  {...office,marks:items.map(m=>m.key==="low"?{...m,assigned:"reserved" as const}:m)},
  {...office,marks:items.map(m=>({...m,aff:m.aff+7}))},
  {...office,marks:items.map(m=>({...m,source:"normal" as const}))},
  {...office,placeholders:[{...office.placeholders[0]!,eligible:[]}]},
 ]) assert.equal(stationReconciliation(t,[peer]),null);
 assert.equal(stationReconciliation(office,[]),null);
 assert.throws(()=>stationReconciliation(office,[{...peer,floor:" a "}]),/target/);
 assert.throws(()=>stationReconciliation(office,[{...peer,marks:items}]),/target/);
});

test("abstain on disagreement and reject duplicate or invalid evidence",()=>{
 const other={...peer,space:"south",marks:peer.marks.map((m,i)=>i>=2?
   {...m,key:m.key+"-alt",assigned:i===3?"desk access" as const:undefined}:m)};
 assert.equal(stationReconciliation(office,[other,peer]),null);
 assert.throws(()=>stationReconciliation({...office,marks:[...items,items[0]!]},[peer]),/invalid/);
 assert.throws(()=>stationReconciliation({...office,marks:[{...items[0]!,aff:NaN}]},[peer]),/invalid/);
 assert.throws(()=>stationReconciliation({...office,placeholders:[...office.placeholders,office.placeholders[0]!]},[peer]),/invalid/);
});

function move(movement:object) {
  const {placeholders:unused,singleWorktop:flag,...fixed}=peer;
  const result=analyzePower({method:"worktop",items:[{target:{...office,movement},examples:[fixed]}]});
  assert.ok("rows" in result);
  return result.rows[0] as {changes:unknown[];retain:string[]};
}

test("unconfirmed travel blocks retirement while accessible stationary user power is independent",()=>{
  assert.deepEqual(move({}).retain,["infer-low","infer-high"]);
  const access=move({stationaryAccess:["usb"]});
  assert.deepEqual(access.changes,[{remove:"infer-high",use:"usb",duty:"desk access"}]);
  assert.deepEqual(access.retain,["infer-low"]);
  assert.deepEqual(move({stationaryAccess:["other"]}).changes,[]);
});

test("check drive provision and lead travel against the exact eligible low",()=>{
  const coordinatedLow={mark:"low",leadEvidence:"Manufacturer harness detail",driveEvidence:"Separate power module"};
  assert.deepEqual(move({coordinatedLow}).retain,["infer-high"]);
  assert.throws(()=>move({coordinatedLow:{...coordinatedLow,mark:"print"}}));
  assert.throws(()=>move({coordinatedLow:{...coordinatedLow,driveEvidence:" "}}));
  assert.throws(()=>move({stationaryAccess:["usb","usb"]}));
  assert.throws(()=>move({stationaryAccess:["print"]}));
});
