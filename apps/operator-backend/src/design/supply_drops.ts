import {z} from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const input=z.strictObject({
  step:z.literal("supply_drops"),source:z.literal(0),
  target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  main_ids:z.array(id).min(1).max(4).optional(),level:id.optional(),phase:id.optional(),
  pressure_tag:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,47}$/).optional()
});

export const dropHint="supply_drops: host 0, pressure_tag or main_ids [1-4 VAVs]. Trace ends.";
export function dropAdvice(brief:string){
  const s=brief.toLowerCase();
  if(!/\b(?:connect(?:ed|ing|ions?)?|reconnect|hook(?: \w+)? up|tie in|backcheck|loose ends?|open ends?|unconnected|disconnected|hookup)\b/.test(s)||
    !/\b(?:supplies|supply (?:air|diffusers?|devices?|outlets?)|diffusers?|air devices?|flex ducts?|vavs?)\b/.test(s)||
    /\b(?:electrical|circuit|wire|plumbing|reheat|hydronic|piping|water)\b/.test(s))return;
  return "For existing supply boxes, begin with operator_survey_design. "+dropHint+
    " Repeated tags return separate branches and active view membership. Never sum alternate candidates. Use the requested plan, verify identity before edits, group measured IDs up to four per read. Check the user scope before any authorized edit. Preserve joined devices. Hold pinned equipment, grouped, ambiguous or unknown cases. A pinned containing MEP space alone is not a reason to skip a duct join. Leave the space pinned and untouched. If an older host rolls back for that space, stop retries there and continue elsewhere. After interruption reread the branch before retrying. The survey has already checked reciprocal physical links including curve taps, whose origins can differ. For a complete trace with no opens, all requested devices accounted for and matching outlet flow, report the result without another scripted trace. A closed branch alone does not prove room coverage. Use the linked room survey if needed. Count only reciprocal connections, separately report open CFM and incomplete scans.";
}

