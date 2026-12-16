import {test} from "node:test";
import assert from "node:assert/strict";
import {typicalServiceOffsets,type ServiceExample,draftRaceway,type RacewayRun,selectReachCoverage,reconcileOutletRoles,infusionBayEvidence,replacementRatings,offsetMarkerWall,checkProxyReplacement,architecturalOutlet,verifiedPlateHeight,markerWall,roomSide,nearestEdge,routeDistances,generalPowerGuidance} from "../src/equipment/general_power.js";
const rooms=[0,10].map(x=>({id:String(x),loops:[[{x,y:0},{x:x+10,y:0},{x:x+10,y:10},{x,y:10}]]}));
test("coincident wall points require room-side evidence",()=>{
 const p={x:10,y:4};
 assert.equal(roomSide(rooms,p).room,null);
 assert.equal(roomSide(rooms,p,{x:9.94,y:4}).room,"0");
 assert.equal(roomSide(rooms,p,{x:10.07,y:4}).room,"10");
 assert.equal(roomSide(rooms,p,{x:10.07,y:4},"recessed").room,"0");
 assert.equal(roomSide(rooms,p,{x:9.94,y:4},"recessed").room,"10");
 assert.equal(roomSide(rooms,p,{x:11,y:4},"recessed").room,null);
 assert.equal(roomSide(rooms,p,{x:12,y:4}).room,null);
 assert.equal(roomSide(rooms,{x:3,y:4}).room,"0");
 assert.equal(roomSide([...rooms,rooms[1]],p,{x:10.1,y:4}).room,null);
 assert.equal(nearestEdge(rooms[0],p)?.along,4);
 assert.equal(nearestEdge(rooms[0],{x:12,y:13})?.distance,Math.hypot(2,3));
});
test("route reach respects detours, lead lengths and disconnected areas",()=>{
 const points=[{x:0,y:0},{x:0,y:10},{x:2,y:10},{x:2,y:0},{x:2,y:1}];
 const edges:[number,number][]=[[0,1],[1,2],[2,3]];
 assert.deepEqual(routeDistances(points,edges,[{node:0,lead:2}]),[2,12,14,24,Infinity]);
 assert.deepEqual(routeDistances(points,edges,[{node:0,lead:2},{node:3,lead:1}]),[2,12,11,1,Infinity]);
 assert.throws(()=>routeDistances(points,edges,[{node:2,lead:-1}]));
 assert.throws(()=>routeDistances(points,[[1,6]],[]));
});
test("intent guidance stays scoped",()=>{
 assert.match(generalPowerGuidance("Design the general power layout"),/load placeholders/);
 assert.match(generalPowerGuidance("Review corridor receptacles"),/accessible routes/);
 assert.equal(generalPowerGuidance("Count switches"),"");
 assert.equal(generalPowerGuidance("Select receptacles"),"");
});
test("filter by type inside mixed architectural families",()=>{
 for(const type of ["Switch","Thermostat","Data","Junction Box","Quad switch","Duplex data"])assert.equal(architecturalOutlet(type),null);
 assert.equal(architecturalOutlet("Duplex (Dbl/Emergency)")?.kind,"quad");
 assert.equal(architecturalOutlet("Duplex (Dbl/Emergency)")?.emergencyHint,true);
 assert.equal(architecturalOutlet("Duplex (USB)")?.usbHint,true);
 assert.equal(architecturalOutlet("Duplex (Floor) FB")?.floorHint,true);
 assert.equal(architecturalOutlet("Double Duplex Receptacle")?.kind,"quad");
 assert.equal(markerWall(rooms,{x:10,y:2},.15),null);
 assert.equal(markerWall(rooms,{x:4,y:.05},.15)?.room,"0");
 assert.equal(markerWall(rooms,{x:4,y:3},.15),null);
 assert.throws(()=>markerWall(rooms,{x:4,y:0},-1));
 assert.match(generalPowerGuidance("Design the power layout"),/individual 3D instances/);
});

