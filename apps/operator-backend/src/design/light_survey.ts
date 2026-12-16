import type { DesignSurveyQuery } from "./survey.js";

// Report assignment evidence only. A Revit family can have a default point
// source, a mismatched web, or no light at all. A project parameter isn't a
// license to read an arbitrary local path.
export function lightBody(q:DesignSurveyQuery){
  return String.raw`
  static string Leaf(string s){
    return (s??"").Replace('\\','/').Split('/').Last().Trim();
  }
  static string Text(Element e,BuiltInParameter key){
    var p=e==null?null:e.get_Parameter(key);
    return p==null||!p.HasValue?"":p.StorageType==StorageType.String?p.AsString()??"":p.AsValueString()??"";
  }
  static string Photometry(Document d,FamilyInstance f,int count){
    var t=f.Symbol;
    string status="unresolved",distribution="",file="",intensity="",tilt="null";
    try{
      using(var lt=Autodesk.Revit.DB.Lighting.LightType.GetLightTypeFromInstance(d,f.Id)){
        if(lt==null){status="no_light_type";}
        else{
          var light=lt.GetLightDistribution();
          var web=light as Autodesk.Revit.DB.Lighting.PhotometricWebLightDistribution;
          // Use explicit API families. Reflection is unavailable to a native read.
          distribution=light==null?"":web!=null?"PhotometricWebLightDistribution":
            light is Autodesk.Revit.DB.Lighting.SphericalLightDistribution?"SphericalLightDistribution":
            light is Autodesk.Revit.DB.Lighting.HemisphericalLightDistribution?"HemisphericalLightDistribution":
            light is Autodesk.Revit.DB.Lighting.SpotLightDistribution?"SpotLightDistribution":"other";
          var basis=lt.GetInitialIntensity();
          intensity=basis==null?"":
            basis is Autodesk.Revit.DB.Lighting.InitialFluxIntensity?"InitialFluxIntensity":
            basis is Autodesk.Revit.DB.Lighting.InitialWattageIntensity?"InitialWattageIntensity":
            basis is Autodesk.Revit.DB.Lighting.InitialLuminousIntensity?"InitialLuminousIntensity":
            basis is Autodesk.Revit.DB.Lighting.InitialIlluminanceIntensity?"InitialIlluminanceIntensity":"other";
          if(web!=null){
            file=Leaf(web.PhotometricWebFile);
            tilt=N(web.TiltAngle);
            status=file==""?"web_not_named":"web_named";
          }else if(light!=null)status="non_web";
        }
      }
    }catch{status="unresolved";}
    var cached=t.get_Parameter(BuiltInParameter.FBX_LIGHT_PHOTOMETRIC_FILE_CACHE);
    var embedded=cached!=null&&cached.HasValue;
    // Revit can report HasValue for an empty photometric cache.
    string units=embedded&&cached.StorageType==StorageType.String
      ? (cached.AsString()??"").Length.ToString(System.Globalization.CultureInfo.InvariantCulture) : "null";
    return "{\"typeId\":"+Key(t.Id)+",\"sample\":"+Key(f.Id)+",\"instances\":"+count+
      ",\"family\":"+Q(t.FamilyName,140)+",\"name\":"+Q(t.Name,140)+
      ",\"typeMark\":"+Q(Value(t,BuiltInParameter.ALL_MODEL_TYPE_MARK),80)+
      ",\"manufacturer\":"+Q(Text(t,BuiltInParameter.ALL_MODEL_MANUFACTURER),140)+
      ",\"model\":"+Q(Text(t,BuiltInParameter.ALL_MODEL_MODEL),140)+
      ",\"status\":"+Q(status)+",\"distribution\":"+Q(distribution)+",\"web\":"+Q(file)+
      ",\"parameterWeb\":"+Q(Leaf(Text(t,BuiltInParameter.FBX_LIGHT_PHOTOMETRIC_FILE)))+
      ",\"cacheParameterHasValue\":"+(embedded?"true":"false")+",\"cacheCodeUnits\":"+units+",\"tiltRadians\":"+tilt+
      ",\"intensityInput\":"+Q(intensity)+",\"flux\":"+Q(Text(t,BuiltInParameter.FBX_LIGHT_LIMUNOUS_FLUX),80)+
      ",\"lossFactor\":"+Q(Text(t,BuiltInParameter.FBX_LIGHT_TOTAL_LIGHT_LOSS),80)+"}";
  }
  static string Fixture(FamilyInstance f,Transform map){
    var loc=f.Location as LocationPoint;
    var tr=map.Multiply(f.GetTransform());
    return "{\"id\":"+Key(f.Id)+",\"typeId\":"+Key(f.GetTypeId())+
      ",\"parent\":"+(f.SuperComponent==null?-1L:Key(f.SuperComponent.Id))+
      ",\"insertionFt\":"+Pt(loc==null?null:map.OfPoint(loc.Point))+
      ",\"xAxis\":"+Pt(tr.BasisX)+",\"yAxis\":"+Pt(tr.BasisY)+",\"zAxis\":"+Pt(tr.BasisZ)+"}";
  }
  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null)return "Unavailable direct link. Check sources.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Wrong level or phase in this source. Check sources.";
    var active=new FilteredElementCollector(d).OfCategory(BuiltInCategory.OST_LightingFixtures)
      .WhereElementIsNotElementType().OfType<FamilyInstance>().Where(e=>Current(e,phase)).ToList();
    var fixtures=active.Where(e=>Selected(e,map)).OrderBy(e=>Key(e.Id)).ToList();
    var types=fixtures.GroupBy(e=>Key(e.GetTypeId())).OrderBy(g=>g.Key).ToList();
    var header="{\"source\":"+Source+",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+
      ",\"bandFt\":${q.band_ft?JSON.stringify(q.band_ft):"null"},\"activeInSource\":"+active.Count+
      ",\"noLevelInSource\":"+active.Count(e=>OnLevel(e)<=0)+
      ",\"unlocatedInSource\":"+active.Count(e=>!(e.Location is LocationPoint))+
      ",\"instances\":"+fixtures.Count+",\"types\":"+types.Count+",\"offset\":"+Offset;
    ${q.step==="light_types"?String.raw`return Bound(header+",\"schema\":\"operator.light-types.v1\",\"rows\":"+
      List(types.Skip(Offset).Take(Limit).Select(g=>Photometry(d,g.First(),g.Count())))+"}");`:
      String.raw`return Bound(header+",\"schema\":\"operator.light-instances.v1\",\"rows\":"+
      List(fixtures.Skip(Offset).Take(Limit).Select(f=>Fixture(f,map)))+"}");`}
  }
}
`;
}