// A current host read is the source of truth after an uncertain write. Never
// infer a physical join from a shared system name or a matching coordinate.
export function supplyDrops(raw:unknown){
  const q=input.parse(raw),old=q.target_revit_year==="2023";
  if(!!q.main_ids===!!q.pressure_tag||q.main_ids&&new Set(q.main_ids).size!==q.main_ids.length||old&&[...(q.main_ids??[]),q.level,q.phase].some(n=>n&&n>2147483647))throw Error(dropHint);
  const source=String.raw`using System;
using System.Linq;
using System.Globalization;
using System.Collections.Generic;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Mechanical;
public static class OperatorDesignSurvey {
 static long[] Requested(){return new long[]{${(q.main_ids??[]).map(i=>i+"L").join(",")}};}
 const long Level=${q.level??0}L, PhaseId=${q.phase??0}L;
 const string Tag="${q.pressure_tag??""}";
 static long Id(ElementId i){return i.${old?"IntegerValue":"Value"};}
 static string N(double v){return v.ToString("0.######",CultureInfo.InvariantCulture);}
 static string Point(XYZ p){return "["+N(p.X)+","+N(p.Y)+","+N(p.Z)+"]";}
 static void Check(bool ok,string msg){if(!ok)throw new InvalidOperationException(msg);}
 static bool Cat(Element e,BuiltInCategory cat){return e!=null&&e.Category!=null&&Id(e.Category.Id)==(long)cat;}
 static bool Active(Element e,Phase ph){
   if(e==null||e.ViewSpecific||e.DesignOption!=null||!e.HasPhases())return false;
   var status=e.GetPhaseStatus(ph.Id);
   return status==ElementOnPhaseStatus.New||status==ElementOnPhaseStatus.Existing;
 }
 static bool Protected(Element e){return e.Pinned||Id(e.GroupId)!=-1;}
 static bool Physical(Connector c){
   return c!=null&&c.Domain==Domain.DomainHvac&&(c.ConnectorType==ConnectorType.End||
    c.ConnectorType==ConnectorType.Curve||c.ConnectorType==ConnectorType.Physical||
    c.ConnectorType==ConnectorType.EndSurface||c.ConnectorType==ConnectorType.Surface);
 }
 static List<Connector> Ports(Element e){
   var mgr=(e as MEPCurve)?.ConnectorManager??(e as FamilyInstance)?.MEPModel?.ConnectorManager;
   Check(mgr!=null,"Missing connector manager.");
   return mgr.Connectors.Cast<Connector>().Where(Physical).OrderBy(c=>c.Id).ToList();
 }
 static bool Matches(Element e){
   if(Requested().Length>0)return Requested().Contains(Id(e.Id));
   foreach(var key in new[]{"Mark","Designation","Unit Number","Equipment Number","Unit Tag","DESIG.","Number"}){
     foreach(Parameter p in e.GetParameters(key))
       if(p.StorageType==StorageType.String&&string.Equals(p.AsString()?.Trim(),Tag,StringComparison.OrdinalIgnoreCase))return true;
   }
   return false;
 }
 static string Port(Connector c){
   return "{\"id\":"+Id(c.Owner.Id)+",\"port\":"+c.Id+",\"pointFt\":"+Point(c.Origin)+"}";
 }
 static bool Aligned(Connector p,Connector t){
   return p.Origin.DistanceTo(t.Origin)<=1e-6&&Math.Abs(p.Radius-t.Radius)<=1e-6&&
     p.CoordinateSystem.BasisZ.DotProduct(t.CoordinateSystem.BasisZ)<-0.999999;
 }
 public static string Execute(Document doc){
   var phase=doc.Phases.Cast<Phase>().FirstOrDefault(p=>Id(p.Id)==(PhaseId>0?PhaseId:Id(doc.ActiveView.get_Parameter(BuiltInParameter.VIEW_PHASE).AsElementId())));
   Check(phase!=null,"Select a valid phase.");
   var units=new FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_MechanicalEquipment).WhereElementIsNotElementType()
    .Where(e=>(Level==0||Id(e.LevelId)==Level)&&Matches(e)&&Active(e,phase)).Take(5).ToList();
   Check(units.Count>0&&units.Count<=4,"Need 1-4 active candidates. Check level, designation and phase or provide measured IDs.");
   var ids=Requested();
   Check(ids.Length==0||units.Count==ids.Length,"Some requested units are missing or inactive. Check phase and level.");
   if(units.Count==1)return Trace(doc,phase,units.Single());
   bool ambiguous=ids.Length==0;
   var view=doc.ActiveView;
   HashSet<long> visible=null;
   if(ambiguous&&view!=null&&FilteredElementCollector.IsViewValidForElementIteration(doc,view.Id)){
     visible=new HashSet<long>(new FilteredElementCollector(doc,view.Id).OfCategory(BuiltInCategory.OST_MechanicalEquipment)
       .WhereElementIsNotElementType().ToElementIds().Select(x=>Id(x)));
   }
   var results=new List<string>();
   foreach(var u in units.OrderBy(x=>Id(x.Id))){
     var member=visible==null?"null":visible.Contains(Id(u.Id))?"true":"false";
     string data;
     try{data=Trace(doc,phase,u);}
     catch(InvalidOperationException){data="{\"unitId\":"+Id(u.Id)+",\"traceUnavailable\":true}";}
     results.Add("{\"levelId\":"+Id(u.LevelId)+",\"inActiveView\":"+member+",\"branch\":"+data+"}");
   }
   return "{\"ambiguousTag\":"+(ambiguous?"true":"false")+",\"activeViewId\":"+(view==null?-1:Id(view.Id))+
     ",\"branches\":["+string.Join(",",results)+"]}";
 }
 static string Trace(Document doc, Phase phase,Element box){
   var outlets=Ports(box).Where(c=>c.ConnectorType==ConnectorType.End&&c.DuctSystemType==DuctSystemType.SupplyAir&&c.Direction==FlowDirectionType.Out).ToList();
   Check(outlets.Count==1,"Need a single supply discharge.");
   var seen=new HashSet<long>{Id(box.Id)};
   var queue=new Queue<Connector>();queue.Enqueue(outlets.Single());
   int reciprocal=0,curveTaps=0;
   var caps=new List<long>();
   var lastHop=new Dictionary<long,Connector>();
   var ends=new List<Connector>();var joined=new List<Connector>();var issues=new List<long>();
   while(queue.Count>0){
     Check(seen.Count<=256&&queue.Count<=256,"Branch too large. Trace a smaller distribution.");
     var port=queue.Dequeue();
     if(port.DuctSystemType!=DuctSystemType.SupplyAir){issues.Add(Id(port.Owner.Id));continue;}
     if(!port.IsConnected){ends.Add(port);continue;}
     var refs=port.AllRefs.Cast<Connector>().Where(c=>Physical(c)&&Id(c.Owner.Id)!=Id(port.Owner.Id)).ToList();
     if(refs.Count!=1){issues.Add(Id(port.Owner.Id));continue;}
     var other=refs.Single();var e=other.Owner;
     if(!other.IsConnected||!port.IsConnectedTo(other)||!other.IsConnectedTo(port)||!Active(e,phase)||
       other.DuctSystemType!=DuctSystemType.SupplyAir||!seen.Add(Id(e.Id))){issues.Add(Id(e.Id));continue;}
     reciprocal++;
     if(port.ConnectorType==ConnectorType.Curve||other.ConnectorType==ConnectorType.Curve)curveTaps++;
     var ps=Ports(e);
     if(Cat(e,BuiltInCategory.OST_DuctTerminal)){
       if(ps.Count==1&&other.Direction==FlowDirectionType.In){joined.Add(other);lastHop.Add(Id(e.Id),port);}else issues.Add(Id(e.Id));
       continue;
     }
     if(!(e is Duct||e is FlexDuct||Cat(e,BuiltInCategory.OST_DuctFitting)||Cat(e,BuiltInCategory.OST_DuctAccessory))){
       issues.Add(Id(e.Id));continue;
     }
     if(ps.Count<2){
       var fitting=(e as FamilyInstance)?.MEPModel as MechanicalFitting;
       if(ps.Count==1&&ps.Single().Id==other.Id&&Cat(e,BuiltInCategory.OST_DuctFitting)&&
          fitting!=null&&fitting.PartType==PartType.Cap) caps.Add(Id(e.Id));
       else issues.Add(Id(e.Id));
       continue;
     }
     foreach(var c in ps)if(c.Id!=other.Id)queue.Enqueue(c);
   }
   Check(joined.Count+ends.Count<=48&&issues.Count<=48,"Too many branch endpoints.");
   var rows=new List<string>();double connected=0,aligned=0;
   foreach(var c in joined){
     double flow=c.Flow*60;connected+=flow;
     var space=((FamilyInstance)c.Owner).get_Space(phase);
     rows.Add("{\"state\":\"joined\",\"device\":"+Port(c)+",\"cfm\":"+N(flow)+
       ",\"upstream\":"+Port(lastHop[Id(c.Owner.Id)])+",\"spaceId\":"+(space==null?"null":Id(space.Id).ToString(CultureInfo.InvariantCulture))+"}");
   }
   foreach(var p in ends){
     if(!(p.Owner is FlexDuct)||p.ConnectorType!=ConnectorType.End||p.Shape!=ConnectorProfileType.Round){
       rows.Add("{\"state\":\"open_path\",\"end\":"+Port(p)+"}");continue;
     }
     var d=new XYZ(.05,.05,.05);
     var nearby=new FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_DuctTerminal).WhereElementIsNotElementType()
       .WherePasses(new BoundingBoxIntersectsFilter(new Outline(p.Origin-d,p.Origin+d))).Where(e=>Active(e,phase)).Take(17).ToList();
     Check(nearby.Count<17,"Ambiguous terminal neighborhood.");
     var mates=new List<Connector>();
     foreach(var e in nearby){
       var pts=Ports(e);
       if(pts.Count!=1)continue;
       var t=pts[0];
       if(t.ConnectorType==ConnectorType.End&&!t.IsConnected&&t.Shape==ConnectorProfileType.Round&&
          t.DuctSystemType==DuctSystemType.SupplyAir&&t.Direction==FlowDirectionType.In&&Aligned(p,t))mates.Add(t);
     }
     if(mates.Count!=1){
       rows.Add("{\"state\":\""+(mates.Count==0?"no_pair":"ambiguous")+"\",\"end\":"+Port(p)+"}");continue;
     }
     var m=mates.Single();var dev=(FamilyInstance)m.Owner;
     var space=dev.get_Space(phase);
     var competing=new FilteredElementCollector(doc).OfClass(typeof(FlexDuct)).WherePasses(
        new BoundingBoxIntersectsFilter(new Outline(p.Origin-d,p.Origin+d))).Where(e=>Active(e,phase)).Take(17).ToList();
     Check(competing.Count<17,"Ambiguous flex neighborhood.");
     int count=competing.SelectMany(e=>Ports(e)).Count(c=>c.ConnectorType==ConnectorType.End&&!c.IsConnected&&
        c.Shape==ConnectorProfileType.Round&&c.DuctSystemType==DuctSystemType.SupplyAir&&Aligned(c,m));
     double cfm=m.Flow*60;
     string state=count!=1?"ambiguous":Protected(box)||Protected(dev)||Protected(p.Owner)?"hold_element":space==null?"check_space":
       Id(space.GroupId)!=-1?"hold_space":cfm<=0?"check_flow":"check_pair";
     if(count==1)aligned+=cfm;
     rows.Add("{\"state\":\""+state+"\",\"end\":"+Port(p)+",\"device\":"+Port(m)+",\"cfm\":"+N(cfm)+
       ",\"spacePinned\":"+(space==null?"null":space.Pinned?"true":"false")+",\"diameterIn\":"+N(p.Radius*24)+",\"spaceId\":"+(space==null?"null":Id(space.Id).ToString(CultureInfo.InvariantCulture))+"}");
   }
   double outletFlow=outlets.Single().Flow*60;
   bool complete=issues.Count==0&&ends.Count==0&&joined.Count>0;
   return "{\"reciprocalLinks\":"+reciprocal+",\"curveTaps\":"+curveTaps+
     ",\"endCapIds\":["+string.Join(",",caps)+"],\"closedTrace\":"+(complete?"true":"false")+",\"openEnds\":"+ends.Count+
     ",\"joinedDevices\":"+joined.Count+",\"outletCfm\":"+N(outletFlow)+
     ",\"unitId\":"+Id(box.Id)+",\"phaseId\":"+Id(phase.Id)+",\"outlet\":"+outlets.Single().Id+
     ",\"visited\":"+seen.Count+",\"connectedCfm\":"+N(connected)+",\"alignedOpenCfm\":"+N(aligned)+
     ",\"traceIssues\":["+string.Join(",",issues)+"],\"rows\":["+string.Join(",",rows)+"]}";
 }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
