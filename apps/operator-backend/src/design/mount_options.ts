// Optional local search for an exposed mounting surface on a named assembly.
// No wall selection, movement, height change, pathway or clearance approval.
// The math runs in the same local inch frame as the single-point measurement.
export const nearbyCapture = String.raw`    double span=2*Reach+W+4;
    if(Math.Min(a[0],Math.Min(b[0],c[0]))>span||Math.Max(a[0],Math.Max(b[0],c[0]))< -span||
       Math.Min(a[1],Math.Min(b[1],c[1]))>H/2||Math.Max(a[1],Math.Max(b[1],c[1]))< -H/2||
       Math.Min(a[2],Math.Min(b[2],c[2]))>span||Math.Max(a[2],Math.Max(b[2],c[2]))< -span)return;
    if(nearby.Count>=12000)throw new InvalidOperationException("Dense selection. Reduce elements or reach.");
    nearby.Add(new double[][]{a,b,c});owners.Add(body);`;

export const nearbySearch = String.raw`  // Use continuous centerline intervals to nominate positions, then
  // retest the entire rectangle at each position. At most one hint from
  // each interval. Do not use holes, a rear layer or a neighboring object.
  static void CrossSection(double[][] t,int owner,Dictionary<string,List<double[]>> runs){
    double ux=0,ud=0,length=0;
    for(int i=0;i<3;i++){
      var a=t[i];var b=t[(i+1)%3];
      double x=b[0]-a[0],d=b[2]-a[2],len=Math.Sqrt(x*x+d*d);
      if(len>length){length=len;ux=x;ud=d;}
    }
    if(length<.01)return;
    double sign=ux<0?-1:1,nx=-sign*ud/length,nd=sign*ux/length;
    if(nd<.8660254)return;
    double depth=t[0][0]*nx+t[0][2]*nd;
    if(Math.Abs(depth)>Reach+.0001)return;
    double lo=1e9,hi=-1e9;
    for(int i=0;i<3;i++){
      var a=t[i];var b=t[(i+1)%3];
      if(Math.Abs(a[0]*nx+a[2]*nd-depth)>.001)return;
      double u=a[0]*nd-a[2]*nx;
      if(Math.Abs(a[1])<1e-7){lo=Math.Min(lo,u);hi=Math.Max(hi,u);}
      if(a[1]*b[1]<0){
        u+=((b[0]-a[0])*nd-(b[2]-a[2])*nx)*a[1]/(a[1]-b[1]);
        lo=Math.Min(lo,u);hi=Math.Max(hi,u);
      }
    }
    if(hi-lo<1e-7)return;
    string k=owner+":"+Math.Round(nx*10000)+":"+Math.Round(depth*100);
    List<double[]> intervals;
    if(!runs.TryGetValue(k,out intervals)){
      if(runs.Count>=192)throw new InvalidOperationException("Many possible faces. Narrow the selection.");
      intervals=new List<double[]>();runs.Add(k,intervals);
    }
    intervals.Add(new double[]{lo,hi,owner,nx,nd,depth});
  }
  static double PolygonArea(List<double[]> p){
    double a=0;
    for(int i=0;i<p.Count;i++){
      var x=p[i];var y=p[(i+1)%p.Count];a+=x[0]*y[1]-y[0]*x[1];
    }
    return Math.Abs(a)/2;
  }
  static bool Unobstructed(List<double[][]> tris,List<int> owners,int body,
        double nx,double nd,double depth,double s){
    double area=0,front=Math.Max(4,Reach-depth+4);int mask=0;
    for(int i=0;i<tris.Count;i++){
      var t=tris[i];var v=new double[3][];
      double min=1e9,max=-1e9;
      for(int j=0;j<3;j++){
        var p=t[j];double d=p[0]*nx+p[2]*nd-depth;
        min=Math.Min(min,d);max=Math.Max(max,d);
        v[j]=new double[]{p[0]*nd-p[2]*nx-s,p[1],d};
      }
      if(max<-.01||min>front)continue;
      var piece=Window(v,W/2,-H/2,H/2);
      if(piece.Count==0)continue;
      if(min>=-.01&&max<=.01){
        double part=PolygonArea(piece);
        if(owners[i]!=body){if(part>.00001)return false;continue;}
        area+=part;mask|=Mark(v[0],v[1],v[2]);
      }else if(Clip(Clip(piece,2,.015,true),2,front,false).Count!=0)return false;
    }
    // Both checks matter. A collection of rays by itself can miss a
    // small opening. Area alone could balance a hole against an overlap.
    return mask==33554431&&Math.Abs(area-W*H)<=Math.Max(.0001,W*H*.00001);
  }
  static List<double[]> OptionsAtHeight(List<double[][]> tris,List<int> owners,int supports){
    var planes=new Dictionary<string,List<double[]>>();
    for(int i=0;i<tris.Count;i++)if(owners[i]<supports)CrossSection(tris[i],owners[i],planes);
    var found=new List<double[]>();int probes=0;
    foreach(var pair in planes.OrderBy(k=>k.Key,StringComparer.Ordinal)){
      var spans=new List<double[]>();
      foreach(var run in pair.Value.OrderBy(a=>a[0])){
        var prev=spans.Count>0?spans[spans.Count-1]:null;
        if(prev!=null&&run[0]<=prev[1]+.001)prev[1]=Math.Max(prev[1],run[1]);
        else spans.Add(run);
      }
      foreach(var span in spans){
        double nx=span[3],nd=span[4],depth=span[5];
        double r=Math.Sqrt(Math.Max(0,Reach*Reach-depth*depth));
        double lo=Math.Max(-r,span[0]+W/2),hi=Math.Min(r,span[1]-W/2);
        if(hi<lo-1e-6)continue;
        var centers=new List<double>{lo,hi,Math.Max(lo,Math.Min(hi,0)),(lo+hi)/2};
        for(double a=lo+.5; a<hi; a+=.5)centers.Add(a);
        double previous=1e10;
        foreach(double s in centers.OrderBy(t=>Math.Abs(t)).ThenBy(t=>t)){
          if(Math.Abs(s-previous)<.0001)continue;
          previous=s;
          if(++probes>320||probes*tris.Count>400000)
            throw new InvalidOperationException("Large search. Reduce elements or search distance.");
          if(!Unobstructed(tris,owners,(int)span[2],nx,nd,depth,s))continue;
          double x=nx*depth+nd*s,d=nd*depth-nx*s;
          found.Add(new double[]{x,d,nx,nd,span[2],Math.Sqrt(x*x+d*d)});
          break;
        }
      }
    }
    return found.OrderBy(p=>p[5]).ThenBy(p=>p[0]).ThenBy(p=>p[1]).ThenBy(p=>p[4]).ToList();
  }
`;

export const nearbyReply = String.raw`      var found=counts[0]>0?new List<double[]>():OptionsAtHeight(nearby,owners,supports);
      var rows=new List<string>();
      foreach(var p in found.Take(4)){
        var at=origin+along*(p[0]/12)+normal*(p[1]/12);
        var direction=along*p[2]+normal*p[3];
        rows.Add("{\"body\":"+Q(names[(int)p[4]])+",\"centerFt\":"+Pt(at)+",\"inward\":"+XY(direction)+
          ",\"shiftIn\":"+N(p[5])+",\"alongIn\":"+N(p[0])+",\"offsetIn\":"+N(p[1])+"}");
      }
      return Bound(context+",\"status\":"+Q(found.Count>0?"review":"hold")+
        ",\"nearbyFaces\":"+found.Count+",\"options\":"+List(rows)+
        ",\"action\":\"Up to four sampled flat returns on the first element at this height, within 30 degrees. Search radius in inches. Only selected visible geometry, front check to four inches past search horizon. Verify actual side, material, openings, other trades, access and service. Recheck chosen point with mount_face. No permission to place.\"}");
`;