test("proxy substitution preserves shared members, system, panel and both loads",()=>{
 const before={complete:true,systemUniqueId:"s",panelUniqueId:"p",circuitNumber:"2",memberElementIds:[1,2],apparentLoadInternal:123,trueLoadInternal:100};
 const after={...before,memberElementIds:[3,2,4]};
 assert(checkProxyReplacement(before,after,1,[3,4]).verified);
 for(const bad of [{memberElementIds:[3,4]},{memberElementIds:[2,3,3]},{memberElementIds:[1,2,3,4]},
   {apparentLoadInternal:124},{trueLoadInternal:NaN},{systemUniqueId:"x"},{panelUniqueId:"x"},{circuitNumber:"3"},{complete:false}])
   assert(!checkProxyReplacement(before,{...after,...bad},1,[3,4]).verified);
 assert(!checkProxyReplacement(before,after,1,[2,3,4]).verified);
});

test("offset marker must point toward its own room face",()=>{
 const p={x:9.67,y:4};
 assert.equal(offsetMarkerWall(rooms,p,{x:1,y:0},.5)?.room,"0");
 assert.equal(offsetMarkerWall(rooms,p,{x:-1,y:0},.5),null);
 assert.equal(offsetMarkerWall(rooms,p,{x:1,y:0},.2),null);
 assert.equal(offsetMarkerWall([...rooms,rooms[0]],p,{x:1,y:0},.5),null);
 assert.equal(offsetMarkerWall(rooms,p,{x:0,y:0},.5),null);
});
test("device VA alone is insufficient for a proxy exchange",()=>{
 assert.equal(replacementRatings(["120 V/1-360 VA"],["360 V/1-360 VA"]).matched,false);
 assert.equal(replacementRatings(["120 V/1-360 VA"],["120 V/1-180 VA","120 V/1-180 VA"]).matched,true);
 for(const b of ["120 V/1-180 VA","120 V/3-360 VA","360 VA",""]){
  assert(!replacementRatings(["120 V/1-360 VA"],[b]).matched);
 }
});
test("infusion variants distinguish primary seating from guest furniture and preserve uncertainty",()=>{
 const bay={name:"INF 4",families:["Computer wall","TV-Monitor","SideChair"],areaSqFt:135,privateToilet:false};
 assert.equal(infusionBayEvidence(bay)?.variant,"unresolved");
 assert.equal(infusionBayEvidence(bay,[130,145])?.basis,"provisional peer");
 assert.equal(infusionBayEvidence({...bay,privateToilet:true},[130,145])?.variant,"stretcher with toilet");
 assert.equal(infusionBayEvidence({...bay,families:["Stretcher bracket"]})?.variant,"unresolved");
 assert.equal(infusionBayEvidence({...bay,families:["SerenityRecliners"]},[130,145])?.variant,"chair");
 assert.equal(infusionBayEvidence({...bay,families:["stretcher","recliner"]})?.variant,"unresolved");
 for(const name of ["Infusion reception","Infusion manager office","Infusion MGR OFF","INFUSION LOUNGE"])
  assert.equal(infusionBayEvidence({...bay,name},[130,145]),null);
 assert.equal(infusionBayEvidence({...bay,name:"Infusion 3",areaSqFt:100},[130,145])?.variant,"unresolved");
 assert.throws(()=>infusionBayEvidence(bay,[140,110]));
});
test("clinical guidance stays scoped",()=>{
 assert.match(generalPowerGuidance("Design clinical power for a hospital floor"),/recliner versus stretcher/);
 const guide=generalPowerGuidance("Design a hospital power plan");
 assert.match(guide,/work wall, equipment wall/);
 assert.match(guide,/routed gaps/);
 assert.doesNotMatch(generalPowerGuidance("Design office receptacles"),/recliner/);
 assert.equal(generalPowerGuidance("Review hospital roofs"),"");
});

