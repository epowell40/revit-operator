import test from "node:test";
import assert from "node:assert/strict";
import {expandDesignSurvey} from "../src/design/survey.js";
import {supplyTreeSurvey} from "../src/design/supply_tree.js";
import {analyzeDesignStudy} from "../src/design/study.js";
import {analyzeDesignInput} from "../src/assignments/design_read_input.js";
import {decodeSupplyInput,supplyTreeStudy} from "../src/air_layout/supply_tree.js";
import {snapshotFor} from "./support/project_reads.js";

const request={step:"supply_tree",source:0,level:11,phase:12,band_ft:[9,14],target_revit_year:"2024",
  main_ids:[20],port_id:0,element_ids:[32,33]};
const method="supply_tree";
const item={source:"supply_ports_v1",levelId:11,phaseId:12,bandFt:[9,14],selected:[32,33],root:[20,0],
  points:[[0,0,20480],[20480,0,20480],[24576,0,20480]],rows:[
    [20,"s",null,[[0,0,1,2,0,0,[8]]]],
    [30,"d",[8],[[0,0,-1,1,0],[1,1,1,3,2]]],
    [32,"v",null,[[2,1,-1,2,1,160,[8]],[5,2,1,-40,0,160,[10,8]]]]
  ]};
const unpack=(i:unknown)=>decodeSupplyInput(supplyTreeStudy.input.parse(i));

test("one selected supply outlet, physical peers and bounded read on each ID representation",()=>{
  for(const target_revit_year of ["2023","2024","2025","2026","2027"]){
    const input={...request,target_revit_year};
    const r=expandDesignSurvey(input);
    assert.deepEqual(r,supplyTreeSurvey(input));
    assert.equal(r.mode,"read");
    assert.match(r.source,/DuctSystemType\.SupplyAir/);
    assert.match(r.source,/a\.IsConnectedTo\(c\)/);
    assert.match(r.source,/c\.IsConnectedTo\(a\)/);
    assert.match(r.source,/result\.Length>32768/);
    assert.match(r.source,target_revit_year==="2023"?/\.IntegerValue/:/\.Value/);
    assert.ok(Buffer.byteLength(r.source)<64000);
    assert.deepEqual(r.native_program,{entry_type:"OperatorDesignSurvey",deadline_ms:10000});
  }
  for(const change of [{element_ids:[32,32]},{source:1},{limit:1},{band_ft:[10,9]},{main_ids:[20,21]},
    {port_id:-1},{phase:11},{main_ids:[32]},{element_ids:[]},{element_ids:Array.from({length:65},(_,i)=>i+60)},
    {target_revit_year:"2023",element_ids:[2147483648]}]){
    assert.throws(()=>expandDesignSurvey({...request,...change}));
  }
});

test("port references retain IDs, orientation, host feet, provisional flows and units outside the trace",()=>{
  const {network,unreached}=unpack(item);
  assert.deepEqual(network.root,[20,0]);
  assert.deepEqual(network.rows[1],[30,"d",[8],[[0,0,0,10,-1,null,20,0],[1,10,0,10,1,null,32,2]]]);
  assert.deepEqual(network.rows[2],[32,"v",null,[[2,10,0,10,-1,160,30,1,[8]],[5,12,0,10,1,160,40,0,[10,8]]]]);
  assert.deepEqual(unreached,[33]);
  const more={...item,rows:[item.rows[0],[30,"d",[8],[[0,0,-1,1,0],[1,2,1,0,null],[3,1,1,-1,null,null,null,1]]]]};
  assert.deepEqual(unpack(more).network.rows[1],[30,"d",[8],[
    [0,0,0,10,-1,null,20,0],[1,12,0,10,1,null,null,null],[3,10,0,10,1,null,-1,null,null,1]
  ]]);
});

test("do not turn broken references into open ends, infer unsupported terminals or accept out-of-band points",()=>{
  const head=item.rows.slice(0,2);
  for(const patch of [
    {root:[20,1]}, {selected:[32,32]}, {selected:[31]}, {selected:[32,30]},
    {points:item.points.slice(1)}, {points:[...item.points,[0,0,0]]}, {bandFt:[11,12]},
    {rows:[...head,[32,"v",null,[[2,1,-1,2,1,160,[8]],[2,2,1,-40,0,160,[10,8]]]]]},
    {rows:[...head,[32,"v",null,[[2,1,-1,2,1,160,[8]],[5,2,1,-20,0,160,[10,8]]]]]},
    {rows:[...head,[32,"v",null,[[2,1,-1,2,1,160,[8]],[5,2,1,0,7,160,[10,8]]]]]},
    {rows:[...head,[32,"v",null,[[2,1,-1,2,1,160,[8]],[5,2,1,4,0,160,[10,8]]]]]},
    {rows:[...head,[32,"v",null,[[2,1,-1,2,1,160,[8]],[5,2,-1,0,null,160,[10,8]]]]]},
  ])assert.throws(()=>unpack({...item,...patch}));
});

