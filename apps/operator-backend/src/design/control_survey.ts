import type {DesignSurveyQuery} from "./survey.js";

// Measured room-side candidates, doors and bounded obstacles in one phase.
// Each wall section uses the actual finish face at the study height. Adjacent
// geometry and all heights are checked in the source frame before projection.
export function controlBody(q:DesignSurveyQuery){
  return String.raw`
  const double Height=${q.control_height_in??48}d/12;
  static bool ControlFaces(Wall w,Transform xf,double z,List<string> rows) {
    if(w.WallType.Kind!=WallKind.Basic||w.WallType.Function!=WallFunction.Interior||
       w.CrossSection!=WallCrossSection.Vertical)return false;
    var typ=(w.WallType.Name??"").ToUpperInvariant();
    if(typ.Contains("GLAZ")||typ.Contains("GLASS")||typ.Contains("CURTAIN"))return false;
    foreach(var side in new[]{ShellLayerType.Interior,ShellLayerType.Exterior}){
      foreach(var rf in HostObjectUtils.GetSideFaces(w,side)){
        var f=w.GetGeometryObjectFromReference(rf) as PlanarFace;
        if(f==null||Math.Abs(f.FaceNormal.Z)>.000001)continue;
        var cut=new List<XYZ>();
        foreach(var loop in f.GetEdgesAsCurveLoops()){
          foreach(var line in loop){
            var ps=line.Tessellate();
            if(ps.Count>256)return false;
            for(int i=1;i<ps.Count;i++){
              var a=ps[i-1];var b=ps[i];
              if((a.Z>z)==(b.Z>z))continue;
              cut.Add(a+(b-a)*((z-a.Z)/(b.Z-a.Z)));
            }
          }
        }
        if(cut.Count==0||cut.Count%2!=0||cut.Count>384)continue;
        var n=f.FaceNormal;
        var along=XYZ.BasisZ.CrossProduct(n);
        var p=cut.OrderBy(v=>v.DotProduct(along)).ToList();
        var dir=xf.OfVector(n);
        for(int i=0;i<p.Count;i+=2){
          if(p[i].DistanceTo(p[i+1])<.5)continue;
          var a=xf.OfPoint(p[i]);
          var b=xf.OfPoint(p[i+1]);
          rows.Add("["+Key(w.Id)+","+N(a.X)+","+N(a.Y)+","+N(b.X)+","+N(b.Y)+","+N(dir.X)+","+N(dir.Y)+"]");
          if(rows.Count>512)return false;
        }
      }
    }
    return true;
  }
  static string Role(FamilyInstance e){
    long k=Key(e.Category.Id);
    if(k==(long)BuiltInCategory.OST_Doors)return "door";
    if(k==(long)BuiltInCategory.OST_Windows)return "window";
    string s=(e.Symbol.FamilyName+" "+e.Symbol.Name).ToUpperInvariant();
    // Appliance recesses and enclosures are obstructions, not confirmed appliances.
    if(k==(long)BuiltInCategory.OST_Casework&&(s.Contains("CABINET")||s.Contains("OPEN FOR")||s.Contains("ENCLOSURE")))return "casework";
    foreach(var term in new[]{"REFRIG","FREEZER","FRIDGE","MICROWAVE","MICRO WAVE","WARMER","ELECTRIC RANGE","COFFEE","ICE MAKER","ICEMAKER",
      "OVEN","DISHWASH","MONITOR","TELEVIS","COMPUTER","PRINTER","STERIL","HEATER","RADIATOR","CONVECTOR"})
      if(s.Contains(term))return "heat";
    if(k==(long)BuiltInCategory.OST_Casework)return "casework";
    if(k==(long)BuiltInCategory.OST_PlumbingFixtures)return "fixture";
    if(k==(long)BuiltInCategory.OST_Furniture||k==(long)BuiltInCategory.OST_FurnitureSystems)return "furniture";
    if(k==(long)BuiltInCategory.OST_GenericModel||k==(long)BuiltInCategory.OST_SpecialityEquipment||
      k==(long)BuiltInCategory.OST_MechanicalEquipment||k==(long)BuiltInCategory.OST_ElectricalEquipment)return "equipment";
    return "";
  }
  static string RoomRef(Room r){
    return InScope(r)?"["+Key(r.Id)+","+Q(r.Number,32)+","+Q(Value(r,BuiltInParameter.ROOM_NAME),60)+"]":"null";
  }
  static string Obstacle(FamilyInstance e,string role,BoundingBoxXYZ b,Transform xf,Phase phase,double floor){
    var n=b.Min;
    var m=b.Max;
    var t=b.Transform;
    var ps=new[]{n,new XYZ(n.X,m.Y,n.Z),m,new XYZ(m.X,n.Y,n.Z)}.Select(p=>xf.OfPoint(t.OfPoint(p))).ToList();
    var loc=e.Location as LocationPoint;
    var center=(m+n)*.5;
    string at=role=="door"?XY(xf.OfPoint(loc==null?center:loc.Point)):"null";
    string door=role=="door"?","+RoomRef(e.get_FromRoom(phase))+","+RoomRef(e.get_ToRoom(phase)):",null,null";
    return "["+Key(e.Id)+","+Q(role)+","+Q(e.Symbol.FamilyName+" / "+e.Symbol.Name,role=="door"||role=="heat"?96:32)+","+
      N(ps.Min(p=>p.X))+","+N(ps.Min(p=>p.Y))+","+N(ps.Max(p=>p.X))+","+N(ps.Max(p=>p.Y))+","+
      N(n.Z-floor)+","+N(m.Z-floor)+","+at+door+"]";
  }
  public static string Execute(Document doc){
    Transform xf;
    var d=Resolve(doc,out xf);
    if(d==null||xf.BasisZ.DistanceTo(XYZ.BasisZ)>.000001||Math.Abs(xf.Scale-1)>.000001)return "Verify room link.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Check level and phase.";
    double floor=level.ProjectElevation;
    var rooms=new List<string>();var faces=new List<string>();var obstacles=new List<string>();
    var filters=new List<ElementFilter>();
    using(var opt=new SpatialElementBoundaryOptions()){
      if(opt.SpatialElementBoundaryLocation!=SpatialElementBoundaryLocation.Finish)return "Verify room finish boundaries.";
      foreach(long k in new long[]{${(q.room_ids??[]).map(id=>id+"L").join(",")}}){
        var r=d.GetElement(Id(k)) as Room;
        if(!InScope(r)||r.Area<=0)return "Missing active room.";
        var shape=Shape(r,xf,opt,Source+":");
        var b=r.get_BoundingBox(null);
        if(shape==null||b==null)return "Verify room footprint and links.";
        rooms.Add("{\"number\":"+Q(r.Number,80)+",\"room\":"+shape+"}");
        filters.Add(new BoundingBoxIntersectsFilter(new Outline(b.Min-new XYZ(1,1,.25),b.Max+new XYZ(1,1,.25))));
      }
    }
    int skipped=0;
    var filter=new LogicalOrFilter(filters);
    var smaller="Too much control context. Split into individual rooms or measure a focused section.";
    foreach(Wall w in new FilteredElementCollector(d).OfClass(typeof(Wall)).WherePasses(filter)){
      if(!Current(w,phase))continue;
      if(!ControlFaces(w,xf,floor+Height,faces))skipped++;
      if(faces.Count>512)return smaller;
    }
    foreach(FamilyInstance e in new FilteredElementCollector(d).OfClass(typeof(FamilyInstance)).WherePasses(filter)){
      if(e.Category==null||e.Category.CategoryType!=CategoryType.Model||!Current(e,phase))continue;
      var role=Role(e);
      if(role=="")continue;
      var b=e.get_BoundingBox(null);
      if(b==null){skipped++;continue;}
      if(b.Max.Z<floor+.1||b.Min.Z>floor+Math.Max(6,Height+1))continue;
      obstacles.Add(Obstacle(e,role,b,xf,phase,floor));
      if(obstacles.Count>192)return smaller;
    }
    var output="{\"schema\":\"operator.control-survey.v1\",\"source\":"+Source+",\"level\":"+LevelKey+
      ",\"phase\":"+PhaseKey+",\"floorFt\":"+N(floor+xf.Origin.Z)+",\"heightFt\":"+N(Height)+
      ",\"skipped\":"+skipped+",\"rooms\":"+List(rooms)+",\"faces\":"+List(faces)+",\"obstacles\":"+List(obstacles)+"}";
    return output.Length>30000?smaller:output;
  }
}`;
}
