import {supplyWireCodec} from "../air_layout/supply_wire.js";
import {z} from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const ft=z.number().min(-1e6).max(1e6);
const scope=z.strictObject({
  step:z.literal("supply_tree"),target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  source:z.literal(0),level:id,phase:id,band_ft:z.tuple([ft,ft]),
  main_ids:z.tuple([id]),port_id:z.int().min(0).max(2147483647),element_ids:z.array(id).min(1).max(64)
});

// Trace one explicitly oriented physical outlet. Report the caller's
// candidate equipment separately from the subset reached through that port.
// The root and boundary units are cut planes. Never cross a unit to find
// downstream loads or infer the feed direction from elevation.
export function supplyTreeSurvey(input:unknown) {
  const parsed=scope.safeParse(input);
  const bad=()=>Error("For supply_tree choose source 0, level, phase, band_ft, a duct in main_ids, an outgoing supply port_id on that duct and 1–64 known VAV element_ids.");
  if(!parsed.success)throw bad();
  const q=parsed.data,[lo,hi]=q.band_ft,old=q.target_revit_year==="2023";
  const ids=[q.phase,q.level,...q.main_ids,...q.element_ids];
  if(hi<=lo||hi-lo>100||new Set(ids).size!==ids.length||old&&ids.some(k=>k>2147483647))throw bad();
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Mechanical;

public static class OperatorDesignSurvey {
  const double Low=${lo}d,High=${hi}d;
  const long Root=${q.main_ids[0]}L;
  const int Outlet=${q.port_id};
  const string Narrow="Supply tree exceeds one retained read. Select an outgoing port on a downstream branch and keep upstream loads pending.";
${supplyWireCodec}
  sealed class Hold:Exception {public string note;public Hold(string s){note=s;}}
  static ElementId Id(long x){return new ElementId(${old?"checked((int)x)":"x"});}
  static long Key(ElementId i){return i==null?-1:i.${old?"IntegerValue":"Value"};}
  static string I(long x){return x.ToString(CultureInfo.InvariantCulture);}
  static string N(double x){
    if(!(Math.Abs(x)<=1000000))throw new Hold("Check supply dimensions and flows.");
    return x.ToString("0.######",CultureInfo.InvariantCulture);
  }
  static bool InBand(XYZ p){return p!=null&&p.Z>=Low&&p.Z<High;}
  static bool Active(Element e,ElementId phase){
    if(e==null||e.ViewSpecific||e.DesignOption!=null||!e.HasPhases())return false;
    var p=e.GetPhaseStatus(phase);
    return p==ElementOnPhaseStatus.New||p==ElementOnPhaseStatus.Existing;
  }
  static bool Physical(Connector c){
    if(c==null||c.Domain!=Domain.DomainHvac)return false;
    var k=c.ConnectorType;
    return k==ConnectorType.End||k==ConnectorType.Curve||k==ConnectorType.Surface||
      k==ConnectorType.Physical||k==ConnectorType.EndSurface;
  }
  static bool Supply(Connector c){
    try{return c.DuctSystemType==DuctSystemType.SupplyAir;}catch{return false;}
  }
  static List<Connector> AirPorts(Element e){
    var curve=e as MEPCurve;
    var f=e as FamilyInstance;
    var model=f==null?null:f.MEPModel;
    var m=curve!=null?curve.ConnectorManager:model==null?null:model.ConnectorManager;
    var list=new List<Connector>();
    if(m==null)return list;
    var seen=new HashSet<int>();int total=0;
    foreach(Connector c in m.Connectors){
      if(++total>256)throw new Hold("Check owner connector count.");
      if(!Physical(c))continue;
      if(c.Id<0||Key(c.Owner.Id)!=Key(e.Id)||!seen.Add(c.Id))throw new Hold("Check supply port identity.");
      list.Add(c);
    }
    if(list.Count>128)throw new Hold(Narrow);
    return list.OrderBy(c=>c.Id).ToList();
  }
  static string Profile(Connector c){
    try{
      if(c.Shape==ConnectorProfileType.Round)return "["+N(24*c.Radius)+"]";
      if(c.Shape==ConnectorProfileType.Rectangular)return "["+N(12*c.Width)+","+N(12*c.Height)+"]";
    }catch{}
    return "null";
  }
  static string Direction(Connector c){
    try{
      var d=c.Direction;
      if(d==FlowDirectionType.Out)return "1";
      if(d==FlowDirectionType.In)return "-1";
      if(d==FlowDirectionType.Bidirectional)return "0";
    }catch{}
    return "null";
  }
  static string Flow(Connector c){
    try{
      double q=UnitUtils.ConvertFromInternalUnits(c.Flow,UnitTypeId.CubicFeetPerMinute);
      if(q>=0)return N(q);
    }catch{}
    return "null";
  }
  // Record an external physical reference even when that owner is
  // beyond the selected band. Ambiguity and open ends stay distinct.
  sealed class Port {
    public int id,point,peerPort=-1;
    public long peer;
    public bool side;
    public string direction,profile,flow;
    public Port(Connector c,Dictionary<string,int> index,List<string> points){
      id=c.Id;direction=Direction(c);profile=Profile(c);
      side=c.ConnectorType==ConnectorType.Curve||c.ConnectorType==ConnectorType.Surface;
      var p=c.Origin;
      string key="["+Tick(p.X)+","+Tick(p.Y)+","+Tick(p.Z)+"]";
      if(!index.TryGetValue(key,out point)){
        point=points.Count;points.Add(key);index.Add(key,point);
      }
      peer=-1;
      try{
        var k=Key(c.Owner.Id);
        Connector only=null;int count=0;
        foreach(Connector a in c.AllRefs){
          if(++count>128)return;
          if(!Physical(a)||a.Owner==null||Key(a.Owner.Id)==k)continue;
          if(only!=null||!Supply(a)||!a.IsConnected||!a.IsConnectedTo(c)||!c.IsConnectedTo(a)||
              Key(a.Owner.Id)<=0||a.Id<0)return;
          only=a;
        }
        if(!c.IsConnected){if(only==null)peer=0;return;}
        if(only==null)return;
        peer=Key(only.Owner.Id);peerPort=only.Id;
      }catch{peer=-1;peerPort=-1;}
    }
    static string Tick(double v){
      if(!(Math.Abs(v)<=1000000))throw new Hold("Check host coordinates.");
      return I((long)Math.Round(v*2048));
    }
    public string Json(Dictionary<long,int> order,bool sized){
      int n;
      string mate=peer<=0?(peer==0?"0,null":"-1,null"):(order.TryGetValue(peer,out n)?I(n):I(-peer))+","+I(peerPort);
      string extra=sized?","+flow+","+profile:side?",null,null,1":"";
      return "["+I(id)+","+I(point)+","+direction+","+mate+extra+"]";
    }
  }
  static string Kind(Element e,List<Connector> cc,bool listed){
    if(e is Duct){
      var loc=e.Location as LocationCurve;
      if(loc==null||!(loc.Curve is Line))return "u";
      var ends=cc.Where(c=>c.ConnectorType==ConnectorType.End).ToList();
      if(ends.Count!=2||Profile(ends[0])=="null"||Profile(ends[0])!=Profile(ends[1]))return "u";
      return "d";
    }
    if(!(e is FamilyInstance)||e.Category==null)return "u";
    long cat=Key(e.Category.Id);
    if(cat==(long)BuiltInCategory.OST_DuctFitting){
      var m=((FamilyInstance)e).MEPModel as MechanicalFitting;
      if(cc.Count==1&&m!=null&&m.PartType.ToString()=="Cap")return "c";
      return "f";
    }
    if(cat==(long)BuiltInCategory.OST_DuctAccessory)return "a";
    if(listed&&cat==(long)BuiltInCategory.OST_MechanicalEquipment&&cc.Count==2&&
        cc.All(c=>c.ConnectorType==ConnectorType.End)&&
        cc.Count(c=>Direction(c)=="1")==1&&cc.Count(c=>Direction(c)=="-1")==1)return "v";
    return "u";
  }
  sealed class Row{
    public long id;public string kind,size;
    public List<Port> ports=new List<Port>();
    public string Json(Dictionary<long,int> order){
      return "["+I(id)+",\""+kind+"\","+size+",["+String.Join(",",ports.Select(p=>p.Json(order,kind=="s"||kind=="v")))+"]]";
    }
  }
  public static string Execute(Document doc){
    try{
      var phase=Id(${q.phase}L);
      if(doc.IsFamilyDocument||!(doc.GetElement(phase)is Phase)||!(doc.GetElement(Id(${q.level}L))is Level))
        throw new Hold("Check host phase and level.");
      var listed=new HashSet<long>(new long[]{${q.element_ids.map(id=>id+"L").join(",")}});
      var rows=new List<Row>();var points=new List<string>();var index=new Dictionary<string,int>();
      var order=new Dictionary<long,int>();
      var seen=new HashSet<long>();var pending=new Queue<long>();int total=0;
      seen.Add(Root);pending.Enqueue(Root);
      while(pending.Count>0){
        if(seen.Count>1024)throw new Hold(Narrow);
        long id=pending.Dequeue();
        var e=doc.GetElement(Id(id));
        if(!Active(e,phase)){
          if(id==Root)throw new Hold("Select an active host supply duct.");
          continue;
        }
        var cc=AirPorts(e);
        string kind;
        if(id==Root){
          cc=cc.Where(c=>c.Id==Outlet&&Supply(c)&&InBand(c.Origin)).ToList();
          if(!(e is Duct)||cc.Count!=1||!(Direction(cc[0])=="1"||Direction(cc[0])=="0"))
            throw new Hold("Choose one outgoing supply duct port in the band. Verify the direction of bidirectional ports.");
          kind="s";
        }else{
          if(cc.Count==0||!cc.Any(c=>InBand(c.Origin)&&Supply(c)))continue;
          kind=cc.All(c=>InBand(c.Origin)&&Supply(c))?Kind(e,cc,listed.Contains(id)):"u";
          cc=cc.Where(c=>InBand(c.Origin)&&Supply(c)).ToList();
          if(listed.Contains(id)&&kind!="v")kind="u";
        }
        if((total+=cc.Count)>4096)throw new Hold(Narrow);
        var row=new Row{id=id,kind=kind,size=kind=="d"?Profile(cc.First(c=>c.ConnectorType==ConnectorType.End)):"null"};
        foreach(var c in cc){
          var p=new Port(c,index,points);
          if(kind=="v"||kind=="s"){p.flow=Flow(c);p.side=false;}
          row.ports.Add(p);
          if(kind=="s"&&p.peer<=0)throw new Hold("Select a connected downstream port on the supply main.");
          if(kind!="v"&&kind!="c"&&kind!="u"&&p.peer>0&&seen.Add(p.peer))pending.Enqueue(p.peer);
        }
        rows.Add(row);order.Add(id,rows.Count);
      }
      // Coordinates are integer 1/2048 ft stations in host axes. Encode
      // repeated positions and owner references once. Never truncate a tree.
      const string prefix="{\"schema\":\"operator.design-input.v1\",\"method\":\"supply_tree\",\"items\":[";
      string item="{\"source\":\"supply_ports_v1\""+
        ",\"phaseId\":${q.phase},\"levelId\":${q.level},\"bandFt\":${JSON.stringify(q.band_ft)},\"selected\":${JSON.stringify(q.element_ids)}"+
        ",\"root\":["+I(Root)+","+I(Outlet)+"],\"points\":["+String.Join(",",points)+"],\"rows\":["+
        String.Join(",",rows.Select(r=>r.Json(order)))+"]}";
      string result=prefix+item+"]}";
      if(result.Length>32768){
        // Keep ordinary survey output transparent. Only pack an over-limit item.
        try{result=prefix+PackSupply(item)+"]}";}catch(InvalidOperationException){throw new Hold(Narrow);}
      }
      if(result.Length>32768)throw new Hold(Narrow);
      return result;
    }catch(Hold h){return h.note;}
     catch(Exception){return "Supply trace incomplete. Check current phase, outlet, service and band. Inspect the affected branch separately.";}
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
