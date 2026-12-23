// Included in the same read as rigid cuts to avoid another trip through Revit.
export const serviceShapes=String.raw`
  static double Straight(Connector port){
    try{
      var duct=Other(port) as Duct;
      if(duct==null||duct.IsPlaceholder)return 0;
      var line=((LocationCurve)duct.Location).Curve as Line;
      if(line==null||!line.IsBound)return 0;
      var u=port.CoordinateSystem.BasisZ.Normalize();
      if(Math.Abs(line.Direction.DotProduct(u))<.999999||line.Distance(port.Origin)>.0001)return 0;
      double room=line.Length;
      bool joined=false;
      foreach(Connector c in duct.ConnectorManager.Connectors){
        if(c.ConnectorType==ConnectorType.Logical||c.Domain!=Domain.DomainHvac)continue;
        var d=c.Origin.Subtract(port.Origin);
        if(c.ConnectorType==ConnectorType.End&&d.GetLength()<.0001&&c.IsConnectedTo(port)){
          joined=true;continue;
        }
        room=Math.Min(room,d.DotProduct(u));
      }
      return joined?Math.Max(0,room):0;
    }catch(Exception){return 0;}
  }
  static string Unit(FamilyInstance f,ElementId level){
    Check(f!=null&&f.LevelId==level&&f.Category!=null&&
          K(f.Category.Id)==(long)BuiltInCategory.OST_MechanicalEquipment);
    var list=Ends(f.MEPModel.ConnectorManager);
    var a=list.Single(c=>c.Direction==FlowDirectionType.In);
    var b=list.Single(c=>c.Direction==FlowDirectionType.Out);
    Check(a.Shape==ConnectorProfileType.Round&&b.Shape==ConnectorProfileType.Rectangular);
    Check(a.DuctSystemType==DuctSystemType.SupplyAir&&b.DuctSystemType==DuctSystemType.SupplyAir);
    var bb=f.get_BoundingBox(null);
    Check(bb!=null&&bb.Transform.IsIdentity);
    var u=b.Origin.Subtract(a.Origin).Normalize();
    bool inline=a.CoordinateSystem.BasisZ.Normalize().DotProduct(u)<-.999999&&
                b.CoordinateSystem.BasisZ.Normalize().DotProduct(u)>.999999;
    var axis=XYZ.BasisZ.CrossProduct(u);
    var frame=b.CoordinateSystem;
    double width=axis.GetLength()<.000001?Math.Max(b.Width,b.Height):
      Math.Abs(axis.Normalize().DotProduct(frame.BasisX))*b.Width+Math.Abs(axis.Normalize().DotProduct(frame.BasisY))*b.Height;
    return "["+I(K(f.Id))+","+Loc(a.Origin)+","+Loc(b.Origin)+","+Loc(bb.Min)+","+Loc(bb.Max)+","+
           N(a.Radius*24)+","+N(width*12)+","+N(inline?Straight(a):0)+","+N(inline?Straight(b):0)+"]";
  }
  static string Flexible(FlexDuct f,ElementId level,out string tips){
    Check(f.LevelId==level);
    var ends=Ends(f.ConnectorManager);
    var a=ends[0];var b=ends[1];
    Check(a.Shape==ConnectorProfileType.Round&&b.Shape==a.Shape&&Math.Abs(a.Radius-b.Radius)<.00001);
    var path=((LocationCurve)f.Location).Curve;Check(path.IsBound);
    bool rev=path.GetEndPoint(0).DistanceTo(b.Origin)<.0001;
    Check(path.GetEndPoint(rev?1:0).DistanceTo(a.Origin)<.0001&&path.GetEndPoint(rev?0:1).DistanceTo(b.Origin)<.0001);
    var pts=new List<string>();
    for(int i=0;i<=8;i++)pts.Add("["+Loc(path.Evaluate((rev?8-i:i)/8.0,true))+"]");
    var sys=a.DuctSystemType;
    Check(sys==b.DuctSystemType);
    string kind=sys==DuctSystemType.SupplyAir?"S":sys==DuctSystemType.ReturnAir?"R":sys==DuctSystemType.ExhaustAir?"E":"?";
    int mask=(Other(a)==null?1:0)+(Other(b)==null?2:0);
    int open=mask==3?2:mask==0?0:1;
    tips=mask==0?null:"["+I(K(f.Id))+","+I(mask)+"]";
    return "["+I(K(f.Id))+",\""+kind+"\","+N(path.Length)+","+N(24*a.Radius)+","+I(open)+",["+String.Join(",",pts)+"]]";
  }
`;