test("routed coverage protects fixed duty and reports unreachable samples",()=>{
 assert.deepEqual(selectReachCoverage(7,[[0,0,0,1],[2,3,4],[4,5],[2,5]],[0,1]),{selected:[1,2],missing:[6]});
 assert.deepEqual(selectReachCoverage(6,[[0,1,2,3],[0,1,4],[2,3,5]]),{selected:[1,2],missing:[]});
 assert.throws(()=>selectReachCoverage(2,[[2]]));
 assert.throws(()=>selectReachCoverage(1,[],[-1]));
 assert.deepEqual(selectReachCoverage(0,[]),{selected:[],missing:[]});
});
test("room reconciliation handles competing outlets and preserves service requests",()=>{
 const p={x:0,y:0,kind:"quad",aff:54};
 assert.deepEqual(reconcileOutletRoles([{...p,x:1},p],[p,{...p,x:2}],1).requestByRole,[1,0]);
 assert.deepEqual(reconcileOutletRoles([p,p],[p],1).requestByRole,[0,null]);
 const a=reconcileOutletRoles([{...p,emergency:false}],[{...p,emergency:true},{...p,kind:"duplex"},{...p,aff:58},{...p,x:5}],1);
 assert.deepEqual(a,{requestByRole:[null],unmatched:[0,1,2,3]});
 assert.throws(()=>reconcileOutletRoles([p],[p],NaN));
});

test("evidence for workstation service preserves both capacity and mounting intent",()=>{
 const guidance=generalPowerGuidance("Design receptacles at care team workstations");
 assert.match(guidance,/three prongs/i);
 assert.match(guidance,/crossbar/i);
 assert.match(guidance,/quad below/i);
 assert.match(guidance,/duplex above/i);
 assert.match(guidance,/two low/i);
 assert.match(guidance,/legend/i);
 assert.doesNotMatch(generalPowerGuidance("Review the workstation furniture"),/crossbar/i);
});

test("kitchen power retains every positive vendor location without circuit authority",()=>{
 for(const task of ["Lay out kitchen power","Draft vendor electrical connections for foodservice equipment",
   "Review the receptacle layout","Design a whole floor power plan","Add workstation outlets"]){
   const guidance=generalPowerGuidance(task);
   assert.match(guidance,/vendor/i);
   assert.match(guidance,/convenience callouts/i);
   assert.match(guidance,/plug.*receptacle/i);
   assert.match(guidance,/115.*120/);
   assert.match(guidance,/never.*circuit.*without authorization/i);
 }
 for(const task of ["Review kitchen casework","Count foodservice equipment","Select electrical connections",
       "Review mechanical equipment schedules","Plan the floor finishes","Place lighting fixtures"]){
    assert.equal(generalPowerGuidance(task),"");
 }
});

test("a density request preserves task priorities and does not invent a spacing minimum",()=>{
 for(const task of ["Improve power density in the waiting areas","Assess the hospital power plan",
                    "Design general power for conference rooms","Add convenience outlets"]){
  const g=generalPowerGuidance(task);
  assert.match(g,/after the explicit duties/i);
  assert.match(g,/independent peers/);
  assert.match(g,/meeting room and floor/i);
  assert.match(g,/full sliding assemblies/);
  assert.match(g,/maxHostProjectionFt/);
  for(const term of [/short partitions/,/expectedFaceNormal/,/local_y_up/,/height tags/,/quantity callouts/,/fraction of reachable/])assert.match(g,term);
  assert.match(g,/all three requested/);
  assert.match(g,/stop after one verified reconciliation/i);
  assert.doesNotMatch(g,/every (?:six|6) feet/i);
 }
 assert.equal(generalPowerGuidance("Improve room density statistics"),"");
});

