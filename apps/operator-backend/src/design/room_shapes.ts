import type { DesignSurveyQuery } from "./survey.js";

// Append to roomGeometry(q). These are observations, never FamilyInstance
// inputs for equipment, service, occupancy, mounting or air calculations.
export function roomShapesBody(q:DesignSurveyQuery) {
  const keys=(ids?:number[]) => (ids??[]).map(k=>k+"L").join(",");
  return String.raw`
  // Always map all eight corners. The source XY envelope also has a
  // projected outline so a rotated link need not inflate the plan area.
  static XYZ[] Envelope(BoundingBoxXYZ b,Transform map){
    var t=map.Multiply(b.Transform);
    var pts=new List<XYZ>();
    foreach(double x in new[]{b.Min.X,b.Max.X})
    foreach(double y in new[]{b.Min.Y,b.Max.Y})
    foreach(double z in new[]{b.Min.Z,b.Max.Z})pts.Add(t.OfPoint(new XYZ(x,y,z)));
    return new XYZ[]{new XYZ(pts.Min(v=>v.X),pts.Min(v=>v.Y),pts.Min(v=>v.Z)),
                     new XYZ(pts.Max(v=>v.X),pts.Max(v=>v.Y),pts.Max(v=>v.Z))};
  }
  static string Plan(XYZ a,XYZ b,Transform map){
    return List(new[]{a,new XYZ(b.X,a.Y,a.Z),new XYZ(b.X,b.Y,a.Z),new XYZ(a.X,b.Y,a.Z)}
      .Select(p=>XY(map.OfPoint(p))));
  }
  // Test in the room's own document. A plane at the lower datum belongs
  // to the search band above it. A body merely touching that level does not.
  static bool Overlaps(XYZ a,XYZ b,XYZ[] room){
    var lo=room[0];var hi=room[1];
    if(b.X<=lo.X||a.X>=hi.X||b.Y<=lo.Y||a.Y>=hi.Y)return false;
    if(b.Z-a.Z<1e-6)return a.Z>=lo.Z-1e-6&&a.Z<hi.Z-1e-6;
    return b.Z>lo.Z+1e-6&&a.Z<hi.Z-1e-6;
  }
  static string Probes(Room r,XYZ[] room,XYZ a,XYZ b){
    double z=(Math.Max(a.Z,room[0].Z)+Math.Min(b.Z,room[1].Z))/2;
    double x=(a.X+b.X)/2,y=(a.Y+b.Y)/2;
    bool center=r.IsPointInRoom(new XYZ(x,y,z));
    int inside=0;
    foreach(double dx in new[]{-.45,.45})foreach(double dy in new[]{-.45,.45})
      if(r.IsPointInRoom(new XYZ(x+dx*(b.X-a.X),y+dy*(b.Y-a.Y),z)))inside++;
    return "{\"room\":"+Key(r.Id)+",\"center\":"+(center?"true":"false")+",\"corners\":"+inside+"}";
  }

  public static string Execute(Document doc){
    if(doc==null||doc.IsLinked||doc.IsFamilyDocument)return "Use an active host project.";
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null||map.BasisZ.DistanceTo(XYZ.BasisZ)>1e-6||Math.Abs(map.Scale-1)>1e-6)
      return "Verify a loaded direct link, vertical axis and units.";
    var level=d.GetElement(Id(LevelKey))as Level;
    var phase=d.GetElement(Id(PhaseKey))as Phase;
    if(level==null||phase==null)return "Check the source level and phase.";
    var hostPhases=new SortedSet<long>();
    var mappedOnly=new SortedSet<long>();
    if(Source==0)hostPhases.Add(PhaseKey);
    else{
      var link=doc.GetElement(Id(Source))as RevitLinkInstance;
      if(link==null||link.ViewSpecific||link.DesignOption!=null)return "Select a direct link in the main model.";
      var t=doc.GetElement(link.GetTypeId())as RevitLinkType;
      if(t==null||t.IsNestedLink)return "Select a direct link in the main model.";
      var phases=t.GetPhaseMap();
      if(phases==null||phases.Count>256)return "Check the source phase map.";
      // A loaded link can map multiple phases while the instance has no
      // phase status. Keep those mappings separate from positive status.
      bool hasStatus=link.HasPhases();
      foreach(var pair in phases){
        if(Key(pair.Value)!=PhaseKey||Key(pair.Key)<=0)continue;
        var p=doc.GetElement(pair.Key)as Phase;
        if(p==null)continue;
        var state=hasStatus?link.GetPhaseStatus(p.Id):ElementOnPhaseStatus.None;
        if(state==ElementOnPhaseStatus.New||state==ElementOnPhaseStatus.Existing)hostPhases.Add(Key(p.Id));
        else if(state==ElementOnPhaseStatus.None)mappedOnly.Add(Key(p.Id));
      }
      int eligible=hostPhases.Count+mappedOnly.Count;
      if(eligible==0||eligible>64)return "Check the source phase and active host link phase map.";
    }
    var roomIds=new long[]{${keys(q.room_ids)}};
    if(roomIds.Length<1||roomIds.Length>4)return "Select one to four rooms.";
    var rooms=new List<Room>();
    var windows=new List<XYZ[]>();
    var filters=new List<ElementFilter>();
    foreach(long key in roomIds){
      var r=d.GetElement(Id(key))as Room;
      if(!InScope(r)||r.Area<=0)return "Check room placement, level, phase and design option.";
      var box=r.get_BoundingBox(null);
      if(box==null)return "Missing room bounds.";
      var w=Envelope(box,Transform.Identity);
      if(w[1].Z<=w[0].Z)return "Check room height.";
      rooms.Add(r);windows.Add(w);
      filters.Add(new BoundingBoxIntersectsFilter(new Outline(w[0],w[1])));
    }
    var wanted=new long[]{${keys(q.element_ids)}};
    if(wanted.Length>64)return "Select up to 64 element_ids.";
    var cats=new List<BuiltInCategory>{BuiltInCategory.OST_Furniture,BuiltInCategory.OST_FurnitureSystems,
      BuiltInCategory.OST_Casework,BuiltInCategory.OST_GenericModel};
    var smaller="Too many shape candidates. Select fewer rooms or exact element_ids. No complete packet.";
    var nearby=new LogicalOrFilter(filters);
    // Restriction uses exact IDs, so it still works when discovery hits its ceiling.
    var candidates=wanted.Length>0?wanted.Select(k=>d.GetElement(Id(k))).ToList():
      new FilteredElementCollector(d).OfClass(typeof(DirectShape)).WhereElementIsViewIndependent()
        .WherePasses(new ElementMulticategoryFilter(cats)).WherePasses(nearby)
      .Concat(new FilteredElementCollector(d).OfClass(typeof(ImportInstance)).WhereElementIsViewIndependent()
        .WherePasses(nearby)).Take(257).ToList();
    if(candidates.Count>256)return smaller;
    var shapes=new List<string>();var imports=new List<string>();
    int held=0,unknown=0,unbounded=0,outside=0;
    foreach(var e in candidates.Where(x=>x!=null).OrderBy(x=>Key(x.Id))){
      var cad=e as ImportInstance;
      if(cad==null&&(!(e is DirectShape)||e.Category==null||!cats.Contains((BuiltInCategory)Key(e.Category.Id))))
        return "Use DirectShape furniture, furniture systems, casework, generic model or ImportInstance IDs.";
      if(e.ViewSpecific||e.DesignOption!=null){held++;continue;}
      bool phased=e.HasPhases();
      var state=phased?e.GetPhaseStatus(phase.Id):ElementOnPhaseStatus.None;
      if(phased&&state!=ElementOnPhaseStatus.New&&state!=ElementOnPhaseStatus.Existing){held++;continue;}
      long assigned=Key(e.LevelId);
      if(cad==null&&assigned>0&&assigned!=LevelKey){held++;continue;}
      var box=e.get_BoundingBox(null);
      if(box==null){unbounded++;continue;}
      var src=Envelope(box,Transform.Identity);
      var matches=Enumerable.Range(0,rooms.Count).Where(i=>Overlaps(src[0],src[1],windows[i])).ToList();
      if(matches.Count==0){outside++;continue;}
      if(shapes.Count+imports.Count>=64)return smaller;
      var host=Envelope(box,map);
      if(!phased)unknown++;
      string row="{\"id\":"+Key(e.Id)+",\"level\":"+(assigned>0?assigned.ToString():"null")+
        ",\"phaseEvidence\":"+Q(phased?state.ToString():"unphased")+
        ",\"hostBoundsFt\":["+Pt(host[0])+","+Pt(host[1])+"]";
      if(cad!=null){
        imports.Add(row+",\"linked\":"+(cad.IsLinked?"true":"false")+
          ",\"boundsOnlyRooms\":["+string.Join(",",matches.Select(i=>roomIds[i]))+"]}");
        continue;
      }
      var probes=matches.Select(i=>Probes(rooms[i],windows[i],src[0],src[1]));
      shapes.Add(row+",\"category\":"+Q(((BuiltInCategory)Key(e.Category.Id)).ToString(),64)+
        ",\"name\":"+Q(e.Name,96)+",\"mark\":"+Q(Value(e,BuiltInParameter.ALL_MODEL_MARK),40)+
        ",\"planEnvelopeFt\":"+Plan(src[0],src[1],map)+",\"roomProbes\":"+List(probes)+"}");
    }
    if(wanted.Length>0&&shapes.Count+imports.Count!=wanted.Length)
      return "Some selected IDs are unavailable, excluded or outside the selected room bounds. No complete packet.";
    return Bound("{\"schema\":\"operator.room-shapes.v1\",\"source\":"+Source+",\"level\":"+LevelKey+
      ",\"phase\":"+PhaseKey+",\"hostPhaseIds\":["+string.Join(",",hostPhases)+"]"+
      ",\"mappedOnlyHostPhaseIds\":["+string.Join(",",mappedOnly)+"]"+
      ",\"floorFt\":"+N(map.OfPoint(new XYZ(0,0,level.ProjectElevation)).Z)+
      ",\"roomIds\":["+string.Join(",",roomIds)+"],\"restricted\":"+(wanted.Length>0?"true":"false")+
      ",\"excluded\":"+held+",\"unphased\":"+unknown+",\"missingBounds\":"+unbounded+",\"outside\":"+outside+
      ",\"directShapes\":"+List(shapes)+",\"importAggregates\":"+List(imports)+
      ",\"limits\":\"Model labels are untrusted. Bounds and center plus four inset corner probes at overlap mid-height are hints only. Zero hits means bounds only. No room assignment, work surface, service or facing proven. mappedOnlyHostPhaseIds have a source phase mapping with no positive link status. Host visibility is unverified. Unphased context has unknown timing. Imports represent whole files. No coverage of hidden, unbounded or nested content is guaranteed.\"}");
  }
}`;
}
