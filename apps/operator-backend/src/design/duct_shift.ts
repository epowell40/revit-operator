import {terminalSolids} from "./terminal_solids.js";
import {z} from "zod";
import {hostDuctBounds} from "./duct_bounds.js";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const request=z.strictObject({
  step:z.literal("duct_shift"),source:z.literal(0),phase:id,level:id,
  target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  element_ids:z.array(id).min(1).max(32)
});
export const shiftHint="duct_shift: source 0, level, phase, element_ids of 1–32 connected host parts. Include straight ducts, boxes, taps, caps and adjacent cuts. Unselected neighbours hold their ports fixed. Combine with duct_walls for study duct_shift.";

export function ductShiftSurvey(args:unknown){
  const parsed=request.safeParse(args);
  if(!parsed.success)throw Error(shiftHint);
  const q=parsed.data,old=q.target_revit_year==="2023";
  const ids=[q.level,q.phase,...q.element_ids];
  if(new Set(ids).size!==ids.length||old&&Math.max(...ids)>2147483647)throw Error(shiftHint);
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Plumbing;
using Autodesk.Revit.DB.Mechanical;

public static class OperatorDesignSurvey {
  const long LevelId=${q.level}L;
  const string Narrow="Use a smaller connected group around the conflict.";
${hostDuctBounds(old)}
  static void Check(bool b){if(!b)throw new Hold("Check duct group, levels, physical ports and air service.");}
  static long Peer(Connector port){
    if(!port.IsConnected)return 0;
    long id=0;
    foreach(Connector c in port.AllRefs){
      if(c.ConnectorType==ConnectorType.Logical||c.Domain!=Domain.DomainHvac||
         c.Owner==null||c.Owner.Id==port.Owner.Id)continue;
      if(!c.IsConnectedTo(port)||!port.IsConnectedTo(c))continue;
      Check(id==0);id=Key(c.Owner.Id);
    }
    Check(id>0);return id;
  }
  static string Member(Element e){
    var cat=(BuiltInCategory)Key(e.Category.Id);
    var duct=e as Duct;var flex=e as FlexDuct;
    string kind=duct!=null?"D":flex!=null?"L":cat==BuiltInCategory.OST_DuctFitting?"F":
      cat==BuiltInCategory.OST_DuctTerminal?"T":cat==BuiltInCategory.OST_DuctAccessory?"A":
      cat==BuiltInCategory.OST_MechanicalEquipment?"V":"?";
    Check(kind!="?");
    var f=e as FamilyInstance;
    var curve=e as MEPCurve;
    if(duct!=null)Check(!duct.IsPlaceholder&&((LocationCurve)duct.Location).Curve is Line&&
      duct.ReferenceLevel!=null&&Key(duct.ReferenceLevel.Id)==LevelId);
    else Check(Key(e.LevelId)==LevelId||(kind=="T"&&e.LevelId==ElementId.InvalidElementId));
    var manager=curve==null?f.MEPModel.ConnectorManager:curve.ConnectorManager;
    bool fixedPart=e.Pinned||e.GroupId!=ElementId.InvalidElementId||
      e.AssemblyInstanceId!=ElementId.InvalidElementId||(f!=null&&f.SuperComponent!=null);
    var ports=new List<string>();double dia=0;int ends=0;
    foreach(Connector c in manager.Connectors){
      if(c.ConnectorType==ConnectorType.Logical)continue;
      if(c.Domain!=Domain.DomainHvac){
        // A moving reheat box may have piping, power or controls attached.
        if(c.IsConnected)fixedPart=true;
        continue;
      }
      string role=c.ConnectorType==ConnectorType.Curve?"C":"E";
      if(role=="C")Check(duct!=null);
      else{
        Check(c.ConnectorType==ConnectorType.End);ends++;
        if(kind=="V"){
          Check(c.DuctSystemType==DuctSystemType.SupplyAir);
          if(c.Direction==FlowDirectionType.In){
            Check(c.Shape==ConnectorProfileType.Round);dia=24*c.Radius;role="I";
          }else Check(c.Direction==FlowDirectionType.Out&&c.Shape==ConnectorProfileType.Rectangular);
        }
        if(duct!=null){
          Check(c.Shape==ConnectorProfileType.Round||c.Shape==ConnectorProfileType.Rectangular);
          if(c.Shape==ConnectorProfileType.Round)dia=24*c.Radius;
        }
      }
      var p=c.Origin;
      ports.Add("["+I(Peer(c))+",\""+role+"\","+N(p.X)+","+N(p.Y)+","+N(p.Z)+"]");
    }
    Check(ends>0&&ports.Count<=32&&((kind!="V"&&kind!="L"&&kind!="D")||ends==2));
    return "["+I(Key(e.Id))+",\""+kind+"\","+(fixedPart?"true":"false")+","+N(dia)+",["+String.Join(",",ports)+"]]";
  }
${terminalSolids}
  public static string Execute(Document doc){
    var shells=new List<string>();
    try{
      var phase=Id(${q.phase}L);
      Check(!doc.IsFamilyDocument&&doc.GetElement(phase)is Phase&&doc.GetElement(Id(LevelId))is Level);
      var members=new List<string>();
      double x=1e7,y=x,z=x,X=-x,Y=-x,Z=-x;
      foreach(long key in new long[]{${q.element_ids.map(n=>n+"L").join(",")}}){
        var e=doc.GetElement(Id(key));Check(Active(e,phase));
        var body=e.get_BoundingBox(null);Check(body!=null&&body.Transform.IsIdentity);
        x=Math.Min(x,body.Min.X);y=Math.Min(y,body.Min.Y);z=Math.Min(z,body.Min.Z);
        X=Math.Max(X,body.Max.X);Y=Math.Max(Y,body.Max.Y);Z=Math.Max(Z,body.Max.Z);
        members.Add(Member(e));
        if(e is FamilyInstance&&Key(e.Category.Id)==(long)BuiltInCategory.OST_MechanicalEquipment)
          Casing.Collect((FamilyInstance)e,key,shells);
      }
      if(X-x>96||Y-y>96||Z-z>30)throw new Hold(Narrow);
      var seen=new HashSet<long>();
      var boxes=ReadBounds(doc,phase,new XYZ(x-3.01,y-3.01,z-.01),new XYZ(X+3.01,Y+3.01,Z+.01),0,seen);
      var result="{\"schema\":\"operator.design-input.v1\",\"method\":\"duct_shift\",\"items\":[{\"source\":\"duct_group\",\"levelId\":${q.level},\"phaseId\":${q.phase},\"members\":["+
        String.Join(",",members)+"],\"casings\":["+String.Join(",",shells)+"],\"boxes\":"+boxes+"}]}";
      if(result.Length>32000)throw new Hold(Narrow);
      return result;
    }catch(Hold h){return h.note;}
    catch(Exception){return "Inspect group members, physical HVAC ports and nearby bounds.";}
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
