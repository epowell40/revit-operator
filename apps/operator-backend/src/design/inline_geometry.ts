// A direct comparison of real visible solids at alternative stations.
// Transform the actual installed geometry about the connector midpoint.
// The second body, when supplied, is checked against the first at the
// same trial index. The intact opposite pipe is still in the scene.
export const inlineGeometry=String.raw`

  class Shape {
    public List<Solid> parts=new List<Solid>();
    public bool partial;
    public XYZ min,max;
    void Add(GeometryElement geometry,int depth){
      if(geometry==null||depth>12){partial=true;return;}
      foreach(GeometryObject piece in geometry){
        if(parts.Count>=96){partial=true;return;}
        var inst=piece as GeometryInstance;
        if(inst!=null){Add(inst.GetInstanceGeometry(),depth+1);continue;}
        var s=piece as Solid;
        if(s!=null&&s.Faces.Size>0){
          if(Math.Abs(s.Volume)>1e-10)parts.Add(s);else partial=true;
        }
        if(piece is Mesh)partial=true;
      }
    }
    public static Shape ReadBody(Element e){
      var x=new Shape();
      try{
        var options=new Options{DetailLevel=ViewDetailLevel.Fine};
        x.Add(e.get_Geometry(options),0);
      }catch{x.partial=true;}
      if(x.parts.Count==0)x.partial=true;
      return x;
    }
    public Shape Mapped(Transform move){
      var other=new Shape{partial=partial};
      try{
        foreach(var part in parts)other.parts.Add(SolidUtils.CreateTransformed(part,move));
        var p=other.parts.SelectMany(s=>Corners(s.GetBoundingBox())).ToList();
        other.min=new XYZ(p.Min(x=>x.X),p.Min(x=>x.Y),p.Min(x=>x.Z));
        other.max=new XYZ(p.Max(x=>x.X),p.Max(x=>x.Y),p.Max(x=>x.Z));
        return other;
      }catch{other.Release();throw;}
    }
    public void Release(){foreach(var s in parts)s.Dispose();}
  }
  class Contact {
    public int positive,failed;
    public double largest;
    public bool unknown;
    public string Report(){
      return "{\"positive\":"+positive+",\"largestIn3\":"+N(largest)+",\"errors\":"+failed+
        ",\"partial\":"+(unknown||failed>0?"true":"false")+"}";
    }
  }
  class Scene {
    public Document doc;
    public Phase phase;
    int remaining=12000;
    readonly Dictionary<long,Shape> stored=new Dictionary<long,Shape>();
    public Contact CompareSolids(Shape a,Shape b){
      var r=new Contact{unknown=a.partial||b.partial};
      foreach(var x in a.parts)foreach(var y in b.parts){
        if(remaining<=0){r.unknown=true;return r;}
        remaining--;
        try{
          using(var overlap=BooleanOperationsUtils.ExecuteBooleanOperation(x,y,BooleanOperationsType.Intersect)){
            if(overlap==null){r.failed++;continue;}
            double v=Math.Abs(overlap.Volume)*1728;
            if(double.IsNaN(v)||double.IsInfinity(v)){r.failed++;continue;}
            if(v>.00001){r.positive++;r.largest=Math.Max(r.largest,v);}
          }
        }catch{r.failed++;}
      }
      return r;
    }
    public string Check(long original,Shape shape){
      var clips=new List<string>();
      int hits=0,unknown=0;
      var bounds=new Outline(shape.min,shape.max);
      var filter=new BoundingBoxIntersectsFilter(bounds,.001);
      var items=new FilteredElementCollector(doc).WherePasses(filter).WhereElementIsNotElementType()
        .Where(e=>Key(e.Id)!=original&&Eligible(e,phase)).Take(181).OrderBy(e=>Key(e.Id)).ToList();
      bool cut=items.Count>180;
      foreach(var e in items.Take(180)){
        if(remaining<=0){cut=true;break;}
        long id=Key(e.Id);
        Shape target;
        if(!stored.TryGetValue(id,out target)){
          if(stored.Count>=400){cut=true;break;}
          stored.Add(id,target=Shape.ReadBody(e));
        }
        var r=CompareSolids(shape,target);
        bool pending=r.unknown||r.failed>0;
        if(pending)unknown++;
        if(r.positive>0)hits++;
        if(!pending&&r.positive==0)continue;
        if(clips.Count>=8){cut=true;continue;}
        clips.Add("{\"id\":"+id+",\"category\":"+Q(e.Category==null?"":e.Category.Name,48)+",\"test\":"+r.Report()+"}");
      }
      return "{\"contactCount\":"+hits+",\"uncertain\":"+unknown+",\"cut\":"+(cut?"true":"false")+
        ",\"details\":"+List(clips)+"}";
    }
  }
  class Trial {
    public Ends host,sample;
    public Shape original;
    public double[,] poses;
    public List<string> tags=new List<string>();
    public int tagCount;
    public List<double> positions=new List<double>();
    public bool AtZero(){
      return ((LocationCurve)host.item.Location).Curve.GetEndPoint(0).DistanceTo(host.a.Origin)<.001;
    }
    public string Projected(double before,double after){
      // A leader may point somewhere else. Retain original curve indexing
      // independently of the direction chosen for measuring the station.
      bool forward=AtZero();
      return List(positions.Select(x=>Q(x<0||x>host.Length()*12?"outside":
        x>=before&&x<=host.Length()*12-after?"footprint":(x<before)==forward?"curveStart":"curveEnd")));
    }
    public void Remember(IndependentTag tag){
      tagCount++;
      if(tags.Count>=12)return;
      double projection=12*(tag.TagHeadPosition-host.a.Origin).DotProduct(host.Axis());
      positions.Add(projection);
      tags.Add("["+Key(tag.Id)+","+Key(tag.OwnerViewId)+","+N(projection)+","+(tag.HasLeader?"true":"false")+"]");
    }
    public string Report(){
      double diameter=DiameterIn(original.parts,sample.a,sample.b);
      return "{\"host\":"+host.Describe()+",\"installed\":"+ExampleRow(sample)+
        ",\"sameSystemType\":"+(Key(host.a.MEPSystem.GetTypeId())==Key(sample.a.MEPSystem.GetTypeId())?"true":"false")+
        ",\"simpleCylinderIn\":"+(diameter>0?N(diameter):"null")+
        ",\"profileNote\":"+(diameter>0&&Math.Abs(diameter-host.a.Radius*24)>.01?
          Q("Body and connector diameters differ. Check the detail and family before acting on any contact."):"null")+
        ",\"fromCurveStart\":"+(AtZero()?"true":"false")+
        ",\"visibleSolids\":"+original.parts.Count+",\"tagCount\":"+tagCount+",\"tagHeads\":"+List(tags)+"}";
    }
  }
  static Trial Prepare(Document doc,Phase phase,Ends run,long id,int from,int port,double[,] rows){
    if(run==null)throw new StudyHold("Check that both runs are current, straight, round, accessible to this survey and connected at both ends.");
    var installed=Example(phase,run,doc.GetElement(Id(id)) as FamilyInstance);
    if(installed==null)throw new StudyHold("Use inline_examples to find a connected example instance in the same class with nominal diameter "+N(24*run.a.Radius)+" in.");
    run.Start(from);installed.Start(port);
    var original=Shape.ReadBody(installed.item);
    if(original.parts.Count==0||original.partial)throw new StudyHold("Example body incomplete. Choose another measured example.");
    return new Trial{host=run,sample=installed,original=original,poses=rows};
  }
  static Transform Heading(XYZ point,XYZ axis){
    // The admitted axes are unit vectors with |Z| <= .1. Tilt X about Y
    // before yawing about Z so local Y stays parallel to Z cross axis.
    var yaw=Math.Atan2(axis.Y,axis.X);
    var tilt=-Math.Asin(axis.Z);
    return Transform.CreateTranslation(point)
      .Multiply(Transform.CreateRotationAtPoint(XYZ.BasisZ,yaw,XYZ.Zero))
      .Multiply(Transform.CreateRotationAtPoint(XYZ.BasisY,tilt,XYZ.Zero));
  }
  class Site : IDisposable {
    public Shape placed;
    public string row;
    public void Dispose(){if(placed!=null)placed.Release();}
    public void Test(Scene scene,Trial trial,int i){
      var host=trial.host;var example=trial.sample;
      double station=trial.poses[i,0],roll=trial.poses[i,1],half=6*example.Length();
      double start=station-half,finish=12*host.Length()-station-half;
      var center=host.a.Origin+host.Axis()*(station/12);
      row="{\"pose\":["+N(station)+","+N(roll)+"],\"centerFt\":"+Pt(center)+",\"leftIn\":["+N(start)+","+N(finish)+"]";
      if(Math.Min(start,finish)<=12*scene.doc.Application.ShortCurveTolerance){
        row+=",\"hold\":\"Insufficient remaining length\"}";return;
      }
      var source=Heading((example.a.Origin+example.b.Origin)*.5,example.Axis());
      var map=Heading(center,host.Axis()).Multiply(source.Inverse);
      if(roll!=0)map=Transform.CreateRotationAtPoint(host.Axis(),roll*Math.PI/180,center).Multiply(map);
      if(map.OfPoint(example.a.Origin).DistanceTo(host.a.Origin+host.Axis()*(start/12))>1e-6||
         map.OfPoint(example.b.Origin).DistanceTo(host.b.Origin-host.Axis()*(finish/12))>1e-6)
        throw new ArgumentException("Alignment");
      placed=trial.original.Mapped(map);
      var target=map.Multiply(((FamilyInstance)example.item).GetTransform());
      row+=",\"tagProjection\":"+trial.Projected(start,finish)+",\"familyFrame\":"+Frame(target)+",\"bodyFt\":["+Pt(placed.min)+","+Pt(placed.max)+
        "],\"scene\":"+scene.Check(Key(host.item.Id),placed)+"}";
    }
  }
  static string Compare(Document doc,Phase phase,Trial a,Trial b){
    if(b!=null&&(a.host.a.Domain!=b.host.a.Domain||Math.Abs(a.host.Axis().DotProduct(b.host.Axis()))<.999))
      return "Use parallel runs of one discipline or compare separately.";
    int unread=0;
    var tags=new FilteredElementCollector(doc).OfClass(typeof(IndependentTag)).Cast<IndependentTag>().Take(25001).ToList();
    foreach(var tag in tags.Take(25000)){
      try{
        var targets=tag.GetTaggedLocalElementIds();
        if(targets.Contains(a.host.item.Id))a.Remember(tag);
        if(b!=null&&targets.Contains(b.host.item.Id))b.Remember(tag);
      }catch{unread++;}
    }
    var scene=new Scene{doc=doc,phase=phase};
    var rows=new List<string>();
    for(int i=0;i<a.poses.GetLength(0);i++){
      using(var x=new Site())using(var y=new Site()){
        x.Test(scene,a,i);
        if(b!=null)y.Test(scene,b,i);
        string contact=x.placed==null||y.placed==null?"null":scene.CompareSolids(x.placed,y.placed).Report();
        rows.Add("{\"first\":"+x.row+",\"second\":"+(y.row??"null")+",\"pair\":"+contact+"}");
      }
    }
    return Bound("{\"schema\":\"operator.inline-fit.v1\",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+
      ",\"first\":"+a.Report()+",\"second\":"+(b==null?"null":b.Report())+
      ",\"tagErrors\":"+unread+",\"tagsCut\":"+(tags.Count>25000||a.tagCount>a.tags.Count||b!=null&&b.tagCount>b.tags.Count?"true":"false")+
      ",\"rows\":"+List(rows)+",\"scope\":\"Fine visible geometry only. Hidden bodies may be absent. Relative roll. Original opposite run retained. Tag heads [id,view,inches from start,leader] are projections only. Inspect heads near the footprint and curve start before splitting. Confirm tags after actual split. Verify service and function, setbacks, insulation, links, options, connections, operating side and access. Host solids only.\"}");
  }
`;
