import type { DesignSurveyQuery } from "./survey.js";

// Work in the source frame. Constructing the prism from transformed points
// works with reflected plan links as well as rotated and translated ones.
// A failed solid read remains a review hit, never evidence of clearance.
export function accessBody(q:DesignSurveyQuery){
  const values=q.origin_ft!.map(s=>s+"d").join(",");
  return String.raw`
  static string Kind(Element e,string family,string name){
    long cat=e.Category==null?0:Key(e.Category.Id);
    if(cat==(long)BuiltInCategory.OST_Ceilings)return "ceiling";
    string text=(family+" "+name).ToUpperInvariant().Replace('-',' ').Replace('_',' ');
    if(text.Contains("ACCESS DOOR")||text.Contains("ACCESS PANEL")||text.Contains("ACCESS HATCH"))return "hatch";
    if(cat==(long)BuiltInCategory.OST_Furniture||cat==(long)BuiltInCategory.OST_FurnitureSystems)return "movable";
    return cat==0?"unknown":"fixed";
  }
  static IEnumerable<XYZ> Corners(BoundingBoxXYZ b){
    foreach(var x in new[]{b.Min.X,b.Max.X})
    foreach(var y in new[]{b.Min.Y,b.Max.Y})
    foreach(var z in new[]{b.Min.Z,b.Max.Z})yield return b.Transform.OfPoint(new XYZ(x,y,z));
  }
  static bool Eligible(Element e,Phase p){
    if(e==null||e.ViewSpecific||e is RevitLinkInstance||e is SpatialElement||e is Level||e is Grid||
      e is ReferencePlane||e is CurveElement||e is BasePoint||e.DesignOption!=null)return false;
    if(e.Category!=null&&(e.Category.CategoryType!=CategoryType.Model||
       Key(e.Category.Id)==(long)BuiltInCategory.OST_Cameras||Key(e.Category.Id)==(long)BuiltInCategory.OST_SectionBox))return false;
    // Revit's fabrication, tray, duct and pipe center lines can appear in the
    // model collector as separate objects. Filter only the built-in graphics.
    if(e.Category!=null&&Key(e.Category.Id)<0){
      string key=((BuiltInCategory)Key(e.Category.Id)).ToString();
      if(key.EndsWith("CenterLine",StringComparison.OrdinalIgnoreCase)||key=="OST_CenterLines")return false;
    }
    return !e.HasPhases()||Current(e,p);
  }
  class Extent {
    public bool unknown=false,full=false,axis=false,axisUnknown=false;
    public int solids=0;
    public double low=double.MaxValue,high=double.MinValue;
    public void Test(GeometryElement objects,Solid sweep,Line center,double area,int depth){
      if(objects==null||depth>12){unknown=true;return;}
      foreach(GeometryObject item in objects){
        if(item is Mesh){unknown=true;continue;}
        var instance=item as GeometryInstance;
        if(instance!=null){Test(instance.GetInstanceGeometry(),sweep,center,area,depth+1);continue;}
        var s=item as Solid;
        if(s==null||s.Faces.Size==0)continue;
        if(++solids>128){unknown=true;break;}
        try{
          using(var hit=BooleanOperationsUtils.ExecuteBooleanOperation(s,sweep,BooleanOperationsType.Intersect)){
            if(hit==null){unknown=true;continue;}
            if(Math.Abs(hit.Volume)<1e-9)continue;
            if(!axis){
              try{
                using(var opts=new SolidCurveIntersectionOptions())
                using(var crossing=hit.IntersectWithCurve(center,opts))axis=crossing.SegmentCount>0;
              }catch{axisUnknown=true;}
            }
            var corners=Corners(hit.GetBoundingBox()).ToList();
            low=Math.Min(low,corners.Min(x=>x.Z));
            high=Math.Max(high,corners.Max(x=>x.Z));
            // A flat face of this clipped body must span the tested area.
            // Projections or bounding boxes alone do not establish full cover.
            foreach(Face f in hit.Faces){
              var plane=f as PlanarFace;
              if(plane!=null&&Math.Abs(plane.FaceNormal.Z)>0.9999999&&Math.Abs(f.Area-area)<1e-6)full=true;
            }
          }
        }catch{unknown=true;}
      }
    }
  }
  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null)return "Unavailable direct link. Check sources.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null||!map.BasisZ.IsAlmostEqualTo(XYZ.BasisZ))
      return "Verify source, level, phase and a vertical model transform.";
    long exclude=${q.element_ids?.[0]??-1}L;
    if(exclude>0&&!Current(d.GetElement(Id(exclude)),phase))return "Verify device, source and phase.";
    var point=new XYZ(${values});
    const double floor=${q.floor_ft}d, width=${q.width_in??24}d, depth=${q.depth_in??24}d;
    double dx=width/24,dy=depth/24;
    var local=map.Inverse;
    var bottom=new XYZ(point.X,point.Y,floor);
    var ring=new List<XYZ>();
    foreach(var v in new[]{new XYZ(-dx,-dy,0),new XYZ(dx,-dy,0),new XYZ(dx,dy,0),new XYZ(-dx,dy,0)})
      ring.Add(local.OfPoint(bottom+v));
    var loop=new CurveLoop();
    for(int i=0;i<4;i++)loop.Append(Line.CreateBound(ring[i],ring[(i+1)%4]));
    double top=local.OfPoint(point).Z,baseZ=ring[0].Z;
    var bounds=new Outline(new XYZ(ring.Min(x=>x.X),ring.Min(x=>x.Y),baseZ),new XYZ(ring.Max(x=>x.X),ring.Max(x=>x.Y),top));
    var candidates=new FilteredElementCollector(d).WhereElementIsNotElementType().WherePasses(new BoundingBoxIntersectsFilter(bounds))
      .Where(e=>Key(e.Id)!=exclude&&Eligible(e,phase)).OrderBy(e=>Key(e.Id)).ToList();
    var opts=new Options(){DetailLevel=ViewDetailLevel.Fine,ComputeReferences=false,IncludeNonVisibleObjects=false};
    var hits=new List<string>();
    bool cut=candidates.Count>256;
    using(var center=Line.CreateBound(local.OfPoint(bottom),local.OfPoint(point)))
    using(var sweep=GeometryCreationUtilities.CreateExtrusionGeometry(new List<CurveLoop>(){loop},XYZ.BasisZ,top-baseZ)){
      foreach(var e in candidates.Take(256)){
        var extent=new Extent();
        try{extent.Test(e.get_Geometry(opts),sweep,center,4*dx*dy,0);}catch{extent.unknown=true;}
        bool solid=extent.high>extent.low;
        double lo=extent.low,hi=extent.high;
        if(!solid){
          if(extent.solids>0&&!extent.unknown)continue;
          var b=e.get_BoundingBox(null);
          if(b==null){cut=true;continue;}
          var ends=Corners(b).ToList();
          lo=ends.Min(x=>x.Z);hi=ends.Max(x=>x.Z);
        }
        lo=Math.Max(lo,baseZ);hi=Math.Min(hi,top);
        if(hi-lo<=1e-6)continue;
        if(hits.Count>=48){cut=true;break;}
        var t=d.GetElement(e.GetTypeId()) as ElementType;
        string category=e.Category==null?"":e.Category.Name, family=t==null?"":t.FamilyName, name=t==null?"":t.Name;
        var kind=Kind(e,family,name);
        if(family.Length>96||name.Length>96||extent.unknown&&solid)cut=true;
        string cover=extent.full?"full":solid&&!extent.unknown?"partial":"unknown";
        string alignment=extent.axis?"center":solid&&!extent.unknown&&!extent.axisUnknown?"edge":"unknown";
        hits.Add("{\"id\":"+Key(e.Id)+",\"category\":"+Q(category,60)+",\"family\":"+Q(family,96)+",\"type\":"+Q(name,96)+
          ",\"alignment\":"+Q(alignment)+",\"kind\":"+Q(kind)+",\"impact\":"+Q(solid?"solid":"box")+",\"spanFt\":["+N(lo+map.Origin.Z)+","+N(hi+map.Origin.Z)+
          "],\"cover\":"+Q(cover)+"}");
      }
    }
    return Bound("{\"schema\":\"operator.access-path.v1\",\"excluded\":"+exclude+",\"pointFt\":"+Pt(point)+",\"floorFt\":"+N(floor)+
      ",\"widthIn\":"+N(width)+",\"depthIn\":"+N(depth)+",\"candidates\":"+candidates.Count+
      ",\"layer\":{\"source\":"+Source+",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+",\"cut\":"+(cut?"true":"false")+",\"hits\":"+List(hits)+"}}");
  }
}
`;
}