test("ordinary power requests use room evidence without treating IT or spares as requirements",()=>{
 for(const request of ["Design power for a whole floor","Lay out power throughout the exam rooms",
      "Provide power for the care team workstations","Review power on Level 1","Plan the power in our waiting room"]){
   const g=generalPowerGuidance(request);
   assert.match(g,/IT legend/);
   assert.match(g,/revision or handedness/);
   assert.match(g,/generic data symbol alone/);
   assert.match(g,/island feed/);
   assert.match(g,/capacity before adding/);
   assert.match(g,/incremental reach/);
   assert.match(g,/shorter housekeeping target is discretionary/);
 }
 const clinical=generalPowerGuidance("Design power for the exam rooms");
 for(const term of [/diagnostic set/,/actual table/,/supported return/,/opposing boxes/])assert.match(clinical,term);
 for(const other of ["Plan power generation","Review power for the AHU","Design power for my car",
       "Add a data jack on Level 3","Plan a hospital floor","Review Power BI dashboards"]){
   assert.equal(generalPowerGuidance(other),"");
 }
});

test("service flags disambiguate types within the same family",()=>{
  const q=architecturalOutlet("Quad - Normal",{quad:true,normal:true});
  assert.equal(q?.normalHint,true);
  assert.equal(q?.kind,"quad");
  assert.equal(architecturalOutlet("Duplex - Normal USB",{usb:true,normal:true,duplex:true})?.usbHint,true);
  assert.equal(architecturalOutlet("Duplex - Countertop Backsplash",{duplex:true,normal:true})?.kind,"duplex");
  assert.equal(architecturalOutlet("Receptacle",{emergency:true,quad:true})?.emergencyHint,true);
  assert.equal(architecturalOutlet("Receptacle",{quad:true}),null);
  assert.equal(architecturalOutlet("Unknown",{quad:true,normal:true}),null);
  for(const t of ["Duplex - Data","Quad - Data","Light Switch Quad size","Empty - No Text","Panic Button","Duplex normal emergency"]){
    assert.equal(architecturalOutlet(t,{normal:true,quad:true}),null);
  }
  for(const evidence of [{data:true},{junctionBox:true},{lightSwitch:true},{normal:false},{emergency:true},
    {duplex:false},{duplex:true,quad:true},{panicButton:true},{otherService:true},{usb:false}]){
    assert.equal(architecturalOutlet("Duplex - Normal USB",evidence),null);
  }
  assert.equal(architecturalOutlet("Duplex",{normal:false,emergency:false}),null);
  const g=generalPowerGuidance("Design the receptacles on this floor");
  assert.match(g,/issued phase/);
  assert.match(g,/placement height/);
  assert.match(g,/nested plate once/);
});
test("marker offset must independently agree with plate geometry",()=>{
  const d={originZFt:1001,floorZFt:1000,bottomZFt:1002.8125,topZFt:1003.38,
    axisZ:1,placementHeightFt:2,plateHeightFt:.375};
  assert.deepEqual(verifiedPlateHeight(d),{zFt:1003,affIn:36});
  const {floorZFt:_,...noRoom}=d;
  assert.deepEqual(verifiedPlateHeight(noRoom),{zFt:1003,affIn:null});
  for(const change of [{axisZ:-1},{axisZ:0},{placementHeightFt:0},{bottomZFt:1002.7},
    {topZFt:1003.1},{plateHeightFt:-1},{floorZFt:1004},{originZFt:NaN}]){
    assert.equal(verifiedPlateHeight({...d,...change}),null);
  }
});

