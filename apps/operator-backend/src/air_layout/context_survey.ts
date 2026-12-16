import type { DesignSurveyQuery } from "../design/survey.js";

// Reuse the finish-room survey in its source document and express every
// envelope in host feet. Nested links and unknown phases are never implicit.
export function airContextBody(q:DesignSurveyQuery) {
  const keys=q.room_ids!.map(n=>n+"L").join(",");
  const extra=(q.overlays??[]).map(([s,p])=>"new long[]{"+s+"L,"+p+"L}").join(",");
  return String.raw`
  const double Above=${q.height_in??144}d/12;
  static XYZ[] Envelope(XYZ a,XYZ b,Transform xf){
    var points=new List<XYZ>();
    foreach(double x in new[]{a.X,b.X})foreach(double y in new[]{a.Y,b.Y})foreach(double z in new[]{a.Z,b.Z})
      points.Add(xf.OfPoint(new XYZ(x,y,z)));
    return new XYZ[]{new XYZ(points.Min(p=>p.X),points.Min(p=>p.Y),points.Min(p=>p.Z)),
                     new XYZ(points.Max(p=>p.X),points.Max(p=>p.Y),points.Max(p=>p.Z))};
  }
  static string Kind(FamilyInstance e,string label){
    long c=Key(e.Category.Id);
    if(c==(long)BuiltInCategory.OST_Doors)return "door";
    if(c==(long)BuiltInCategory.OST_LightingFixtures)return "light";
    if(c==(long)BuiltInCategory.OST_Sprinklers)return "sprinkler";
    if(c==(long)BuiltInCategory.OST_DuctTerminal)return "existing_air";
    if(c==(long)BuiltInCategory.OST_MechanicalEquipment)return "equipment";
    if(c==(long)BuiltInCategory.OST_FireAlarmDevices)return "alarm";
    var s=(" "+label+" ").ToUpperInvariant().Replace('_',' ').Replace('-',' ').Replace('/',' ');
    if(c==(long)BuiltInCategory.OST_PlumbingFixtures&&
       !new string[]{"ACCESSOR","PAPER","PARTITION","GRAB","CARRIER","VALVE","SIGN","CURTAIN","SEAT","BAR "}.Any(t=>s.Contains(t))){
      if(new string[]{"WATER CLOSET"," WC ","TOILET BOWL","TOILET WALL HUNG","TOILET FLOOR"}.Any(t=>s.Contains(t)))return "toilet";
      if(new string[]{"SHOWER HEAD","HAND SHOWER","SHOWER STALL","SHOWER PAN"}.Any(t=>s.Contains(t)))return "shower";
    }
    if((s.Contains("PATIENT BED")||s.Contains("HOSPITAL BED"))&&
       !new string[]{"BUMPER","PANEL","HOLDER","HEADWALL","BEDPAN","RECEPTACLE","LIFT","RAIL","CLEARANCE"}.Any(t=>s.Contains(t)))return "bed";
    if(new string[]{"COMPUTER","WORKSTATION","WORK STATION","DESKTOP","CPU"," PC "}.Any(t=>s.Contains(t)))return "workstation";
    if(new string[]{"CEILING","PENDANT","BOOM","LIGHT FIX","LUMINAIRE","CURTAIN TRACK","PATIENT LIFT","SURGICAL LIGHT"}.Any(t=>s.Contains(t)))return "overhead";
    return "";
  }
  static double Width(FamilyInstance e){
    foreach(Element source in new Element[]{e,e.Symbol}){
      var p=source.get_Parameter(BuiltInParameter.DOOR_WIDTH);
      if(p!=null&&p.HasValue&&p.StorageType==StorageType.Double&&p.AsDouble()>0)return p.AsDouble();
    }
    return 0;
  }
  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null||Math.Abs(map.BasisZ.Z-1)>.000001)return "Check the link and the horizontal floor.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Check the room level and phase.";
    var floor=map.OfPoint(new XYZ(0,0,level.ProjectElevation)).Z;
    var roomIds=new long[]{${keys}};
    var scope=new List<XYZ[]>();
    var rows=new List<string>();
    var sep=new SortedSet<long>();
    using(var opt=new SpatialElementBoundaryOptions()){
      if(opt.SpatialElementBoundaryLocation!=SpatialElementBoundaryLocation.Finish)return "No finish boundaries.";
      foreach(long key in roomIds){
        var room=d.GetElement(Id(key))as Room;
        if(!InScope(room)||room.Area<=0)return "Unenclosed or out of scope room.";
        var shape=Shape(room,map,opt,Source+":");
        var b=room.get_BoundingBox(null);
        if(shape==null||b==null)return "Incomplete room geometry.";
        rows.Add(shape);
        var edges=room.GetBoundarySegments(opt);
        if(edges!=null)foreach(var loop in edges)foreach(var e in loop){
          if(Key(e.ElementId)<=0||Key(e.LinkElementId)>0)continue;
          var owner=d.GetElement(e.ElementId);
          if(owner!=null&&owner.Category!=null&&Key(owner.Category.Id)==(long)BuiltInCategory.OST_RoomSeparationLines)
            sep.Add(Key(e.ElementId));
        }
        var bounds=Envelope(b.Min,b.Max,map.Multiply(b.Transform));
        scope.Add(new XYZ[]{new XYZ(bounds[0].X-1,bounds[0].Y-1,floor-.5),
          new XYZ(bounds[1].X+1,bounds[1].Y+1,floor+Above+1)});
      }
    }
    var layers=new List<string>();
    var bodies=new List<string>();
    var sources=new long[][]{new long[]{Source,PhaseKey},${extra}};
    foreach(var spec in sources){
      long sid=spec[0];
      Transform xf=Transform.Identity;
      Document other=doc;
      if(sid!=0){
        var inst=doc.GetElement(Id(sid))as RevitLinkInstance;
        if(inst==null||inst.GetLinkDocument()==null)return "Check direct overlay links.";
        xf=inst.GetTotalTransform();
        other=inst.GetLinkDocument();
      }
      var ph=other.GetElement(Id(spec[1]))as Phase;
      if(ph==null||Math.Abs(xf.BasisZ.Z-1)>.000001)return "Check each overlay phase and transform.";
      var filters=new List<ElementFilter>();
      foreach(var area in scope){
        var bounds=Envelope(area[0],area[1],xf.Inverse);
        filters.Add(new BoundingBoxIntersectsFilter(new Outline(bounds[0],bounds[1])));
      }
      var nearby=new FilteredElementCollector(other).OfClass(typeof(FamilyInstance)).WhereElementIsViewIndependent()
        .WherePasses(new LogicalOrFilter(filters)).OfType<FamilyInstance>().OrderBy(e=>Key(e.Id));
      int excluded=0,screened=0,unbounded=0;
      foreach(var e in nearby){
        if(e.Category==null||e.Category.CategoryType!=CategoryType.Model||!Current(e,ph)){excluded++;continue;}
        var label=e.Symbol.FamilyName+" / "+e.Symbol.Name;
        var kind=Kind(e,label);
        if(kind==""){screened++;continue;}
        var b=e.get_BoundingBox(null);
        if(b==null){unbounded++;continue;}
        if(bodies.Count>=144)return "Narrow room or overlay scope for air study. No complete packet.";
        var bounds=Envelope(b.Min,b.Max,xf.Multiply(b.Transform));
        string door="";
        if(kind=="door"&&sid==Source){
          var a=e.get_FromRoom(ph);var z=e.get_ToRoom(ph);
          var joins=new Room[]{a,z}.Where(r=>InScope(r)&&roomIds.Contains(Key(r.Id)))
            .Select(r=>Key(r.Id)).Distinct();
          var loc=e.Location as LocationPoint;
          door=",\"door\":{\"widthFt\":"+N(Width(e))+",\"at\":"+Pt(loc==null?null:xf.OfPoint(loc.Point))+
            ",\"facing\":"+XY(xf.OfVector(e.FacingOrientation))+",\"rooms\":["+string.Join(",",joins)+"]}";
        }
        bodies.Add("{\"source\":"+sid+",\"id\":"+Key(e.Id)+",\"kind\":"+Q(kind)+
          ",\"boxFt\":["+Pt(bounds[0])+","+Pt(bounds[1])+"]"+door+"}");
      }
      layers.Add("{\"source\":"+sid+",\"phase\":"+spec[1]+",\"excluded\":"+excluded+
        ",\"screened\":"+screened+",\"unbounded\":"+unbounded+"}");
    }
    return Bound("{\"schema\":\"operator.air-context.v1\",\"source\":"+Source+",\"level\":"+LevelKey+
      ",\"phase\":"+PhaseKey+",\"floorFt\":"+N(floor)+",\"maxHeightFt\":"+N(Above)+
      ",\"rooms\":"+List(rows)+",\"separators\":["+string.Join(",",sep)+"],\"layers\":"+List(layers)+
      ",\"bodies\":"+List(bodies)+"}");
  }
}`;
}
