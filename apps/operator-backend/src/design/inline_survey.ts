import { roundCylinder } from "./round_profile.js";
import { inlineGeometry } from "./inline_geometry.js";
import { solidScope } from "./solid_scope.js";
import type { DesignSurveyQuery } from "./survey.js";

// This is a comparison with a measured, connected example. Prediction never
// changes the original runs. No type default, box extent or nearest connector
// substitutes for a measured pair of physical, coaxial round ports.
export function inlineBody(q:DesignSurveyQuery){
  const [host,other]=q.element_ids!;
  const coords=(p:NonNullable<DesignSurveyQuery["poses"]>)=>
    "new double[,] {"+p.map(([x,y])=>"{"+x+"d,"+y+"d}").join(",")+"}";
  const setup=q.step==="inline_examples"?
    `return Examples(doc,phase,host,${other}L);`:
    `var a=Prepare(doc,phase,host,${other}L,${q.port_id},${q.example_port_id},${coords(q.poses!)});
    Trial b=${q.mate?`Prepare(doc,phase,Run(doc,phase,${q.mate.host}L),${q.mate.example}L,${q.mate.port_id},${q.mate.example_port_id},${coords(q.mate.poses)})`:"null"};
    return Compare(doc,phase,a,b);`;
  return String.raw`
  class StudyHold : Exception {public StudyHold(string text):base(text){}}
  static long CategoryId(Element e){return e.Category==null?0:Key(e.Category.Id);}
  static bool Piping(Connector c){return c.Domain==Domain.DomainPiping;}
  static string Classification(Connector c){return Piping(c)?c.PipeSystemType.ToString():c.DuctSystemType.ToString();}
  static bool Supported(Connector c){
    string k=Classification(c);
    if(Piping(c))return k=="DomesticHotWater"||k=="DomesticColdWater"||k=="SupplyHydronic"||k=="ReturnHydronic";
    return k=="SupplyAir"||k=="ReturnAir"||k=="ExhaustAir";
  }
  static bool Physical(Connector c){
    return c!=null&&(c.Domain==Domain.DomainPiping||c.Domain==Domain.DomainHvac)&&
      (c.ConnectorType==ConnectorType.End||c.ConnectorType==ConnectorType.Physical||
       c.ConnectorType==ConnectorType.EndSurface||c.ConnectorType==ConnectorType.Curve);
  }
  static bool Joined(Connector c,Phase phase){
    if(c.ConnectorType!=ConnectorType.End||c.Shape!=ConnectorProfileType.Round||!c.IsConnected||c.Radius<=0)return false;
    var peers=c.AllRefs.Cast<Connector>().Where(x=>Physical(x)&&x.Owner!=null&&Key(x.Owner.Id)!=Key(c.Owner.Id)&&c.IsConnectedTo(x)).ToList();
    if(peers.Count!=1)return false;
    var peer=peers[0];
    return Current(peer.Owner,phase)&&peer.Domain==c.Domain&&peer.IsConnectedTo(c)&&
      peer.Shape==ConnectorProfileType.Round&&Math.Abs(peer.Radius-c.Radius)<1e-6&&
      peer.Origin.DistanceTo(c.Origin)<.001&&peer.CoordinateSystem.BasisZ.DotProduct(c.CoordinateSystem.BasisZ)<-.99999;
  }
  class Ends {
    public Element item;
    public Connector a,b;
    public XYZ Axis(){return (b.Origin-a.Origin).Normalize();}
    public double Length(){return a.Origin.DistanceTo(b.Origin);}
    public void Start(int id){
      if(a.Id==id)return;
      if(b.Id!=id)throw new StudyHold("Use an end port ID from this run and an end port ID from the matching installed example.");
      var old=a;a=b;b=old;
    }
    public string Describe(){
      var s=a.MEPSystem;
      string network=s==null?"":s.Name;
      var typ=s==null?null:item.Document.GetElement(s.GetTypeId());
      return "{\"id\":"+Key(item.Id)+",\"typeId\":"+Key(item.GetTypeId())+",\"level\":"+OnLevel(item)+
        ",\"service\":"+Q(Classification(a))+",\"network\":"+Q(network,100)+",\"systemType\":"+Q(typ==null?"":typ.Name,100)+
        ",\"typeKey\":"+(typ==null?-1:Key(typ.Id))+",\"diameterIn\":"+N(a.Radius*24)+",\"lengthIn\":"+N(Length()*12)+
        ",\"ends\":[["+a.Id+","+Pt(a.Origin)+","+Q(a.Direction.ToString())+"],["+b.Id+","+Pt(b.Origin)+","+Q(b.Direction.ToString())+"]]}";
    }
  }
  static Ends Read(Element e,ConnectorManager manager,Phase phase){
    if(manager==null)return null;
    var ports=manager.Connectors.Cast<Connector>().Where(Physical).OrderBy(c=>c.Id).ToList();
    if(ports.Count!=2)return null;
    var a=ports[0];var b=ports[1];
    if(a.Id==b.Id||a.Domain!=b.Domain||!Supported(a)||Classification(a)!=Classification(b)||
       !Joined(a,phase)||!Joined(b,phase)||Math.Abs(a.Radius-b.Radius)>1e-6||
       a.MEPSystem==null||b.MEPSystem==null||Key(a.MEPSystem.Id)!=Key(b.MEPSystem.Id))return null;
    var run=new Ends{item=e,a=a,b=b};
    if(run.Length()<.001||Math.Abs(run.Axis().Z)>.1||
       run.Axis().DotProduct(a.CoordinateSystem.BasisZ)>-.99999||run.Axis().DotProduct(b.CoordinateSystem.BasisZ)<.99999)return null;
    return run;
  }
  static Ends Run(Document doc,Phase phase,long key){
    var e=doc.GetElement(Id(key)) as MEPCurve;
    if(!Current(e,phase)||!Selected(e,Transform.Identity)||e.Pinned||Key(e.GroupId)>0)return null;
    var cat=CategoryId(e);
    if(cat!=(long)BuiltInCategory.OST_DuctCurves&&cat!=(long)BuiltInCategory.OST_PipeCurves)return null;
    var loc=e.Location as LocationCurve;
    if(loc==null||!(loc.Curve is Line)||!loc.Curve.IsBound)return null;
    var run=Read(e,e.ConnectorManager,phase);
    if(run==null||Math.Abs(run.Length()-loc.Curve.Length)>.001||
        loc.Curve.Distance(run.a.Origin)>.001||loc.Curve.Distance(run.b.Origin)>.001)return null;
    return run;
  }
  static bool CategoryOK(Element e,Ends host){
    var cat=CategoryId(e);
    return Piping(host.a)?cat==(long)BuiltInCategory.OST_PipeAccessory:
      cat==(long)BuiltInCategory.OST_DuctAccessory||cat==(long)BuiltInCategory.OST_DuctFitting;
  }
  static Ends Example(Phase phase,Ends host,FamilyInstance e){
    if(!Current(e,phase)||!CategoryOK(e,host)||e.SuperComponent!=null||e.MEPModel==null)return null;
    var x=Read(e,e.MEPModel.ConnectorManager,phase);
    return x!=null&&x.a.Domain==host.a.Domain&&Classification(x.a)==Classification(host.a)&&
      Math.Abs(x.a.Radius-host.a.Radius)<1e-6?x:null;
  }
  static string Frame(Transform t){return List(new[]{Pt(t.Origin),Pt(t.BasisX),Pt(t.BasisY),Pt(t.BasisZ)});}
  static string Loss(Ends x){
    try{
      var p=x.item.get_Parameter(Piping(x.a)?BuiltInParameter.RBS_PIPE_FITTING_LOSS_METHOD_SERVER_PARAM:
        BuiltInParameter.RBS_DUCT_FITTING_LOSS_METHOD_SERVER_PARAM);
      if(p==null||!p.HasValue)return "null";
      return Q(p.AsValueString()??p.AsString(),100);
    }catch{return "null";}
  }
  static string ExampleRow(Ends x){
    var e=(FamilyInstance)x.item;
    return "{\"example\":"+x.Describe()+",\"family\":"+Q(e.Symbol.FamilyName,120)+",\"type\":"+Q(e.Symbol.Name,80)+
      ",\"description\":"+Q(Value(e.Symbol,BuiltInParameter.ALL_MODEL_DESCRIPTION),120)+
      ",\"lossMethod\":"+Loss(x)+",\"familyFrame\":"+Frame(e.GetTransform())+",\"mirrored\":"+(e.Mirrored?"true":"false")+"}";
  }
  static string Examples(Document doc,Phase phase,Ends host,long type){
    var target=doc.GetElement(Id(type)) as FamilySymbol;
    if(target==null||!CategoryOK(target,host))return "Check the selected family type ID, discipline and category.";
    var filter=new FamilyInstanceFilter(doc,target.Id);
    var group=new FilteredElementCollector(doc).WherePasses(filter).WhereElementIsNotElementType().Take(2001).ToList();
    var examples=new List<Ends>();
    int unknown=0;
    foreach(var e in group.Take(2000)){
      try{
        var x=Example(phase,host,e as FamilyInstance);
        if(x!=null)examples.Add(x);
      }catch{unknown++;}
    }
    var ranked=examples.OrderBy(x=>Key(host.a.MEPSystem.Id)==Key(x.a.MEPSystem.Id)?0:1)
      .ThenBy(x=>Key(host.a.MEPSystem.GetTypeId())==Key(x.a.MEPSystem.GetTypeId())?0:1)
      .ThenBy(x=>OnLevel(x.item)==OnLevel(host.item)?0:1).ThenBy(x=>Key(x.item.Id));
    return Bound("{\"schema\":\"operator.inline-examples.v1\",\"host\":"+host.Describe()+",\"typeId\":"+type+
      ",\"scanned\":"+Math.Min(2000,group.Count)+",\"cut\":"+(group.Count>2000?"true":"false")+
      ",\"unreadable\":"+unknown+",\"eligible\":"+examples.Count+",\"samples\":"+List(ranked.Take(12).Select(ExampleRow))+
      ",\"scope\":\"Geometry examples only. Verify actual service, role, detail and orientation.\"}");
  }
  ${q.step==="inline_fit"?solidScope+roundCylinder+inlineGeometry:""}
  public static string Execute(Document doc){
    var phase=doc.GetElement(Id(PhaseKey)) as Phase;
    if(phase==null||!(doc.GetElement(Id(LevelKey)) is Level)||Source!=0)return "Verify host, level and phase.";
    try{
      var host=Run(doc,phase,${host}L);
      if(host==null)return "Check the host, phase, level or band. Select an unpinned, ungrouped straight near-horizontal round duct or water pipe with two connected ends and one verified network.";
      ${setup}
    }catch(StudyHold issue){return "Hold. "+issue.Message;}
    catch{return "Hold. Check host and installed example, service, live port IDs, geometry and phase. No complete comparison.";}
  }
}
`;
}
