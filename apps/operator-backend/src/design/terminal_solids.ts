// A family can carry flip controls and drafting extents well outside the
// actual terminal. Retain the original box and add a second measurement.
// Include every positive-volume part, even modeled service clearance.
export const terminalSolids=String.raw`
  sealed class Casing {
    double x=1e7,y=1e7,z=1e7,X=-1e7,Y=-1e7,Z=-1e7;
    int count=0,total=0;
    void Point(XYZ p){
      x=Math.Min(x,p.X);y=Math.Min(y,p.Y);z=Math.Min(z,p.Z);
      X=Math.Max(X,p.X);Y=Math.Max(Y,p.Y);Z=Math.Max(Z,p.Z);
    }
    void Walk(GeometryElement g,int depth){
      if(g==null||depth>6)throw new InvalidOperationException();
      foreach(GeometryObject o in g){
        if(++total>256)throw new InvalidOperationException();
        var gi=o as GeometryInstance;
        if(gi!=null){Walk(gi.GetInstanceGeometry(),depth+1);continue;}
        if(o is Mesh)throw new InvalidOperationException();
        var s=o as Solid;
        if(s==null||s.Faces.Size==0)continue;
        if(Math.Abs(s.Volume)<=1e-9||++count>80)throw new InvalidOperationException();
        var b=s.GetBoundingBox();var a=b.Min;var c=b.Max;var tr=b.Transform;
        foreach(double u in new[]{a.X,c.X})foreach(double v in new[]{a.Y,c.Y})
          foreach(double w in new[]{a.Z,c.Z})Point(tr.OfPoint(new XYZ(u,v,w)));
      }
    }
    public static void Collect(FamilyInstance unit,long id,List<string> found){
      try{
        var g=new Casing();
        using(var opt=new Options{DetailLevel=ViewDetailLevel.Fine})g.Walk(unit.get_Geometry(opt),0);
        if(g.count==0||g.x>=g.X||g.y>=g.Y||g.z>=g.Z)return;
        var b=unit.get_BoundingBox(null);
        if(b==null||!b.Transform.IsIdentity||g.x<b.Min.X-.00001||g.X>b.Max.X+.00001||
          g.y<b.Min.Y-.00001||g.Y>b.Max.Y+.00001||g.z<b.Min.Z-.00001||g.Z>b.Max.Z+.00001)return;
        foreach(Connector p in unit.MEPModel.ConnectorManager.Connectors){
          if(p.Domain!=Domain.DomainHvac||p.ConnectorType!=ConnectorType.End)continue;
          var a=p.Origin;
          if(a.X<g.x-.00001||a.Y<g.y-.00001||a.Z<g.z-.00001||
             a.X>g.X+.00001||a.Y>g.Y+.00001||a.Z>g.Z+.00001)return;
          g.Point(a);
        }
        found.Add("["+I(id)+","+I(g.count)+","+N(g.x)+","+N(g.y)+","+N(g.z)+","+
          N(g.X)+","+N(g.Y)+","+N(g.Z)+"]");
      }catch(Exception){/* No refinement. Keep full family extents. */}
    }
  }
`;
