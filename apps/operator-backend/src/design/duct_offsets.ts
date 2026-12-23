import {z} from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const height=z.number().min(-1e7).max(1e7);
const query=z.strictObject({
  target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  step:z.literal("duct_offsets"),source:z.literal(0),level:id,phase:id,
  band_ft:z.tuple([height,height]).optional(),element_ids:z.array(id).min(1).max(64).optional(),
  offset:z.int().min(0).max(2_000_000).optional()
});
export const ductOffsetsHint="duct_offsets: large host transition shifts. Source 0, level, phase. Optional band_ft [low,high) by fitting insertion Z, element_ids (1–64), offset=next.";

export function ductOffsetsSurvey(input:unknown){
  const result=query.safeParse(input);
  if(!result.success)throw Error(ductOffsetsHint);
  const q=result.data,old=q.target_revit_year==="2023",ids=q.element_ids??[];
  const keys=new Set([q.level,q.phase,...ids]);
  if(keys.size!==ids.length+2||old&&Math.max(...keys)>2147483647||
    q.band_ft&&q.band_ft[0]>=q.band_ft[1])throw Error(ductOffsetsHint);
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Mechanical;

public static class OperatorDesignSurvey {
  static ElementId Id(long id){return new ElementId(${old?"checked((int)id)":"id"});}
  static long Key(ElementId id){return id.${old?"IntegerValue":"Value"};}
  static string I(long n){return n.ToString(CultureInfo.InvariantCulture);}
  static string F(double n){return n.ToString("0.###",CultureInfo.InvariantCulture);}
  static bool Known(Exception ex){
    return ex is Autodesk.Revit.Exceptions.InvalidOperationException||
      ex is Autodesk.Revit.Exceptions.InvalidObjectException||ex is Autodesk.Revit.Exceptions.ArgumentException;
  }
  static bool Finite(double n){return !double.IsNaN(n)&&!double.IsInfinity(n);}
  // In-plane supports include rotated rectangular mouths. A positive
  // separation along even one axis proves their projections are disjoint.
  sealed class Face {
    public XYZ x,y,n,p;
    public double a,b;
    public bool round;
    public double Half(XYZ axis){
      if(round)return a;
      return Math.Abs(axis.DotProduct(x))*a+Math.Abs(axis.DotProduct(y))*b;
    }
    public bool Read(Connector c){
      if(c.ConnectorType!=ConnectorType.End||c.Domain!=Domain.DomainHvac)return false;
      var t=c.CoordinateSystem;
      x=t.BasisX.Normalize();y=t.BasisY.Normalize();n=t.BasisZ.Normalize();p=c.Origin;
      if(x.GetLength()<.99||y.GetLength()<.99||n.GetLength()<.99||
         Math.Abs(x.DotProduct(y))+Math.Abs(y.DotProduct(n))+Math.Abs(n.DotProduct(x))>.00001)return false;
      round=c.Shape==ConnectorProfileType.Round;
      if(round){a=b=c.Radius*12;}
      else if(c.Shape==ConnectorProfileType.Rectangular){a=c.Width*6;b=c.Height*6;}
      else return false;
      return a>0&&b>0&&Finite(a)&&Finite(b);
    }
  }
  sealed class Finding {
    public long id;
    public double axial,shift,dz,gap;
    public string issue;
    public string Row(){
      return "["+I(id)+",\""+issue+"\","+(issue=="unmeasured"?"null,null,null,null":
        F(axial)+","+F(shift)+","+F(dz)+","+F(gap))+"]";
    }
  }
  static string Screen(Face a,Face b,Finding row){
    if(a.n.DotProduct(b.n)>-.999999)return "unmeasured";
    var d=b.p.Subtract(a.p).Multiply(12);
    var depth=-d.DotProduct(a.n);
    var side=d.Subtract(a.n.Multiply(-depth));
    var off=side.GetLength();
    if(!Finite(depth)||!Finite(off)||!(depth>0))return "unmeasured";
    if(off<=.125)return null;
    var axis=side.Normalize();
    double gap=off-a.Half(axis)-b.Half(axis);
    bool flush=!(a.round&&b.round)||off<=Math.Abs(a.a-b.a)+.125;
    foreach(var face in new[]{a,b}){
      if(face.round)continue;
      foreach(var u in new[]{face.x,face.y}){
        double travel=Math.Abs(side.DotProduct(u)),r=a.Half(u),s=b.Half(u);
        gap=Math.Max(gap,travel-r-s);
        if(travel>Math.Abs(r-s)+.125)flush=false;
      }
    }
    if(!Finite(gap))return "unmeasured";
    row.axial=depth;row.shift=off;row.dz=Math.Abs(side.Z);row.gap=gap;
    if(gap>.125)return "separated";
    if(!flush&&off>=1&&off>=depth*.5)return "large_shift";
    return null;
  }
  static string Inspect(MechanicalFitting m,Finding row){
    if(m.ConnectorManager==null)return "unmeasured";
    var ends=new List<Connector>();
    foreach(Connector c in m.ConnectorManager.Connectors){
      if(c.ConnectorType==ConnectorType.Logical)continue;
      if(ends.Count==2||c.ConnectorType!=ConnectorType.End)return "unmeasured";
      ends.Add(c);
    }
    var a=new Face();var b=new Face();
    if(ends.Count!=2||!a.Read(ends[0])||!b.Read(ends[1]))return "unmeasured";
    return Screen(a,b,row);
  }
  public static string Execute(Document doc){
    var phase=Id(${q.phase}L);var level=Id(${q.level}L);
    if(doc.IsFamilyDocument||!(doc.GetElement(phase) is Phase)||!(doc.GetElement(level) is Level))
      return "Check host project, level and phase.";
    var ids=${ids.length?"new List<ElementId>{"+ids.map(k=>"Id("+k+"L)").join(",")+"}":
      "new FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_DuctFitting).WhereElementIsNotElementType().ToElementIds()"};
    if(ids.Count>32000)return "Too many fittings for one read. Supply element_ids in batches of 64.";
    int omitted=0,unknown=0,other=0,measured=0,offset=${q.offset??0};
    var findings=new List<Finding>();
    foreach(var k in ids){
      var row=new Finding{id=Key(k)};
      try{
        var e=doc.GetElement(k) as FamilyInstance;
        if(e==null||!e.IsValidObject||e.Category==null||Key(e.Category.Id)!=(long)BuiltInCategory.OST_DuctFitting||
          e.ViewSpecific||e.DesignOption!=null||!e.HasPhases()){unknown++;continue;}
        var status=e.GetPhaseStatus(phase);
        if(status!=ElementOnPhaseStatus.New&&status!=ElementOnPhaseStatus.Existing){omitted++;continue;}
        ${q.band_ft?
          "var loc=e.Location as LocationPoint;if(loc==null||!Finite(loc.Point.Z)){unknown++;continue;}"+
          "if(loc.Point.Z<"+q.band_ft[0]+"d||loc.Point.Z>="+q.band_ft[1]+"d){omitted++;continue;}":
          "if(Key(e.LevelId)<=0){unknown++;continue;}if(Key(e.LevelId)!=Key(level)){omitted++;continue;}"}
        var m=e.MEPModel as MechanicalFitting;
        if(m==null||m.PartType==PartType.Undefined){unknown++;continue;}
        if(m.PartType!=PartType.Transition){other++;continue;}
        row.issue=Inspect(m,row);
        if(row.issue!="unmeasured")measured++;
        if(row.issue!=null)findings.Add(row);
      }catch(Exception ex){if(!Known(ex))throw;unknown++;}
    }
    var page=findings.OrderBy(x=>x.issue=="separated"?0:x.issue=="large_shift"?1:2)
      .ThenByDescending(x=>x.shift).ThenBy(x=>x.id).Skip(offset).Take(32).ToList();
    var next=offset+page.Count;
    int separate=findings.Count(x=>x.issue=="separated"),large=findings.Count(x=>x.issue=="large_shift");
    return "{\"schema\":\"operator.duct-offsets.v1\",\"source\":0,\"phase\":${q.phase},\"level\":${q.level},"+
      "\"bandFt\":${JSON.stringify(q.band_ft??null)},\"selectedOnly\":${ids.length?"true":"false"},"+
      "\"scanned\":"+I(ids.Count)+",\"outside\":"+I(omitted)+",\"unclassified\":"+I(unknown)+
      ",\"otherFittings\":"+I(other)+",\"measured\":"+I(measured)+",\"separated\":"+I(separate)+
      ",\"largeShift\":"+I(large)+",\"unmeasured\":"+I(findings.Count-separate-large)+
      ",\"offset\":"+I(offset)+",\"next\":"+(next<findings.Count?I(next):"null")+
      ",\"fields\":[\"id\",\"review\",\"axialIn\",\"shiftIn\",\"verticalPartIn\",\"axisGapIn\"],\"rows\":["+
      String.Join(",",page.Select(x=>x.Row()))+"],"+
      "\"basis\":\"Existing or new host transitions. Opposing round or rectangular mouths. Positive axis gap over 1/8 in means projected openings separate. Large shift is at least 1 in and half the axial run, excluding apparent flush edges. Nonpositive gap does not confirm overlap. Planning screen only. Inspect the section and adjacent services. Try a real offset with elbows or move the branch before resizing. Check joins, access and clearances separately.\"}";
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
