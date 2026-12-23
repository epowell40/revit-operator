import {outletRead} from "./duct_outlets.js";
import {serviceShapes} from "./duct_service.js";
import {terminalSolids} from "./terminal_solids.js";
import {z} from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const spec=z.strictObject({
  step:z.literal("duct_fit"),source:z.literal(0),level:id,phase:id,
  target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  element_ids:z.array(id).min(1).max(64)
});
export const fitHint="duct_fit: source 0, host level and phase, element_ids 1–64 host IDs for straight ducts, round-in rectangular-out VAVs or round flex and air devices. Measures cuts, setback, box bounds, flex and ceiling hosts. Pass readOperationId to study duct_fit or combine with new same-revision duct_walls reads.";

export function ductFitSurvey(args:unknown){
  const parsed=spec.safeParse(args);
  if(!parsed.success)throw Error(fitHint);
  const q=parsed.data,old=q.target_revit_year==="2023";
  const ids=[q.level,q.phase,...q.element_ids];
  if(new Set(ids).size!==ids.length||old&&Math.max(...ids)>2147483647)throw Error(fitHint);
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Mechanical;
public static class OperatorDesignSurvey {
  static ElementId Id(long n){return new ElementId(${old?"checked((int)n)":"n"});}
  static long K(ElementId id){return id.${old?"IntegerValue":"Value"};}
  static string I(long id){return id.ToString(CultureInfo.InvariantCulture);}
  static string N(double v){
    if(!(Math.Abs(v)<10000000))throw new InvalidOperationException();
    return v.ToString("0.#######",CultureInfo.InvariantCulture);
  }
  static string Loc(XYZ p){return N(p.X)+","+N(p.Y)+","+N(p.Z);}
  static bool Active(Element e,ElementId phase){
    if(e==null||!e.IsValidObject||e.DesignOption!=null||e.ViewSpecific||!e.HasPhases())return false;
    var status=e.GetPhaseStatus(phase);
    return status==ElementOnPhaseStatus.New||status==ElementOnPhaseStatus.Existing;
  }
  static List<Connector> Ends(ConnectorManager ports){
    var ends=new List<Connector>();
    foreach(Connector c in ports.Connectors){
      if(c.ConnectorType==ConnectorType.End&&c.Domain==Domain.DomainHvac)ends.Add(c);
    }
    if(ends.Count!=2)throw new InvalidOperationException();
    return ends;
  }
  static void Check(bool ok){if(!ok)throw new InvalidOperationException();}
  // Physical neighbour only. An unconfirmed reference is not an open end.
  static Element Other(Connector c){
    if(!c.IsConnected)return null;
    Element found=null;
    foreach(Connector r in c.AllRefs){
      if(r.ConnectorType==ConnectorType.Logical||r.Domain!=Domain.DomainHvac||
         r.Owner==null||r.Owner.Id==c.Owner.Id)continue;
      if(!c.IsConnectedTo(r)||!r.IsConnectedTo(c))continue;
      Check(found==null);
      found=r.Owner;
    }
    Check(found!=null);
    return found;
  }
${serviceShapes}
${outletRead}
  static string Cut(Duct duct,ElementId level,List<FamilyInstance> near){
    Check(duct!=null&&!duct.IsPlaceholder&&duct.ReferenceLevel!=null&&duct.ReferenceLevel.Id==level);
    var path=((LocationCurve)duct.Location).Curve as Line;
    Check(path!=null&&path.IsBound);
    var ports=Ends(duct.ConnectorManager);var a=ports[0];var b=ports[1];
    XYZ v=b.Origin.Subtract(a.Origin).Normalize();
    Check(path.Distance(a.Origin)<.0001&&path.Distance(b.Origin)<.0001&&
      Math.Abs(a.Origin.DistanceTo(b.Origin)-path.Length)<.0001&&a.Shape==b.Shape);
    bool round=a.Shape==ConnectorProfileType.Round;
    Check(round||a.Shape==ConnectorProfileType.Rectangular);
    double w=round?24*a.Radius:12*a.Width,h=round?0:12*a.Height;
    Check(w>0&&w<=240&&(round||h>0&&h<=240));
    int open=0;
    for(int i=0;i<2;i++){
      var c=ports[i];
      Check(Math.Abs((round?24*c.Radius:12*c.Width)-w)<.0001&&
         (round||Math.Abs(12*c.Height-h)<.0001));
      XYZ n=c.CoordinateSystem.BasisZ.Normalize();
      Check((i==0?-1:1)*v.DotProduct(n)>.999999);
      var peer=Other(c);
      if(peer==null){open++;continue;}
      var fit=peer as FamilyInstance;
      if(fit!=null&&fit.Category!=null&&K(fit.Category.Id)==(long)BuiltInCategory.OST_DuctFitting)
        near.Add(fit);
    }
    double across=w;
    if(!round){
      // Normal extent in plan. Use the circumscribed square at a riser.
      var x=XYZ.BasisZ.CrossProduct(v);
      var frame=a.CoordinateSystem;
      across=x.GetLength()<.000001?Math.Sqrt(w*w+h*h):
        Math.Abs(x.Normalize().DotProduct(frame.BasisX))*w+Math.Abs(x.Normalize().DotProduct(frame.BasisY))*h;
    }
    return "["+I(K(duct.Id))+","+Loc(a.Origin)+","+Loc(b.Origin)+","+N(w)+","+N(h)+","+N(across)+","+I(open)+"]";
  }
  static double BendWidth(Connector c,XYZ other){
    if(c.Shape==ConnectorProfileType.Round)return 24*c.Radius;
    Check(c.Shape==ConnectorProfileType.Rectangular);
    var frame=c.CoordinateSystem;
    double a=Math.Abs(frame.BasisX.DotProduct(other)),b=Math.Abs(frame.BasisY.DotProduct(other));
    Check(Math.Min(a,b)<.00001&&Math.Max(a,b)>.00001);
    return 12*(a>b?c.Width:c.Height);
  }
  // Compare available tangent lengths at the two ends. Mitered fittings
  // also have these lengths, so never infer an installed radius from them.
  static string Turn(FamilyInstance f,ElementId phase){
    Check(Active(f,phase));
    var fit=f.MEPModel as MechanicalFitting;
    Check(fit!=null&&fit.PartType!=PartType.Undefined);
    if(fit.PartType!=PartType.Elbow)return null;
    var ends=Ends(fit.ConnectorManager);var a=ends[0];var b=ends[1];
    var u=a.CoordinateSystem.BasisZ.Normalize();var v=b.CoordinateSystem.BasisZ.Normalize();
    var d=a.Origin.Subtract(b.Origin).Multiply(12);
    double c=u.DotProduct(v);
    Check(Math.Abs(c)<.999999&&a.Shape==b.Shape);
    double angle=Math.Acos(-c)*180/Math.PI;
    double s=(d.DotProduct(u)-c*d.DotProduct(v))/(1-c*c);
    double t=(c*d.DotProduct(u)-d.DotProduct(v))/(1-c*c);
    Check(s>0&&t>0&&d.DistanceTo(u.Multiply(s).Subtract(v.Multiply(t)))<.01);
    double w=BendWidth(a,v);
    Check(w>0&&w<=240&&Math.Abs(w-BendWidth(b,u))<.001);
    var left=Other(a) as Duct;var right=Other(b) as Duct;
    return "["+I(K(f.Id))+","+I(K(f.GetTypeId()))+","+N(angle)+","+N(w)+","+N(s)+","+N(t)+","+
      I(left==null?0:K(left.Id))+","+I(right==null?0:K(right.Id))+"]";
  }
${terminalSolids}
  public static string Execute(Document doc){
    var shells=new List<string>();
    var phase=Id(${q.phase}L);var level=Id(${q.level}L);
    if(doc.IsFamilyDocument||!(doc.GetElement(phase)is Phase)||!(doc.GetElement(level)is Level))
      return "Check host project, level and phase.";
    var held=new List<string>();var rows=new List<string>();
    var devices=new List<string>();var loose=new List<string>();
    var units=new List<string>();var flex=new List<string>();
    var fittings=new Dictionary<long,FamilyInstance>();
    foreach(long key in new long[]{${q.element_ids.map(n=>n+"L").join(",")}}){
      try{
        var e=doc.GetElement(Id(key));
        Check(Active(e,phase));
        if(e is FlexDuct){
          string tips;
          flex.Add(Flexible((FlexDuct)e,level,out tips));
          if(tips!=null)loose.Add(tips);
          continue;
        }
        if(e is FamilyInstance&&e.Category!=null&&K(e.Category.Id)==(long)BuiltInCategory.OST_DuctTerminal){
          devices.Add(Device((FamilyInstance)e,level,phase));continue;
        }
        if(e is FamilyInstance){units.Add(Unit((FamilyInstance)e,level));Casing.Collect((FamilyInstance)e,key,shells);continue;}
        var d=e as Duct;
        var near=new List<FamilyInstance>();
        rows.Add(Cut(d,level,near));
        foreach(var f in near)fittings[K(f.Id)]=f;
      }catch(Exception){held.Add(I(key));}
    }
    var turns=new List<string>();var uncertain=new List<string>();int other=0;
    foreach(var pair in fittings){
      try{
        var row=Turn(pair.Value,phase);
        if(row==null)other++;else turns.Add(row);
      }catch(Exception){uncertain.Add(I(pair.Key));}
    }
    var result="{\"schema\":\"operator.design-input.v1\",\"method\":\"duct_fit\",\"items\":[{\"source\":\"duct_ends\",\"levelId\":${q.level},\"phaseId\":${q.phase},"+
      "\"units\":["+String.Join(",",units)+"],\"casings\":["+String.Join(",",shells)+"],\"flex\":["+String.Join(",",flex)+"],"+
      "\"devices\":["+String.Join(",",devices)+"],\"flexEnds\":["+String.Join(",",loose)+"],"+
      "\"cuts\":["+String.Join(",",rows)+"],\"held\":["+String.Join(",",held)+"],\"turns\":["+String.Join(",",turns)+
      "],\"uncertain\":["+String.Join(",",uncertain)+"],\"other\":"+I(other)+"}]}";
    if(result.Length>30000)throw new InvalidOperationException("Repeat duct_fit with at most 32 IDs per read.");
    return result;
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
