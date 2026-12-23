// Nearby open duct ends are a clue for a drawing review. They never
// appear in the physical reference list. The analyzer keeps both versions.
export const nearbyDuctEnds = String.raw`
  static bool MatchingFace(Connector a,Connector b){
    if(a.Shape!=b.Shape)return false;
    if(a.Shape==ConnectorProfileType.Round)
      return a.Radius>0&&Math.Abs(a.Radius-b.Radius)<.00001;
    if(a.Shape!=ConnectorProfileType.Rectangular||a.Width<=0||a.Height<=0)return false;
    double align=Math.Abs(a.CoordinateSystem.BasisX.DotProduct(b.CoordinateSystem.BasisX));
    return (align>.9998&&Math.Abs(a.Width-b.Width)<.00001&&Math.Abs(a.Height-b.Height)<.00001)||
      (align<.0175&&Math.Abs(a.Width-b.Height)<.00001&&Math.Abs(a.Height-b.Width)<.00001);
  }
  static void Nearby(Document d,Phase phase,Connector c,HashSet<long> seen,Queue<long> queue,
    SortedSet<string> candidates,ref int probes,ref bool held){
    if(c.ConnectorType==ConnectorType.Curve||c.IsConnected)return;
    if(++probes>72){held=true;return;}
    var axis=c.CoordinateSystem.BasisZ;
    var v=new XYZ(.51,.51,.51);
    var cats=new[]{BuiltInCategory.OST_DuctCurves,BuiltInCategory.OST_DuctFitting,
      BuiltInCategory.OST_DuctAccessory,BuiltInCategory.OST_DuctTerminal,BuiltInCategory.OST_FlexDuctCurves};
    using(var box=new Outline(c.Origin-v,c.Origin+v))
    using(var filter=new BoundingBoxIntersectsFilter(box))
    using(var types=new ElementMulticategoryFilter(cats))
    using(var fc=new FilteredElementCollector(d)){
      int checkedOwners=0;
      foreach(var e in fc.WhereElementIsNotElementType().WherePasses(types).WherePasses(filter)){
        if(++checkedOwners>80){held=true;break;}
        var id=Key(e.Id);
        if(id==Key(c.Owner.Id)||!Current(e,phase))continue;
        foreach(var b in Ports(e)){
          if(b.ConnectorType==ConnectorType.Curve||b.IsConnected||Classification(b)!=Service||!MatchingFace(c,b))continue;
          var delta=b.Origin-c.Origin;
          var length=delta.GetLength()*12;
          var other=b.CoordinateSystem.BasisZ;
          // Canonical from either side even when the faces are slightly skew.
          var cross=Math.Max(delta.CrossProduct(axis).GetLength(),delta.CrossProduct(other).GetLength())*12;
          var dot=axis.DotProduct(other);
          if(length>6||cross>1.5||dot>-.9998)continue;
          double first=delta.DotProduct(axis)*12, second=-delta.DotProduct(other)*12;
          string p="["+Key(c.Owner.Id)+","+c.Id+"]",q="["+id+","+b.Id+"]";
          if(Key(c.Owner.Id)>id){var temp=p;p=q;q=temp;double t=first;first=second;second=t;}
          var entry="["+p+","+q+","+N(length)+","+N(cross)+","+N(dot)+","+N(first)+","+N(second)+"]";
          if(candidates.Contains(entry))continue;
          if(candidates.Count>=16||seen.Count>=512){held=true;continue;}
          candidates.Add(entry);
          if(seen.Add(id))queue.Enqueue(id);
        }
      }
    }
  }
`;
