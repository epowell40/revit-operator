import {z} from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const height=z.number().min(-1e7).max(1e7);
const query=z.strictObject({
  target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  step:z.literal("flex_geometry"),source:z.literal(0),level:id,phase:id,
  band_ft:z.tuple([height,height]).optional(),element_ids:z.array(id).min(1).max(64).optional(),
  offset:z.int().min(0).max(2_000_000).optional(),limit:z.int().min(1).max(128).optional()
});
export const flexGeometryHint="flex_geometry: host flex bodies. Source 0, level, phase. Optional band_ft by lower end, element_ids (1–64), limit 1–128. Continue at offset=next.";

export function flexGeometrySurvey(input:unknown){
  const result=query.safeParse(input);
  if(!result.success)throw Error(flexGeometryHint);
  const q=result.data,old=q.target_revit_year==="2023",ids=q.element_ids??[];
  const keys=new Set([q.level,q.phase,...ids]);
  if(keys.size!==ids.length+2||old&&Math.max(...keys)>2147483647||
    q.band_ft&&q.band_ft[0]>=q.band_ft[1])throw Error(flexGeometryHint);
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
  sealed class Body {
    public double volume;
    public bool unsure;
    int budget=1024;
    public void Read(GeometryElement shell,int depth){
      if(shell==null)return;
      if(depth>3){unsure=true;return;}
      foreach(var item in shell){
        if(--budget<0){unsure=true;return;}
        var solid=item as Solid;
        if(solid!=null&&solid.Faces.Size>0)volume+=Math.Abs(solid.Volume);
        else if(item is GeometryInstance)Read(((GeometryInstance)item).GetInstanceGeometry(),depth+1);
        else if(item is Mesh&&((Mesh)item).NumTriangles>0)unsure=true;
      }
    }
  }
  static double Miss(double x,double r,double lo,double hi){
    return Math.Max(0,Math.Max(lo-x+r,x+r-hi))*12;
  }
  static double Extent(double r,double n){return r*Math.Sqrt(Math.Max(0,1-n*n));}
  static double Gap(Connector c,BoundingBoxXYZ b,bool rim){
    var p=c.Origin;
    double r=rim?c.Radius:0;
    var n=c.CoordinateSystem.BasisZ.Normalize();
    return Math.Max(Miss(p.X,Extent(r,n.X),b.Min.X,b.Max.X),
      Math.Max(Miss(p.Y,Extent(r,n.Y),b.Min.Y,b.Max.Y),Miss(p.Z,Extent(r,n.Z),b.Min.Z,b.Max.Z)));
  }
  static string Check(FlexDuct f,Options opt){
    var box=f.get_BoundingBox(null);
    var body=new Body();
    body.Read(f.get_Geometry(opt),0);
    if(body.unsure||!Finite(body.volume))return "unknown";
    if(body.volume<=1e-9)return "no_solid";
    if(box==null)return "no_bounds";
    var ends=f.ConnectorManager.Connectors.Cast<Connector>()
      .Where(c=>c.ConnectorType==ConnectorType.End&&c.Domain==Domain.DomainHvac).ToList();
    if(ends.Count!=2||!box.Transform.IsIdentity)return "unknown";
    if(ends.Any(c=>Gap(c,box,false)>.25))return "short_body";
    if(ends.Any(c=>c.Shape!=ConnectorProfileType.Round))return "other_shape";
    if(ends.Any(c=>Gap(c,box,true)>.25))return "check_end";
    return "no_flag";
  }
  public static string Execute(Document doc){
    var phase=Id(${q.phase}L);var level=Id(${q.level}L);
    if(doc.IsFamilyDocument||!(doc.GetElement(phase) is Phase)||!(doc.GetElement(level) is Level))
      return "Check host project, level and phase.";
    var ids=${ids.length?"new List<ElementId>{"+ids.map(k=>"Id("+k+"L)").join(",")+"}":
      "new FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_FlexDuctCurves).WhereElementIsNotElementType().ToElementIds()"};
    if(ids.Count>32000)return "Too many runs for one read. Supply element_ids in batches of 64.";
    var runs=new List<long>();
    int outside=0,unknown=0,offset=${q.offset??0};
    foreach(var k in ids){
      try{
        var f=doc.GetElement(k) as FlexDuct;
        if(f==null||!f.IsValidObject||f.ViewSpecific||f.DesignOption!=null||!f.HasPhases()){unknown++;continue;}
        var st=f.GetPhaseStatus(phase);
        if(st!=ElementOnPhaseStatus.New&&st!=ElementOnPhaseStatus.Existing){outside++;continue;}
        ${q.band_ft?
          "var a=f.Points;if(a==null||a.Count<2){unknown++;continue;}var z=Math.Min(a[0].Z,a[a.Count-1].Z);"+
          "if(!Finite(z)){unknown++;continue;}if(z<"+q.band_ft[0]+"d||z>="+q.band_ft[1]+"d){outside++;continue;}":
          "if(Key(f.LevelId)<=0){unknown++;continue;}if(Key(f.LevelId)!=Key(level)){outside++;continue;}"}
        runs.Add(Key(k));
      }catch(Exception ex){if(!Known(ex))throw;unknown++;}
    }
    runs.Sort();
    var page=runs.Skip(offset).Take(${q.limit??128}).ToList();
    int next=offset+page.Count;
    var groups=new Dictionary<string,List<long>>();
    using(var opt=new Options{DetailLevel=ViewDetailLevel.Fine}){
      foreach(var key in page){
        string state;
        try{state=Check((FlexDuct)doc.GetElement(Id(key)),opt);}
        catch(Exception ex){if(!Known(ex))throw;state="unknown";}
        if(!groups.ContainsKey(state))groups[state]=new List<long>();
        groups[state].Add(key);
      }
    }
    var result=groups.OrderBy(g=>g.Key,StringComparer.Ordinal).Select(g=>
      "\""+g.Key+"\":{\"count\":"+I(g.Value.Count)+
      (g.Key=="no_flag"?"":",\"ids\":["+String.Join(",",g.Value.Select(I))+"]")+"}");
    return "{\"schema\":\"operator.flex-geometry.v1\",\"source\":0,\"phase\":${q.phase},\"level\":${q.level},\"bandFt\":${JSON.stringify(q.band_ft??null)},\"selectedOnly\":${ids.length?"true":"false"},\"scanned\":"+I(ids.Count)+
      ",\"outside\":"+I(outside)+",\"unclassified\":"+I(unknown)+",\"eligible\":"+I(runs.Count)+
      ",\"offset\":"+I(offset)+",\"inspected\":"+I(page.Count)+",\"next\":"+(next<runs.Count?I(next):"null")+
      ",\"page\":{"+String.Join(",",result)+"},"+
      "\"basis\":\"Fine model solids only. Short body excludes an end center by over 0.25 in. Check end means some round rim exceeds model bounds by that margin. Even with no_flag, verify the full sweep and joins. Check other shapes separately. Review missing bodies after regeneration. Try smoothing intermediate points on one sample, hold both end origins and directions, then check geometry, neighboring connections and flow before repeating.\"}";
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
