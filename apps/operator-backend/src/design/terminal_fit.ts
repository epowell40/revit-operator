// Read a bounded group together so proposed taps compete for the same space.
import { z } from "zod";

const id = z.int().positive().max(Number.MAX_SAFE_INTEGER);
const feet = z.number().min(-1e7).max(1e7);
const scope = z.strictObject({
  step: z.enum(["terminal_fit","terminal_review"]),
  target_revit_year: z.enum(["2023","2024","2025","2026","2027"]),
  source: z.literal(0), phase: id, level: id,
  band_ft: z.tuple([feet, feet]),
  element_ids: z.array(id).min(1).max(16),
  main_ids: z.array(id).min(1).max(48).optional(),
  service_points: z.array(z.strictObject({box: id, x: feet, y: feet, outlets:z.array(z.strictObject({x:feet,y:feet})).min(1).max(32).optional()})).min(1).max(8).optional(),
  limit: z.int().min(1).max(2).optional()
});

export function terminalFitSurvey(input: unknown) {
  const parsed=scope.safeParse(input);
  const bad=()=>new Error("For terminal_review give 1–16 boxes and omit limit. For terminal_fit use host source 0, level, phase, band_ft, 1–8 box element_ids, optional distinct supply main_ids, service_points [{box,x,y}] in host feet with optional outlets [{x,y}] (32 per box, 96 total), and limit 1–2 alternatives per unit.");
  if(!parsed.success)throw bad();
  const q=parsed.data;
  const [lo,hi]=q.band_ft;
  const units=q.element_ids, mains=q.main_ids??[], targets=q.service_points??[];
  const owners=[...units,...mains,q.level,q.phase];
  const review=q.step==="terminal_review";
  if(review?q.limit!==undefined:units.length>8)throw bad();
  const old=q.target_revit_year==="2023";
  if(hi<=lo||hi-lo>100||new Set(owners).size!==owners.length||
     old&&owners.some(i=>i>2147483647)||new Set(targets.map(t=>t.box)).size!==targets.length||
     targets.reduce((sum,t)=>sum+(t.outlets?.length??0),0)>96||targets.some(t=>!units.includes(t.box)))throw bad();
  const longs=(xs:number[])=>xs.map(i=>i+"L").join(",");
  const aims=targets.map(t=>"{"+t.box+"L,new V3("+t.x+"d,"+t.y+"d,0)}").join(",");
  const ends=targets.filter(t=>t.outlets).map(t=>"{"+t.box+"L,new V3[]{"+
    t.outlets!.map(p=>"new V3("+p.x+"d,"+p.y+"d,0)").join(",")+"}}").join(",");
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Mechanical;
using Autodesk.Revit.DB.Plumbing;

public static class OperatorDesignSurvey {
  static long Key(ElementId e){return e==null?-1:e.${old?"IntegerValue":"Value"};}
  static ElementId EID(long v){return new ElementId(${old?"checked((int)v)":"v"});}
  // Geometry only. All coordinates and lengths in host feet. Never assume a clear space from a missing read.
  struct V3 {
    public double x,y,z;
    public V3(double x,double y,double z){this.x=x;this.y=y;this.z=z;}
    public static V3 operator +(V3 a,V3 b){return new V3(a.x+b.x,a.y+b.y,a.z+b.z);}
    public static V3 operator -(V3 a,V3 b){return new V3(a.x-b.x,a.y-b.y,a.z-b.z);}
    public static V3 operator *(V3 a,double s){return new V3(a.x*s,a.y*s,a.z*s);}
    public double Dot(V3 p){return x*p.x+y*p.y+z*p.z;}
    public double Plan{get{return Math.Sqrt(x*x+y*y);}}
    public V3 Left{get{return new V3(-y,x,0);}}
    public V3 Unit{get{if(Plan<.0001)throw new InvalidOperationException("plan_axis");return new V3(x/Plan,y/Plan,0);}}
    public V3 Rot(double c,double s){return new V3(x*c-y*s,x*s+y*c,z);}
  }
  struct Bounds {
    public V3 lo,hi;
    public Bounds(V3 a,V3 b){
      lo=new V3(Math.Min(a.x,b.x),Math.Min(a.y,b.y),Math.Min(a.z,b.z));
      hi=new V3(Math.Max(a.x,b.x),Math.Max(a.y,b.y),Math.Max(a.z,b.z));
    }
    public bool Hits(Bounds b,double tol=0){
      return lo.x<b.hi.x+tol && hi.x>b.lo.x-tol && lo.y<b.hi.y+tol && hi.y>b.lo.y-tol && lo.z<b.hi.z+tol && hi.z>b.lo.z-tol;
    }
    public Bounds Grow(double xy,double z){
      V3 r=new V3(xy,xy,z);return new Bounds(lo-r,hi+r);
    }
    public Bounds Shift(V3 oldPin,V3 newPin,double c,double s) {
      var center=newPin+((lo+hi)*.5-oldPin).Rot(c,s);
      var r=(hi-lo)*.5; c=Math.Abs(c);s=Math.Abs(s);
      var half=new V3(c*r.x+s*r.y,s*r.x+c*r.y,r.z);
      return new Bounds(center-half,center+half);
    }
  }
  class Run {
    public readonly long id;
    public readonly V3 a,b,Along;
    public readonly double width,height,Len;
    public readonly List<double[]> ports=new List<double[]>(); // station, half span, same owner flag
    public Run(long key,V3 start,V3 end,double w,double h){
      id=key;a=start;b=end;width=w;height=h;
      Len=(b-a).Plan;Along=(b-a).Unit;
    }
    public double St(V3 p){return (p.x-a.x)*Along.x+(p.y-a.y)*Along.y;}
    public double Side(V3 p){return (p.x-a.x)*(-Along.y)+(p.y-a.y)*Along.x;}
    public double Dist(V3 p){return (p-a-Along*Math.Min(Len,Math.Max(0,St(p)))).Plan;}
    // Only the finite body of a run is an obstruction. Passing around an end is different.
    public bool Under(Bounds r) {
      var h=(r.hi-r.lo)*.5;var m=(r.hi+r.lo)*.5;
      if(Math.Abs(m.z-a.z)>h.z+height/2+5)return false;
      var u=Along;var n=u.Left;
      double dx=h.x*Math.Abs(u.x)+h.y*Math.Abs(u.y);
      if(St(m)+dx<=0||St(m)-dx>=Len||Math.Abs(Side(m))>=width/2+h.x*Math.Abs(n.x)+h.y*Math.Abs(n.y))return false;
      var mid=(a+b)*.5;
      return Math.Abs(m.x-mid.x)<h.x+Math.Abs(u.x)*Len/2+Math.Abs(n.x)*width/2&&
             Math.Abs(m.y-mid.y)<h.y+Math.Abs(u.y)*Len/2+Math.Abs(n.y)*width/2;
    }
    public bool Across(V3 p,V3 q){
      double x=Side(p),y=Side(q);
      if(x*y>=0)return false;
      double t=St(p)+(St(q)-St(p))*x/(x-y);
      return t>=0 && t<=Len;
    }
  }
  class Obstruction {
    public long id; public Bounds bounds; public bool trunk;
  }
  class Leg {
    // Unit vector along a straight run, followed from the coil toward the fixed branch.
    public V3 axis;
    public double length;
    public double Residual(V3 move){return length-move.Dot(axis);}
  }
  // Gross station distances only. A retained tap can precede the far end.
  sealed class Header {
    public long duct;
    public int ports;
    public V3 axis;
    public double first;
    public string Tie(Option p,V3 oldOutlet) {
      var d=p.outlet-oldOutlet;
      double left=first-d.Dot(axis),side=Math.Abs(d.Dot(axis.Left));
      return ",\"tieIn\":["+Num(12*left)+","+Num(12*side)+","+Num(12*d.z)+"]";
    }
  }
  // Passing through a branch, displacing an inline device or crossing back over the
  // feeding main is expensive. Keep hard cases visible without presenting a clear fit.
  static void ScoreDelivery(Observed o,Option pick,V3 direction,V3 move){
    foreach(var target in o.targets){
      if((target-pick.outlet).Dot(direction)<-.08)pick.behind++;
      if(pick.run.Across(pick.center,target))pick.across++;
    }
    if(o.waterObserved){
      if(o.water.Count==6 && Math.Abs(pick.angle)<.01){
        var shortest=o.water.Min(w=>w.Residual(move));
        pick.minWater=shortest;
        if(shortest<=.001)pick.score+=24;
        else pick.score+=Math.Max(0,.3-shortest)*12;
      }else if(Math.Abs(pick.angle)>=.01)pick.score+=3;
    }
    if(pick.behind+pick.across>0)pick.score+=35+4*pick.behind+7*pick.across;
  }
  class Option {
    public int behind,across;
    public double? minWater;
    public Run run;public V3 inlet,outlet,center,tap,jog;
    public Bounds body,lead,first,second;
    public double angle,score,faceRun;
    public bool turned;
    // Score all stations, but only form the four rotated envelopes for trials
    // that reach the clearance check, in the same stable score order.
    public V3 face,direction;
    public double cosine,sine,forward;
    public bool PrepareBounds(Observed o,Bounds bounds){
      body=bounds.Shift(o.inlet,inlet,cosine,sine);
      if(run.Under(body))return false;
      double r=o.diameter/2;
      first=new Bounds(face,turned?jog:inlet).Grow(r,r);
      if(turned)second=new Bounds(jog,inlet).Grow(r,r);
      lead=new Bounds(outlet,outlet+direction*Math.Min(Math.Max(forward,.35),1.25)).Grow(o.outW/2,o.outH/2);
      return true;
    }
    public List<long> review=new List<long>();
    public bool Hits(Bounds space){return body.Hits(space,.02)||lead.Hits(space)||first.Hits(space)||turned&&second.Hits(space);}
  }
  static double SignedAngle(V3 oldDirection,V3 direction) {
    return Math.Atan2(oldDirection.Left.Dot(direction),oldDirection.Dot(direction))*180/Math.PI;
  }
  static bool NearEnd(Run m,double t,double d) {
    double margin=Math.Max(.55,d*.5+.22);
    return t<margin || t>m.Len-margin;
  }
  // The trial includes conservative tap and bend allowances, never prescribes a manufacturer's straight length.
  static IEnumerable<Option> Trials(Observed o,V3 center,V3 service,Run m) {
    double d=o.diameter;
    if(m.Len<1 || m.height+1e-5<d || m.Dist(center)>26 || Math.Abs(m.a.z-o.inlet.z)>5)yield break;
    var u=m.Along;var normal=u.Left;
    double lateral=m.Side(service),want=m.St(center),load=m.St(service);
    bool sameTap=o.main==m.id&&o.hasTap;
    double oldStation=sameTap?m.St(o.tap):0;
    var toCenter=center-o.inlet;var toOutlet=o.outlet-o.inlet;
    var side=o.axis.Left;
    double end=Math.Max(.63,d*.5+.25);
    // Existing station, square off to this inlet, or slide either way to clear nearby takeoffs.
    double square=m.St(o.inlet);
    var stations=new List<double>{square,want,load,Math.Min(m.Len-end,Math.Max(end,want))};
    if(sameTap)stations.Insert(0,oldStation);
    foreach(double delta in new[]{1.0,2.0,3.5,5.0,7.0}){stations.Add(want+delta);stations.Add(want-delta);}
    foreach(double station in stations.Distinct()) {
      if(NearEnd(m,station,d)||Math.Abs(station-want)>10)continue;
      if(m.ports.Any(p=>p[2]==0 && Math.Abs(p[0]-station)<Math.Max(1.25,d/2+p[1]+.35)))continue;
      foreach(int sign in new[]{1,-1}){
        if(lateral*sign< -m.width/2 && load>=0 && load<=m.Len)continue;
        V3 away=normal*sign;
        V3 point=m.a+u*station;
        var face=point+away*(m.width*.5);
        double current=(o.inlet-face).Dot(away);
        double trial=Math.Max(2.5,3*d+.55);
        double near=Math.Max(1.6,1.8*d+.5);
        double bonus=sameTap&&Math.Abs(station-oldStation)<.01&&(o.tap-point).Dot(away)>0?1.1:0;
        var lengths=new[]{trial,Math.Max(near,Math.Min(5.5,current)),near,trial+1.25}.Distinct().ToArray();
        foreach(int turn in new[]{0,1,-1}){
          V3 direction=turn==0?away:u*turn;
          double c=o.axis.Dot(direction)*-1,s=side.Dot(direction)*-1;
          var shift=toCenter.Rot(c,s);var offset=toOutlet.Rot(c,s);
          double angle=SignedAngle(o.axis,direction*-1);
          double before=turn==0?0:Math.Max(1.6,d*1.5+.45);
          V3 corner=face+away*before;
          foreach(double run in lengths){
            V3 pin=corner+direction*run;
            V3 discharge=pin+offset;
            double dx=service.x-discharge.x,dy=service.y-discharge.y;
            double forward=dx*direction.x+dy*direction.y;
            if(forward<-.08)continue;
            V3 head=pin+shift;
            V3 move=head-center;
            double skid=move.Plan;
            if(skid>12 || m.Across(head,service))continue;
            double lateralMove=Math.Abs(move.x*side.x+move.y*side.y);
            double score=skid*1.9+lateralMove*.85+Math.Abs(head.z-center.z)*1.3+Math.Abs(angle)/32+
              Math.Abs(dx*(-direction.y)+dy*direction.x)*.37+Math.Sqrt(dx*dx+dy*dy)*.13+
              (turn==0?0:5)+(o.main>0&&o.main!=m.id?3:0)+Math.Max(0,trial-run)*1.6+
              (run+before)*.28+Math.Max(0,1.5-forward)*2;
            score-=bonus;
            var pick=new Option{run=m,inlet=pin,outlet=discharge,tap=point,center=head,face=face,direction=direction,
              cosine=c,sine=s,forward=forward,angle=angle,score=score,turned=turn!=0,faceRun=run,jog=corner};
            ScoreDelivery(o,pick,direction,move);
            yield return pick;
          }
        }
      }
    }
  }
// Observations only. Traversed IDs are not an edit or deletion scope.
sealed class Observed {
  public V3 inlet,outlet,axis,tap,tapAxis;
  public Header header;
  public double diameter,outW,outH,tapDiameter,cut,chord,last,minD,maxD;
  public bool nonRigid,opposed,grows;
  public double prevSize;
  public List<XYZ> dirs=new List<XYZ>();
  public long main,tapOwner;
  public int elbows;
  public bool roundOut,hasTap,feedComplete,deliveryComplete,inletLinked,outletLinked;
  public List<long> upstream=new List<long>(),downstream=new List<long>(),outlets=new List<long>(),elbowIds=new List<long>();
  public List<V3> targets=new List<V3>();
  public List<Leg> water=new List<Leg>();
  public bool waterObserved;
  public List<long> accessories=new List<long>();
  public List<V3> devices=new List<V3>();
  public List<string> issues=new List<string>();
}
sealed class TFGap:Exception { public string why; public TFGap(string reason){why=reason;} }
static bool TFNumber(double x){return !double.IsNaN(x)&&!double.IsInfinity(x);}
static V3 TFVec(XYZ p){
  if(p==null||!TFNumber(p.X)||!TFNumber(p.Y)||!TFNumber(p.Z))throw new TFGap("bad_point");
  return new V3(p.X,p.Y,p.Z);
}
static XYZ TFNormal(Connector c){
  var n=c.CoordinateSystem.BasisZ.Normalize();
  if(!(n.GetLength()>0.99))throw new TFGap("bad_normal");
  return n;
}
static double TFSize(double d){
  if(!TFNumber(d)||d<=0)throw new TFGap("bad_size");
  return d;
}
static V3 TFPoint(XYZ p,double lo,double hi){
  V3 v=TFVec(p);
  if(!(p.Z>=lo&&p.Z<hi))throw new TFGap("outside_band");
  return v;
}
static bool TFPort(Connector c){
  var k=c.ConnectorType;
  if(k==ConnectorType.Logical||k==ConnectorType.Reference||k==ConnectorType.NodeReference||
     k==ConnectorType.Super||c.Domain!=Domain.DomainHvac)return false;
  if(k==ConnectorType.End||k==ConnectorType.Curve||k==ConnectorType.Surface||
     k==ConnectorType.MainSurface||k==ConnectorType.Physical)return true;
  throw new TFGap("port_kind");
}
static List<Connector> TFPorts(Element e){
  var mgr=e is MEPCurve?((MEPCurve)e).ConnectorManager:((FamilyInstance)e).MEPModel.ConnectorManager;
  var ports=new List<Connector>();int count=0;
  foreach(Connector c in mgr.Connectors){
    if(++count>48)throw new TFGap("port_limit");
    if(!TFPort(c))continue;
    if(Key(c.Owner.Id)!=Key(e.Id)||ports.Any(p=>p.Id==c.Id))throw new TFGap("port_identity");
    ports.Add(c);
  }
  return ports.OrderBy(c=>c.Id).ToList();
}
// Physical state, direct membership and the reciprocal reference must agree.
static Connector TFPeer(Connector c){
  Connector p=null;int count=0;
  foreach(Connector x in c.AllRefs){
    if(++count>48)throw new TFGap("reference_limit");
    if(!TFPort(x)||Key(x.Owner.Id)==Key(c.Owner.Id))continue;
    if(p!=null)throw new TFGap("multiple_peers");
    if(!x.IsConnected||!c.IsConnectedTo(x)||!x.IsConnectedTo(c))throw new TFGap("peer_conflict");
    p=x;
  }
  if(c.IsConnected!=(p!=null))throw new TFGap("link_conflict");
  return p;
}
static Connector TFNext(Connector from){
  var p=TFPeer(from);
  if(p==null)throw new TFGap("open");
  var b=TFPeer(p);
  if(b==null||Key(b.Owner.Id)!=Key(from.Owner.Id)||b.Id!=from.Id)throw new TFGap("not_reciprocal");
  return p;
}
static FlowDirectionType TFRole(Connector c){
  if(!c.IsConnected)return c.AssignedFlowDirection;
  var d=c.Direction;
  if(d==FlowDirectionType.Bidirectional)return c.AssignedFlowDirection;
  FlowDirectionType declared;
  try{declared=c.AssignedFlowDirection;}catch(Exception){return d;}
  if(declared!=FlowDirectionType.Bidirectional&&declared!=d)throw new TFGap("flow_conflict");
  return d;
}
static XYZ TFAxis(Connector a,Connector b){
  var n=TFNormal(a);
  if(n.DotProduct(TFNormal(b))>-.9999||b.Origin.Subtract(a.Origin).DotProduct(n)>=-1e-6)
    throw new TFGap("opposed_axis");
  return n;
}
static void TFDuty(Connector c,bool outward,bool fitting,double lo,double hi){
  TFPoint(c.Origin,lo,hi);
  var s=c.DuctSystemType;
  if(s!=DuctSystemType.SupplyAir&&!(fitting&&(s==DuctSystemType.Fitting||s==DuctSystemType.Global)))
    throw new TFGap("not_supply");
  var d=c.Direction;
  if(d!=FlowDirectionType.Bidirectional&&d!=(outward?FlowDirectionType.Out:FlowDirectionType.In))
    throw new TFGap("reverse_flow");
}
static bool TFTap(PartType t){
  return t==PartType.TapAdjustable||t==PartType.TapPerpendicular||
    t==PartType.SpudAdjustable||t==PartType.SpudPerpendicular;
}
static int TFArity(PartType t){
  if(TFTap(t)||t==PartType.Elbow||t==PartType.Transition||t==PartType.Union)return 2;
  if(t==PartType.Tee||t==PartType.LateralTee||t==PartType.Wye||t==PartType.Pants)return 3;
  if(t==PartType.Cross||t==PartType.LateralCross)return 4;
  return 0;
}
// Use the directed walk's ports. Every nonroot port must still pass TFNext
// and the full downstream walk before any station can be reported.
static Header FirstHeader(Observed o,Duct duct,Connector root,Connector p,List<Connector> ports) {
  try{
    if(duct.DuctType.Shape!=root.Shape||!(((LocationCurve)duct.Location).Curve is Line))return null;
    var far=ports.Single(x=>x.ConnectorType==ConnectorType.End&&x.Id!=p.Id);
    foreach(var x in new[]{p,far}){
      if(x.Shape!=root.Shape)return null;
      if(o.roundOut?Math.Abs(TFSize(2*x.Radius)-o.outW)>.001:
         Math.Abs(TFSize(x.Width)-o.outW)>.001||Math.Abs(TFSize(x.Height)-o.outH)>.001)return null;
    }
    var start=TFVec(p.Origin)-o.outlet;
    var end=TFVec(far.Origin)-o.outlet;
    if(start.Plan>.001||Math.Abs(start.z)>.001||Math.Abs(end.z-start.z)>1e-6)return null;
    var u=(end-start).Unit;
    if(TFVec(TFAxis(p,far)).Dot(u)>-.999999||TFVec(TFNormal(root)).Dot(u)<.999999||o.axis.Dot(u)>-.999999)return null;
    double last=end.Dot(u);
    var h=new Header{duct=Key(duct.Id),axis=u,first=last};
    foreach(var x in ports)if(x.Id!=p.Id){
      double s=(TFVec(x.Origin)-o.outlet).Dot(u);
      if(s<=0||s>last+.001)return null;
      h.first=Math.Min(h.first,s);h.ports++;
    }
    return h;
  }catch(Exception){return null;}
}
static bool TFWalk(Document doc,Connector root,bool up,ElementId phase,double lo,double hi,
                   Observed o,HashSet<long> seen,bool fit=false){
  var queue=new Queue<Connector>();queue.Enqueue(root);
  bool ok=true;int budget=up?24:96;
  Connector spigot=null;
  while(queue.Count>0){
    var from=queue.Dequeue();long id=0;
    try{
      var p=TFNext(from);
      var e=p.Owner;id=Key(e.Id);
      if(id<1||!e.Document.Equals(doc)||!Active(e,phase))throw new TFGap("inactive_owner");
      if(!seen.Add(id)){
        if(!up&&(id==o.main||o.upstream.Contains(id)))o.feedComplete=false;
        throw new TFGap("cycle_or_shared");
      }
      var cat=(BuiltInCategory)Key(e.Category.Id);
      bool accessory=cat==BuiltInCategory.OST_DuctAccessory;
      if(up&&accessory)throw new TFGap("accessory");
      bool fitting=cat==BuiltInCategory.OST_DuctFitting;
      TFDuty(p,up,fitting,lo,hi);
      var duct=e as Duct;
      if(duct!=null&&duct.IsPlaceholder)throw new TFGap("placeholder");
      if(up&&duct!=null&&duct.DuctType.Shape==ConnectorProfileType.Rectangular){
        o.main=id;
        if(spigot!=null){
          o.tap=TFPoint(spigot.Origin,lo,hi);o.tapAxis=TFVec(TFNormal(spigot));
          o.tapDiameter=TFSize(2*spigot.Radius);o.tapOwner=Key(spigot.Owner.Id);o.hasTap=true;
        }
        return true;
      }
      if(spigot!=null)throw new TFGap("tap_not_on_main");
      var fi=e as FamilyInstance;
      if(fi!=null&&fi.SuperComponent!=null)throw new TFGap("nested_owner");
      var ports=TFPorts(e);
      if(!ports.Any(x=>x.Id==p.Id))throw new TFGap("unlisted_peer");
      if(!up&&cat==BuiltInCategory.OST_DuctTerminal){
        if(ports.Count!=1||TFRole(p)!=FlowDirectionType.In)throw new TFGap("ambiguous_terminal");
        var point=e.Location as LocationPoint;
        if(point==null)throw new TFGap("terminal_position");
        o.devices.Add(TFPoint(point.Point,lo,hi));o.outlets.Add(id);continue;
      }
      // A capped discharge header can serve outlets through its side taps.
      // A cap never counts as a served outlet or completes the feed.
      if(!up&&fitting&&ports.Count==1&&p.ConnectorType==ConnectorType.End){
        var stop=fi==null?null:fi.MEPModel as MechanicalFitting;
        if(stop!=null&&(stop.PartType==PartType.Cap||stop.PartType==PartType.EndCap)){
          o.downstream.Add(id);continue;
        }
      }
      if(ports.Count<2||up&&ports.Count!=2)throw new TFGap("shared_or_dead_end");
      bool elbow=false,retainInline=false;
      if(fitting){
        var mf=fi.MEPModel as MechanicalFitting;
        var t=mf==null?PartType.Undefined:mf.PartType;
        if(!up&&TFArity(t)==0)accessory=true;
        else if(TFArity(t)!=ports.Count)throw new TFGap("fitting_ports");
        // Some volume dampers are modeled as ordinary two-port unions.
        // Preserve inline fittings even when their family or locale is unfamiliar.
        retainInline=t==PartType.Union||fi.Symbol.FamilyName.IndexOf("damper",StringComparison.OrdinalIgnoreCase)>=0;
        if(up&&retainInline)throw new TFGap("inline_fitting");
        elbow=t==PartType.Elbow;
        if(up&&TFTap(t)){
          if(p.Shape!=ConnectorProfileType.Round)throw new TFGap("tap_shape");
          spigot=p;
        }
      }
      if(accessory){
        if(ports.Count!=2)throw new TFGap("accessory_ports");
        var x=ports.First(c=>c.Id!=p.Id);
        if(TFRole(p)!=FlowDirectionType.In||TFRole(x)!=FlowDirectionType.Out)throw new TFGap("accessory_flow");
        TFAxis(p,x);
        var next=TFNext(x);
        if((p.DuctSystemType!=DuctSystemType.SupplyAir||x.DuctSystemType!=DuctSystemType.SupplyAir)&&
           (from.DuctSystemType!=DuctSystemType.SupplyAir||next.DuctSystemType!=DuctSystemType.SupplyAir))
          throw new TFGap("accessory_duty");
      }else if(duct!=null||e is FlexDuct){
        if(p.ConnectorType!=ConnectorType.End||ports.Count(c=>c.ConnectorType==ConnectorType.End)!=2)
          throw new TFGap("duct_branch");
        if(e is FlexDuct){
          var pts=((FlexDuct)e).Points;
          if(pts.Count<2||pts.Count>128)throw new TFGap("flex_points");
          foreach(var pt in pts)TFPoint(pt,lo,hi);
        }
      }else if(!fitting)throw new TFGap("unexpected_owner");
      foreach(var x in ports)if(x.Id!=p.Id)TFDuty(x,!up,fitting,lo,hi);
      budget-=ports.Count-1;
      if(budget<1)throw new TFGap("walk_limit");
      if(fit&&!up&&from==root&&duct!=null)o.header=FirstHeader(o,duct,root,p,ports);
      if(accessory||retainInline)o.accessories.Add(id);else (up?o.upstream:o.downstream).Add(id);
      if(up&&spigot==null){
        var x2=ports.First(x=>x.Id!=p.Id);
        double ft=p.Origin.DistanceTo(x2.Origin);
        if(fitting)o.chord+=ft;
        else if(duct==null||p.Shape!=ConnectorProfileType.Round||!(((LocationCurve)duct.Location).Curve is Line))o.nonRigid=true;
        else{
          double d=p.Radius*2;
          o.cut+=ft;
          if(o.prevSize>d+1e-5)o.grows=true;
          o.prevSize=d;
          XYZ dv=x2.Origin-p.Origin;
          var h2=new XYZ(dv.X,dv.Y,0);
          if(h2.GetLength()>=.5){
            h2=h2.Normalize();
            if(o.dirs.Any(y=>y.DotProduct(h2)<=-.95))o.opposed=true;
            o.dirs.Add(h2);
          }
          if(o.minD==0||d<o.minD)o.minD=d;
          o.maxD=Math.Max(o.maxD,d);
          if(from==root&&Math.Abs(d-o.diameter)<1e-6&&TFNormal(root).DotProduct(TFNormal(p))<-.9999)o.last=ft;
        }
      }
      if(up&&elbow){o.elbowIds.Add(id);o.elbows++;}
      foreach(var x in ports)if(x.Id!=p.Id)queue.Enqueue(x);
    }catch(Exception ex){
      ok=false;
      string why=ex is TFGap?((TFGap)ex).why:"unreadable";
      string note=(up?"feed_":"delivery_")+why+(id>0?"@"+id.ToString(CultureInfo.InvariantCulture):"");
      if(o.issues.Count<12&&!o.issues.Contains(note))o.issues.Add(note);
    }
  }
  return !up&&ok&&o.devices.Count>0;
}
static Observed Observe(Document doc,FamilyInstance box,ElementId phase,double lo,double hi,bool fit){
  try{
    if(!TFNumber(lo)||!TFNumber(hi)||lo>=hi||box.SuperComponent!=null)throw new TFGap("equipment_scope");
    var ports=TFPorts(box);
    if(ports.Count!=2||ports.Any(c=>c.ConnectorType!=ConnectorType.End))throw new TFGap("equipment_ports");
    var a=ports[0];var b=ports[1];
    if(TFRole(a)==FlowDirectionType.Out){a=ports[1];b=ports[0];}
    if(TFRole(a)!=FlowDirectionType.In||TFRole(b)!=FlowDirectionType.Out)throw new TFGap("equipment_direction");
    var o=new Observed();
    o.inletLinked=a.IsConnected;o.outletLinked=b.IsConnected;
    foreach(var c in ports){
      var s=c.DuctSystemType;
      if(s==DuctSystemType.SupplyAir)continue;
      if(c.IsConnected||s!=DuctSystemType.UndefinedSystemType||o.issues.Count>0)throw new TFGap("equipment_supply");
      o.issues.Add(c.Id==a.Id?"inlet_duty_unknown":"outlet_duty_unknown");
    }
    o.roundOut=b.Shape==ConnectorProfileType.Round;
    if(a.Shape!=ConnectorProfileType.Round||!o.roundOut&&b.Shape!=ConnectorProfileType.Rectangular)
      throw new TFGap("equipment_shape");
    o.inlet=TFPoint(a.Origin,lo,hi);o.outlet=TFPoint(b.Origin,lo,hi);
    o.axis=TFVec(TFAxis(a,b));o.diameter=TFSize(a.Radius*2);
    o.outW=TFSize(o.roundOut?b.Radius*2:b.Width);o.outH=TFSize(o.roundOut?o.outW:b.Height);
    if(!o.inletLinked)TFPeer(a);
    if(!o.outletLinked)TFPeer(b);
    var seen=new HashSet<long>{Key(box.Id)};
    o.feedComplete=TFWalk(doc,a,true,phase,lo,hi,o,seen);
    o.deliveryComplete=TFWalk(doc,b,false,phase,lo,hi,o,seen,fit);
    if(!o.deliveryComplete)o.header=null;
    return o;
  }catch(TFGap ex){throw new InvalidOperationException(ex.why);}
   catch(Exception){throw new InvalidOperationException("equipment_unreadable");}
}
  // A first pass over host envelopes. The result is a study, never a movement order.
  static List<string> Diagnose(Observed o,V3 center,Bounds body,Run m,V3? service) {
    var f=new List<string>();
    if(!o.inletLinked)f.Add("open_inlet");
    if(!o.outletLinked)f.Add("open_outlet");
    if(!service.HasValue)f.Add("need_service_point");
    if(service.HasValue&&(service.Value-o.outlet).Dot(o.axis)>.1)f.Add("discharge_backtracks");
    if(o.targets.Any(t=>(t-o.outlet).Dot(o.axis)>.08))f.Add("outlets_behind");
    if(m!=null&&o.targets.Any(t=>m.Across(center,t)))f.Add("outlets_across_main");
    if(m==null){f.Add("feed_main_unproved");return f;}
    if(m.Under(body))f.Add("footprint_over_main");
    if(service.HasValue&&m.Across(center,service.Value))f.Add("service_across_main");
    if(o.hasTap) {
      var toward=o.tap-o.inlet;
      if((m.a+m.Along*m.St(o.tap)-o.inlet).Dot(o.axis)<-.1 && toward.Dot(o.axis)>=-.1)f.Add("main_behind_inlet");
      if(toward.Dot(o.axis)<-.1)f.Add("inlet_away");
      if((center-o.tap).Dot(m.Along.Left)*m.Side(o.tap)<-.01)f.Add("check_tap_face");
      if(o.elbows>1)f.Add("multiple_bends");
      if(Math.Abs(toward.z)>.02)f.Add("height_jog");
      if(Math.Abs(toward.Dot(o.axis.Left))>.02 && Math.Abs(m.Along.Dot(o.axis))<.02)f.Add("station_offset");
    }
    return f;
  }
  static List<Option> Best(Observed o,V3 center,Bounds body,V3 service,List<Run> runs,Surroundings nearby,List<Option> occupied,long owner,int limit) {
    var local=body.Grow(38,12);
    var blocked=new List<Option>();var clear=new List<Option>();
    var current=new HashSet<long>(o.upstream);current.UnionWith(o.downstream);
    foreach(var trial in runs.SelectMany(m=>Trials(o,center,service,m)).OrderBy(p=>p.score)) {
      if(!trial.PrepareBounds(o,body))continue;
      if(occupied.Any(p=>trial.Hits(p.body)||trial.Hits(p.first)||p.turned&&trial.Hits(p.second)||trial.Hits(p.lead)||
          p.run.id==trial.run.id&&(p.tap-trial.tap).Plan<1.65))continue;
      foreach(var r in nearby.For(trial,owner,local)) {
        if(r.id==trial.run.id || current.Contains(r.id))continue;
        var span=r.bounds;
        if(!trial.Hits(span) && !(r.trunk&&span.Grow(.05,5).Hits(trial.body)))continue;
        trial.review.Add(r.id);
        if(trial.review.Count>=6)break;
      }
      if(trial.review.Count==0) {
        if(clear.Count==0){clear.Add(trial);if(limit==1)break;}
        else if((trial.center-clear[0].center).Plan>1.5 || Math.Abs(trial.angle-clear[0].angle)>45){
          clear.Add(trial);break;
        }
      }else if(blocked.Count==0||trial.review.Count<blocked[0].review.Count){
        blocked.Clear();blocked.Add(trial);
      }
    }
    return clear.Count==0?blocked:clear;
  }
  static string Num(double n) {
    if(double.IsNaN(n)||double.IsInfinity(n))throw new InvalidOperationException("bad_measure");
    return n.ToString("0.#####",CultureInfo.InvariantCulture);
  }
  static string Pt(V3 p){return "["+Num(p.x)+","+Num(p.y)+","+Num(p.z)+"]";}
  static string IdText(long id){return id.ToString(CultureInfo.InvariantCulture);}
  static string Ids(IEnumerable<long> ids){return "["+String.Join(",",ids.Select(x=>IdText(x)))+"]";}
  static string Words(IEnumerable<string> keys){
    return "["+String.Join(",",keys.Distinct().Take(16).Select(KeyText))+"]";
  }
  static string KeyText(string key){
    if(String.IsNullOrEmpty(key)||key.Length>68||key.Any(c=>!(Char.IsLetterOrDigit(c)||c=='_'||c=='-'||c=='@')))return "\"check_path\"";
    return "\""+key+"\"";
  }
  static string OptionText(Option p,V3 was,Observed o){
    return "{\"main\":"+IdText(p.run.id)+",\"axisPoint\":"+Pt(p.tap)+",\"in\":"+Pt(p.inlet)+
       ",\"out\":"+Pt(p.outlet)+",\"move\":"+Pt(p.center-was)+",\"rotateDeg\":"+Num(p.angle)+
       (p.turned?",\"turn\":"+Pt(p.jog):"")+",\"preFitRunIn\":"+Num(12*p.faceRun)+
       ",\"outletsBehind\":"+p.behind+",\"outletsAcross\":"+p.across+
       (p.minWater.HasValue?",\"shortestCoilLegIn\":"+Num(p.minWater.Value*12):"")+
       (o.header==null?"":o.header.Tie(p,o.outlet))+
       ",\"reviewIds\":"+Ids(p.review)+"}";
  }
  static string B(bool x){return x?"true":"false";}
  static V3? Service(Observed o,V3? supplied) {
    // Keep connected outlets even if a designer supplied a different service center.
    foreach(var t in o.devices)if(!o.targets.Any(v=>(v-t).Plan<.01))o.targets.Add(t);
    if(supplied.HasValue||o.devices.Count==0)return supplied;
    return new V3(o.devices.Average(p=>p.x),o.devices.Average(p=>p.y),o.outlet.z);
  }
  static string Report(long id,Observed o,V3 center,Bounds body,Run current,V3? supplied,List<Run> scope,
      Surroundings nearby,List<Option> occupied,bool pipe,bool pinned,int alternatives){
    var service=Service(o,supplied);
    var issues=Diagnose(o,center,body,current,service);
    if(o.accessories.Count>0)issues.Add("retain_accessories");
    if(pipe)issues.Add("recheck_connected_water");
    if(pipe&&o.water.Count!=6)issues.Add("coil_legs_unresolved");
    if(pinned)issues.Add("pinned_grouped_or_hosted");
    if(!supplied.HasValue&&service.HasValue&&!o.deliveryComplete)issues.Add("partial_service");
    var picks=new List<Option>();
    // Incomplete duties require a service point. Don't infer the design center from a partial delivery.
    if(service.HasValue && !pinned && (supplied.HasValue||o.deliveryComplete)) {
      picks=Best(o,center,body,service.Value,scope,nearby,occupied,id,alternatives).Take(alternatives).ToList();
      if(picks.Count==0)issues.Add("no_candidate");
      else if(picks[0].review.Count>0)issues.Add("inspect_obstructions");
      else if(picks[0].behind+picks[0].across>0)issues.Add("review_outlet_route");
      else if(picks[0].minWater<=.001)issues.Add("coil_repipe_needed");
      else occupied.Add(picks[0]);
    }
    return "{\"id\":"+IdText(id)+",\"in\":"+Pt(o.inlet)+",\"inAxis\":"+Pt(o.axis)+",\"out\":"+Pt(o.outlet)+
      ",\"neckIn\":"+Num(12*o.diameter)+",\"feedMain\":"+IdText(o.main)+",\"tap\":"+(o.hasTap?Pt(o.tap):"null")+
      ",\"elbows\":"+o.elbows+",\"feedTraced\":"+B(o.feedComplete)+",\"deliveryTraced\":"+B(o.deliveryComplete)+
      ",\"accessoryIds\":"+Ids(o.accessories.Take(12))+",\"testedLocations\":"+o.targets.Count+",\"deviceCount\":"+o.devices.Count+",\"serviceXY\":"+(service.HasValue?"["+Num(service.Value.x)+","+Num(service.Value.y)+"]":"null")+
      ",\"serviceBasis\":\""+(supplied.HasValue?"given":service.HasValue?"device_mean":"unknown")+"\",\"checks\":"+Words(issues.Concat(o.issues))+
      (!o.outletLinked?"":o.header==null?",\"header\":\"unresolved\"":
        ",\"header\":{\"duct\":"+IdText(o.header.duct)+",\"ports\":"+o.header.ports+"}")+
      ",\"options\":["+String.Join(",",picks.Select(p=>OptionText(p,center,o)))+"]}";
  }
  // Keep the scope in the reply even when individual chains cannot be followed.
  // Counts refer to current connector walks, never a proposed fit or a design total.
  // A reasonable orientation is not evidence that the branch clears the main.
  // Check current, visible host bodies, including a branch that crosses its
  // own host again away from the actual joint. Keep unavailable checks visible.
  sealed class Crossings {
    sealed class Body {
      public readonly List<Solid> parts=new List<Solid>();
      public bool incomplete;
      public void Read(GeometryElement g,int depth) {
        if(g==null||depth>8){incomplete=true;return;}
        foreach(GeometryObject part in g) {
          if(parts.Count>=24){incomplete=true;return;}
          var inst=part as GeometryInstance;
          if(inst!=null){Read(inst.GetInstanceGeometry(),depth+1);continue;}
          var solid=part as Solid;
          if(solid!=null&&solid.Faces.Size>0&&Math.Abs(solid.Volume)>1e-9)parts.Add(solid);
          else if(part is Mesh)incomplete=true;
        }
      }
    }
    readonly Dictionary<long,Body> cache=new Dictionary<long,Body>();
    Body Geometry(Element e) {
      long k=Key(e.Id);Body s;
      if(cache.TryGetValue(k,out s))return s;
      s=new Body();
      try{
        using(var options=new Options{DetailLevel=ViewDetailLevel.Fine})s.Read(e.get_Geometry(options),0);
      }catch{s.incomplete=true;}
      if(s.parts.Count==0)s.incomplete=true;
      cache.Add(k,s);
      return s;
    }
    int available=240,operations=640;
    public sealed class Check {
      public int sources,comparisons,skipped,joints,hits;
      public List<string> pairs=new List<string>();
      public string Json(int limit){
        return "{\"sources\":"+sources+",\"compared\":"+comparisons+",\"joints\":"+joints+
          ",\"unresolved\":"+skipped+",\"hits\":"+hits+",\"examples\":["+String.Join(",",pairs.Take(limit))+"]}";
      }
    }
    void Compare(Check check,Element from,Element to) {
      var s=Geometry(from);var t=Geometry(to);
      bool partial=s.incomplete||t.incomplete;
      double peak=0;
      foreach(var u in s.parts)foreach(var v in t.parts){
        if(operations<=0){partial=true;break;}
        operations--;
        try{
          using(var overlap=BooleanOperationsUtils.ExecuteBooleanOperation(u,v,BooleanOperationsType.Intersect)){
            double n=overlap==null?double.NaN:Math.Abs(overlap.Volume);
            if(!TFNumber(n))partial=true;
            else peak=Math.Max(peak,n);
          }
        }catch{partial=true;}
      }
      check.comparisons++;
      if(partial)check.skipped++;
      if(peak<=.000001)return;
      check.hits++;
      if(check.pairs.Count<80)check.pairs.Add("["+IdText(Key(from.Id))+","+IdText(Key(to.Id))+","+Num(peak*1728)+"]");
    }
    // Candidate windows live for one read only. A broad selection must contain
    // the whole next query, including Z. Apply the original exact filter before
    // counting or sorting so extra neighbors cannot trigger a density hold.
    sealed class Window {
      public Bounds span;
      public ICollection<ElementId> ids;
      public bool Covers(Bounds b) {
        var a=span.lo;var c=span.hi;
        return a.x<=b.lo.x&&a.y<=b.lo.y&&a.z<=b.lo.z&&c.x>=b.hi.x&&c.y>=b.hi.y&&c.z>=b.hi.z;
      }
    }
    Window floor;
    readonly List<Window> tiles=new List<Window>();
    static ICollection<ElementId> SelectIds(Document doc,Bounds b,ICollection<ElementId> ids) {
      if(ids!=null&&ids.Count==0)return ids;
      var lo=b.lo;var hi=b.hi;
      using(var ext=new Outline(new XYZ(lo.x,lo.y,lo.z),new XYZ(hi.x,hi.y,hi.z)))
      using(var filter=new BoundingBoxIntersectsFilter(ext))
      using(var f=ids==null?new FilteredElementCollector(doc):new FilteredElementCollector(doc,ids)){
        if(ids!=null)return f.WherePasses(filter).ToElementIds();
        var categories=new[]{BuiltInCategory.OST_DuctCurves,BuiltInCategory.OST_PipeCurves};
        using(var cats=new ElementMulticategoryFilter(categories))
          return f.WhereElementIsNotElementType().WherePasses(cats).WherePasses(filter).ToElementIds();
      }
    }
    public void Prime(Document doc,ICollection<V3> points) {
      if(points.Count<2)return;
      try{
        var lo=new V3(points.Min(p=>p.x),points.Min(p=>p.y),points.Min(p=>p.z));
        var hi=new V3(points.Max(p=>p.x),points.Max(p=>p.y),points.Max(p=>p.z));
        var span=new Bounds(lo,hi).Grow(80,24);
        floor=new Window{span=span,ids=SelectIds(doc,span,null)};
      }catch{floor=null;}
    }
    ICollection<ElementId> Near(Document doc,Bounds b) {
      try{
        var tile=tiles.FirstOrDefault(t=>t.Covers(b));
        if(tile==null){
          var span=b.Grow(24,8);
          var ids=floor!=null&&floor.Covers(span)?floor.ids:null;
          tile=new Window{span=span,ids=SelectIds(doc,span,ids)};
          tiles.Add(tile);
        }
        return SelectIds(doc,b,tile.ids);
      }catch{return SelectIds(doc,b,null);}
    }
    public Check Read(Document doc,ElementId phase,long box,Observed o) {
      var result=new Check();
      var seen=new HashSet<string>();
      foreach(long id in new long[]{box}.Concat(o.upstream).Concat(o.downstream)){
        try{
          var e=doc.GetElement(EID(id));
          if(e==null){result.skipped++;continue;}
          if(id!=box&&!(e is Duct))continue;
          if(available<=0||operations<=0){result.skipped++;continue;}
          var b=ReadBounds(e);
          var near=Near(doc,b);
          result.sources++;
          if(near.Count>128){result.skipped++;continue;}
          var joined=new HashSet<long>();
          var cm=e is Duct?((Duct)e).ConnectorManager:((FamilyInstance)e).MEPModel.ConnectorManager;
          foreach(Connector c in cm.Connectors)if(c.ConnectorType!=ConnectorType.Logical){
            foreach(Connector p in c.AllRefs)if(p.ConnectorType!=ConnectorType.Logical&&c.IsConnectedTo(p))
              joined.Add(Key(p.Owner.Id));
          }
          foreach(var other in near.OrderBy(x=>Key(x)==o.main?0:1).ThenBy(x=>Key(x))){
            long k=Key(other);
            if(k==id||!seen.Add(IdText(Math.Min(id,k))+"_"+IdText(Math.Max(id,k))))continue;
            if(joined.Contains(k)){result.joints++;continue;}
            try{
              var peer=doc.GetElement(other);
              if(!Active(peer,phase)||!ReadBounds(peer).Hits(b))continue;
              if(available<=0||operations<=0){result.skipped++;continue;}
              available--;
              Compare(result,e,peer);
            }catch{result.skipped++;}
          }
        }catch{result.skipped++;}
      }
      return result;
    }
  }
  sealed class RouteReview {
    public readonly Crossings contacts=new Crossings();
    readonly Dictionary<long,Crossings.Check> evidence=new Dictionary<long,Crossings.Check>();
    public int inspected,feed,delivery,both,reached;
    public readonly List<long> investigate=new List<long>(),partial=new List<long>(),unknown=new List<long>();
    static string Sample(List<long> ids) {
      return "{\"count\":"+ids.Count+",\"ids\":"+Ids(ids.OrderBy(x=>x).Take(12))+"}";
    }
    public string Row(Crossings.Check collisions,long id,Observed o,V3 center,Bounds body,Run main,V3? service,bool given,List<Run> scope,bool wet,bool fixedBox) {
      var flags=Diagnose(o,center,body,main,service);
      var other=scope.Where(m=>m.id!=o.main&&m.Under(body)).Select(m=>m.id).OrderBy(k=>k).ToList();
      if(other.Count>0)flags.Add("over_other_main");
      if(collisions.hits>0)flags.Add("inspect_body_overlap");
      if(o.feedComplete&&!o.hasTap)flags.Add("tap_not_proved");
      var route=flags.Where(f=>f!="open_inlet"&&f!="open_outlet"&&f!="feed_main_unproved"&&
        f!="need_service_point"&&f!="tap_not_proved").ToList();
      bool incomplete=!o.feedComplete||!o.deliveryComplete;
      if(!given&&service.HasValue&&!o.deliveryComplete)flags.Add("partial_service");
      if(wet&&o.water.Count!=6)flags.Add("coil_legs_unresolved");
      if(fixedBox)flags.Add("pinned_grouped_or_hosted");
      var row=",\"main\":"+IdText(o.main)+",\"tap\":"+(o.hasTap?IdText(o.tapOwner):"null")+
        ",\"feedTraced\":"+B(o.feedComplete)+",\"deliveryTraced\":"+B(o.deliveryComplete)+",\"elbows\":"+o.elbows+
        ",\"inletIn\":"+Num(o.diameter*12)+",\"finalStraightFt\":"+Num(o.last)+
        ",\"feedDims\":"+(!o.feedComplete||o.nonRigid||o.cut<=0?"null":
          "{\"roundCutFt\":"+Num(o.cut)+",\"fittingChordFt\":"+Num(o.chord)+
          ",\"opposed\":"+B(o.opposed)+",\"grows\":"+B(o.grows)+
          ",\"minIn\":"+Num(o.minD*12)+",\"maxIn\":"+Num(o.maxD*12)+"}")+
        ",\"serviceBasis\":\""+(given?"given":service.HasValue?"device_mean":"unknown")+"\""+
        ",\"in\":"+Pt(o.inlet)+",\"inAxis\":"+Pt(o.axis)+",\"out\":"+Pt(o.outlet)+
        ",\"outlets\":"+Sample(o.outlets)+",\"inline\":"+Sample(o.accessories)+
        ",\"alsoOver\":"+Sample(other)+",\"coilTails\":\""+(!wet?"no_connected_port_seen":o.water.Count==6?"local_pattern":"unresolved")+"\""+
        ",\"checks\":"+Words(flags.Concat(o.issues))+"}";
      inspected++;
      if(o.feedComplete)feed++;
      if(o.deliveryComplete)delivery++;
      if(!incomplete)both++;
      reached+=o.outlets.Count;
      if(route.Count>0)investigate.Add(id);
      if(incomplete)partial.Add(id);
      if(!service.HasValue||!given&&!o.deliveryComplete)unknown.Add(id);
      evidence[id]=collisions;
      return row;
    }
    public string Wrap(long[] units,Dictionary<long,string> rows,List<long> held,IEnumerable<long> missing) {
      // Reserve five entries per measured box, then give unused slots to
      // longer lists. This only pages already measured pairs.
      int extra=80-evidence.Values.Sum(p=>Math.Min(5,p.pairs.Count));
      foreach(long k in units) {
        Crossings.Check c;
        if(!evidence.TryGetValue(k,out c))continue;
        int more=Math.Min(extra,Math.Max(0,c.pairs.Count-5));
        extra-=more;
        rows[k]="{\"id\":"+IdText(k)+",\"bodies\":"+c.Json(5+more)+rows[k];
      }
      return "{\"schema\":\"operator.terminal-review.v1\",\"requested\":"+units.Length+",\"observed\":"+inspected+
        ",\"held\":"+Ids(held)+",\"feedTraced\":"+feed+",\"deliveryTraced\":"+delivery+
        ",\"bothTraced\":"+both+",\"outletVisits\":"+reached+",\"geometryReview\":"+Ids(investigate)+
        ",\"partialTrace\":"+Ids(partial)+",\"serviceUncertain\":"+Ids(unknown)+",\"excludedMains\":"+Ids(missing.OrderBy(i=>i))+
        ",\"basis\":\"Current host paths in feet. Trace stops at rectangular supply and follows modeled discharge only. Compare identical IDs before and after. Check conflicting bodies before counting a route. Up to 80 examples per request [box or traced rigid duct, nearby rigid pipe or duct, peak cubic inches]. If hits exceed examples, narrow to that box for detail. Current host solids only, excludes direct joints. Unresolved checks do not prove clearance. Flags overlap. Other lists show up to 12 IDs. Check intended outlets, terminal controls, access, water beyond local tails and actual clearances separately.\",\"boxes\":["+
        String.Join(",",units.Select(k=>rows[k]))+"]}";
    }
  }
  // Estimate changes of length only when both coil tails have the simple fixed-anchor
  // pattern. Do not propagate a translation across an accessory, tee or other branch.
  static IEnumerable<Connector> PipeEnds(ConnectorSet ports){
    foreach(Connector c in ports){
      if(c.Domain!=Domain.DomainPiping||c.ConnectorType==ConnectorType.Logical)continue;
      if(c.ConnectorType!=ConnectorType.End)throw new TFGap("coil_port");
      yield return c;
    }
  }
  static Connector OtherPipe(Connector c){
    return PipeEnds(c.AllRefs).Single(p=>Key(p.Owner.Id)!=Key(c.Owner.Id));
  }
  static void CoilLengths(FamilyInstance box,Observed o,ElementId phase){
    o.waterObserved=true;
    try{
      var start=PipeEnds(box.MEPModel.ConnectorManager.Connectors).ToList();
      if(start.Count!=2||start.Count(q=>q.PipeSystemType==PipeSystemType.SupplyHydronic)!=1||
         start.Count(q=>q.PipeSystemType==PipeSystemType.ReturnHydronic)!=1)return;
      var seen=new HashSet<long>{Key(box.Id)};
      var legs=new List<Leg>();
      foreach(var nozzle in start){
        var from=nozzle;
        var run=new List<Leg>();
        for(int i=0;i<5;i++){
          var p=OtherPipe(from);var e=p.Owner;
          var back=OtherPipe(p);
          if(!from.IsConnectedTo(p)||!p.IsConnectedTo(from)||!seen.Add(Key(e.Id))||!Active(e,phase)||
             Key(back.Owner.Id)!=Key(from.Owner.Id)||back.Id!=from.Id||p.Origin.DistanceTo(from.Origin)>.001||
             e.Pinned||Key(e.GroupId)>0)return;
          var curve=e as Autodesk.Revit.DB.Plumbing.Pipe;
          var fi=e as FamilyInstance;
          var mf=fi==null?null:fi.MEPModel as MechanicalFitting;
          if(i%2==0){
            if(curve==null||curve.IsPlaceholder||!(((LocationCurve)e.Location).Curve is Line))return;
          }else if(mf==null||mf.PartType!=PartType.Elbow)return;
          var ports=PipeEnds(curve!=null?curve.ConnectorManager.Connectors:fi.MEPModel.ConnectorManager.Connectors).ToList();
          if(ports.Count!=2||curve!=null&&ports.Any(q=>q.PipeSystemType!=nozzle.PipeSystemType))return;
          from=ports.Single(q=>q.Id!=p.Id);
          if(curve!=null){
            var v=from.Origin.Subtract(p.Origin);
            if(v.GetLength()<.001)return;
            var axis=TFVec(v.Normalize());
            if(run.Any(r=>Math.Abs(r.axis.Dot(axis))>.00001))return;
            run.Add(new Leg{length=v.GetLength(),axis=axis});
          }
        }
        legs.AddRange(run);
      }
      if(legs.Count==6)o.water=legs;
    }catch(Exception){o.water.Clear();}
  }
  static bool Active(Element e,ElementId phase){
    if(e==null||e.ViewSpecific||e.DesignOption!=null||!e.HasPhases())return false;
    var p=e.GetPhaseStatus(phase);
    return p==ElementOnPhaseStatus.New||p==ElementOnPhaseStatus.Existing;
  }
  static Bounds ReadBounds(Element e) {
    var b=e.get_BoundingBox(null);
    if(b==null||!b.Transform.IsIdentity)throw new InvalidOperationException("missing_bounds");
    return new Bounds(TFVec(b.Min),TFVec(b.Max));
  }
  static Run Segment(Document doc,long id,ElementId phase,ElementId level,double lo,double hi) {
    var m=doc.GetElement(EID(id)) as Duct;
    if(!Active(m,phase)||m.IsPlaceholder||Key(m.ReferenceLevel.Id)!=Key(level)||
       m.DuctType.Shape!=ConnectorProfileType.Rectangular||!(((LocationCurve)m.Location).Curve is Line))
       throw new InvalidOperationException("supply_main");
    var ports=TFPorts(m);var ends=ports.Where(p=>p.ConnectorType==ConnectorType.End).ToArray();
    if(ends.Length!=2||ports.Any(p=>p.DuctSystemType!=DuctSystemType.SupplyAir))
       throw new InvalidOperationException("verify_main_ports");
    V3 a=TFPoint(ends[0].Origin,lo,hi),b=TFPoint(ends[1].Origin,lo,hi);
    if(Math.Abs(a.z-b.z)>.005||(a-b).Plan<1)throw new InvalidOperationException("check_slope_or_length");
    double x=Math.Abs(ends[0].CoordinateSystem.BasisX.Z);
    if(x>.001&&x<.999)throw new InvalidOperationException("rolled_main");
    var r=new Run(id,a,b,TFSize(x<.5?m.Width:m.Height),TFSize(x<.5?m.Height:m.Width));
    foreach(var c in ports.Where(p=>p.ConnectorType!=ConnectorType.End)){
      var p=TFPoint(c.Origin,lo,hi);
      var peer=TFPeer(c);
      double half=peer!=null&&peer.Shape==ConnectorProfileType.Round?peer.Radius:0;
      r.ports.Add(new[]{r.St(p),Math.Max(half,.25),0.0,peer==null?0.0:(double)Key(peer.Owner.Id)});
    }
    return r;
  }
  // Revit can reject most obstacles from stored bounds. Read individual owners
  // only near a ranked option. The exact envelope tests below still decide.
  class Surroundings {
    public Document doc;
    public ElementId phase;
    public ICollection<ElementId> ids;
    public int unknown;
    readonly Dictionary<long,Obstruction> cache=new Dictionary<long,Obstruction>();
    // Adjacent trials share most of the same envelope. Reuse a small native
    // selection only while it fully encloses this trial, including each leg.
    ICollection<ElementId> localIds;
    XYZ lowBound,highBound;
    ICollection<ElementId> Narrow(XYZ lo,XYZ hi) {
      if(localIds!=null && lo.X>=lowBound.X&&lo.Y>=lowBound.Y&&lo.Z>=lowBound.Z&&
          hi.X<=highBound.X&&hi.Y<=highBound.Y&&hi.Z<=highBound.Z)return localIds;
      var pad=new XYZ(12,12,4);
      var a=lo-pad;var b=hi+pad;
      using(var outline=new Outline(a,b))
      using(var filter=new BoundingBoxIntersectsFilter(outline))
      using(var f=new FilteredElementCollector(doc,ids)){
        var next=f.WherePasses(filter).ToElementIds();
        lowBound=a;highBound=b;localIds=next;
        return next;
      }
    }
    public List<Obstruction> For(Option trial,long owner,Bounds local){
      var found=new List<Obstruction>();
      if(ids.Count==0)return found;
      var a=trial.body.Grow(.05,5);var b=trial.first;var c=trial.turned?trial.second:b;var d=trial.lead;
      var low=new XYZ(Math.Min(Math.Min(a.lo.x,b.lo.x),Math.Min(c.lo.x,d.lo.x))-.05,
                      Math.Min(Math.Min(a.lo.y,b.lo.y),Math.Min(c.lo.y,d.lo.y))-.05,
                      Math.Min(Math.Min(a.lo.z,b.lo.z),Math.Min(c.lo.z,d.lo.z))-.05);
      var high=new XYZ(Math.Max(Math.Max(a.hi.x,b.hi.x),Math.Max(c.hi.x,d.hi.x))+.05,
                       Math.Max(Math.Max(a.hi.y,b.hi.y),Math.Max(c.hi.y,d.hi.y))+.05,
                       Math.Max(Math.Max(a.hi.z,b.hi.z),Math.Max(c.hi.z,d.hi.z))+.05);
      var subset=Narrow(low,high);
      if(subset.Count==0)return found;
      using(var outline=new Outline(low,high))
      using(var filter=new BoundingBoxIntersectsFilter(outline))
      using(var f=new FilteredElementCollector(doc,subset)){
        foreach(var e in f.WherePasses(filter)){
          var key=Key(e.Id);
          if(key==owner)continue;
          Obstruction r;
          if(!cache.TryGetValue(key,out r)){
            try{
              if(!e.ViewSpecific&&e.DesignOption==null&&(!e.HasPhases()||Active(e,phase))){
                var span=ReadBounds(e);
                var size=span.hi-span.lo;
                var cat=(BuiltInCategory)Key(e.Category.Id);
                bool trunk=(cat==BuiltInCategory.OST_DuctCurves||cat==BuiltInCategory.OST_PipeCurves||cat==BuiltInCategory.OST_CableTray)&&
                  Math.Max(size.x,size.y)>4&&Math.Min(size.x,size.y)>(cat==BuiltInCategory.OST_PipeCurves ? .30 : .80);
                r=new Obstruction{id=key,bounds=span,trunk=trunk};
              }
            }catch(Exception){unknown++;}
            cache.Add(key,r);
          }
          if(r!=null&&r.bounds.Hits(local))found.Add(r);
        }
      }
      return found.OrderBy(r=>r.id).ToList();
    }
  }
  static Surroundings Nearby(Document doc,IList<V3> centers,ElementId phase) {
    var categories=new[]{BuiltInCategory.OST_DuctCurves,BuiltInCategory.OST_DuctFitting,BuiltInCategory.OST_DuctAccessory,
      BuiltInCategory.OST_FlexDuctCurves,BuiltInCategory.OST_PipeCurves,BuiltInCategory.OST_FlexPipeCurves,
      BuiltInCategory.OST_PipeFitting,BuiltInCategory.OST_PipeAccessory,BuiltInCategory.OST_DuctTerminal,
      BuiltInCategory.OST_DataDevices,BuiltInCategory.OST_CommunicationDevices,BuiltInCategory.OST_FireAlarmDevices,
      BuiltInCategory.OST_ElectricalFixtures,BuiltInCategory.OST_LightingFixtures,BuiltInCategory.OST_Sprinklers,BuiltInCategory.OST_StructuralFraming,
      BuiltInCategory.OST_Conduit,BuiltInCategory.OST_CableTray,BuiltInCategory.OST_MechanicalEquipment};
    var limits=new List<ElementFilter>();
    foreach(var p in centers)limits.Add(new BoundingBoxIntersectsFilter(new Outline(new XYZ(p.x-38,p.y-38,p.z-12),new XYZ(p.x+38,p.y+38,p.z+12))));
    using(var f=new FilteredElementCollector(doc)){
      f.WhereElementIsNotElementType().WherePasses(new ElementMulticategoryFilter(categories));
      f.WherePasses(limits.Count==1?limits[0]:new LogicalOrFilter(limits));
      var ids=f.ToElementIds();
      if(ids.Count>8000)throw new InvalidOperationException("split_area");
      return new Surroundings{doc=doc,phase=phase,ids=ids};
    }
  }
  static string Held(long id,string why){return "{\"id\":"+IdText(id)+",\"hold\":"+KeyText(why)+",\"options\":[]}";}
  static string Study(Document doc,ElementId level,ElementId phase,double lo,double hi,long[] units,long[] hosts,
                      Dictionary<long,V3> aim,Dictionary<long,V3[]> ends,int count) {
    if(doc.IsFamilyDocument||doc.GetElement(level)as Level==null||doc.GetElement(phase)as Phase==null)
      throw new InvalidOperationException("verify_host");
    var rows=new Dictionary<long,string>();var centers=new Dictionary<long,V3>();
    var runs=new Dictionary<long,Run>();var missing=new HashSet<long>();
    var occupied=new List<Option>();
    foreach(long k in units) {
      try {
        var box=doc.GetElement(EID(k))as FamilyInstance;
        if(!Active(box,phase)||box.SuperComponent!=null||Key(box.LevelId)!=Key(level)||Key(box.Category.Id)!=(int)BuiltInCategory.OST_MechanicalEquipment)
          throw new InvalidOperationException();
        centers.Add(k,TFPoint(((LocationPoint)box.Location).Point,lo,hi));
      }catch(Exception){rows[k]=Held(k,"host_box_scope");}
    }
    var review=count==0?new RouteReview():null;
    if(review!=null)review.contacts.Prime(doc,centers.Values);
    var held=units.Where(k=>rows.ContainsKey(k)).ToList();
    var nearby=review!=null||centers.Count==0?new Surroundings():Nearby(doc,centers.Values.ToList(),phase);
    foreach(var k in units) {
      if(rows.ContainsKey(k))continue;
      try {
        var box=(FamilyInstance)doc.GetElement(EID(k));
        var o=Observe(doc,box,phase,lo,hi,review==null);
        var body=ReadBounds(box);var center=centers[k];
        if(Math.Abs(o.axis.z)>.001||(o.inlet-center).Plan>6||(o.inlet-o.outlet).Plan>10||
           (body.hi-body.lo).Plan>20||body.hi.z-body.lo.z>10)
          throw new InvalidOperationException("check_box_geometry");
        foreach(long h in hosts.Concat(new long[]{o.main})){
          if(h<=0||runs.ContainsKey(h)||missing.Contains(h))continue;
          try{runs.Add(h,Segment(doc,h,phase,level,lo,hi));}catch(Exception){missing.Add(h);}
        }
        Run main;
        runs.TryGetValue(o.main,out main);
        var chosen=hosts.Length==0?new long[]{o.main}:hosts;
        var scope=chosen.Where(runs.ContainsKey).Select(i=>runs[i]).OrderBy(r=>r.id==o.main?-1:r.Dist(center)).ThenBy(r=>r.id).Take(review!=null?48:8).ToList();
        if(scope.Count==0)o.issues.Add("supply_main_needed");
        foreach(var m in scope)foreach(var p in m.ports)p[2]=o.hasTap&&p[3]==o.tapOwner?1:0;
        bool wet=box.MEPModel.ConnectorManager.Connectors.Cast<Connector>().Any(c=>c.Domain==Domain.DomainPiping&&c.ConnectorType==ConnectorType.End&&c.IsConnected);
        if(wet)CoilLengths(box,o,phase);
        if(ends.ContainsKey(k))o.targets.AddRange(ends[k]);
        bool fixedBox=box.Pinned||Key(box.GroupId)>0||box.Host!=null&&!(box.Host is Level);
        if(review!=null) {
          var service=Service(o,aim.ContainsKey(k)?(V3?)aim[k]:null);
          var contacts=review.contacts.Read(doc,phase,k,o);
          rows[k]=review.Row(contacts,k,o,center,body,main,service,aim.ContainsKey(k),scope,wet,fixedBox);
          continue;
        }
        rows[k]=Report(k,o,center,body,main,aim.ContainsKey(k)?(V3?)aim[k]:null,scope,nearby,occupied,wet,fixedBox,count);
      }catch(InvalidOperationException ex){held.Add(k);rows[k]=Held(k,ex.Message);}
       catch(Exception){held.Add(k);rows[k]=Held(k,"verify_box");}
    }
    if(review!=null)return review.Wrap(units,rows,held,missing);
    return "{\"schema\":\"operator.terminal-fit.v1\",\"unreadBounds\":"+nearby.unknown+",\"excludedMains\":"+Ids(missing.OrderBy(i=>i))+
      ",\"basis\":\"Host ft. Axis point on main. Rotate around instance origin then translate. Bend, end and spacing allowances are estimates. Only eligible first picks reserve envelopes. Check outletsBehind/outletsAcross. Shortest coil leg estimates a translation at fixed anchors. Zero or negative needs repiping. Host bounds near picks exclude own traced ducts. Protect accessoryIds including inline unions and fittings. Header ports count retained taps and far end. Unscored tieIn inches [gross run to first station, lateral offset, rise]. Redesign if run <=0 or offset, rise or rotation is nonzero. Verify unresolved ties and fitting engagement. Review insulation, actual solids, links, ceilings, support, minimum straight, service and water before moving. Never a deletion list.\",\"boxes\":["+
      String.Join(",",units.Select(k=>rows[k]))+"]}";
  }
  public static string Execute(Document doc) {
    try{
      return Study(doc,EID(${q.level}L),EID(${q.phase}L),${lo}d,${hi}d,new long[]{${longs(units)}},
                   new long[]{${longs(mains)}},new Dictionary<long,V3>{${aims}},new Dictionary<long,V3[]>{${ends}},${review?0:q.limit??2});
    }catch(Exception ex){
      return "{\"schema\":\"operator.terminal-${review?"review":"fit"}.v1\",\"hold\":"+
        (ex.Message=="split_area"?"\"use_fewer_nearby_boxes\"":"\"verify_host_phase_level_and_scope\"")+",\"boxes\":[]}";
    }
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
