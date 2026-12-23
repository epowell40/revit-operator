import test from "node:test";
import assert from "node:assert/strict";
import {designStudyGuidance} from "../src/design/study.js";
import {expandDesignSurvey,DESIGN_SURVEY_TOOL} from "../src/design/survey.js";
import {terminalFitSurvey} from "../src/design/terminal_fit.js";

const group={target_revit_year:"2024",step:"terminal_fit",source:0,
  phase:9,level:11,band_ft:[7,16],element_ids:[14,15]};

test("placed terminal study is a scoped observation in each supported year",()=>{
  assert.match(DESIGN_SURVEY_TOOL.description,/terminal_fit.*service_points/);
  for(const year of ["2023","2024","2025","2026","2027"]){
    const q={...group,target_revit_year:year,main_ids:[17,18],service_points:[{box:14,x:-34.5,y:8}]};
    const r=expandDesignSurvey(q);
    assert.deepEqual(r,terminalFitSurvey(q));
    assert.equal(r.mode,"read");
    assert.equal(r.target_revit_year,year);
    assert.equal(r.native_program.entry_type,"OperatorDesignSurvey");
    assert.ok(Buffer.byteLength(r.source)<64000);
    assert.ok(r.source.includes(year==="2023"?"e.IntegerValue":"e.Value"));
    assert.ok(r.source.includes("new long[]{14L,15L}"));
    assert.ok(r.source.includes("new long[]{17L,18L}"));
    assert.ok(r.source.includes("{14L,new V3(-34.5d,8d,0)}"));
    assert.doesNotMatch(r.source,/Transaction|System\.IO|System\.Net|\.(Set|MoveElement|RotateElement|Delete|Regenerate|ConnectTo|DisconnectFrom)\(/);
  }
  const s=expandDesignSurvey(group).source;
  for(const clue of ["operator.terminal-fit.v1","TFPeer(","feedTraced","deliveryTraced","partial_service",
    "inlet_away","footprint_over_main","service_across_main","discharge_backtracks","recheck_connected_water",
    "axisPoint","rotateDeg","reviewIds","pinned_grouped_or_hosted","inspect_obstructions","split_area"])
    assert.ok(s.includes(clue),clue);
  assert.ok(expandDesignSurvey({...group,main_ids:[5000000000]}).source.includes("5000000000L"));
});

test("terminal fit rejects ambiguous owners, unbounded inputs and unrelated filters",()=>{
  for(const more of [{source:1},{source:undefined},{level:undefined},{phase:0},{limit:3},{offset:0},
    {step:"air_branch",main_ids:[9]},{step:"sources",service_points:[{box:14,x:20,y:14}]},
    {band_ft:undefined},{band_ft:[16,7]},{band_ft:[1,102]},
    {element_ids:[]},{element_ids:[14,14]},{element_ids:[11]},{element_ids:[1,2,3,4,5,6,7,8,12]},
    {main_ids:[]},{main_ids:[14]},{main_ids:[12,12]},{main_ids:[Number.MAX_SAFE_INTEGER+1]},
    {main_ids:[5000000000],target_revit_year:"2023"},
    {service_points:[{box:16,x:0,y:0}]},{service_points:[{box:14,x:0,y:0},{box:14,x:1,y:1}]},
    {service_points:[{box:14,x:0,y:Infinity}]},{service_points:[{box:15,x:"1.2",y:0}]},
    {service_points:[{box:15,x:1,y:2,z:0}]},{service_points:[]},{query:"source"}]){
    assert.throws(()=>expandDesignSurvey({...group,...more}));
    assert.throws(()=>terminalFitSurvey({...group,...more}));
  }
});

test("terminal fit is offered for placement and routing, not unrelated air checks",()=>{
  for(const ask of ["Connect the remaining VAVs","Hook up the last terminal units","Straighten the taps and move the VAVs toward their zones",
    "Lay out the ductwork with terminal units","Check terminal box orientation against the mains",
    "Terminal locations need work. Straighten the taps and check access.",
    "Move the boxes off the supply main", "Shift the boxes and straighten the duct taps"]){
    const hint=designStudyGuidance(ask,true);
    assert.match(hint,/terminal_fit/);
    assert.match(hint,/served side/);
  }
  for(const ask of ["Connect power to the ATUs","Connect the VAV hot water piping","Reconnect the VAV controls",
    "Tag the air devices","Update the terminal schedule","Check VAV heating loads",
    "Circuits for the receptacles","Size chilled water mains","Check VAV duct sizing only","Move the electrical junction boxes near the supply main"])
    assert.doesNotMatch(designStudyGuidance(ask,false),/terminal_fit/);
});

test("service averages never suppress downstream endpoints or coil reversals",()=>{
  const q={...group,service_points:[{box:14,x:0,y:10,outlets:[{x:-4,y:18},{x:4,y:-1}]}]};
  const r=expandDesignSurvey(q);
  assert.equal(r.mode,"read");
  assert.equal(r.source,terminalFitSurvey(q).source);
  assert.ok(r.source.includes("{14L,new V3[]{new V3(-4d,18d,0),new V3(4d,-1d,0)}}"));
  for(const item of ["outletsBehind","outletsAcross","shortestCoilLegIn","coil_repipe_needed",
    "review_outlet_route","o.devices","CoilLengths(","length-move.Dot(axis)"])assert.ok(r.source.includes(item));
  const many=Array.from({length:33},(_,x)=>({x,y:0}));
  for(const outlets of [[],many,[{x:"-8",y:9}],[{x:1,y:2,id:3}],[{x:1,y:NaN}]]){
    const bad={...group,service_points:[{box:14,x:0,y:10,outlets}]};
    assert.throws(()=>expandDesignSurvey(bad));
    assert.throws(()=>terminalFitSurvey(bad));
  }
  const request={...group,element_ids:[14,15,16,17],service_points:[14,15,16,17].map(
    box=>({box,x:0,y:4,outlets:many.slice(0,24).map(p=>({x:p.x+0.123456789012345,y:0.837549652112}))}))};
  assert.ok(Buffer.byteLength(expandDesignSurvey(request).source)<64000);
  request.service_points[3].outlets.push({x:99,y:1});
  assert.throws(()=>expandDesignSurvey(request));
});

test("a capped branch never counts as a diffuser or proves a feed",()=>{
  const {source}=terminalFitSurvey(group);
  const a=source.indexOf("if(!up&&fitting&&ports.Count==1");
  const b=source.indexOf('throw new TFGap("shared_or_dead_end")',a);
  assert.ok(a>0&&b>a);
  const cap=source.slice(a,b);
  assert.match(cap,/stop\.PartType==PartType\.Cap\|\|stop\.PartType==PartType\.EndCap/);
  assert.match(cap,/o\.downstream\.Add\(id\);continue;/);
  assert.doesNotMatch(cap,/devices\.Add|return true/);
  assert.ok(source.includes("return !up&&ok&&o.devices.Count>0;"));
});

test("inline unions remain protected when a damper is modeled as a fitting",()=>{
  const {source}=terminalFitSurvey(group);
  for(const s of ["retainInline=t==PartType.Union", "if(up&&retainInline)",
    "if(accessory||retainInline)o.accessories.Add(id);else", "Protect accessoryIds"])
    assert.ok(source.includes(s));
});

test("fit checks a retained straight discharge against its first tap or end without reserving the tie",()=>{
  const {source:s}=terminalFitSurvey(group);
  const header=s.slice(s.indexOf("static Header FirstHeader"),s.indexOf("static bool TFWalk"));
  for(const part of ["duct.DuctType.Shape!=root.Shape","Curve is Line","Math.Abs(end.z-start.z)>1e-6",
    "TFVec(TFAxis(p,far)).Dot(u)","if(x.Id!=p.Id)","h.first=Math.Min(h.first,s);h.ports++"])
    assert.ok(header.includes(part),part);
  assert.doesNotMatch(header,/TFNext|TFPeer|Distinct|FilteredElementCollector/);
  for(const part of ["Observe(doc,box,phase,lo,hi,review==null)","fit&&!up&&from==root&&duct!=null",
    "if(!o.deliveryComplete)o.header=null","first-d.Dot(axis)","Math.Abs(d.Dot(axis.Left))",
    "Num(12*d.z)","o.header.Tie(p,o.outlet)","Unscored tieIn inches","Verify unresolved ties"])
    assert.ok(s.includes(part),part);
  assert.doesNotMatch(s.slice(s.indexOf("static List<Option> Best"),s.indexOf("static string Num")),/\.header\b/);
});

test("a floor lead can check the current routes without solving a new layout",()=>{
  const hint=designStudyGuidance("Take another pass at the VAVs. A few run through the mains. Hook up the supplies.",true);
  assert.match(hint,/bodies\.examples.*new pairs.*intact outlet trees.*complete paths/);
  assert.match(hint,/verified main_ids for unconnected boxes/);
  assert.match(hint,/GetDependentElements\(null\).*GetTaggedLocalElementIds.*Dimension\.References/);
  assert.match(hint,/Empty dependencies cannot prove/);
  assert.doesNotMatch(designStudyGuidance("Update only the VAV schedule",true),/GetDependentElements/);
  assert.ok(Buffer.byteLength(JSON.stringify(DESIGN_SURVEY_TOOL)) <= 24*1024);
  const ids=Array.from({length:16},(_,i)=>i+100);
  const request={...group,step:"terminal_review",element_ids:ids,
    main_ids:[17,18],service_points:[{box:101,x:12,y:2,outlets:[{x:12,y:4}]}]};
  assert.match(DESIGN_SURVEY_TOOL.description,/terminal_review.*1–16/);
  assert.match(designStudyGuidance("Take another look at the crooked VAVs",true),/terminal_review.*same IDs/);
  for(const year of ["2023","2024","2025","2026","2027"]){
    const args={...request,target_revit_year:year};
    const r=expandDesignSurvey(args);
    assert.deepEqual(r,terminalFitSurvey(args));
    assert.equal(r.mode,"read");
    assert.ok(Buffer.byteLength(r.source)<64000);
    assert.ok(r.source.includes("new long[]{"+ids.map(i=>i+"L").join(",")+"}"));
    assert.ok(r.source.includes("new V3(12d,4d,0)}}},0);"));
    for(const s of ["review=count==0?new RouteReview():null", "review!=null||centers.Count==0?",
      "operator.terminal-review.v1","bothTraced","partialTrace","outletVisits","serviceUncertain",
      "geometryReview","Sample(o.outlets)","Sample(o.accessories)","over_other_main","held.Add(k)"])
      assert.ok(r.source.includes(s),s);
    assert.doesNotMatch(r.source,/Transaction|System\.IO|System\.Net|\.(Set|MoveElement|RotateElement|Delete|Regenerate|ConnectTo|DisconnectFrom)\(/);
  }
  for(const more of [{limit:1},{step:"terminal_fit"},{source:1},{element_ids:ids.concat(999)},
    {element_ids:ids.concat(101).slice(1)},{element_ids:[]},{service_points:[{box:7,x:3,y:1}]}]){
    const bad={...request,...more};
    assert.throws(()=>expandDesignSurvey(bad));
    assert.throws(()=>terminalFitSurvey(bad));
  }
});

test("placement search narrows work before precise checks and keeps vertically separated mains",()=>{
  const s=terminalFitSurvey({...group,limit:1}).source;
  const order=["if(!trial.PrepareBounds(o,body))","nearby.For(trial,owner,local)",
    "span.Grow(.05,5).Hits(trial.body)","if(limit==1)break;"];
  let cursor=-1;
  for(const anchor of order){const n=s.indexOf(anchor);assert.ok(n>cursor,anchor);cursor=n;}
  assert.ok(s.includes("trial.body.Grow(.05,5)"));
  assert.ok(s.includes("new FilteredElementCollector(doc,ids)"));
  assert.ok(s.includes("var subset=Narrow(low,high)"));
  assert.ok(s.includes("new FilteredElementCollector(doc,subset)"));
  assert.ok(s.includes("lo.X>=lowBound.X&&lo.Y>=lowBound.Y&&lo.Z>=lowBound.Z"));
  assert.ok(s.includes("hi.X<=highBound.X&&hi.Y<=highBound.Y&&hi.Z<=highBound.Z"));
  assert.ok(s.includes("cache.TryGetValue(key,out r)"));
  assert.ok(s.includes("return found.OrderBy(r=>r.id)"));
  assert.ok(s.includes("r.bounds.Hits(local)"));
  assert.ok(s.includes("r.id==trial.run.id || current.Contains(r.id)"));
});

test("routing reads stay within native read policy and expose incomplete solid evidence",()=>{
  for(const step of ["terminal_review","terminal_fit"]){
    const s=terminalFitSurvey({...group,step}).source;
    // XYZ.Add is treated as a write by native admission, including in unused helpers.
    assert.ok(s.includes("var a=lo-pad;var b=hi+pad;"));
    assert.doesNotMatch(s,/\bhi\s*\.\s*Add\s*\(/);
    assert.ok(Buffer.byteLength(s)<64000);
  }
  assert.match(DESIGN_SURVEY_TOOL.description,/bodies\.examples/);
  const s=terminalFitSurvey({...group,step:"terminal_review"}).source;
  for(const part of ["review.contacts.Read(doc,phase,k,o)", "if(joined.Contains(k))",
     "BooleanOperationsType.Intersect", "if(partial)check.skipped++","if(collisions.hits>0)",
     "inspect_body_overlap","available<=0||operations<=0","check.pairs.Count<80","pairs.Take(limit)","80-evidence.Values.Sum(p=>Math.Min(5,p.pairs.Count))",
     "extra-=more","c.Json(5+more)","If hits exceed examples",
     "Key(x)==o.main?0:1","if(near.Count>128)","peak*1728","excludes direct joints"])
     assert.ok(s.includes(part),part);
});

test("review reuses only enclosing curve selections and applies the density limit to each exact source",()=>{
  const s=terminalFitSurvey({...group,step:"terminal_review"}).source;
  const block=s.slice(s.indexOf("sealed class Crossings"),s.indexOf("sealed class RouteReview"));
  assert.ok(s.includes("if(review!=null)review.contacts.Prime(doc,centers.Values)"));
  for(const part of ["a.x<=b.lo.x&&a.y<=b.lo.y&&a.z<=b.lo.z","c.x>=b.hi.x&&c.y>=b.hi.y&&c.z>=b.hi.z",
    "tiles.FirstOrDefault(t=>t.Covers(b))","floor!=null&&floor.Covers(span)?floor.ids:null",
    "if(ids!=null&&ids.Count==0)return ids","new FilteredElementCollector(doc,ids)",
    "if(ids!=null)return f.WherePasses(filter).ToElementIds()","return SelectIds(doc,b,tile.ids)",
    "catch{return SelectIds(doc,b,null);}","BuiltInCategory.OST_DuctCurves,BuiltInCategory.OST_PipeCurves",
    "if(!Active(peer,phase)||!ReadBounds(peer).Hits(b))","int available=240,operations=640"])
    assert.ok(block.includes(part),part);
  const read=block.slice(block.indexOf("public Check Read("));
  assert.doesNotMatch(read,/new FilteredElementCollector/);
  let pos=-1;
  for(const step of ["var near=Near(doc,b);","result.sources++;","if(near.Count>128)","near.OrderBy(",
      "if(joined.Contains(k))","available--;","Compare(result,e,peer)"]){
    const next=read.indexOf(step);assert.ok(next>pos,step);pos=next;
  }
});

test("maximum terminal requests keep the native source and deadline bounded",()=>{
  const x=-0.0000012345678901234567;
  for(const year of ["2023","2024","2025","2026","2027"])for(const step of ["terminal_review","terminal_fit"]){
    const high=year==="2023"?2147483647:Number.MAX_SAFE_INTEGER;
    const boxes=Array.from({length:step==="terminal_review"?16:8},(_,i)=>high-i);
    const q={...group,step,target_revit_year:year,element_ids:boxes,phase:high-80,level:high-81,band_ft:[x,1-x],
      main_ids:Array.from({length:48},(_,i)=>high-20-i),
      service_points:boxes.slice(0,8).map(box=>({box,x,y:x,outlets:Array.from({length:12},()=>({x,y:x}))}))};
    const r=terminalFitSurvey(q);
    assert.equal(r.native_program.deadline_ms,10000);
    assert.ok(Buffer.byteLength(r.source)<64000,year+" "+step);
  }
});

test("terminal review measures actual rigid feed pieces and records approach exceptions",()=>{
  const s=terminalFitSurvey({...group,step:"terminal_review"}).source;
  for(const bit of ["inletIn","finalStraightFt","feedDims","roundCutFt","fittingChordFt","minIn","maxIn",
    "if(up&&spigot==null)","if(fitting)o.chord+=ft","if(from==root&&Math.Abs(d-o.diameter)",
    "!o.feedComplete||o.nonRigid||o.cut<=0","if(o.prevSize>d+1e-5)o.grows=true","y.DotProduct(h2)<=-.95"])
    assert.ok(s.includes(bit),bit);
});