test("the measured supply study uses one retained read and cannot replace measurements with caller overrides",()=>{
  const program=expandDesignSurvey(request),op="selected-feed";
  const snapshot=snapshotFor({host:{documentFingerprint:"sha256:"+"a".repeat(64)},queries:[{operationId:op}],
    programs:new Map([[op,program]]),pages:[{schema:"operator.design-input.v1",method,items:[item]}]});
  const from=(more:object={})=>analyzeDesignInput({method,readOperationId:op,...more},()=>snapshot) as any;
  const direct=analyzeDesignStudy({method,items:[item]}) as any;
  assert.deepEqual(from().rows,direct.rows);
  assert.deepEqual(from({resultOffset:0}).rows,direct.rows);
  assert.deepEqual(direct.rows[0].scope.notTracedAsUnits,[33]);
  assert.match(direct.rows[0].limits,/inlet readings are provisional/i);
  for(const extra of [{readOperationId:"other"},{resultOffset:-1},{resultOffset:1.25},{resultOffset:4096},
    {method:"duct_tree"},{shared:{selected:[32]}},{items:[item]},{layoutReview:{}},{readOperationIds:[op,op]}]){
    assert.throws(()=>from(extra));
  }
  assert.throws(()=>analyzeDesignStudy({method,items:[item,item]}));
  assert.throws(()=>analyzeDesignInput({method,readOperationId:op},()=>null));
});

// Independent fixture packer for constructing retained reports. The production
// encoder runs in the Revit process, before its fixed response size check.
function sampleWrapper(raw:string){
  const chars="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%()*,-.:;=?@[]^_{|}~";
  const words=new Map(Array.from({length:128},(_,i)=>[String.fromCharCode(i),i] as const));
  let part="",data="",a=1,b=0;
  function emit(){
    const n=words.get(part)!;
    data+=chars[Math.trunc(n/chars.length)]+chars[n%chars.length];
  }
  for(const c of raw){
    a=(a+c.charCodeAt(0))%65521;b=(a+b)%65521;
    if(words.has(part+c)){part+=c;continue;}
    emit();
    if(words.size<chars.length**2)words.set(part+c,words.size);
    part=c;
  }
  emit();
  return {source:"supply_ports_lzw1",n:raw.length,sum:b*65536+a,data};
}

test("a long supply read stays in one measurement, including on a result page",()=>{
  const program=expandDesignSurvey(request),op="measured";
  assert.match(program.source,/if\(result\.Length>32768\)\{[\s\S]+?PackSupply\(item\)[\s\S]+?if\(result\.Length>32768\)throw/);
  const read=(blob:unknown,extra:Record<string,unknown>={},offset=0)=>{
    const snapshot=snapshotFor({host:{documentFingerprint:"sha256:"+"c".repeat(64)},queries:[{operationId:op}],
      programs:new Map([[op,program]]),pages:[{schema:"operator.design-input.v1",method,items:[blob],...extra}]});
    return analyzeDesignInput({method,readOperationId:op,resultOffset:offset},()=>snapshot) as any;
  };
  const count=480;
  const ducts=Array.from({length:count},(_,i)=>[20000+i,"d",[8],[
    [0,i,-1,i+1,i===0?0:1],[1,i+1,1,i+3,i===count-1?2:0]
  ]]);
  const long={...item,points:Array.from({length:count+2},(_,i)=>[i*2048,937,20480]),
    rows:[item.rows[0],...ducts,[32,"v",null,[[2,count,-1,count+1,1,450,[8]],[5,count+1,1,-40,0,450,[10,8]]]]]};
  const raw=JSON.stringify(long);
  const packed=sampleWrapper(raw);
  assert.ok(raw.length>32768&&raw.length<=131072);
  assert.ok(JSON.stringify(packed).length<32768);
  const expanded=read(packed);
  assert.deepEqual(expanded.rows,(analyzeDesignStudy({method,items:[long]}) as any).rows);
  assert.equal(expanded.rows[0].report.coverage.owners,count+2);
  let page=expanded.rows[0].report;
  assert.equal(page.summary.reached,1);
  assert.equal(page.exposure.spans,count);
  assert.ok(page.nextOffset>0);
  const seen=new Set<number>();
  for(;;){
    for(const row of page.tables.sections.rows)seen.add(row[0]);
    if(page.nextOffset===null)break;
    assert.ok(page.nextOffset>page.offset);
    page=read(packed,{},page.nextOffset).rows[0].report;
  }
  // Three 8-inch diameters leave the final two feet for the local exception.
  assert.equal(seen.size,count-2);
  const quietItem={...long,rows:[...long.rows.slice(0,-1),
    [32,"v",null,[[2,count,-1,count+1,1,160,[8]],[5,count+1,1,-40,0,160,[10,8]]]]]};
  const quiet=read(sampleWrapper(JSON.stringify(quietItem))).rows[0].report;
  assert.equal(quiet.exposure.spans,count);
  assert.equal(quiet.tables.sections.total,0);
  assert.equal(quiet.nextOffset,null);
  assert.throws(()=>read({...packed,sum:packed.sum+1}));
  assert.throws(()=>read(packed,{shared:{offset:1}}));
  for(const variant of [{...item,offset:1},{...item,rows:item.rows.slice(1)},
    {...item,source:"unknown"},packed])assert.throws(()=>read(sampleWrapper(JSON.stringify(variant))));
  assert.throws(()=>analyzeDesignStudy({method,items:[packed]}));
});
