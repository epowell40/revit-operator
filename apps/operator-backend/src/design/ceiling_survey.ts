import type { DesignSurveyQuery } from "./survey.js";

// Room bounds only select which ceilings to inspect. A box is never a
// mounting face. Emit all inner loops in host feet. Retain the bounds of
// unmeasurable faces as local blockers, never as evidence of support.
export function ceilingBody(q:DesignSurveyQuery) {
  const keys=q.room_ids!.map(k=>k+"L").join(",");
  return String.raw`
  const double MaxHeight=${q.height_in??144}d/12;
  static string ShapeOf(Face f,Transform map,double floor){
    var flat=f as PlanarFace;
    if(flat==null||map.OfVector(flat.FaceNormal).Z>-.999999999)return null;
    double z=map.OfPoint(flat.Origin).Z;
    if(z<=floor||z>floor+MaxHeight)return null;
    var rings=new List<string>();
    int n=0;
    foreach(var loop in flat.GetEdgesAsCurveLoops()){
      var vertices=new List<string>();
      XYZ first=null,prev=null;
      foreach(Curve c in loop){
        if(!(c is Line)||!c.IsBound||++n>768)return null;
        XYZ a=map.OfPoint(c.GetEndPoint(0)),b=map.OfPoint(c.GetEndPoint(1));
        if(Math.Abs(a.Z-z)>.00001||Math.Abs(b.Z-z)>.00001||
            prev!=null&&prev.DistanceTo(a)>.00001||a.DistanceTo(b)<.00001)return null;
        if(first==null)first=a;
        vertices.Add(XY(a));
        prev=b;
      }
      if(first==null||vertices.Count<3||prev.DistanceTo(first)>.00001||rings.Count>=32)return null;
      rings.Add(List(vertices));
    }
    return rings.Count==0?null:"{\"zFt\":"+N(z)+",\"ringsFt\":"+List(rings)+"}";
  }
  static string Extent(BoundingBoxXYZ b,Transform map){
    if(b==null)return "null";
    var points=new List<XYZ>();
    foreach(double x in new double[]{b.Min.X,b.Max.X})foreach(double y in new double[]{b.Min.Y,b.Max.Y})
      points.Add(map.OfPoint(b.Transform.OfPoint(new XYZ(x,y,b.Min.Z))));
    return "["+N(points.Min(p=>p.X))+","+N(points.Min(p=>p.Y))+","+N(points.Max(p=>p.X))+","+N(points.Max(p=>p.Y))+"]";
  }
  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null||Math.Abs(map.BasisZ.Z-1)>.0000001)return "Check source and horizontal plane.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Check level and phase in ceiling source.";
    var filters=new List<ElementFilter>();
    double z=level.ProjectElevation,floor=map.OfPoint(new XYZ(0,0,z)).Z;
    var roomIds=new long[]{${keys}};
    foreach(long id in roomIds){
      var r=d.GetElement(Id(id)) as Room;
      if(!InScope(r)||r.Area<=0)return "Check selected room identities, level and phase.";
      var b=r.get_BoundingBox(null);
      if(b==null)return "Missing room bounds.";
      // Include ceilings above the room's calculation height. This is a
      // search window, not an assumption about finished ceiling height.
      filters.Add(new BoundingBoxIntersectsFilter(new Outline(
        new XYZ(b.Min.X-.5,b.Min.Y-.5,z+.0001),new XYZ(b.Max.X+.5,b.Max.Y+.5,z+MaxHeight))));
    }
    var selected=new FilteredElementCollector(d).OfClass(typeof(Ceiling)).WherePasses(new LogicalOrFilter(filters))
      .WhereElementIsNotElementType().OfType<Ceiling>().OrderBy(c=>Key(c.Id)).ToList();
    if(selected.Count>128)return "Reduce the search area for ceiling support.";
    int excluded=0;
    var rows=new List<string>();
    foreach(var c in selected){
      if(!Current(c,phase)){excluded++;continue;}
      var pieces=new List<string>();
      bool partial=false;
      foreach(var rr in HostObjectUtils.GetBottomFaces(c)){
        var shape=ShapeOf(c.GetGeometryObjectFromReference(rr) as Face,map,floor);
        if(shape==null)partial=true;
        else pieces.Add(shape);
        if(pieces.Count>64)return "Complex ceiling. Inspect in section.";
      }
      rows.Add("{\"id\":"+Key(c.Id)+",\"level\":"+Key(c.LevelId)+",\"boundsFt\":"+Extent(c.get_BoundingBox(null),map)+
        ",\"partial\":"+(partial||pieces.Count==0?"true":"false")+",\"faces\":"+List(pieces)+"}");
    }
    return Bound("{\"schema\":\"operator.ceiling-survey.v1\",\"source\":"+Source+",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+
      ",\"floorFt\":"+N(floor)+",\"maxHeightFt\":"+N(MaxHeight)+",\"roomIds\":["+string.Join(",",roomIds)+
      "],\"excluded\":"+excluded+",\"ceilings\":"+List(rows)+"}");
  }
}`;
}
