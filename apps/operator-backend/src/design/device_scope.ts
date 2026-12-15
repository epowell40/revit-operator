import type { DesignSurveyQuery } from "./survey.js";

// A verified insertion band in host feet can be requested for face-based
// devices whose schedule level is empty or inconsistent across families.
export function deviceScope(q:DesignSurveyQuery){
  return String.raw`
  static long OnLevel(Element e){
    long id=Key(e.LevelId);
    if(id>0)return id;
    foreach(var b in new[]{BuiltInParameter.INSTANCE_SCHEDULE_ONLY_LEVEL_PARAM,BuiltInParameter.SCHEDULE_LEVEL_PARAM,
      BuiltInParameter.FAMILY_LEVEL_PARAM,BuiltInParameter.INSTANCE_REFERENCE_LEVEL_PARAM}){
      var p=e.get_Parameter(b);
      if(p!=null&&p.StorageType==StorageType.ElementId&&Key(p.AsElementId())>0)return Key(p.AsElementId());
    }
    var inst=e as FamilyInstance;
    return inst!=null&&inst.Host is Level?Key(inst.Host.Id):-1L;
  }
  static XYZ Origin(Element e){
    var point=e.Location as LocationPoint;
    if(point!=null)return point.Point;
    var run=e.Location as LocationCurve;
    return run!=null&&run.Curve!=null&&run.Curve.IsBound?run.Curve.Evaluate(0.5,true):null;
  }
  // Match the height actually sent by Pt. A round-off error at a level
  // plane must not put a device in both bands or in the previous story.
  static double SurveyHeight(XYZ p){return double.Parse(N(p.Z),CultureInfo.InvariantCulture);}
  static bool Selected(Element e,Transform map){
    ${q.band_ft?String.raw`var location=Origin(e);
    if(location==null)return false;
    double height=SurveyHeight(map.OfPoint(location));
    return height>=${q.band_ft[0]}d&&height<${q.band_ft[1]}d;`:"return OnLevel(e)==LevelKey;"}
  }
`;
}
