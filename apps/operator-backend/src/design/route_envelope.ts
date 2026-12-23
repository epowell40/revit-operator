import {z} from "zod";

const ft=z.number().min(-1e7).max(1e7);
export const routeSegments=z.array(z.tuple([ft,ft,ft,ft,ft,ft])).min(1).max(4);
export const routePad=z.number().min(.5).max(36);
const query=z.strictObject({
  target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  step:z.literal("route_envelope"),source:z.literal(0),segments_ft:routeSegments,pad_in:routePad
});
export const routeEnvelopeHint="route_envelope screens host MEP bounds before routing. Give only target_revit_year, step, source 0, segments_ft [[x1,y1,z1,x2,y2,z2],...] and pad_in 0.5–36 from centerline on all sides and ends. Use 1–4 distinct axis-aligned or sloped runs in host feet, 0.01–24 ft each, 48 ft of centerline total. Each padded box is independent. Split long diagonals to reduce false hits. Split runs above 48 hits. Check links, insulation, structure, solids and access separately. No clearance proof.";

function windows(q:z.output<typeof query>){
  const seen=new Set<string>();
  let length=0;
  const eps=1e-8; // Allow subtraction error near the coordinate limit.
  const pad=q.pad_in/12;
  const fail=(reason:string)=>Error("route_envelope: "+reason+" No geometry was read. "+routeEnvelopeHint);
  const boxes=q.segments_ft.map((row,index)=>{
    const a=row.slice(0,3),b=row.slice(3);
    const lo=a.map((n,i)=>Math.min(n,b[i])),hi=a.map((n,i)=>Math.max(n,b[i]));
    const ft=Math.hypot(...hi.map((n,i)=>n-lo[i]));
    const key=[a.join(","),b.join(",")].sort().join("/");
    const label="segments_ft["+index+"]";
    if(!ft)throw fail(label+" has coincident ends. Submit two separate points.");
    if(ft<.01-eps)throw fail(label+" is shorter than 0.01 ft. Check units and endpoints.");
    if(ft>24+eps)throw fail(label+" is "+ft.toFixed(2)+" ft. Divide into "+Math.ceil(ft/24)+" equal stages or more, retaining pad_in.");
    if(seen.has(key))throw fail(label+" repeats an earlier run, possibly reversed. Supply it once.");
    seen.add(key);
    length+=ft;
    if(length>48+eps)throw fail("Total reaches "+length.toFixed(2)+" ft at "+label+". Send the first "+index+" run(s), then check the rest separately with the same pad_in.");
    return [...lo.map(n=>n-pad),...hi.map(n=>n+pad)];
  });
  // Each filter covers just one padded run. Separation between runs
  // increases neither the number of filters nor the ID expansion limit.
  return boxes;
}

