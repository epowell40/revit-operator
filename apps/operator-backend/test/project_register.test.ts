import {test} from "node:test";
import assert from "node:assert/strict";
import {designScope,analyzeDesignStudy,DESIGN_STUDY_TOOL} from "../src/design/study.js";
import {projectRegisterStudy as register} from "../src/project/project_register.js";

const obs=(number:string,extra={})=>({state:"visible",number,title:"Level 1",...extra});
const index=(number:string,extra={})=>({...obs(number),ref:"row "+number,...extra});
const page=(number:string,page=1,extra={})=>({...obs(number),document:"issued volume",page,paperIn:[36,24],paperFrame:"displayed",...extra});
const input=()=>({scope:"demo",revision:"B",indexCoverage:"complete",pageCoverage:"partial",
  index:[index("M-001"),index("M-002"),index("E-001")],
  pages:[page("M-001"),page("E-001",2,{rotation:90})]});
const calculate=(data:unknown)=>register.calculate(register.input.parse(data));

test("verify the printed list against observed title blocks with explicit partial coverage",()=>{
  assert.match(designScope("Compare the PDF drawing index to the title blocks"),/project_register/);
  assert(!designScope("Edit a panel schedule").includes("project_register"));
  assert.ok(DESIGN_STUDY_TOOL.inputSchema.properties.method.enum.includes("project_register"));
  const q=input(),r=calculate(q);
  assert.equal(r.authority,"none");
  assert.equal(r.summary.counts.numberMatches,2);assert.equal(r.total,1);
  assert.equal(r.summary.displayedPaper.rotations[90],1);
  assert.equal(r.rows[0].status,"index_only");assert.equal(r.rows[0].index?.number,"M-002");
  assert.equal(r.summary.pageCoverage,"partial");
  const result=analyzeDesignStudy({method:"project_register",items:[q]});
  assert("rows" in result);assert.deepEqual(result.rows,[r]);
  assert.ok(Buffer.byteLength(JSON.stringify(analyzeDesignStudy({method:"project_register"})))<24000);
});
test("preserve zeros, suffixes, punctuation, case and ambiguous or retired evidence",()=>{
  for(const name of ["M-01","M-001A","M001","m-001"]){
    const r=calculate({...input(),index:[index("M-001")],pages:[page(name)]});
    assert.deepEqual(r.rows.map(s=>s.status),["index_only","page_only"]);
  }
  const r=calculate({...input(),index:[index("M-001"),{ref:"different",state:"ambiguous",candidates:["M-001"]},
    {ref:"masked",state:"retired",number:"E-001"}]});
  assert.equal(r.rows[0].candidateElsewhere,true);assert.equal(r.summary.counts.pageOnly,1);
  assert.equal(r.summary.counts.numberMatches,1);
  assert.throws(()=>calculate({...input(),pages:[page("A"),page("B")]}),/physical page/);
  assert.throws(()=>calculate({...input(),index:[index("A"),index("A")]}),/index reference/);
  assert.throws(()=>calculate({...input(),index:[index("A",{state:"unreadable"})]}));
});
test("keep every duplicate distinct and distinguish incomplete titles from contradictory wording",()=>{
  const q={...input(),index:[index("A"),index("B",{firstLineOnly:true}),index("C"),index("D")],
    pages:[page("A"),page("A",2),page("B",3,{title:"Level 1 HVAC"}),page("C",4,{title:"Level 1."}),page("D",5,{title:"Level 1 demolition"})]};
  const r=calculate(q);
  assert.equal(r.summary.counts.duplicateGroups,1);
  assert.equal(r.rows.filter(v=>v.status==="duplicate").length,3);
  assert.deepEqual(r.summary.titles,{prefix_only:1,same_text:0,punctuation_difference:1,text_difference:1,unknown:0});
  assert.throws(()=>calculate({...q,offset:6}));
});
test("use the rotation exactly once and never guess an unknown paper frame",()=>{
  const pages=[page("A",1,{rotation:90}),page("B",2,{rotation:90,paperIn:[24,36],paperFrame:"stored"}),
    page("C",3,{rotation:90,paperFrame:undefined}),page("D",4,{paperFrame:"stored"})];
  const query={...input(),index:["A","B","C","D"].map(n=>index(n)),pages};
  const s=calculate(query);
  assert.deepEqual(s.summary.displayedPaper.orientations,{landscape:2,portrait:0,square:0,unknown:2});
  assert.equal(s.summary.displayedPaper.uncertainFrame,2);assert.equal(s.total,2);
  assert.deepEqual(s.rows.map(r=>"displayedIn" in r?r.displayedIn:undefined),[null,null]);
  const full=calculate({...query,view:"all"});
  assert.deepEqual(full.rows.map(r=>"displayedIn" in r?r.displayedIn:undefined),[[36,24],[36,24],null,null]);
  assert.deepEqual(full.rows.map(r=>r.page?.paperIn),pages.map(p=>p.paperIn));
});

test("page a long set with non-ASCII titles through the actual study byte limit",()=>{
  const title="階".repeat(178);
  const indexRows=Array.from({length:130},(_,i)=>index("A"+i,{title}));
  const pages=indexRows.map((s,i)=>page(s.number,i+1,{title}));
  let cursor=0,reads=0;
  do{
    const q={...input(),index:indexRows,pages,view:"all",offset:cursor,limit:128};
    const packet=analyzeDesignStudy({method:"project_register",items:[q]});
    assert.ok(Buffer.byteLength(JSON.stringify(packet))<=24576);
    const r=calculate(q);assert("rows" in packet);assert.deepEqual(packet.rows,[r]);
    assert(r.rows.length>0);cursor+=r.rows.length;reads++;
    assert.equal(r.next,cursor<130?cursor:null);
  }while(cursor<130);
  assert.ok(reads>2);assert.equal(cursor,130);
});
