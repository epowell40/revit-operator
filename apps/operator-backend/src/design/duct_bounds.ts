// Shared by the host main search and tap study. A positive RunId skips
// only the assigned main, never unconfirmed obstacles.
export function hostDuctBounds(old:boolean){
  return String.raw`  sealed class Hold:Exception {public string note;public Hold(string s){note=s;}}
  static ElementId Id(long x){return new ElementId(${old?"checked((int)x)":"x"});}
  static long Key(ElementId i){return i==null?-1:i.${old?"IntegerValue":"Value"};}
  static string I(long x){return x.ToString(CultureInfo.InvariantCulture);}
  static string N(double x){
    if(!(Math.Abs(x)<=10000000))throw new Hold("Check dimensions and host feet.");
    return x.ToString("0.######",CultureInfo.InvariantCulture);
  }
  static bool Active(Element e,ElementId phase){
    if(e==null||e.ViewSpecific||e.DesignOption!=null||!e.HasPhases())return false;
    var p=e.GetPhaseStatus(phase);
    return p==ElementOnPhaseStatus.New||p==ElementOnPhaseStatus.Existing;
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
  static string ReadBounds(Document doc,ElementId phase,XYZ low,XYZ high,long RunId,HashSet<long> seen){
    var categories=new[]{BuiltInCategory.OST_DuctInsulations,BuiltInCategory.OST_PipeInsulations,
      BuiltInCategory.OST_Walls,BuiltInCategory.OST_Ceilings,BuiltInCategory.OST_Floors,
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
    var boxes=new List<string>();int count=0;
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
        if(RunId>0&&id==RunId||e.ViewSpecific||e.DesignOption!=null||e.HasPhases()&&!Active(e,phase))continue;
        if(boxes.Count>=512)throw new Hold(Narrow);
        var body=e.get_BoundingBox(null);
        if(id<=0||id>9007199254740991L||!seen.Add(id)||body==null||!body.Enabled||!body.Transform.IsIdentity||
           body.Min.X>body.Max.X||body.Min.Y>body.Max.Y||body.Min.Z>body.Max.Z)
          throw new Hold("Unmeasured local geometry. Check the affected area before planning.");
        boxes.Add("["+I(id)+","+I(Kind(e))+","+Bound(body.Min,false)+","+Bound(body.Max,true)+"]");
      }
    }
    return "["+String.Join(",",boxes)+"]";
  }`;
}
