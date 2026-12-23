import {z} from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const feet=z.number().min(-1e7).max(1e7);
const scope=z.strictObject({
  step:z.literal("duct_taps"),target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  source:z.literal(0),phase:id,level:id,band_ft:z.tuple([feet,feet]),
  element_ids:z.array(id).min(1).max(6),main_ids:z.tuple([id]),
  tap_projection_in:z.number().min(0).max(60).optional()
});

// One read for the host bounds shared by a small set of route trials.
// Keep the station window, radius allowance and centerline band in sync
// with the study. The caller assigns the main. This is no service proof.
export function ductTapsSurvey(input:unknown){
  const parsed=scope.safeParse(input);
  const bad=()=>Error("For duct_taps use source 0, phase, level, a host centerline band_ft, one assigned straight main_ids entry and 1–6 nearby open upward air terminals in element_ids.");
  if(!parsed.success)throw bad();
  const q=parsed.data,[lo,hi]=q.band_ft,old=q.target_revit_year==="2023";
  const ids=[q.phase,q.level,...q.main_ids,...q.element_ids];
  if(hi<=lo||hi-lo>100||new Set(ids).size!==ids.length||old&&ids.some(k=>k>2147483647))throw bad();
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Mechanical;
using Autodesk.Revit.DB.Plumbing;

public static class OperatorDesignSurvey {
  const double Low=${lo}d,High=${hi}d;
  const long RunId=${q.main_ids[0]}L,LevelId=${q.level}L;
  const string Review=" Host bounds only. Check links, solids, insulation, ceilings, structure and penetrations separately.";
  const string Narrow="Duct tap scope too large. Use fewer, closer devices or a narrower centerline band.";
  sealed class Hold:Exception {public string note;public Hold(string s){note=s;}}
  static ElementId Id(long x){return new ElementId(${old?"checked((int)x)":"x"});}
  static long Key(ElementId i){return i==null?-1:i.${old?"IntegerValue":"Value"};}
  static string I(long x){return x.ToString(CultureInfo.InvariantCulture);}
  static string N(double x){
    if(!(Math.Abs(x)<=10000000))throw new Hold("Check dimensions and host feet.");
    return x.ToString("0.######",CultureInfo.InvariantCulture);
  }
  static string Pt(XYZ p){return "["+N(p.X)+","+N(p.Y)+","+N(p.Z)+"]";}
  static bool InBand(XYZ p){return p!=null&&p.Z>=Low&&p.Z<High;}
  static bool Active(Element e,ElementId phase){
    if(e==null||e.ViewSpecific||e.DesignOption!=null||!e.HasPhases())return false;
    var p=e.GetPhaseStatus(phase);
    return p==ElementOnPhaseStatus.New||p==ElementOnPhaseStatus.Existing;
  }
  static bool Air(Connector c){
    var k=c.ConnectorType;
    return k!=ConnectorType.Logical&&k!=ConnectorType.Reference&&k!=ConnectorType.NodeReference&&
      k!=ConnectorType.Super&&c.Domain==Domain.DomainHvac;
  }
  static List<Connector> Ports(Element e){
    var m=e is Duct?((Duct)e).ConnectorManager:((FamilyInstance)e).MEPModel.ConnectorManager;
    var found=new List<Connector>();var seen=new HashSet<int>();int count=0;
    foreach(Connector c in m.Connectors){
      if(++count>130)throw new Hold("Check connector count.");
      if(!Air(c))continue;
      if(c.Id<0||Key(c.Owner.Id)!=Key(e.Id)||!seen.Add(c.Id))throw new Hold("Check port identity.");
      found.Add(c);
    }
    return found;
  }
  // For a level main these dimensions are lateral and vertical. Upward
  // collars use host X and Y. Record both to allow for turns downstream.
  sealed class Size {
    public double w,h;
    readonly string profile;
    public Size(Connector c,bool up){
      if(c.Shape==ConnectorProfileType.Round){profile="round";w=h=24*c.Radius;}
      else if(c.Shape==ConnectorProfileType.Rectangular){
        profile="rectangular";
        var u=c.CoordinateSystem.BasisX;
        double tilt=Math.Abs(up?u.Y:u.Z);
        if(tilt>.00001&&tilt<.99999999)throw new Hold("Check rotated rectangle.");
        w=12*(tilt<.5?c.Width:c.Height);h=12*(tilt<.5?c.Height:c.Width);
      }else throw new Hold("Check unsupported air profile.");
      if(!(w>.00001&&h>.00001&&Math.Max(w,h)<10000000))throw new Hold("Check connector size.");
    }
    public string Json(){return ",\"profile\":\""+profile+"\",\"widthIn\":"+N(w)+",\"heightIn\":"+N(h);}
  }
  sealed class Main {
    public XYZ a,b;public bool alongX;public Size size;public string service;
    public readonly List<double> occupied=new List<double>();
    public double Station(XYZ p){
      return alongX?(p.X-a.X)*Math.Sign(b.X-a.X):(p.Y-a.Y)*Math.Sign(b.Y-a.Y);
    }
    public Main(Document doc,ElementId phase){
      const string issue="Check the assigned straight, level X/Y duct, air service, connectors and elevation band.";
      var duct=doc.GetElement(Id(RunId)) as Duct;
      if(!Active(duct,phase)||duct.IsPlaceholder||Key(duct.ReferenceLevel.Id)!=LevelId||
        !(((LocationCurve)duct.Location).Curve is Line))throw new Hold(issue);
      var ports=Ports(duct);
      var ends=ports.Where(c=>c.ConnectorType==ConnectorType.End).OrderBy(c=>c.Id).ToArray();
      if(ends.Length!=2)throw new Hold(issue);
      var first=ends[0];var last=ends[1];a=first.Origin;b=last.Origin;
      if(!InBand(a)||!InBand(b)||Math.Abs(a.Z-b.Z)>.000001)throw new Hold(issue);
      alongX=Math.Abs(a.Y-b.Y)<=.000001;
      if(!alongX&&Math.Abs(a.X-b.X)>.000001||Station(b)<.01)throw new Hold(issue);
      var axis=(b-a).Normalize();
      if(first.CoordinateSystem.BasisZ.DotProduct(axis)>-.999999||
         last.CoordinateSystem.BasisZ.DotProduct(axis)<.999999||
         first.Shape!=last.Shape||first.Shape!=duct.DuctType.Shape)throw new Hold(issue);
      size=new Size(first,false);var other=new Size(last,false);
      if(Math.Abs(size.w-other.w)>.00001||Math.Abs(size.h-other.h)>.00001)throw new Hold(issue);
      var d=first.DuctSystemType;
      service=d==DuctSystemType.SupplyAir?"supply":d==DuctSystemType.ReturnAir?"return":d==DuctSystemType.ExhaustAir?"exhaust":null;
      if(service==null)throw new Hold(issue);
      foreach(var c in ports){
        if(c.DuctSystemType!=d)throw new Hold(issue);
        if(c.ConnectorType==ConnectorType.End)continue;
        var p=c.Origin;double s=Station(p);
        if(!(s>0&&s<Station(b))||Math.Abs(p.Z-a.Z)>size.h/24+.001||
           Math.Abs(alongX?p.Y-a.Y:p.X-a.X)>size.w/24+.001)throw new Hold(issue);
        occupied.Add(s);
      }
      occupied.Sort();
    }
    public string Json(){
      return "{\"id\":"+I(RunId)+",\"a\":"+Pt(a)+",\"b\":"+Pt(b)+size.Json()+
        ",\"occupiedFt\":["+String.Join(",",occupied.Select(x=>N(x)))+"]}";
    }
  }
  sealed class Device {
    public long id;public int port;public XYZ at;public Size size;
    public string Json(){return "{\"id\":"+I(id)+",\"port\":"+I(port)+",\"at\":"+Pt(at)+size.Json()+"}";}
  }
  static Device ReadDevice(Document doc,long id,ElementId phase,Main main){
    var e=doc.GetElement(Id(id))as FamilyInstance;
    if(!Active(e,phase)||e.SuperComponent!=null||Key(e.Category.Id)!=(long)BuiltInCategory.OST_DuctTerminal)return null;
    long level=Key(e.LevelId);
    foreach(var k in new[]{BuiltInParameter.INSTANCE_SCHEDULE_ONLY_LEVEL_PARAM,BuiltInParameter.SCHEDULE_LEVEL_PARAM,
        BuiltInParameter.FAMILY_LEVEL_PARAM,BuiltInParameter.INSTANCE_REFERENCE_LEVEL_PARAM}){
      var v=e.get_Parameter(k);
      if(v!=null&&v.StorageType==StorageType.ElementId&&Key(v.AsElementId())>0){
        if(Key(v.AsElementId())!=LevelId)return null;
        if(level<=0)level=LevelId;
      }
    }
    if(level!=LevelId)return null;
    var ports=Ports(e);
    if(ports.Count!=1)return null;
    var p=ports[0];
    if(p.ConnectorType!=ConnectorType.End||p.IsConnected||!InBand(p.Origin)||
       p.CoordinateSystem.BasisZ.Z<.999999)return null;
    int refs=0;
    foreach(Connector x in p.AllRefs)if(++refs>32||Air(x)&&Key(x.Owner.Id)!=id)return null;
    var duty=main.service=="supply"?DuctSystemType.SupplyAir:main.service=="return"?DuctSystemType.ReturnAir:DuctSystemType.ExhaustAir;
    var direction=main.service=="supply"?FlowDirectionType.In:FlowDirectionType.Out;
    if(p.DuctSystemType!=duty||p.AssignedFlowDirection!=direction||
       p.Direction!=direction&&p.Direction!=FlowDirectionType.Bidirectional)return null;
    var size=new Size(p,true);
    if(Math.Max(size.w,size.h)>44)return null;
    return new Device{id=id,port=p.Id,at=p.Origin,size=size};
  }
  // Only small, level, rigid runs with two consistent pressure-water ends
  // qualify for the special review class. Any unknown stays fixed.
  static bool SmallPipe(Pipe pipe){
    try{
      if(pipe==null||pipe.IsPlaceholder)return false;
      var line=((LocationCurve)pipe.Location).Curve as Line;
      if(line==null||Math.Abs(line.GetEndPoint(0).Z-line.GetEndPoint(1).Z)>.00001)return false;
      int count=0,ends=0;string service=null;
      foreach(Connector c in pipe.ConnectorManager.Connectors){
        if(++count>16)return false;
        if(c.ConnectorType==ConnectorType.Logical)continue;
        if(c.Domain!=Domain.DomainPiping||c.ConnectorType!=ConnectorType.End||++ends>2||
           c.Shape!=ConnectorProfileType.Round||!(c.Radius>0&&c.Radius*24<=2))return false;
        var s=c.PipeSystemType.ToString();
        if(s!="SupplyHydronic"&&s!="ReturnHydronic"&&s!="DomesticColdWater"&&s!="DomesticHotWater")return false;
        if(service!=null&&service!=s)return false;
        service=s;
      }
      return ends==2;
    }catch(Exception){return false;}
  }
  static int Kind(Element e){
    var k=(BuiltInCategory)Key(e.Category.Id);
    if(k==BuiltInCategory.OST_Walls)return 3;
    if(k==BuiltInCategory.OST_DuctCurves||k==BuiltInCategory.OST_FlexDuctCurves||
       k==BuiltInCategory.OST_DuctFitting||k==BuiltInCategory.OST_DuctAccessory||
       k==BuiltInCategory.OST_MechanicalEquipment)return 1;
    if(k==BuiltInCategory.OST_PipeCurves&&SmallPipe(e as Pipe))return 2;
    return 0;
  }
  static string Edge(double x,double s){
    // Scaling can round an adjacent double onto the grid. Keep the box
    // enclosing the measured point even in that case.
    double cell=Math.Floor(x*s);
    if(s>0?cell/s>x:cell/s<x)cell-=1;
    return N(cell/s);
  }
  static string Bound(XYZ p,bool upper){
    double s=upper?-10000d:10000d;
    return Edge(p.X,s)+","+Edge(p.Y,s)+","+Edge(p.Z,s);
  }
  static string Scan(Document doc,ElementId phase,Main main,List<Device> devices){
    bool x=main.alongX;
    double min=double.MaxValue,max=double.MinValue,near=x?main.a.Y:main.a.X,far=near;
    double pad=main.size.w/24;
    foreach(var d in devices){
      double along=x?d.at.X:d.at.Y,across=x?d.at.Y:d.at.X;
      double first=x?main.a.X:main.a.Y,last=x?main.b.X:main.b.Y;
      double at=Math.Min(Math.Max(first,last),Math.Max(Math.Min(first,last),along));
      min=Math.Min(min,Math.Min(along,at-8));max=Math.Max(max,Math.Max(along,at+8));
      near=Math.Min(near,across);far=Math.Max(far,across);
      pad=Math.Max(pad,Math.Max(d.size.w,d.size.h)/24);
    }
    pad+=1d/12+.0001;
    if(max-min>96||far-near>96)throw new Hold(Narrow);
    var low=new XYZ((x?min:near)-pad,(x?near:min)-pad,Low-2);
    var high=new XYZ((x?max:far)+pad,(x?far:max)+pad,High+2);
    var categories=new[]{BuiltInCategory.OST_Walls,BuiltInCategory.OST_Ceilings,BuiltInCategory.OST_Floors,
      BuiltInCategory.OST_Roofs,BuiltInCategory.OST_StructuralFraming,BuiltInCategory.OST_StructuralColumns,
      BuiltInCategory.OST_StructuralFoundation,BuiltInCategory.OST_Columns,BuiltInCategory.OST_CurtainWallPanels,
      BuiltInCategory.OST_Windows,BuiltInCategory.OST_Doors,BuiltInCategory.OST_GenericModel,
      BuiltInCategory.OST_DuctCurves,BuiltInCategory.OST_DuctTerminal,BuiltInCategory.OST_DuctFitting,
      BuiltInCategory.OST_DuctAccessory,BuiltInCategory.OST_FlexDuctCurves,BuiltInCategory.OST_MechanicalEquipment,
      BuiltInCategory.OST_PipeCurves,BuiltInCategory.OST_PipeFitting,BuiltInCategory.OST_PipeAccessory,
      BuiltInCategory.OST_FlexPipeCurves,BuiltInCategory.OST_PlumbingFixtures,BuiltInCategory.OST_Sprinklers,
      BuiltInCategory.OST_CableTray,BuiltInCategory.OST_CableTrayFitting,BuiltInCategory.OST_Conduit,
      BuiltInCategory.OST_ConduitFitting,BuiltInCategory.OST_ElectricalEquipment,BuiltInCategory.OST_ElectricalFixtures,
      BuiltInCategory.OST_LightingFixtures,BuiltInCategory.OST_LightingDevices,BuiltInCategory.OST_FireAlarmDevices,
      BuiltInCategory.OST_CommunicationDevices,BuiltInCategory.OST_DataDevices,BuiltInCategory.OST_SecurityDevices,
      BuiltInCategory.OST_NurseCallDevices,BuiltInCategory.OST_SpecialityEquipment,BuiltInCategory.OST_Casework};
    var boxes=new List<string>();var seen=new HashSet<long>();int count=0;
    // Extend only the wall query to the story floor. Other object bounds
    // still use the original three-dimensional search volume.
    var story=(Level)doc.GetElement(Id(LevelId));
    double floor=Math.Min(story.ProjectElevation+.001,low.Z);
    using(var partitionBounds=new Outline(new XYZ(low.X,low.Y,floor),high))
    using(var below=new BoundingBoxIntersectsFilter(partitionBounds))
    using(var wallCategory=new ElementCategoryFilter(BuiltInCategory.OST_Walls))
    using(var partitions=new LogicalAndFilter(wallCategory,below))
    using(var region=new Outline(low,high))
    using(var volume=new BoundingBoxIntersectsFilter(region))
    using(var area=new LogicalOrFilter(volume,partitions))
    using(var kinds=new ElementMulticategoryFilter(categories))
    using(var f=new FilteredElementCollector(doc)){
      foreach(var e in f.WhereElementIsNotElementType().WherePasses(kinds).WherePasses(area)){
        if(++count>2048)throw new Hold(Narrow);
        long id=Key(e.Id);
        if(id==RunId||e.ViewSpecific||e.DesignOption!=null||e.HasPhases()&&!Active(e,phase))continue;
        if(boxes.Count>=512)throw new Hold(Narrow);
        var body=e.get_BoundingBox(null);
        if(id<=0||id>9007199254740991L||!seen.Add(id)||body==null||!body.Transform.IsIdentity||
           body.Min.X>body.Max.X||body.Min.Y>body.Max.Y||body.Min.Z>body.Max.Z)
          throw new Hold("Unmeasured local geometry. Check the affected area before planning.");
        boxes.Add("["+I(id)+","+I(Kind(e))+","+Bound(body.Min,false)+","+Bound(body.Max,true)+"]");
      }
    }
    if(devices.Any(d=>!seen.Contains(d.id)))throw new Hold("Check missing terminal body bounds.");
    return "["+String.Join(",",boxes)+"]";
  }
  public static string Execute(Document doc){
    try{
      var phase=Id(${q.phase}L);
      if(doc.IsFamilyDocument||!(doc.GetElement(phase)is Phase)||!(doc.GetElement(Id(LevelId))is Level))
        throw new Hold("Check host phase and level.");
      var main=new Main(doc,phase);
      var devices=new List<Device>();var held=new List<long>();
      foreach(long id in new long[]{${q.element_ids.map(id=>id+"L").join(",")}}){
        Device device=null;
        try{device=ReadDevice(doc,id,phase,main);}catch(Exception){}
        if(device==null)held.Add(id);else devices.Add(device);
      }
      if(devices.Count==0)throw new Hold("No eligible air terminals. Check same level, phase, service, open upward port, direction, profile and band.");
      var boxes=Scan(doc,phase,main,devices);
      var result="{\"schema\":\"operator.design-input.v1\",\"method\":\"duct_taps\",\"items\":[{\"source\":\"host_bounds\",\"service\":\""+
        main.service+"\",\"levelId\":"+I(LevelId)+",\"phaseId\":"+I(Key(phase))+",\"bandFt\":${JSON.stringify(q.band_ft)},${q.tap_projection_in===undefined?"":`\\"tapProjectionIn\\":${q.tap_projection_in},`}\"main\":"+main.Json()+
        ",\"devices\":["+String.Join(",",devices.Select(d=>d.Json()))+"],\"boxes\":"+boxes+
        ",\"held\":["+String.Join(",",held.Select(k=>I(k)))+"]}]}";
      // ASCII only. Retained native read text is capped at 32768 characters.
      if(result.Length>32768)throw new Hold(Narrow);
      return result;
    }catch(Hold h){return h.note+Review;}
     catch(Exception){return "Could not measure the complete local tap region. Verify host scope and geometry."+Review;}
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
