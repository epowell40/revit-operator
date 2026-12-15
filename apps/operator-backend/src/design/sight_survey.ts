import type {DesignSurveyQuery} from "./survey.js";

// Sample against actual model surfaces as a check on the route study's
// simplified vertical barriers. Intersections are geometry, including glass.
// Never infer transparency, lens direction or continuity between samples.
export function sightBody(q:DesignSurveyQuery){
  const xyz=(points:number[][])=>points.map(p=>"new XYZ("+p.map(n=>n+"d").join(",")+")").join(",");
  return String.raw`
  static double[] V(XYZ p){return new double[]{p.X,p.Y,p.Z};}
  // Two-sided triangle against the open observer-to-lens segment.
  static bool Crosses(double[] o,double[] t,double[] a,double[] b,double[] c){
    double u=b[0]-a[0],v=b[1]-a[1],w=b[2]-a[2];
    double m=c[0]-a[0],n=c[1]-a[1],p=c[2]-a[2];
    double dx=t[0]-o[0],dy=t[1]-o[1],dz=t[2]-o[2];
    double i=dy*p-dz*n,j=dz*m-dx*p,k=dx*n-dy*m,det=u*i+v*j+w*k;
    if(Math.Abs(det)<1e-10)return false;
    double x=o[0]-a[0],y=o[1]-a[1],z=o[2]-a[2],r=(x*i+y*j+z*k)/det;
    if(r< -1e-8||r>1.00000001)return false;
    double h=y*w-z*v,l=z*u-x*w,g=x*v-y*u,s=(dx*h+dy*l+dz*g)/det;
    if(s< -1e-8||r+s>1.00000001)return false;
    double along=(m*h+n*l+p*g)/det;
    return along>.000001&&along<.999999;
  }
  static void Probe(Mesh mesh,long material,List<double[]> eyes,List<double[]> lamps,
      Dictionary<long,bool[]> hits,int[] work){
    if(mesh==null||mesh.NumTriangles==0){work[0]++;return;}
    work[1]+=mesh.NumTriangles;
    if(work[1]>360000||work[1]*eyes.Count*lamps.Count>32000000)
      throw new InvalidOperationException("Dense sightline geometry. Reduce path, targets or selected elements.");
    var vertices=mesh.Vertices.Select(V).ToList();
    bool[] found;
    if(!hits.TryGetValue(material,out found)){
      found=new bool[eyes.Count*lamps.Count];hits.Add(material,found);
    }
    for(int h=0;h<mesh.NumTriangles;h++){
      var tri=mesh.get_Triangle(h);
      var a=vertices[(int)tri.get_Index(0)];
      var b=vertices[(int)tri.get_Index(1)];
      var c=vertices[(int)tri.get_Index(2)];
      for(int j=0;j<lamps.Count;j++)for(int i=0;i<eyes.Count;i++){
        int index=j*eyes.Count+i;
        if(!found[index]&&Crosses(eyes[i],lamps[j],a,b,c))found[index]=true;
      }
    }
  }
  static void Trace(GeometryElement geometry,int depth,List<double[]> eyes,List<double[]> lamps,
      Dictionary<long,bool[]> hits,int[] work){
    if(depth>12)throw new InvalidOperationException("Nested sightline geometry.");
    if(geometry==null){work[0]++;return;}
    foreach(var obj in geometry){
      var child=obj as GeometryInstance;
      if(child!=null)Trace(child.GetInstanceGeometry(),depth+1,eyes,lamps,hits,work);
      else if(obj is Mesh)Probe((Mesh)obj,-1L,eyes,lamps,hits,work);
      else if(obj is Solid)foreach(Face f in ((Solid)obj).Faces)
        Probe(f.Triangulate(),Key(f.MaterialElementId),eyes,lamps,hits,work);
    }
  }
  static string Runs(bool[] hits,int first,int count){
    var runs=new List<string>();
    for(int i=0;i<count;i++)if(hits[first+i]){
      int a=i;
      while(i+1<count&&hits[first+i+1])i++;
      runs.Add("["+a+","+i+"]");
    }
    return List(runs);
  }
  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null||Math.Abs(map.BasisZ.Z-1)>.0000001)return "Check source and level plane.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Check the selected source, level and phase.";
    double floor=map.OfPoint(new XYZ(0,0,level.ProjectElevation)).Z,eye=floor+${q.height_in}d/12;
    var walk=new XYZ[]{${xyz(q.walk_ft!.map(p=>[...p,0]))}};
    var lights=new XYZ[]{${xyz(q.targets_ft!)}};
    if(lights.Any(p=>p.Z<=floor||p.Z>floor+30))return "Check absolute target Z and floor.";
    var inverse=map.Inverse;
    var eyes=new List<double[]>();
    var lamps=lights.Select(v=>V(inverse.OfPoint(v))).ToList();
    var station=new List<string>();
    double distance=0;
    for(int j=1;j<walk.Length;j++){
      var a=walk[j-1];
      var leg=walk[j]-a;
      double len=leg.GetLength();
      int count=(int)Math.Ceiling(len*12/${q.spacing_in??12}d);
      for(int k=j==1?0:1;k<=count;k++){
        double u=(double)k/count;
        var p=a+leg*u;
        eyes.Add(V(inverse.OfPoint(new XYZ(p.X,p.Y,eye))));
        station.Add(N(distance+u*len));
      }
      distance+=len;
    }
    var keys=new HashSet<long>(new long[]{${(q.element_ids??[]).map(k=>k+"L").join(",")}});
    var all=eyes.Concat(lamps).ToList();
    if(eyes.Count>192||all.Any(p=>Math.Abs(p[0]-eyes[0][0])>160||Math.Abs(p[1]-eyes[0][1])>160))
      return "Reduce target extent to the local walk.";
    var min=new XYZ(all.Min(v=>v[0])-.01,all.Min(v=>v[1])-.01,all.Min(v=>v[2])-.01);
    var max=new XYZ(all.Max(v=>v[0])+.01,all.Max(v=>v[1])+.01,all.Max(v=>v[2])+.01);
    var pool=new FilteredElementCollector(d).WhereElementIsNotElementType()
      .WherePasses(new BoundingBoxIntersectsFilter(new Outline(min,max)))
      .Where(e=>!(e is SpatialElement)&&e.Category!=null&&e.Category.CategoryType==CategoryType.Model&&
         (keys.Count==0||keys.Contains(Key(e.Id)))).OrderBy(e=>Key(e.Id)).ToList();
    if(pool.Count>320)return "Reduce sightline extent or select specific obstacles.";
    int measured=0,excluded=0;
    int[] work={0,0};
    var rows=new List<string>();
    var gaps=new List<string>();
    using(var opt=new Options()){
      foreach(var e in pool){
        if(e is RevitLinkInstance||!Current(e,phase)){excluded++;continue;}
        var hits=new Dictionary<long,bool[]>();
        int count=work[1],missing=work[0];
        Trace(e.get_Geometry(opt),0,eyes,lamps,hits,work);
        if(work[1]==count||work[0]>missing)gaps.Add(Key(e.Id).ToString());
        if(work[1]!=count)measured++;
        foreach(var part in hits.OrderBy(v=>v.Key)){
          if(!part.Value.Any(hit=>hit))continue;
          var material=d.GetElement(Id(part.Key)) as Material;
          var runs=Enumerable.Range(0,lamps.Count).Select(j=>Runs(part.Value,j*eyes.Count,eyes.Count));
          rows.Add("{\"id\":"+Key(e.Id)+",\"category\":"+Q(e.Category.Name,80)+",\"materialId\":"+part.Key+
            ",\"material\":"+Q(material==null?"":material.Name,80)+",\"hits\":"+List(runs)+"}");
        }
      }
    }
    if(keys.Count>0&&(pool.Count!=keys.Count||excluded>0))return "Selected obstacles missing, excluded or outside the search window.";
    return Bound("{\"schema\":\"operator.sightlines.v1\",\"source\":"+Source+",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+
      ",\"floorFt\":"+N(floor)+",\"eyeFt\":"+N(eye)+",\"targetsFt\":"+List(lights.Select(Pt))+
      ",\"walkFt\":"+List(walk.Select(XY))+",\"spacingIn\":${q.spacing_in??12},\"selectedOnly\":"+(keys.Count==0?"false":"true")+",\"measured\":"+measured+",\"excluded\":"+excluded+
      ",\"triangles\":"+work[1]+",\"geometryGaps\":"+List(gaps)+",\"stationsFt\":"+List(station)+",\"intersections\":"+List(rows)+
      ",\"limits\":\"hits by target in order, inclusive zero-based sample ranges along walk. Model surfaces including glass. One source. Review doors, gaps, links, level, host, facing and between samples. No visibility determination.\"}");
  }
}`;
}
