import type { DesignSurveyQuery } from "./survey.js";

// Preserve the entire same-band competition set in one stamped series.
// Unknown open ports can compete on either side but can never earn credit.
// Only the separate branch walks can establish a continuous route to a stub.
export function coilInventory(q:DesignSurveyQuery) {
  const domestic=q.step==="pipe_fixtures",details=q.step==="pipe_drops";
  if(!q.band_ft)throw Error("Use a measured elevation band for the water inventory.");
  return String.raw`
    const double lo=${q.band_ft[0]}d,hi=${q.band_ft[1]}d;
    int page=${q.page??1};
    var cats=new List<BuiltInCategory>(){BuiltInCategory.OST_PlumbingFixtures,BuiltInCategory.OST_MechanicalEquipment,
      BuiltInCategory.OST_PipeFitting,BuiltInCategory.OST_PipeAccessory,BuiltInCategory.OST_PipeCurves,BuiltInCategory.OST_FlexPipeCurves};
    var all=new FilteredElementCollector(d).WherePasses(new ElementMulticategoryFilter(cats))
      .WhereElementIsNotElementType().ToElements().Where(e=>Current(e,phase)).OrderBy(e=>Key(e.Id));
    long stamp=1;
    var groups=new List<List<string>>(){new List<string>()};
    int errors=0,count=0,used=0;
    foreach(var e in all){
      try{
        var cm=Manager(e);
        if(cm==null)continue;
        bool device=IsEndpoint(e),selected=false;
        var rows=new List<string>();
        var ports=cm.Connectors.Cast<Connector>().Where(Physical).OrderBy(v=>v.Id).ToList();
        string kind=Part(e);
        // Two bare ends of a loose valve are not two supply runs. Keep both
        // coordinates to catch short gaps between pipe ends and accessories.
        if(kind=="accessory" && ports.Count==2 && !ports.Any(c=>c.IsConnected))kind="loose_accessory";
        foreach(Connector c in ports){
          string service=c.PipeSystemType.ToString();
          bool pair=${domestic?'service=="DomesticColdWater"||service=="DomesticHotWater"':'service=="SupplyHydronic"||service=="ReturnHydronic"'};
          bool neutral=service=="Fitting"||service=="Global"||service=="UndefinedSystemType"||service=="OtherPipe";
          if((!pair&&!neutral)||(!device&&c.IsConnected))continue;
          var pt=map.OfPoint(c.Origin);
          double height=SurveyHeight(pt);
          if(height<lo||height>=hi)continue;
          if(device&&pair){selected=true;continue;}
          if(c.IsConnected)continue;
          rows.Add("[\"end\","+Key(e.Id)+","+c.Id+","+OnLevel(e)+","+Q(service)+","+Pt(pt)+","+Q(kind)+${details?'","+((pair&&kind=="pipe")?Tail(e,c,ports,map,phase,lo,hi):"null")+':""}"]");
        }
        if(selected)rows.Add(Node(d,e,map,new SortedSet<long>()));
        foreach(string row in rows){
          if(row.Length>26000||count>=1600)return "Reduce the elevation band. No complete inventory.";
          if(used+row.Length+1>26000){groups.Add(new List<string>());used=0;}
          groups[groups.Count-1].Add(row);
          foreach(char c in row)stamp=(stamp*131+(int)c)%2147483647;
          used+=row.Length+1;
          count++;
        }
      }catch{errors++;}
    }
    if(page>groups.Count||groups.Count>6)return "Check page count and elevation band. Include the full competition set.";
    return Bound(header+",\"schema\":\"operator.pipe-${domestic?"fixtures":details?"drops":"coils"}.v1\",\"count\":"+count+
      ",\"page\":"+page+",\"pages\":"+groups.Count+",\"stamp\":"+stamp+",\"errors\":"+errors+",\"rows\":"+List(groups[page-1])+"}");
  `;
}

// Read only to the first split, boundary, or open end. Preserve the far
// connector as evidence of an isolated tail. Never traverse air circuits,
// join across a gap, or count a route from a loaded component as a feed.
export const dropTail=String.raw`
  static List<Connector> Neighbors(Connector p){
    return p.AllRefs.Cast<Connector>().Where(c=>Physical(c) && c.Owner!=null &&
      Key(c.Owner.Id)!=Key(p.Owner.Id) && p.IsConnectedTo(c)).ToList();
  }
  static string Tail(Element e,Connector tip,List<Connector> ports,Transform map,Phase phase,double lo,double hi){
    var curve=e.Location as LocationCurve;
    if(ports.Count!=2||curve==null||!(curve.Curve is Line)||tip.Shape!=ConnectorProfileType.Round)return "null";
    var c=ports.First(p=>p.Id!=tip.Id);
    var reference=map.OfPoint(c.Origin);
    var path=new List<long>(){Key(e.Id)};
    var type=ServiceType(e);
    var name=Value(e,BuiltInParameter.RBS_SYSTEM_NAME_PARAM);
    if(type.Length>120||name.Length>180)return "null";
    string end="limit";
    long last=-1;
    int port=-1;
    for(int i=0;i<12;i++){
      var p=map.OfPoint(c.Origin);
      double height=SurveyHeight(p);
      if(c.PipeSystemType!=tip.PipeSystemType||height<lo||height>=hi){end="boundary";break;}
      var next=Neighbors(c);
      if(!c.IsConnected&&next.Count==0){
        end="open";last=Key(c.Owner.Id);port=c.Id;break;
      }
      if(!c.IsConnected||next.Count!=1){end="unclear";break;}
      var at=next[0];
      var other=at.Owner;
      var id=Key(other.Id);
      if(path.Contains(id)){end="cycle";break;}
      if(!Current(other,phase)||OnLevel(other)!=LevelKey||
         (Part(other)!="pipe"&&Part(other)!="fitting")){end="boundary";break;}
      var back=Neighbors(at);
      if(at.PipeSystemType!=tip.PipeSystemType||!at.IsConnected||back.Count!=1||
         Key(back[0].Owner.Id)!=Key(c.Owner.Id)||back[0].Id!=c.Id||at.Origin.DistanceTo(c.Origin)>.0001){
        end="unclear";break;
      }
      var t=ServiceType(other);
      if(!String.IsNullOrEmpty(t)&&t!=type){end="boundary";break;}
      var peers=Manager(other).Connectors.Cast<Connector>().Where(Physical).ToList();
      path.Add(id);
      if(peers.Count>2){end="fork";break;}
      if(peers.Count!=2){end="stop";break;}
      c=peers.First(x=>x.Id!=at.Id);
    }
    return "["+Q(type,120)+","+Q(name,180)+","+Pt(reference)+","+N(curve.Curve.Length)+","+N(2*tip.Radius)+","+
      Q(end)+","+last+","+port+","+List(path.Select(k=>k.ToString(CultureInfo.InvariantCulture)))+"]";
  }
`;
