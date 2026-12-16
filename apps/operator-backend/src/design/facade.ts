import type { DesignSurveyQuery } from "./survey.js";

// Compact transport for measured wall runs. Transform each endpoint with the
// actual link instance (including a nested link exposed in the host).
export function facadeBody(q:DesignSurveyQuery){
  return String.raw`
  const long Shell=${q.shell_source??-1}L, RequestedShellPhase=${q.shell_phase??-1}L;
  const int Pages=${q.pages}, Page=${q.page}, Parts=${q.envelope_parts??1};
  static bool Upright(Transform t){
    return t.BasisZ.DistanceTo(XYZ.BasisZ)<.000001&&Math.Abs(t.Scale-1)<.000001;
  }
  static HashSet<long> Mapped(Document host,long source,long phase){
    var ids=new HashSet<long>();
    if(source==0){ids.Add(phase);return ids;}
    var inst=host.GetElement(Id(source)) as RevitLinkInstance;
    if(inst==null||inst.DesignOption!=null||inst.GetLinkDocument()==null)return ids;
    var link=host.GetElement(inst.GetTypeId()) as RevitLinkType;
    if(link==null)return ids;
    foreach(var pair in link.GetPhaseMap())
      if(Key(pair.Value)==phase)ids.Add(Key(pair.Key));
    return ids;
  }
  // A room phase may represent several host phases. An implicit shell phase
  // requires a complete and unambiguous host-to-shell mapping for all of them.
  static HashSet<long> ShellPhases(Document host,RevitLinkInstance inst,HashSet<long> active,out bool complete){
    complete=false;
    if(Shell==0){complete=true;return new HashSet<long>(active);}
    var ids=new HashSet<long>();
    if(inst==null||inst.DesignOption!=null||inst.GetLinkDocument()==null)return ids;
    var type=host.GetElement(inst.GetTypeId()) as RevitLinkType;
    if(type==null)return ids;
    var matched=new HashSet<long>();
    foreach(var pair in type.GetPhaseMap()){
      long h=Key(pair.Key),p=Key(pair.Value);
      if(active.Contains(h)&&p>0){matched.Add(h);ids.Add(p);}
    }
    complete=matched.SetEquals(active);
    return ids;
  }
  // One bounded section at +4 ft and lower wall/sill witnesses. Straight
  // source-axis extents are measured from the wall box. Never project an
  // oblique or curved curtain's enclosing box as a flat facade.
  static void AddRun(Transform t,int slot,long id,int segment,int kind,XYZ a,XYZ b,
    double width,double bottom,double top,long parent,
    List<Tuple<XYZ,XYZ,string>> all){
    var p=t.OfPoint(a);
    var r=t.OfPoint(b);
    double half=width/2;
    var lo=new XYZ(Math.Min(p.X,r.X)-half,Math.Min(p.Y,r.Y)-half,0);
    var hi=new XYZ(Math.Max(p.X,r.X)+half,Math.Max(p.Y,r.Y)+half,0);
    var row="["+slot+","+id+","+segment+","+kind+","+N(p.X)+","+N(p.Y)+","+N(r.X)+","+N(r.Y)+","+
      N(width)+","+N(bottom)+","+N(top)+","+parent+"]";
    all.Add(Tuple.Create(lo,hi,row));
  }
  static bool CloseTo(XYZ a,XYZ b,XYZ c,XYZ d){
    return a.X<=d.X+2 && a.Y<=d.Y+2 && c.X<=b.X+2 && c.Y<=b.Y+2;
  }
  static bool Scan(Document d,Phase phase,Transform xf,int slot,double floor,
      List<Tuple<XYZ,XYZ,string>> walls,List<Tuple<XYZ,XYZ,string>> exterior,
      List<Tuple<XYZ,XYZ,string>> panels,ref int gaps){
    var selection=new FilteredElementCollector(d).OfClass(typeof(Wall)).WhereElementIsNotElementType();
    if(selection.GetElementCount()>45000)return false;
    double z=xf.Origin.Z,cut=floor+4;
    foreach(Wall wall in selection){
      if(!Current(wall,phase))continue;
      var box=wall.get_BoundingBox(null);
      if(box==null){gaps++;continue;}
      var lo=box.Min;
      var hi=box.Max;
      double low=lo.Z+z,high=hi.Z+z;
      if(low>cut||high<floor)continue;
      var wc=wall.Location as LocationCurve;
      if(wc==null||wall.CrossSection!=WallCrossSection.Vertical){gaps++;continue;}
      var typ=wall.WallType;
      var outside=typ.Function==WallFunction.Exterior;
      var curtain=typ.Kind==WallKind.Curtain;
      var kind=outside?(curtain?2:1):0;
      var c=wc.Curve;
      var line=c as Line;
      var points=c.Tessellate();
      bool axis=line!=null&&(Math.Abs(line.Direction.X)<.000001||Math.Abs(line.Direction.Y)<.000001);
      if((curtain&&!axis)||(outside&&line==null)||points.Count<2||points.Count>128){
        gaps++;continue;
      }
      bool alongX=axis&&Math.Abs(line.Direction.Y)<.000001;
      double width=curtain?(alongX?hi.Y-lo.Y:hi.X-lo.X):wall.Width;
      if(width<.0001||width>10||high-low<.0001){gaps++;continue;}
      long id=Key(wall.Id);
      for(int j=1;j<points.Count;j++){
        var a=points[j-1];
        var b=points[j];
        if(axis){
          a=alongX?new XYZ(lo.X,a.Y,0):new XYZ(a.X,lo.Y,0);
          b=alongX?new XYZ(hi.X,b.Y,0):new XYZ(b.X,hi.Y,0);
        }
        if(a.DistanceTo(b)<.001){gaps++;continue;}
        AddRun(xf,slot,id,j-1,kind,a,b,width,low,high,0,outside?exterior:walls);
      }
      if(walls.Count+exterior.Count>16000||exterior.Count>1024)return false;
      if(!outside||!curtain||high<cut)continue;
      var grid=wall.CurtainGrid;
      if(grid==null){gaps++;continue;}
      foreach(var pid in grid.GetPanelIds()){
        var e=d.GetElement(pid);
        if(e==null||e.Category==null||Key(e.Category.Id)!=(long)BuiltInCategory.OST_CurtainWallPanels)continue;
        if(!Current(e,phase))continue;
        var bounds=e.get_BoundingBox(null);
        if(bounds==null){gaps++;continue;}
        var p=bounds.Min;
        var r=bounds.Max;
        if(p.Z+z>cut||r.Z+z<cut)continue;
        var middle=(p+r)*.5;
        var x=alongX?new XYZ(p.X,middle.Y,0):new XYZ(middle.X,p.Y,0);
        var y=alongX?new XYZ(r.X,middle.Y,0):new XYZ(middle.X,r.Y,0);
        double depth=alongX?r.Y-p.Y:r.X-p.X;
        if(depth<=.0001||depth>10||x.DistanceTo(y)<.001||r.Z-p.Z<.0001){gaps++;continue;}
        AddRun(xf,slot,Key(pid),0,3,x,y,depth,p.Z+z,r.Z+z,id,panels);
        if(panels.Count>4096)return false;
      }
    }
    return true;
  }
  static Tuple<XYZ,XYZ> Projection(Room r,Transform xf){
    var b=r.get_BoundingBox(null);
    if(b==null)return null;
    var p=b.Min;
    var q=b.Max;
    var v=new[]{p,new XYZ(p.X,q.Y,p.Z),q,new XYZ(q.X,p.Y,p.Z)}.Select(a=>xf.OfPoint(b.Transform.OfPoint(a))).ToList();
    var lo=new XYZ(v.Min(x=>x.X),v.Min(x=>x.Y),0);
    var hi=new XYZ(v.Max(x=>x.X),v.Max(x=>x.Y),0);
    if(hi.X-lo.X<.001||hi.Y-lo.Y<.001)return null;
    return Tuple.Create(lo,hi);
  }
  // A positive face probe extends at most 1.5 + 10/2 + 1 ft beyond
  // the boundary. Prune local obstructions only beyond a 10 ft margin.
  static bool Nearby(List<Tuple<XYZ,XYZ>> targets,Tuple<XYZ,XYZ,string> w){
    return targets.Count==0||targets.Any(t=>w.Item1.X<=t.Item2.X+10 && w.Item1.Y<=t.Item2.Y+10 &&
         t.Item1.X<=w.Item2.X+10&&t.Item1.Y<=w.Item2.Y+10);
  }
  static bool MatchesRoom(Room r){
    if(Key(r.LevelId)!=LevelKey || r.DesignOption!=null)return false;
    var p=r.get_Parameter(BuiltInParameter.ROOM_PHASE_ID);
    return p!=null&&p.StorageType==StorageType.ElementId&&Key(p.AsElementId())==PhaseKey&&r.Area>0;
  }
  public static string Execute(Document doc){
    Transform xf;
    var d=Resolve(doc,out xf);
    if(d==null||!Upright(xf))return "Missing or tilted room source.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var ph=d.GetElement(Id(PhaseKey)) as Phase;
    var active=Mapped(doc,Source,PhaseKey);
    if(level==null||ph==null||active.Count==0)return "Check room level, phase mapping and link option.";
    double floor=level.ProjectElevation+xf.Origin.Z;
    // Neighboring occupancies can invalidate a facade contact. Require the
    // measured floor cohort, not just a checked box or matching room count.
    var floorRooms=new FilteredElementCollector(d).OfCategory(BuiltInCategory.OST_Rooms)
      .WhereElementIsNotElementType().OfType<Room>().Where(MatchesRoom)
      .Take(2049).OrderBy(r=>Key(r.Id)).ToList();
    var wanted=new HashSet<long>(new long[]{${(q.room_ids??[]).map(id=>id+"L").join(",")}});
    var targets=new List<Tuple<XYZ,XYZ>>();
    string guards="";
    if(wanted.Count>0){
      if(floorRooms.Count>2048)return "Too many active rooms. Inspect a smaller service area separately.";
      var other=new List<string>();
      foreach(var r in floorRooms){
        var bounds=Projection(r,xf);
        if(bounds==null)return "No bounds for neighboring room "+Key(r.Id)+". Check omitted occupancy.";
        if(wanted.Contains(Key(r.Id)))targets.Add(bounds);
        else if(other.Count<2048){
          var a=bounds.Item1;
          var b=bounds.Item2;
          other.Add("["+Key(r.Id)+","+N(a.X)+","+N(a.Y)+","+N(b.X)+","+N(b.Y)+"]");
        }
      }
      if(targets.Count!=wanted.Count)return "Requested rooms missing from the selected level and phase.";
      guards=",\"guards\":"+List(other);
    }
    var scope=floorRooms.Count>2048?"[]":List(floorRooms.Select(r=>Key(r.Id).ToString(CultureInfo.InvariantCulture)));
    var outer=new List<Tuple<XYZ,XYZ,string>>();
    var local=new List<Tuple<XYZ,XYZ,string>>();
    var panels=new List<Tuple<XYZ,XYZ,string>>();
    int gaps=0;
    var limit="Envelope too large. Measure the service area in a scoped read instead.";
    long shellPhase=RequestedShellPhase;
    if(Shell>=0){
      var link=Shell==0?null:doc.GetElement(Id(Shell)) as RevitLinkInstance;
      var other=Shell==0?doc:link==null?null:link.GetLinkDocument();
      var otherXf=link==null?Transform.Identity:link.GetTotalTransform();
      bool complete;
      var options=ShellPhases(doc,link,active,out complete);
      if(options.Count==0||other==null||!Upright(otherXf))return "Check loaded shell instance, orientation, option and shared host phase mapping.";
      if(shellPhase<0&&complete&&options.Count==1)shellPhase=options.Single();
      if(!options.Contains(shellPhase))return "Check the project phase. Specify shell_phase using a verified mapped phase in shell_source. Candidates: "+
        string.Join(",",options.OrderBy(k=>k).Take(24))+(options.Count>24?" (first 24)":"");
      var phase=other.GetElement(Id(shellPhase)) as Phase;
      if(phase==null)return "Mapped phase missing from shell_source.";
      if(!Scan(other,phase,otherXf,1,floor,local,outer,panels,ref gaps))return limit;
    }
    if(!Scan(d,ph,xf,0,floor,local,outer,panels,ref gaps))return limit;
    if(outer.Count==0)return "No exterior runs at this floor. Check shell, type function and phase.";
    if((long)outer.Count*local.Count>5000000)return limit;
    var rows=outer.Concat(panels.Where(w=>Nearby(targets,w))).Concat(local.Where(w=>Nearby(targets,w)&&outer.Any(t=>CloseTo(w.Item1,w.Item2,t.Item1,t.Item2))))
      .Select(b=>b.Item3).OrderBy(s=>s,StringComparer.Ordinal).ToList();
    int part=Page-(Pages-Parts);
    int start=(part-1)*rows.Count/Parts;
    int end=part*rows.Count/Parts;
    if(rows.Count>4096||start>=end)return limit;
    var payload="{\"schema\":\"operator.design-input.v1\",\"method\":\"zone_layout\",\"series\":\"${q.source}:${q.level}:${q.phase}:${q.series}\","+
      "\"page\":"+Page+",\"pages\":"+Pages+",\"floorFt\":"+N(floor)+",\"shared\":{\"floor\":\"${q.floor_number}\"},"+
      "\"items\":[{\"facade\":{\"part\":"+part+",\"parts\":"+Parts+",\"shell\":"+Shell+",\"shellPhase\":"+shellPhase+
      ",\"checked\":${q.envelope_complete?"true":"false"},\"gaps\":"+gaps+",\"count\":"+rows.Count+
      ",\"scope\":"+scope+guards+",\"runs\":"+List(rows.Skip(start).Take(end-start))+"}}]}";
    return payload.Length<=30000?payload:"Envelope has "+rows.Count+" runs. Increase envelope_parts up to four and repeat the complete series.";
  }
}`;
}
