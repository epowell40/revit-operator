// Shared physical model scope for access prisms and rigid-body comparisons.
// Revit's drawing aids can be returned by geometric collectors.
export const solidScope=String.raw`
  static IEnumerable<XYZ> Corners(BoundingBoxXYZ b){
    foreach(var x in new[]{b.Min.X,b.Max.X})
    foreach(var y in new[]{b.Min.Y,b.Max.Y})
    foreach(var z in new[]{b.Min.Z,b.Max.Z})yield return b.Transform.OfPoint(new XYZ(x,y,z));
  }
  static bool Eligible(Element e,Phase p){
    if(e==null||e.ViewSpecific||e is RevitLinkInstance||e is SpatialElement||e is Level||e is Grid||
      e is ReferencePlane||e is CurveElement||e is BasePoint||e.DesignOption!=null)return false;
    if(e.Category!=null&&(e.Category.CategoryType!=CategoryType.Model||
       Key(e.Category.Id)==(long)BuiltInCategory.OST_Cameras||Key(e.Category.Id)==(long)BuiltInCategory.OST_SectionBox))return false;
    // Revit's fabrication, tray, duct and pipe center lines can appear in the
    // model collector as separate objects. Filter only the built-in graphics.
    if(e.Category!=null&&Key(e.Category.Id)<0){
      string key=((BuiltInCategory)Key(e.Category.Id)).ToString();
      if(key.EndsWith("CenterLine",StringComparison.OrdinalIgnoreCase)||key=="OST_CenterLines")return false;
    }
    return !e.HasPhases()||Current(e,p);
  }
`;
