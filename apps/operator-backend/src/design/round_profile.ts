import type { DesignSurveyQuery } from "./survey.js";

// Only measure a simple coaxial solid whose planar ends match the ports.
// Actuators, clearances and non-cylindrical geometry cannot be sized from
// connector data or the outer bounding box. Never change a family here.
export const roundCylinder=String.raw`

  static double DiameterIn(IEnumerable<Solid> shape,Connector a,Connector b){
    try{
      // Imported and old-family geometry can differ by a fraction of a
      // thousandth of an inch from its port planes. Keep that band well
      // below our 0.01 in diameter advisory threshold. Revit may report
      // approximate solid volume, so check both surface and volume.
      const double tol=1.0/(512*12);
      var single=shape.Single();
      var line=b.Origin-a.Origin;
      if(line.GetLength()<.001)return 0;
      var axis=line.Normalize();
      double radius=0;
      int low=0,high=0;
      foreach(Face f in single.Faces){
        var end=f as PlanarFace;
        if(end!=null){
          if(Math.Abs(end.FaceNormal.DotProduct(axis))<.999999)return 0;
          double z=(end.Origin-a.Origin).DotProduct(axis);
          if(Math.Abs(z)<tol)low++;
          else if(Math.Abs(z-line.GetLength())<tol)high++;
          else return 0;
          continue;
        }
        var side=f as CylindricalFace;
        if(side==null||Math.Abs(side.Axis.Normalize().DotProduct(axis))<.999999||
          (side.Origin-a.Origin).CrossProduct(axis).GetLength()>tol)return 0;
        var u=side.get_Radius(0).GetLength();var v=side.get_Radius(1).GetLength();
        if(Math.Abs(u-v)>1e-6||u<=0||radius>0&&Math.Abs(u-radius)>1e-6)return 0;
        radius=u;
      }
      double expected=Math.PI*radius*radius*line.GetLength();
      if(low!=1||high!=1||radius<=0||Math.Abs(Math.Abs(single.Volume)-expected)>expected*.0002)return 0;
      return radius*24;
    }catch{return 0;}
  }
`;

export function profileBody(q:DesignSurveyQuery){
  return roundCylinder+String.raw`
  static void Collect(GeometryElement g,List<Solid> shapes,int depth){
    if(g==null||depth>12)throw new ArgumentException();
    foreach(GeometryObject v in g){
      if(v is Mesh)throw new ArgumentException();
      if(v is GeometryInstance){Collect(((GeometryInstance)v).GetInstanceGeometry(),shapes,depth+1);continue;}
      var s=v as Solid;
      if(s!=null&&s.Faces.Size>0){
        if(shapes.Count!=0||Math.Abs(s.Volume)<=1e-10)throw new ArgumentException();
        shapes.Add(s);
      }
    }
  }
  class Point {
    public long id;
    public double ports,body;
    public bool open;
    public string loss;
  }
  static Point Sample(FamilyInstance e,Options options){
    var ends=e.MEPModel.ConnectorManager.Connectors.Cast<Connector>()
      .Where(c=>c.Domain==Domain.DomainHvac&&c.ConnectorType!=ConnectorType.Logical).ToList();
    if(ends.Count!=2||ends.Any(c=>c.ConnectorType!=ConnectorType.End||c.Shape!=ConnectorProfileType.Round||c.Radius<=0)||
      Math.Abs(ends[0].Radius-ends[1].Radius)>1e-6)return null;
    var shapes=new List<Solid>();
    Collect(e.get_Geometry(options),shapes,0);
    double body=DiameterIn(shapes,ends[0],ends[1]);
    if(!(body>0))return null;
    string loss="";
    try{
      var p=e.get_Parameter(BuiltInParameter.RBS_DUCT_FITTING_LOSS_METHOD_SERVER_PARAM);
      loss=p==null?"":p.AsValueString()??"";
    }catch{}
    return new Point{id=Key(e.Id),body=body,ports=24*ends[0].Radius,open=ends.Any(c=>!c.IsConnected),loss=loss};
  }
  static string Stats(IGrouping<string,Point> items){
    var x=items.First();
    return "{\"portsIn\":"+N(x.ports)+",\"bodyIn\":"+N(x.body)+",\"lossMethod\":"+Q(x.loss,120)+
      ",\"count\":"+items.Count()+",\"open\":"+items.Count(v=>v.open)+",\"sampleIds\":"+List(items.Take(4).Select(v=>v.id.ToString()))+"}";
  }
  public static string Execute(Document doc){
    var phase=doc.GetElement(Id(PhaseKey)) as Phase;
    var t=doc.GetElement(Id(${q.element_ids![0]}L)) as FamilySymbol;
    if(!(doc.GetElement(Id(LevelKey)) is Level)||phase==null||Source!=0||t==null||t.Category==null||
       (Key(t.Category.Id)!=(long)BuiltInCategory.OST_DuctFitting&&Key(t.Category.Id)!=(long)BuiltInCategory.OST_DuctAccessory))
      return "Check the current duct fitting or accessory type, phase and host level.";
    var group=new FilteredElementCollector(doc).WherePasses(new FamilyInstanceFilter(doc,t.Id)).OfClass(typeof(FamilyInstance))
      .WhereElementIsNotElementType().Cast<FamilyInstance>().Where(e=>Current(e,phase)).OrderBy(x=>Key(x.Id)).ToList();
    int unlocated=0;
    var selected=new List<FamilyInstance>();
    foreach(var e in group){
      if(${q.band_ft?"Origin(e)==null":"OnLevel(e)<=0"}){unlocated++;continue;}
      if(Selected(e,Transform.Identity))selected.Add(e);
    }
    var list=new List<Point>();
    var other=new List<long>();
    var options=new Options{DetailLevel=ViewDetailLevel.Fine};
    var range=selected.Skip(Offset).Take(Limit);
    foreach(var e in range){
      Point p=null;
      try{p=Sample(e,options);}catch{}
      if(p==null)other.Add(Key(e.Id));else list.Add(p);
    }
    var groups=list.GroupBy(x=>N(x.ports)+" "+N(x.body)+" "+x.loss).ToList();
    bool large=groups.Count>48;
    int next=Offset+list.Count+other.Count;
    return Bound("{\"schema\":\"operator.round-profile.v1\",\"typeId\":"+Key(t.Id)+",\"family\":"+Q(t.FamilyName)+
      ",\"type\":"+Q(t.Name)+",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+",\"selected\":"+selected.Count+
      ",\"unlocated\":"+unlocated+",\"offset\":"+Offset+",\"next\":"+(next<selected.Count?next.ToString():"null")+
      ",\"sampled\":"+list.Count+",\"other\":"+other.Count+",\"otherIds\":"+List(other.Take(8).Select(x=>x.ToString()))+
      ",\"groupLimit\":"+(large?"true":"false")+",\"groups\":"+List(groups.Take(48).Select(Stats))+
      ",\"scope\":\"Fine visible geometry only. Hidden bodies may be absent. Compare across nominal sizes and repeated diameters. Check details and content before interpreting a discrepancy. Open means at least one port reports disconnected. Other includes non-cylinders or incomplete shapes. Reread a smaller limit at this offset for a group limit. No family adjustments.\"}");
  }
}
`;
}
