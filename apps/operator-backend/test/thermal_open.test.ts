import assert from "node:assert/strict";
import test from "node:test";
import { analyzeDesignStudy } from "../src/design/study.js";
import { matching } from "../src/thermal/pairing.js";

type Room=Record<string,unknown>;
function space(id:string,x:number,y:number,w:number,h:number,extra:Room={}){
  return {id,name:"Office",use:"office",disposition:"serve",exposure:[],department:"Clinical",
    ahu:"East",smoke:"A",loops:[[x,y,x+w,y,x+w,y+h,x,y+h]],...extra};
}
const run=(item:object,method="zone_layout"):any=>(analyzeDesignStudy({method,items:[item]}) as any).rows[0];
const aisle=(id:string,y=0)=>space(id,0,y,23,6,{name:"Staff aisle",use:"circulation"});
const desk=(id:string,x=0)=>space(id,x,6.5,7,7,{name:"Reception desk"});
const face=["d","h","desk"];
const measured=(rooms:Room[],links:string[][],rest:object={})=>
  run({floor:"2",shareMode:"measured",rooms,contacts:{links},...rest});
const group=(r:any,id:string)=>r.rows.find((q:any)=>q.rooms?.includes(id));

test("a verified open work bank shares a single interior aisle with a bounded, deliberate comparison",()=>{
  const rooms=[desk("a"),desk("b",8),desk("c",16),aisle("hall"),space("adj",24,0,8,8)];
  const links=["a","b","c"].map(k=>[k,"hall","desk"]);
  const q=measured(rooms,links,{maxOpenBays:3});
  assert.equal(q.stats.zones,2);
  assert.deepEqual(group(q,"hall").rooms,["a","b","c","hall"]);
  assert.equal(q.stats.contacts.desks,3);
  assert.equal(q.stats.contacts.departmentReview,0);
  const baseline=run({floor:"2",rooms});
  assert(!baseline.stats.contacts);
  assert.deepEqual(measured([...rooms].reverse(),[...links].reverse(),{maxOpenBays:3}),q);
  assert.equal(measured(rooms,links).stats.contacts.desks,0);
  assert.match(group(measured(rooms,links),"a").review.join(" "),/limit/);
  assert.equal(measured(rooms,links,{maxOpenBays:3,separate:[["a","c"]]}).stats.contacts.desks,0);
  assert.equal(measured(rooms,links,{maxOpenBays:3,targetSqFt:150}).stats.contacts.desks,0);
  const rotate=(q:typeof rooms[number])=>({...q,loops:q.loops.map(points=>points.map((_,i)=>
    i%2===0?100+points[i+1]:56-points[i-1]))});
  assert.deepEqual(group(measured(rooms.map(rotate),links,{maxOpenBays:3}),"hall").rooms,group(q,"hall").rooms);
});

test("a primary counter face wins over side returns, with no fallback across a veto or unobserved side",()=>{
  const a=space("d",0,6.5,10,9,{name:"Team desk",use:"nursing",priority:2});
  const rooms=[aisle("h"),a,aisle("n",16)];
  const links=[["d","n","desk"],face];
  assert.equal(measured(rooms,links).stats.zones,3);
  const front=[["d","h","front"],links[0]];
  const pair=measured(rooms,front);
  assert.equal(pair.stats.zones,2);
  assert.equal(group(pair,"d").ttRoom,"d");
  assert.deepEqual(group(pair,"d").rooms,["d","h"]);
  assert.equal(measured(rooms,front,{separate:[["d","h"]]}).stats.zones,3);
  assert.equal(measured(rooms,front,{doors:[["h","d"]]}).stats.zones,3);
  assert.equal(measured(rooms,[front[0],["d","n","front"]]).stats.zones,3);
  assert.equal(measured([{...rooms[0],disposition:"hold"},...rooms.slice(1)],front).stats.contacts.desks,0);
  const long=space("d",0,6.5,8,9);
  const far=space("d",0,8,8,9);
  assert.equal(measured([aisle("h"),far],[face]).stats.zones,2);
  assert.equal(measured([aisle("h"),far],[face],{wallGapFt:2.25}).stats.zones,1);
  assert.equal(measured([aisle("h"),{...long,loops:[[21,6.5,29,6.5,29,15,21,15]]}],[face]).stats.zones,2);
});

test("department uncertainty is an explicit study option, never a confirmed match",()=>{
  const noDepartment={...aisle("h"),department:undefined};
  const both=[noDepartment,{...desk("d"),department:undefined}];
  const links=[face],review={contacts:{links,studyUnknownDepartment:true}};
  assert.equal(measured(both,links).stats.zones,2);
  const trial=measured(both,links,review);
  assert.equal(trial.stats.zones,1);
  assert.equal(trial.stats.contacts.departmentReview,1);
  assert.match(trial.rows[0].review.join(" "),/department/);
  assert.equal(measured([noDepartment,desk("d")],links,review).stats.zones,2);
  assert.equal(measured([aisle("h"),{...desk("d"),department:"Admin"}],links,review).stats.zones,2);
  const check=run({rooms:both.map(({id,name,ahu,smoke,exposure})=>({id,name,ahu,smoke,exposure,areaSqFt:50})),
    zones:[{id:"T",rooms:trial.rows[0].rooms,ttRoom:"d",terminals:1,sensors:1}]},"zone_review");
  assert.equal(check.stats.unknownByZone.department,1);
  assert.equal(check.decision,"review");
});

