import {test} from "node:test";
import assert from "node:assert/strict";
import {hospitalMatrix} from "../src/equipment/hospital_rooms.js";
import {fireAlarmGuidance} from "../src/equipment/fire_alarm.js";
const resolve=hospitalMatrix();
test("department, modifier and number do not erase the primary room use",()=>{
 for(const label of ["AII EXAM","exam 12 - A.I.I.","POS-Exam","P.O.S. Exam room","exam02","Examination Rm #8","Exam 6 - I.O.S. AII"])assert.equal(resolve(label).use,"exam",label);
 for(const label of ["PAT ROOM","patient patient","Pt. Rm 3","PATIENT ROOM ADA/AII"])assert.equal(resolve(label).use,"patient",label);
 for(const label of ["ICU 17","I.C.U.","Intensive Care Unit","NICU","ICU patient room"])assert.equal(resolve(label).use,"critical-care",label);
 assert.equal(resolve("P.O.S. EXAM").ambiguous,false);
 assert.deepEqual(resolve("P.O.S. EXAM").sizeTerms,["patient of size"]);
 assert.deepEqual(resolve("I.O.S. EXAM").sizeTerms,["individual of size"]);
 assert.deepEqual(resolve("POS terminal").sizeTerms,[]);
 assert.equal(resolve("POST OP").ambiguous,false);
 assert.deepEqual(resolve("Exam 6 - I.O.S. AII").modifiers,["IOS","AII"]);
});
test("staff and service spaces retain their own identity",()=>{
 for(const [label,use] of [["ICU corridor","circulation"],["ICU patient toilet","toilet"],["AII PAT TLT","toilet"],["ICU Nurse Station","care-team"],["Recovery Care Team","care-team"],["OR / IT Integration Closet 3","technical"],["TR/MDF","technical"],["TRIAGE","treatment"],["FIRE PUMP ROOM","fire-pump"],["fire pump room corridor","circulation"],["EXAM STORAGE","storage"],["Infusion workroom","work-area"],["ICU waiting","public"],["Examiner","unknown"],["","unknown"]]) assert.equal(resolve(label).use,use,label);
});
test("scoped overrides take precedence, conflicting aliases fail closed",()=>{
 const m=hospitalMatrix([["OBS.","patient"]],new Map([["linkA:1","office"]]));
 assert.equal(m("obs","linkA:1").use,"office");
 assert.equal(m("obs","linkB:1").use,"patient");
 assert.equal(m("OBSERVER").use,"unknown");
 assert.throws(()=>hospitalMatrix([["obs","exam"],["OBS.","recovery"]]));
});
test("Operator instructions separate counts, settings and pump evidence",()=>{
 const g=fireAlarmGuidance("Review fire alarm efficiency");
 for(const s of ["POS means patient of size","speaker-only","candela","pump controller","water motor gong"])assert(g.includes(s),s);
 assert.match(fireAlarmGuidance("fire pump monitoring"),/pump controller/);
 assert.equal(fireAlarmGuidance("water pump loads"),"");
});