// Use one quick union rather than a rectangle spanning the empty space
// between legs. Enumerate IDs once and cap before expanding any element.
export function routeEnvelopeSurvey(value:unknown){
  const parsed=query.safeParse(value);
  if(!parsed.success)throw Error(routeEnvelopeHint);
  const q=parsed.data,boxes=windows(q);
  const oblique=q.segments_ft.some(row=>row.slice(0,3).filter((v,k)=>v!==row[k+3]).length>1);
  const caution=oblique?"Sloped or diagonal legs use padded axis-aligned boxes. A box hit may lie away from the route. Refine with shorter legs. ":"";
  const filters=boxes.map((_,i)=>`using(var w${i}=Window(boxes[${i}]))
    using(var f${i}=new BoundingBoxIntersectsFilter(w${i}))`).join("\n    ");
  const union=boxes.length===1?"":`using(var region=new LogicalOrFilter(new ElementFilter[]{${boxes.map((_,i)=>"f"+i).join(",")}}))`;
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using Autodesk.Revit.DB;

public static class OperatorDesignSurvey {
  static long Key(ElementId id){return id.${q.target_revit_year==="2023"?"IntegerValue":"Value"};}
  static string I(long n){return n.ToString(CultureInfo.InvariantCulture);}
  static string N(double n,bool upper){
    return ((upper?Math.Ceiling(n*1000):Math.Floor(n*1000))/1000).ToString("0.###",CultureInfo.InvariantCulture);
  }
  static Outline Window(double[] b){
    return new Outline(new XYZ(b[0],b[1],b[2]),new XYZ(b[3],b[4],b[5]));
  }
  static bool Valid(double a,double b){return Math.Abs(a)<=1e7&&Math.Abs(b)<=1e7&&a<=b;}
  static string Row(Element e,string id,double[][] boxes){
    if(e==null||e.Category==null||e.Category.Id==null)return null;
    var body=e.get_BoundingBox(null);
    if(body==null||!body.Enabled||body.Transform==null||!body.Transform.IsIdentity)return null;
    var a=body.Min;var b=body.Max;
    if(a==null||b==null||!Valid(a.X,b.X)||!Valid(a.Y,b.Y)||!Valid(a.Z,b.Z))return null;
    var hits=new List<string>();
    for(int i=0;i<boxes.Length;i++){
      var p=boxes[i];
      if(a.X<=p[3]&&b.X>=p[0]&&a.Y<=p[4]&&b.Y>=p[1]&&a.Z<=p[5]&&b.Z>=p[2])hits.Add(I(i));
    }
    string kind=((BuiltInCategory)Key(e.Category.Id)).ToString();
    return "["+id+",\""+kind+"\","+N(a.X,false)+","+N(a.Y,false)+","+N(a.Z,false)+","+
      N(b.X,true)+","+N(b.Y,true)+","+N(b.Z,true)+",["+String.Join(",",hits)+"]]";
  }
  public static string Execute(Document doc){
    if(doc.IsFamilyDocument)throw new InvalidOperationException("Use the current host project.");
    var boxes=new double[][]{${boxes.map(b=>"new double[]{"+b.map(v=>v+"d").join(",")+"}").join(",")}};
    var kinds=new[]{BuiltInCategory.OST_DuctCurves,BuiltInCategory.OST_FlexDuctCurves,
      BuiltInCategory.OST_DuctFitting,BuiltInCategory.OST_DuctAccessory,BuiltInCategory.OST_DuctTerminal,
      BuiltInCategory.OST_MechanicalEquipment,BuiltInCategory.OST_PipeCurves,BuiltInCategory.OST_FlexPipeCurves,
      BuiltInCategory.OST_PipeFitting,BuiltInCategory.OST_PipeAccessory,BuiltInCategory.OST_Sprinklers,
      BuiltInCategory.OST_PlumbingFixtures,BuiltInCategory.OST_CableTray,BuiltInCategory.OST_CableTrayFitting,
      BuiltInCategory.OST_Conduit,BuiltInCategory.OST_ConduitFitting,BuiltInCategory.OST_ElectricalEquipment,
      BuiltInCategory.OST_ElectricalFixtures,BuiltInCategory.OST_LightingFixtures,
      BuiltInCategory.OST_DuctInsulations,BuiltInCategory.OST_PipeInsulations};
    ${filters}
    ${union}
    using(var types=new ElementMulticategoryFilter(kinds))
    using(var f=new FilteredElementCollector(doc)){
      var ids=f.WhereElementIsNotElementType().WherePasses(types).WherePasses(${union?"region":"f0"}).ToElementIds();
      string header="{\"schema\":\"operator.route-envelope.v1\",\"source\":0,\"candidateCount\":"+I(ids.Count)+
        ",\"segmentsFt\":${JSON.stringify(q.segments_ft)},\"padIn\":${q.pad_in}"+
        ",\"scope\":\"Selected host MEP only. ${caution}Duct and pipe including flex, fittings, accessories and insulation, air terminals, mechanical and electrical equipment, plumbing fixtures, sprinklers, conduit, trays, electrical and lighting fixtures. No phase, option or level filter. Quick bounds may miss unbounded elements. No links, structure, solids or clearance proof. Verify actual insulation, service and access.\"";
      if(ids.Count>48)return header+",\"status\":\"dense\",\"completeForFilter\":false,\"expanded\":0,"+
        "\"next\":\"Over 48 candidates. Split into shorter or fewer runs with the full required padding. Inspect persistent dense spots separately. Check every part.\"}";
      var rows=new List<string>();var unresolved=new List<string>();
      var ordered=new SortedDictionary<long,ElementId>();
      foreach(var eid in ids)ordered.Add(Key(eid),eid);
      foreach(var entry in ordered){
        long n=entry.Key;
        if(n<=0||n>9007199254740991L)throw new InvalidOperationException("Unrepresentable candidate ID. Check host scope.");
        string id=I(n),row=Row(doc.GetElement(entry.Value),id,boxes);
        if(row==null)unresolved.Add(id);else rows.Add(row);
      }
      return header+",\"expanded\":"+I(ids.Count)+",\"status\":"+
        (unresolved.Count==0?"\"screened\",\"completeForFilter\":true":"\"partial\",\"completeForFilter\":false")+
        ",\"columns\":\"[id,category,minX,minY,minZ,maxX,maxY,maxZ,segmentIndices] host ft rounded outward to 0.001 ft. Zero-based inclusive overlap before rounding. Empty indices retain quick-only candidates. Check unresolved IDs separately.\","+
        "\"unresolvedIds\":["+String.Join(",",unresolved)+"],\"rows\":["+String.Join(",",rows)+"]}";
    }
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