test("openings do not waive corner, clinical, service or operating constraints",()=>{
  for(const patch of [{exposure:[90,180]},{exposure:[90]},{exposure:undefined},{dedicated:true},
    {name:"Operating room"},{name:"ICU"},{use:"isolation"},{use:"medication"},{use:"sleep"},
    {disposition:undefined},{ahu:undefined},{smoke:undefined},{smoke:"B"},{ahu:"West"},
    {pressure:"positive"},{preliminaryCfm:220},{flow:"variable"},{terminals:1},{hours:"weekdays"},{loadClass:"high"}]){
    const result=measured([aisle("h"),{...desk("d"),...patch}],[face]);
    assert.equal(result.stats.zones,2,JSON.stringify(patch));
  }
  for(const missed of [{smoke:undefined},{ahu:undefined},{exposure:[270]},{pressure:"neutral"}]){
    assert.equal(measured([{...aisle("h"),...missed},{...desk("d"),...missed}],[face]).stats.zones,2);
  }
  const hold=measured([aisle("h"),{...desk("d"),existing:["X"]}],[face]);
  assert.equal(hold.stats.preservedRooms,1);assert.equal(hold.stats.contacts.desks,0);
  const overlap=measured([aisle("h"),space("d",0,5,7,7)],[face]);
  assert.equal(overlap.stats.held,2);
});

test("unlike stations stay independent and a desk does not chain adjacent passage segments",()=>{
  const stations=[desk("a"),desk("b",8),{...desk("c",16),name:"Team station",use:"nursing"}];
  const rooms=[...stations,aisle("h"),aisle("branch",-6)];
  const links=[...stations.map(r=>[r.id,"h","desk"]),["h","branch","aisle"]];
  const q=measured(rooms,links,{maxOpenBays:3});
  assert.deepEqual(group(q,"h").rooms,["a","b","h"]);
  assert.equal(q.stats.contacts.independentDesks,1);
  assert.equal(group(q,"c").rooms.length,1);
  assert.match(group(q,"c").review.join(" "),/duties/);
  assert.equal(group(q,"branch").rooms.length,1);
  const halls=[aisle("h"),aisle("branch",-6),aisle("bend",-12)];
  const hallLinks=[["h","branch","aisle"],["branch","bend","aisle"]];
  assert.equal(measured(halls,hallLinks).stats.contacts.aislePairs,1);
  assert.equal(measured(halls,hallLinks,{doors:[["h","branch"],["branch","bend"]]}).stats.zones,3);
});

test("a short continuous passage takes precedence over a longer branch when either could pair",()=>{
  const hall={name:"Corridor",use:"circulation"};
  const rooms=[space("a",0,6,7,25,hall),space("b",0,0,29,6,hall),space("z",-8,0,8,6,hall)];
  const links=[["a","b","aisle"],["b","z","aisle"]];
  const q=measured(rooms,links);
  assert.deepEqual(group(q,"z").rooms,["b","z"]);
  assert.equal(q.stats.zones,2);
  assert.deepEqual(group(measured(rooms,links,{separate:[["z","b"]]}),"a").rooms,["a","b"]);
});

test("typed contacts restrict ordinary same-use grouping to checked edges and office pairs remain disjoint",()=>{
  // The middle two IDs sort first. Longest or first eligible wall alone strands both ends.
  const rooms=["D","A","B","C"].map((k,i)=>space(k,i*10,0,10,10));
  const links=[["A","B","peer"],["D","A","peer"],["B","C","peer"]];
  const pair=measured(rooms,links);
  assert.equal(pair.stats.contacts.officePairs,2);
  assert.deepEqual(group(pair,"A").rooms,["A","D"]);
  assert.deepEqual(group(pair,"B").rooms,["B","C"]);
  assert.equal(measured(rooms,[links[0]]).stats.zones,3);
  assert.equal(measured(rooms,links,{separate:[["A","D"]]}).stats.zones,3);
  const withChairs=rooms.map((q,i)=>({...q,taskSeats:i===0?["a","b"]:["s"+i]}));
  assert.equal(measured(withChairs,links).stats.zones,3);
  const other=rooms.map(r=>({...r,name:"Exam room",use:"exam"}));
  assert.equal(measured(other,[links[0]]).stats.zones,3);
  assert.equal(measured(other,links).stats.zones,1);
  assert.equal(measured(other,links,{separate:[["D","C"]]}).stats.zones,2);
});

test("malformed or contradictory contact requests fail explicitly",()=>{
  const rooms=[aisle("h"),desk("d")];
  for(const bad of [[],[["d","n","desk"]],[["d","d","desk"]],[face,["h","d","aisle"]]])
    assert.throws(()=>measured(rooms,bad));
  assert.throws(()=>measured(rooms,[face],{shareMode:"like_use"}));
  assert.throws(()=>measured(rooms,[face],{open:[["d","h"]]}));
  assert.throws(()=>run({floor:"2",rooms,shareMode:"measured"}));
});

test("disjoint pairs have maximum cardinality for every five-vertex contact graph, including odd cycles",()=>{
  const n=5,pairs:number[][]=[];
  for(let i=0;i<n;i++)for(let j=0;j<i;j++)pairs.push([i,j]);
  for(let mask=0;mask<2**pairs.length;mask++){
    const graph:number[][]=Array.from({length:n},()=>[]);
    for(const [j,[a,b]] of pairs.entries())if(mask&(1<<j)){graph[a].push(b);graph[b].push(a);}
    function best(remaining:number[]):number{
      if(remaining.length<2)return 0;
      const [v,...tail]=remaining;
      return Math.max(best(tail),...tail.filter(x=>graph[v].includes(x)).map(w=>1+best(tail.filter(x=>x!==w))));
    }
    const answer=matching(graph);
    assert.equal(answer.length,best([0,1,2,3,4]));
    assert.equal(new Set(answer.flat()).size,answer.length*2);
    assert(answer.every(([a,b])=>graph[a].includes(b)));
  }
});
