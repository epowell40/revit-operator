import type { DesignSurveyQuery } from "./survey.js";
import { nearbyCapture, nearbySearch, nearbyReply } from "./mount_options.js";

// The probe is deliberately local. A finish layer can be much closer to the
// user than either the room boundary or a generic assembly's insertion plane.
// Use the same measured surfaces for coverage and interference so a rail,
// folding seat or curtain cannot be filtered out just by its family name.
export function mountFaceBody(q:DesignSurveyQuery) {
  const search=q.step==="mount_options";
  const [x,y,z]=q.origin_ft!;
  const [nx,ny]=q.inward!;
  const [drop,width,depth]=q.clear_below_in??[0,0,0];
  return String.raw`
  const double W=${q.width_in}d, H=${q.height_in}d, Reach=${q.reach_in??4}d, Drop=${drop}d, PathWidth=${width}d, PathDepth=${depth}d;

  // A vector is [across, above center, toward room] in inches.
  // Clip each triangle in the local frame before comparing depth. A body's
  // extrema alone can fill an opening or put the wrong face under a plate.
  static List<double[]> Clip(List<double[]> ring,int axis,double wall,bool lower){
    var output=new List<double[]>();
    if(ring.Count==0)return output;
    var a=ring[ring.Count-1]; double da=a[axis]-wall;
    foreach(var b in ring){
      double db=b[axis]-wall;
      if((da<0&&db>0)||(da>0&&db<0)){
        double t=da/(da-db);
        output.Add(new double[]{a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2])});
      }
      if(lower?db>=0:db<=0)output.Add(b);
      a=b;da=db;
    }
    return output;
  }
  static List<double[]> Window(double[][] tri,double x,double bottom,double top){
    var p=new List<double[]>(tri);
    p=Clip(p,0,-x,true);p=Clip(p,0,x,false);
    return Clip(Clip(p,1,bottom,true),1,top,false);
  }
  static int Mark(double[] a,double[] b,double[] c){
    double u=b[0]-a[0],v=b[1]-a[1],s=c[0]-a[0],t=c[1]-a[1];
    double det=u*t-s*v;
    if(Math.Abs(det)<1e-9)return 0;
    int mask=0;
    // Half a percent inside the edges. Witnesses are a screen, not a
    // guarantee of uninterrupted support between rays.
    for(int i=-2;i<=2;i++)for(int j=-2;j<=2;j++){
      double x=W*0.2475*i-a[0],y=H*0.2475*j-a[1];
      double m=(x*t-y*s)/det,n=(y*u-x*v)/det;
      if(m>=-1e-8&&n>=-1e-8&&m+n<=1.00000001)mask|=1<<((i+2)*5+j+2);
    }
    return mask;
  }
  static void AddTriangle(double[] a,double[] b,double[] c,int body,
      List<double[][]> nearby,List<int> owners,Dictionary<int,int> masks){
${search?nearbyCapture:String.raw`    double lo=Math.Min(a[2],Math.Min(b[2],c[2])),hi=Math.Max(a[2],Math.Max(b[2],c[2]));
    if(hi< -Reach-.01 || lo>Reach+Math.Max(Reach,PathDepth))return;
    double half=Math.Max(W,PathWidth)/2;
    if(Math.Min(a[0],Math.Min(b[0],c[0]))>half||Math.Max(a[0],Math.Max(b[0],c[0]))< -half||
       Math.Min(a[1],Math.Min(b[1],c[1]))>H/2||Math.Max(a[1],Math.Max(b[1],c[1]))< -H/2-Drop)return;
    if(nearby.Count>=45000)throw new InvalidOperationException("Dense patch. Use a smaller scope or inspect a section.");
    nearby.Add(new double[][]{a,b,c});owners.Add(body);
    if(hi-lo>.01||Math.Abs((lo+hi)/2)>Reach)return;
    int hits=Mark(a,b,c);
    if(hits==0)return;
    int bin=(int)Math.Round((lo+hi)*50),prior=0;
    masks.TryGetValue(bin,out prior);masks[bin]=prior|hits;`}
  }
  static void TestBodies(GeometryElement g,Transform map,XYZ origin,XYZ along,XYZ normal,long id,int depth,
      List<double[][]> nearby,List<int> owners,List<string> names,List<int> complete,List<double> depths,int[] counts){
    if(depth>12)throw new InvalidOperationException("Geometry nesting exceeds survey limits.");
    foreach(var obj in g){
      var child=obj as GeometryInstance;
      if(child!=null){
        var sub=child.GetInstanceGeometry();
        if(sub==null)counts[0]++;
        else TestBodies(sub,map,origin,along,normal,id,depth+1,nearby,owners,names,complete,depths,counts);
        continue;
      }
      var direct=obj as Mesh;
      var solid=obj as Solid;
      if(direct==null&&(solid==null||solid.Faces.Size==0))continue;
      if(names.Count>=6000)throw new InvalidOperationException("Too many bodies. Reduce the selection.");
      int key=names.Count;
      names.Add(Source+":"+id+"#"+key);
      var masks=new Dictionary<int,int>();
      var parts=new List<Mesh>();
      if(direct!=null)parts.Add(direct);
      else foreach(Face face in solid.Faces)parts.Add(face.Triangulate());
      foreach(var mesh in parts){
        if(mesh==null||mesh.NumTriangles==0){counts[0]++;continue;}
        counts[1]+=mesh.NumTriangles;
        if(counts[1]>650000||mesh.Vertices.Count>400000)
          throw new InvalidOperationException("Too many triangles. Reduce the selection.");
        var local=new List<double[]>();
        foreach(XYZ vertex in mesh.Vertices){
          XYZ p=map.OfPoint(vertex)-origin;
          local.Add(new double[]{12*p.DotProduct(along),12*p.Z,12*p.DotProduct(normal)});
        }
        for(int i=0;i<mesh.NumTriangles;i++){
          var tri=mesh.get_Triangle(i);
          AddTriangle(local[(int)tri.get_Index(0)],local[(int)tri.get_Index(1)],local[(int)tri.get_Index(2)],
            key,nearby,owners,masks);
        }
      }
      foreach(var pair in masks)if(pair.Value==33554431){
        complete.Add(key);depths.Add(pair.Key/100.0);
      }
    }
  }
  static void Hit(Dictionary<int,double[]> hits,int key,List<double[]> piece,double wall,double depth){
    if(piece.Count==0)return;
    var cut=Clip(Clip(piece,2,wall+.015,true),2,wall+depth,false);
    if(cut.Count==0)return;
    double[] span;
    if(!hits.TryGetValue(key,out span)){
      span=new double[]{1e9,-1e9,1e9,-1e9};
      hits.Add(key,span);
    }
    foreach(var p in cut){
      span[0]=Math.Min(span[0],p[1]);span[1]=Math.Max(span[1],p[1]);
      span[2]=Math.Min(span[2],p[2]-wall);span[3]=Math.Max(span[3],p[2]-wall);
    }
  }
  static string Hits(Dictionary<int,double[]> hits,List<string> names){
    return "{\"bodies\":"+hits.Count+",\"examples\":"+List(hits.OrderBy(kv=>kv.Key).Take(6).Select(kv=>
      "{\"id\":"+Q(names[kv.Key])+",\"relativeZIn\":["+N(kv.Value[0])+","+N(kv.Value[1])+
      "],\"projectionIn\":["+N(kv.Value[2])+","+N(kv.Value[3])+"]}"))+"}";
  }
${search?nearbySearch:""}  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null)return "Unavailable direct link.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Check the source level and phase.";
    var origin=new XYZ(${x}d,${y}d,${z}d);
    var normal=new XYZ(${nx}d,${ny}d,0).Normalize();
    var along=normal.CrossProduct(XYZ.BasisZ);
    double above=origin.Z-map.OfPoint(new XYZ(0,0,level.ProjectElevation)).Z;
    if(above< -1||above>32)return "Center outside the expected level band. Check host XYZ.";
    var nearby=new List<double[][]>();var owners=new List<int>();
    var names=new List<string>();var complete=new List<int>();var depths=new List<double>();
    int[] counts={0,0};${search?"int supports=0;":""}
    using(var opt=new Options()){
      foreach(long key in new long[]{${q.element_ids!.map(k=>k+"L").join(",")}}){
        var e=d.GetElement(Id(key));
        if(!(e is Wall||e is FamilyInstance)||!Current(e,phase))
          return "Missing, out-of-phase or unsupported element: "+key;
        var g=e.get_Geometry(opt);
        if(g==null)return "Visible geometry unavailable: "+key;
        int before=names.Count;
        TestBodies(g,map,origin,along,normal,key,0,nearby,owners,names,complete,depths,counts);
        if(before==names.Count)return "No mesh or solid geometry: "+key;${search?"\n        if(before==0)supports=names.Count;":""}
      }
      string context="{\"source\":"+Source+",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+",\"originFt\":"+Pt(origin)+
        ",\"inward\":"+XY(normal)+",\"relativeToLevelIn\":"+N(above*12)+",\"plateIn\":["+N(W)+","+N(H)+"],\"reachIn\":"+N(Reach)+
        ",\"belowIn\":["+N(Drop)+","+N(PathWidth)+","+N(PathDepth)+"],\"detail\":"+Q(opt.DetailLevel.ToString())+
        ",\"geometryGaps\":"+counts[0]+",\"bodies\":"+names.Count+",\"triangles\":"+counts[1]+
${search?String.raw`        ",\"scope\":\"Area and sample check per body. Signed offset is positive toward room. Confirm all relevant geometry was selected.\"";
${nearbyReply}`:String.raw`        ",\"candidates\":"+depths.Count+",\"scope\":\"25 plane samples per body. Signed offset in inches toward room. Only selected visible surfaces. Check finish identity, holes, other services, backing, motion and reach separately.\"";
      if(counts[0]>0||depths.Count==0)return context+",\"status\":\"hold\",\"reason\":"+
        Q(counts[0]>0?"Incomplete geometry.":"No common plane under the plate.")+"}";
      var first=depths.Max();
      int at=depths.IndexOf(first);
      int competing=depths.Count(value=>Math.Abs(value-first)<.015);
      var face=new Dictionary<int,double[]>();
      var path=new Dictionary<int,double[]>();
      bool dropChecked=Drop>0;
      for(int i=0;i<nearby.Count;i++){
        Hit(face,owners[i],Window(nearby[i],W/2,-H/2,H/2),first,Reach);
        if(dropChecked)Hit(path,owners[i],Window(nearby[i],PathWidth/2,-H/2-Drop,-H/2),first,PathDepth);
      }
      var candidate=origin+normal*(first/12);
      bool conflict=competing>1||face.Count!=0||path.Count!=0;
      return Bound(context+",\"status\":"+Q(conflict?"hold":"review")+",\"planeBody\":"+Q(names[complete[at]])+
        ",\"surfaceIn\":"+N(first)+",\"signedPrecisionIn\":0.01,\"coincident\":"+competing+
        ",\"candidateFt\":"+Pt(candidate)+",\"plateHits\":"+Hits(face,names)+
        ",\"belowHits\":"+(dropChecked?Hits(path,names):"null")+
        ",\"action\":\"Check the frontmost plane against the intended wall. Sampled positions are not permission to move. The first 0.015 in beyond the plane is a numerical margin. Verify actual device geometry and any cord path in section.\"}");`}
    }
  }
}`;
}
