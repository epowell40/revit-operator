import {z} from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const ft=z.number().min(-1e6).max(1e6);
const choice=z.strictObject({
  step:z.literal("duct_walls"),target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  source:z.int().nonnegative().max(Number.MAX_SAFE_INTEGER),level:id,phase:id,
  band_ft:z.tuple([ft,ft]),wall_area_ft:z.tuple([ft,ft,ft,ft])
});
export const wallHint="duct_walls: host 0 or architectural link instance as source, level and phase in that source. Host feet wall_area_ft [minX,minY,maxX,maxY] up to 300 ft per side, band_ft [floor,story top] from floor to structure, including headers over doors, furring and low partitions. Use continuous wall axes. For dense areas split into 1–7 rectangles with no gaps. Send [duct_sketch,duct_walls,...] readOperationIds to study duct_sketch.";

export function wallSurvey(args:unknown){
  const parsed=choice.safeParse(args);
  if(!parsed.success)throw Error(wallHint);
  const q=parsed.data,old=q.target_revit_year==="2023";
  const [x,y,X,Y]=q.wall_area_ft,[z0,z1]=q.band_ft;
  if(!(x<X&&y<Y&&X-x<=300&&Y-y<=300&&z1-z0>=4&&z1-z0<=100)||
    q.level===q.phase||old&&Math.max(q.source,q.phase,q.level)>2147483647)throw Error(wallHint);
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using Autodesk.Revit.DB;

public static class OperatorDesignSurvey {
  static ElementId Id(long n){return new ElementId(${old?"checked((int)n)":"n"});}
  static string N(double n){
    if(!(Math.Abs(n)<=1e7))throw new InvalidOperationException();
    return n.ToString("0.#######",CultureInfo.InvariantCulture);
  }
  static string Read(Document doc,Transform tf){
    var level=doc.GetElement(Id(${q.level}L)) as Level;
    var phase=Id(${q.phase}L);
    if(doc.IsFamilyDocument||level==null||!(doc.GetElement(phase)is Phase)||
      Math.Abs(tf.BasisZ.Z-1)>1e-8||Math.Abs(tf.OfPoint(new XYZ(0,0,level.ProjectElevation)).Z-(${z0}d))>1)
      throw new InvalidOperationException("Start the wall survey band at the mapped story floor. Check level and phase.");
    XYZ lo=null,hi=null;
    var inv=tf.Inverse;
    foreach(double x in new double[]{${x}d,${X}d})
    foreach(double y in new double[]{${y}d,${Y}d})
    foreach(double z in new double[]{${z0+.005}d,${z1-.005}d}){
      var p=inv.OfPoint(new XYZ(x,y,z));
      lo=lo==null?p:new XYZ(Math.Min(lo.X,p.X),Math.Min(lo.Y,p.Y),Math.Min(lo.Z,p.Z));
      hi=hi==null?p:new XYZ(Math.Max(hi.X,p.X),Math.Max(hi.Y,p.Y),Math.Max(hi.Z,p.Z));
    }
    var rows=new List<string>();var held=new List<string>();
    int seen=0,chars=0;
    using(var bounds=new Outline(lo,hi))
    using(var filter=new BoundingBoxIntersectsFilter(bounds))
    using(var all=new FilteredElementCollector(doc)){
      foreach(Wall w in all.OfClass(typeof(Wall)).WhereElementIsNotElementType().WherePasses(filter)){
        if(++seen>900)throw new InvalidOperationException("Split into smaller wall areas.");
        var key=w.Id.${old?"IntegerValue":"Value"}.ToString(CultureInfo.InvariantCulture);
        try{
          var status=w.GetPhaseStatus(phase);
          if(status!=ElementOnPhaseStatus.Existing&&status!=ElementOnPhaseStatus.New)continue;
          var loc=w.Location as LocationCurve;
          if(w.DesignOption!=null||loc==null||!(loc.Curve is Line)||w.Width<=0||w.Width>30){held.Add(key);continue;}
          var line=loc.Curve;
          var a=tf.OfPoint(line.GetEndPoint(0));var b=tf.OfPoint(line.GetEndPoint(1));
          if(Math.Abs(a.X-b.X)+Math.Abs(a.Y-b.Y)<.00001){held.Add(key);continue;}
          var record="[\""+key+"\","+N(a.X)+","+N(a.Y)+","+N(b.X)+","+N(b.Y)+","+N(12*w.Width)+"]";
          chars+=record.Length;rows.Add(record);
        }catch(Exception){held.Add(key);}
        if(chars>23000||rows.Count>512||held.Count>128)
          throw new InvalidOperationException("Split the area into smaller duct groups. Include the whole story height.");
      }
    }
    if(held.Count>128)throw new InvalidOperationException("Check unresolved walls in smaller areas.");
    return "{\"schema\":\"operator.wall-axes.v1\",\"source\":${q.source},\"level\":${q.level},\"phase\":${q.phase},"+
      "\"area\":[${q.wall_area_ft.join(",")}],\"band\":[${q.band_ft.join(",")}],\"walls\":["+String.Join(",",rows)+"],\"held\":["+String.Join(",",held)+"]}";
  }
  public static string Execute(Document doc){
    ${q.source===0?"return Read(doc,Transform.Identity);":`var link=doc.GetElement(Id(${q.source}L)) as RevitLinkInstance;
    if(link==null||link.GetLinkDocument()==null||link.DesignOption!=null)throw new InvalidOperationException("Check the loaded architectural link.");
    return Read(link.GetLinkDocument(),link.GetTotalTransform());`}
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
