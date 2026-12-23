import {z} from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
export const ownerPairs=z.array(z.tuple([id,id])).min(1).max(8);
const query=z.strictObject({
  target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  step:z.literal("route_contacts"),source:z.literal(0),phase:id,owner_pairs:ownerPairs
});
export const routeContactsHint="route_contacts: after route_envelope give target_revit_year, step, host source 0, phase, owner_pairs [[id,id],...] 1–8 MEP pairs. Direct connection and peak solid overlap (in³) are separate. Inspect unknowns. No clearance or link check.";

export function routeContactsSurvey(input:unknown){
  const result=query.safeParse(input);
  if(!result.success)throw Error(routeContactsHint);
  const q=result.data,old=q.target_revit_year==="2023";
  const seen=new Set<string>();
  const pairs=q.owner_pairs.map(([a,b])=>{
    const key=Math.min(a,b)+"/"+Math.max(a,b);
    if(a===b||a===q.phase||b===q.phase||seen.has(key)||old&&Math.max(a,b,q.phase)>2147483647)
      throw Error(routeContactsHint);
    seen.add(key);
    return "new long[]{"+a+"L,"+b+"L}";
  });
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Mechanical;
using Autodesk.Revit.DB.Plumbing;

public static class OperatorDesignSurvey {
  static ElementId Id(long id){return new ElementId(${old?"checked((int)id)":"id"});}
  static long Key(ElementId id){return id.${old?"IntegerValue":"Value"};}
  static string I(long n){return n.ToString(CultureInfo.InvariantCulture);}
  // Only known API read failures are local to a pair. Propagate host control exceptions.
  static bool ReadFailure(Exception e){
    return e is Autodesk.Revit.Exceptions.InvalidOperationException||
      e is Autodesk.Revit.Exceptions.InvalidObjectException||e is Autodesk.Revit.Exceptions.ArgumentException;
  }
  sealed class Owner {
    public long id;
    public Element element;
    public string category,issue;
    public List<Solid> solids=new List<Solid>();
    public List<Connector> ports=new List<Connector>();
    public List<string> classes=new List<string>();
    public bool read,portGap,bodyGap;
    int objects,faces;
    void Collect(GeometryElement geometry,int depth){
      if(geometry==null){bodyGap=true;return;}
      foreach(GeometryObject part in geometry){
        if(++objects>48||solids.Count>=8){bodyGap=true;return;}
        var instance=part as GeometryInstance;
        if(instance!=null){
          if(depth>=4){bodyGap=true;continue;}
          Collect(instance.GetInstanceGeometry(),depth+1);
          continue;
        }
        var solid=part as Solid;
        if(solid==null){
          if(!(part is Curve||part is PolyLine||part is Point))bodyGap=true;
          continue;
        }
        int count=solid.Faces.Size;
        if(count==0&&solid.Edges.Size==0)continue;
        if(count<=0||count>384-faces){bodyGap=true;return;}
        faces+=count;
        double volume=solid.Volume;
        if(!(volume>0)||double.IsInfinity(volume)){bodyGap=true;continue;}
        solids.Add(solid);
      }
    }
    void Ports(){
      var curve=element as MEPCurve;var fi=element as FamilyInstance;
      var manager=curve!=null?curve.ConnectorManager:fi==null||fi.MEPModel==null?null:fi.MEPModel.ConnectorManager;
      if(manager==null){portGap=true;return;}
      int visited=0;
      foreach(Connector c in manager.Connectors){
        if(++visited>16){portGap=true;return;}
        var kind=c.ConnectorType;
        if(kind==ConnectorType.Logical||kind==ConnectorType.Reference||kind==ConnectorType.NodeReference||kind==ConnectorType.Super)continue;
        if(c.Owner==null||Key(c.Owner.Id)!=id||!(kind==ConnectorType.End||kind==ConnectorType.EndSurface||kind==ConnectorType.Curve||
          kind==ConnectorType.Surface||kind==ConnectorType.MainSurface||kind==ConnectorType.Physical)){portGap=true;continue;}
        ports.Add(c);
        try{
          string service=c.Domain==Domain.DomainHvac?c.DuctSystemType.ToString():
            c.Domain==Domain.DomainPiping?c.PipeSystemType.ToString():c.Domain.ToString();
          if(!classes.Contains(service))classes.Add(service);
        }catch(Exception ex){if(!ReadFailure(ex))throw;}
      }
    }
    public void Read(){
      if(read)return;
      read=true;
      try{Ports();}catch(Exception ex){if(!ReadFailure(ex))throw;portGap=true;}
      try{
        using(var opts=new Options{DetailLevel=ViewDetailLevel.Fine})Collect(element.get_Geometry(opts),0);
      }catch(Exception ex){if(!ReadFailure(ex))throw;bodyGap=true;}
      if(solids.Count==0)bodyGap=true;
    }
    public string Label(){
      string note=issue??(bodyGap?"incomplete_geometry":null);
      classes.Sort(StringComparer.Ordinal);
      return "["+I(id)+","+(category==null?"null":"\""+category+"\"")+","+
        (classes.Count==0?"null":"\""+String.Join("+",classes)+"\"")+","+
        (note==null?"null":"\""+note+"\"")+"]";
    }
  }
  static string Scope(Owner o,Document doc,ElementId phase,HashSet<BuiltInCategory> allowed){
    var e=doc.GetElement(Id(o.id));
    if(e==null||!e.IsValidObject||Key(e.Id)!=o.id||!e.Document.Equals(doc)||
      e is ElementType||e.ViewSpecific||e.DesignOption!=null||e.Category==null||
      e.Category.CategoryType!=CategoryType.Model)return "not_host_model";
    var k=(BuiltInCategory)Key(e.Category.Id);
    if(!allowed.Contains(k)||!(e is MEPCurve||e is FamilyInstance||e is InsulationLiningBase))return "unsupported_owner";
    o.category=k.ToString();
    if(e is Duct&&((Duct)e).IsPlaceholder||e is Pipe&&((Pipe)e).IsPlaceholder)return "placeholder";
    if(!e.HasPhases())return "unverified_phase";
    var status=e.GetPhaseStatus(phase);
    if(status!=ElementOnPhaseStatus.New&&status!=ElementOnPhaseStatus.Existing)return "inactive";
    o.element=e;
    return null;
  }
  static string Direct(Owner a,Owner b){
    if(a.portGap||b.portGap||a.ports.Count==0||b.ports.Count==0||a.ports.Count*b.ports.Count>64)return "null";
    try{
      foreach(var p in a.ports)foreach(var q in b.ports){
        if(p.Domain!=q.Domain)continue;
        bool left=p.IsConnectedTo(q),right=q.IsConnectedTo(p);
        if(left!=right)return "null";
        if(left)return p.IsConnected&&q.IsConnected?"true":"null";
      }
      return "false";
    }catch(Exception ex){if(!ReadFailure(ex))throw;return "null";}
  }
  static string Pair(Owner a,Owner b){
    string direct="null",reason=null;
    int attempted=0,failed=0;
    double peak=0;
    if(a.issue!=null||b.issue!=null)reason="scope";
    else{
      a.Read();b.Read();
      direct=Direct(a,b);
      if(a.bodyGap||b.bodyGap)reason="incomplete_geometry";
      if(a.solids.Count*b.solids.Count>16)reason="comparison_limit";
      else foreach(var x in a.solids)foreach(var y in b.solids){
        attempted++;
        try{
          using(var hit=BooleanOperationsUtils.ExecuteBooleanOperation(x,y,BooleanOperationsType.Intersect)){
            double v=hit==null?double.NaN:hit.Volume*1728d;
            if(!(v>=0)||double.IsInfinity(v))failed++;
            else peak=Math.Max(peak,v);
          }
        }catch(Exception ex){if(!ReadFailure(ex))throw;failed++;}
      }
      if(failed>0)reason="boolean_failure";
    }
    string outcome=reason!=null?"unknown":peak>0?"positive":"none_measured";
    return "{\"left\":"+a.Label()+",\"right\":"+b.Label()+",\"direct\":"+direct+
      ",\"status\":\""+outcome+"\",\"largestIn3\":"+(peak>0?peak.ToString("R",CultureInfo.InvariantCulture):"null")+
      ",\"attempted\":"+I(attempted)+",\"failed\":"+I(failed)+
      (reason==null?"":",\"reason\":\""+reason+"\"")+"}";
  }
  public static string Execute(Document doc){
    var phase=Id(${q.phase}L);
    bool project=false;
    try{project=!doc.IsFamilyDocument&&doc.GetElement(phase) is Phase;}
    catch(Exception ex){if(!ReadFailure(ex))throw;}
    var allowed=new HashSet<BuiltInCategory>{
      BuiltInCategory.OST_DuctCurves,BuiltInCategory.OST_FlexDuctCurves,BuiltInCategory.OST_DuctFitting,
      BuiltInCategory.OST_DuctAccessory,BuiltInCategory.OST_DuctTerminal,BuiltInCategory.OST_MechanicalEquipment,
      BuiltInCategory.OST_PipeCurves,BuiltInCategory.OST_FlexPipeCurves,BuiltInCategory.OST_PipeFitting,
      BuiltInCategory.OST_PipeAccessory,BuiltInCategory.OST_PlumbingFixtures,BuiltInCategory.OST_Sprinklers,
      BuiltInCategory.OST_CableTray,BuiltInCategory.OST_CableTrayFitting,BuiltInCategory.OST_Conduit,
      BuiltInCategory.OST_ConduitFitting,BuiltInCategory.OST_ElectricalEquipment,BuiltInCategory.OST_ElectricalFixtures,
      BuiltInCategory.OST_LightingFixtures,BuiltInCategory.OST_DuctInsulations,BuiltInCategory.OST_PipeInsulations};
    var cache=new Dictionary<long,Owner>();var rows=new List<string>();
    foreach(var pair in new long[][]{${pairs.join(",")}}){
      foreach(long n in pair)if(!cache.ContainsKey(n)){
        var owner=new Owner{id=n};
        try{owner.issue=project?Scope(owner,doc,phase,allowed):"check_host_phase";}
        catch(Exception ex){if(!ReadFailure(ex))throw;owner.issue="unreadable_owner";}
        cache.Add(n,owner);
      }
      rows.Add(Pair(cache[pair[0]],cache[pair[1]]));
    }
    return "{\"schema\":\"operator.route-contacts.v1\",\"source\":0,\"phase\":${q.phase},"+
      "\"owner\":\"[id, category, observed connector classes, scope issue]\",\"rows\":["+String.Join(",",rows)+"],"+
      "\"limits\":\"Host New or Existing in phase. Fine visible solids only. Direct is a separate reciprocal connector check, null if unresolved. Up to 8 solids per owner and 16 comparisons per pair. Largest positive part overlap in cubic inches, never a sum. Unknown may retain a measured lower bound. No clearance proof. Check joints, hidden or separate insulation, access and links. Inspect unresolved cases in section.\"}";
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
