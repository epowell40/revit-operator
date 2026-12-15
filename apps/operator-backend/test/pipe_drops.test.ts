import assert from "node:assert/strict";
import test from "node:test";
import { expandDesignSurvey } from "../src/design/survey.js";
import { dropsFromReads,dropInput } from "../src/design/drop_input.js";
import { evaluateDrops } from "../src/isolation/drops.js";
import { analyzeDesignStudy } from "../src/design/study.js";

const settings={inventoryVerified:true,ref:"Verified floor inventory",
  tolerance:{planFt:2,verticalFt:3,ref:"Comparison to visible equipment"},
  pairedDrops:{ref:"Diagrammatic heating practice",maxSeparationFt:1.5,breakWithinIn:2}};
function example(count=1) {
  const rows:any[][]=[];
  for(let i=0;i<count;i++){
    const base=(i+1)*20,x=i*8;
    rows.push([base,"equipment",7,"VAV","Hot water coil","Unit "+i,"","",null,0,
      [[3,[],[x,0,10],"In","SupplyHydronic",0],[4,[],[x+1,0,10],"Out","ReturnHydronic",0]],6,""]);
    for(let k=0;k<2;k++){
      const id=base+k+1;
      rows.push(["end",id,0,6,k?"ReturnHydronic":"SupplyHydronic",[x+k,1,9],"pipe",
        [k?"Heating Water Return":"Heating Water Supply","a",[x+k,1,11],2,.1,"fork",-1,-1,[id,id+4]]]);
    }
  }
  return {source:0,level:6,phase:2,bandFt:[8,14],schema:"operator.pipe-drops.v1",page:1,pages:1,count:rows.length,rows,stamp:32,errors:0};
}
function run(inv=example(),opts:Record<string,unknown>=settings) {
  const {input}=dropsFromReads([inv],opts);
  return evaluateDrops(dropInput.parse({...input.items[0],...input.shared}));
}

test("a floor pair is local service intent only. Reuse complete ordered pages with a cursor",()=>{
  const d=example(10);
  const a={...d,pages:2,rows:d.rows.slice(0,5)},b={...d,pages:2,page:2,rows:d.rows.slice(5)};
  const {input}=dropsFromReads([a,b],settings);
  const reply=analyzeDesignStudy(input);
  assert.ok("rows" in reply);
  const first=reply.rows[0] as ReturnType<typeof run>;
  assert.equal(first.summary.localIntent,10);
  assert.equal(first.summary.quantity,null);
  assert.equal(first.summary.editsAuthorized,false);
  const second=run(d,{...settings,offset:first.nextOffset});
  assert.deepEqual(first.summary,second.summary);
  assert.equal(second.positions.length,2);
  for(const patch of [{page:1},{source:1},{stamp:33},{errors:2},{phase:8},{level:1},{bandFt:[5,14]}])
    assert.throws(()=>dropsFromReads([a,{...b,...patch}],settings));
  assert.throws(()=>dropsFromReads([a,b],{...settings,rows:[]}));
  const prompt=analyzeDesignStudy({method:"pipe_drops"});
  assert.match(JSON.stringify(prompt),/inventoryVerified/);
  const survey=expandDesignSurvey({target_revit_year:"2024",source:0,level:6,phase:2,step:"pipe_drops",band_ft:[8,14]});
  assert.match(survey.source,/IsConnectedTo/);
  assert.doesNotMatch(survey.source,/Transaction|\.ConnectTo\(/);
});

test("do not award local pairs for partial evidence, crossed service, missing heating type, horizontal ends or competition",()=>{
  for(const change of [
    (s:any)=>s.errors=2,(s:any)=>s.rows[0][9]=1,(s:any)=>s.rows[0][10][0][1]=[[81,2]],
    (s:any)=>s.rows[1][7][0]="Chilled water supply",(s:any)=>s.rows[1][7][0]="Heating Water Return",
    (s:any)=>s.rows[2][7][5]="unclear",(s:any)=>s.rows[1][7][2]=[2,1,9],
    (s:any)=>s.rows[1][3]=92,(s:any)=>s.rows[0][10][0][3]="Out",
    (s:any)=>{s.rows.push(["end",9,0,6,"Global",[.5,1,9],"fitting",null]);s.count++},
    (s:any)=>{s.rows.push([6,...s.rows[0].slice(1)]);s.count++}
  ]){
    const s=example();change(s);assert.equal(run(s).summary.localIntent,0);
  }
  const q=example();
  q.rows[1][7][0]="HH-S";
  assert.equal(run(q).summary.localIntent,0);
  const approvedTypes=[{systemType:"HH-S",side:"SupplyHydronic",ref:"verified"}];
  assert.equal(run(q,{...settings,approvedTypes}).summary.localIntent,1);
  assert.equal(run(q,{...settings,approvedTypes,inventoryVerified:false}).summary.localIntent,0);
  q.rows[2][7][8]=[22,22];
  assert.throws(()=>run(q));
});

test("two offset gaps with a loose diagonal are reported once and remain disconnected",()=>{
  const q=example(),z=Math.SQRT1_2/12;
  const p=[5,2,11],u=[5+.1,2,11+.1*(Math.SQRT2-1)],w=[u[0]+z,2,u[2]+z],t=[w[0]+.1,2,w[2]+.1*(Math.SQRT2-1)];
  q.rows[2][7].splice(5,4,"open",23,0,[22,26,23]);
  function port(id:number,index:number,a:number[],b:number[],stop:string,last:number,other:number,path:number[]){
    q.rows.push(["end",id,index,6,"ReturnHydronic",a,"pipe",
      ["Heating Water Return","a",b,Math.hypot(...b.map((n,i)=>n-a[i])),.1,stop,last,other,path]]);
    q.count++;
  }
  port(23,0,p,[4,2,11],"open",22,0,[23,26,22]);
  port(27,0,u,w,"open",27,1,[27]);
  port(27,1,w,u,"open",27,0,[27]);
  port(29,0,t,[t[0]+1,2,t[2]],"fork",-1,-1,[29,30]);
  const summary=run(q).summary;
  assert.equal(summary.counts.review_offset,1);
  assert.equal(summary.localIntent,0);
  q.rows.at(-1)![7][1]="b";
  assert.equal(run(q).positions[0].status,"review_trace");
  q.rows.at(-1)![7][1]="a";
  q.rows.at(-1)![7][2]=[t[0],3,t[2]];
  assert.equal(run(q).positions[0].status,"review_trace");
});