test("surface channels keep power inserts separate from the data path",()=>{
  const a:RacewayRun={start:{x:1,y:2},end:{x:1,y:7},inward:{x:-1,y:0},levelModelZFt:53,
    pitchIn:24,endSetbackIn:6,pattern:"parallel",channels:[
      {index:1,use:"normal",affIn:24},{index:2,use:"emergency",affIn:22},{index:3,use:"data",affIn:20}
    ]};
  const rows=draftRaceway(a);
  assert.equal(rows.length,6);
  assert.deepEqual(rows.map(q=>q.channel),[1,2,1,2,1,2]);
  assert.deepEqual(rows.map(q=>q.alongIn),[6,6,30,30,54,54]);
  assert.equal(rows[0].z,55);
  assert.equal(rows[0].x,1);
  assert.ok(Math.abs(rows[0].y-2.5)<1e-9);
  const stagger=draftRaceway({...a,pattern:"staggered",start:a.end,end:a.start});
  assert.deepEqual(stagger.map(q=>q.use),["normal","emergency","normal"]);
  assert.equal(stagger[0].y,6.5);
  assert.ok(Math.abs(stagger[1].z-53-22/12)<1e-8);
  const angled=draftRaceway({...a,end:{x:4,y:6},inward:{x:.8,y:-.6}});
  assert.ok(Math.abs(angled[0].x-1.3)<1e-8);
  assert.ok(Math.abs(angled[0].y-2.4)<1e-8);
  assert.deepEqual(draftRaceway({...a,channels:[a.channels[2]]}),[]);
  assert.deepEqual(draftRaceway({...a,endSetbackIn:31}),[]);
  assert.equal(draftRaceway({...a,endSetbackIn:30}).length,2);
  for(const bad of [{end:a.start},{levelModelZFt:NaN},{endSetbackIn:-1},{pitchIn:0},{pitchIn:1e-8},
     {inward:{x:0,y:1}},{channels:[a.channels[1],a.channels[1]]},{channels:[{...a.channels[0],affIn:0}]},
     {channels:[a.channels[2],{...a.channels[0],affIn:20}]}]){
    assert.throws(()=>draftRaceway({...a,...bad}));
  }
  assert.match(generalPowerGuidance("Lay out floor power outlets"),/raceway/);
});

test("a repeated assembly gets one independent vote per room",()=>{
 const target={use:"cart",familyType:"shelf",room:"new"};
 const row=(room:string,alongIn:number,object=room):ServiceExample=>({...target,room,object,points:[
   {kind:"duplex",alongIn,affIn:24,hint:"emergency"},
   {kind:"duplex",alongIn,affIn:44,hint:"normal"}]});
 const a=row("a",-12),b=row("b",-14),c=row("c",-4);
 const one={...c,points:c.points.slice(0,1)};
 assert.equal(typicalServiceOffsets(target,[a,row("a",-12,"a2"),row("new",-11)]),null);
 const seen=typicalServiceOffsets(target,[a,row("a",-12,"a2"),b,one,
   {...one,object:"c2"},{...one,object:"c3"},{...row("d",8),familyType:"panel"},
   {...row("e",20),use:"sterile"},row("new",15)]);
 assert.deepEqual(seen,{rooms:["a","b"],observedRooms:3,points:[
   {kind:"duplex",alongIn:-13,affIn:24,hint:"emergency"},
   {kind:"duplex",alongIn:-13,affIn:44,hint:"normal"}]});
 assert.equal(typicalServiceOffsets(target,[a,b,one,{...one,room:"d",object:"d"}]),null);
 // Measurements that disagree on position or multiplicity must abstain.
 assert.equal(typicalServiceOffsets(target,[a,row("f",15)]),null);
 assert.equal(typicalServiceOffsets(target,[a,{...b,points:[...b.points,{...b.points[0]!,alongIn:0}]}]),null);
 const opposite={...b,points:b.points.map(p=>({...p,hint:"normal" as const})).reverse()};
 assert.equal(typicalServiceOffsets(target,[a,opposite])?.points[0]?.hint,"unknown");
 assert.throws(()=>typicalServiceOffsets(target,[a,{...b,object:a.object}]),/duplicate/);
 assert.throws(()=>typicalServiceOffsets(target,[a,row("z",NaN)]),/invalid/);
 assert.throws(()=>typicalServiceOffsets(target,[a,{...b,points:[b.points[0]!,b.points[0]!]}]),/overlap/);
 assert.throws(()=>typicalServiceOffsets(target,[a,{...b,points:[]}]),/measured/);
});
