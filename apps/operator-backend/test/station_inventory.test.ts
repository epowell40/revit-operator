import test from "node:test";
import assert from "node:assert/strict";
import { desktopMonitors, stationInventory, type StationProduct } from "../src/equipment/station_inventory.js";
import { analyzePower } from "../src/equipment/analyze_power.js";

test("count monitors from the named kit, never a dimension, suffix or optional accessory",()=>{
  for (const [name,n] of [
    ["Desktop Computer, 2 Monitors, Keyboard, Mouse",2],["Imaging desktop PC with four displays",4],
    ["PACS Desktop Computer, 1 Monitor, Keyboard, Mouse 3",1],["PC dual monitor",2],["Desktop_Computer_3_Monitors",3]
  ] as const)assert.equal(desktopMonitors(name),n);
  for(const name of ["Desktop 22 inch", "24 Monitor", "Desk PC","PC, Monitor","2 desktop PCs, 3 monitors",
    "2 Desktop Computer, 1 Monitor","PC 24 monitors","PC 3 displays, 2 optional","PC two OR three monitors",
    "PC, 0 monitors","Integrated PC 1 monitor","Future desktop PC, 1 monitor","PC with 1 monitors",
    "PC 1 monitor PC 1 monitor","Dual PC 2 monitors","Printer 3","Desktop PC four screens?"])
    assert.equal(desktopMonitors(name),null);
});

const top:StationProduct={key:"top",role:"component",componentOf:"frame",label:"work surface"};
const frame:StationProduct={key:"frame",role:"component",componentOf:"base",label:"table support"};
const base:StationProduct={key:"base",role:"table",label:"height adjustable table",motor:"powered",evidence:"confirmed product sheet"};
const pc:StationProduct={key:"computer",role:"computer",label:"Desktop PC with 2 monitors"};
test("each adjustable desk contributes one drive while independently hosted devices remain separate",()=>{
  const q={products:[pc,top,base,frame,{key:"printer",role:"printer" as const,label:"color printer"}]};
  const inventory=stationInventory(q);
  assert.deepEqual(inventory.items.map(s=>[s.index,s.estimatedPlugs,s.components]),[[0,3,[]],[2,1,[1,3]],[4,1,[]]]);
  const result=analyzePower({method:"station_inventory",items:[q]});
  assert.ok("rows" in result);
  assert.deepEqual(result.rows,[inventory]);
});

test("unknown drive, label conflicts and malformed assemblies remain open",()=>{
  const check=(...products:StationProduct[])=>stationInventory({products}).items[0]!.estimatedPlugs;
  assert.equal(check({...base,motor:undefined,evidence:undefined}),null);
  assert.equal(check({...base,motor:"manual"}),0);
  assert.equal(check({...base,label:"manual adjustable desk"}),null);
  assert.equal(check({...pc,label:"Desktop, monitor count uncertain"}),null);
  for(const items of [[pc,pc],[frame],[frame,{...top,key:"base"}],[{...base,evidence:undefined}],
      [{...pc,componentOf:"base"},base],[{...pc,evidence:"sheet",motor:"powered" as const}],
      [{...frame,componentOf:undefined}],[{...top,componentOf:"top"}]])
    assert.throws(()=>check(...items));
});
