// Visual follow-up for disconnected geometry. A nearby duct, transition
// or coil cannot authorize a jump in the connector graph or a duty change.
export function gapEvidenceBody(water:boolean,ids:readonly number[]) {
  const runs=water?"Pipe":"Duct";
  return String.raw`
  static string Dimensions(Connector port){
    if(port.Shape==ConnectorProfileType.Round)return "["+N(port.Radius*24)+"]";
    if(port.Shape==ConnectorProfileType.Rectangular||port.Shape==ConnectorProfileType.Oval)
      return "["+N(port.Width*12)+","+N(port.Height*12)+"]";
    return "[]";
  }
  static bool OpenEnd(Connector c){
    if(c.ConnectorType==ConnectorType.Curve||c.IsConnected)return false;
    foreach(Connector b in c.AllRefs)if(Physical(b)&&Key(b.Owner.Id)!=Key(c.Owner.Id)&&c.IsConnectedTo(b))return false;
    return true;
  }
  static string PinLabel(Connector port, Transform map){
    string side="";
    try{side=port.Direction.ToString();}catch{}
    var e=port.Owner;
    return "{\"pin\":["+Key(e.Id)+","+port.Id+"],\"kind\":"+Q(Kind(e))+
      ",\"class\":"+Q(Classification(port))+",\"direction\":"+Q(side)+
      ",\"shape\":"+Q(port.Shape.ToString())+",\"inches\":"+Dimensions(port)+
      ",\"pointFt\":"+Pt(map.OfPoint(port.Origin))+"}";
  }
  static string ReviewGap(Document d,Phase phase,Transform map,Connector c,ref bool limited){
    var axis=c.CoordinateSystem.BasisZ;
    var location=c.Origin;
    var v=new XYZ(4.01,4.01,4.01);
    var cats=new[]{BuiltInCategory.OST_${runs}Curves,BuiltInCategory.OST_${runs}Fitting,
      BuiltInCategory.OST_${runs}Accessory,BuiltInCategory.OST_Flex${runs}Curves,
      BuiltInCategory.OST_MechanicalEquipment${water?"":",BuiltInCategory.OST_DuctTerminal"}};
    int tested=0;
    var hits=new List<KeyValuePair<double,string>>();
    using(var box=new Outline(location-v,location+v))
    using(var bounds=new BoundingBoxIntersectsFilter(box))
    using(var types=new ElementMulticategoryFilter(cats))
    using(var fc=new FilteredElementCollector(d)){
      foreach(var e in fc.WhereElementIsNotElementType().WherePasses(types).WherePasses(bounds)){
        if(++tested>128){limited=true;break;}
        if(Key(e.Id)==Key(c.Owner.Id)||!Current(e,phase))continue;
        try{
          if(Cap(Part(e)))continue;
          var ports=Ports(e);
          if(ports.Length>64){limited=true;continue;}
          foreach(var b in ports){
            if(Classification(b)!=Service||!OpenEnd(b))continue;
            XYZ dir=b.CoordinateSystem.BasisZ,delta=b.Origin-location;
            double gap=delta.GetLength()*12,dot=axis.DotProduct(dir);
            if(gap>48||dot>-.98)continue;
            double off=delta.CrossProduct(axis).GetLength()*12;
            double alongFirst=delta.DotProduct(axis)*12,alongSecond=-delta.DotProduct(dir)*12;
            var candidate="{\"other\":"+PinLabel(b,map)+",\"gapIn\":"+N(gap)+
              ",\"lateralIn\":"+N(off)+",\"alongIn\":["+N(alongFirst)+","+N(alongSecond)+"],\"normalDot\":"+N(dot)+
              ",\"behind\":"+(Math.Min(alongFirst,alongSecond)<-.01?"true":"false")+"}";
            hits.Add(new KeyValuePair<double,string>(gap,candidate));
            if(hits.Count>4)limited=true;
          }
        }catch{limited=true;}
      }
    }
    return "{\"open\":"+PinLabel(c,map)+",\"possibilities\":"+List(hits.OrderBy(k=>k.Key).ThenBy(k=>k.Value,StringComparer.Ordinal).Take(4).Select(k=>k.Value))+"}";
  }
  static string Evidence(Document d,Phase phase,Transform map,string header){
    var ids=new long[]{${ids.map(n=>n+"L").join(",")}};
    var owners=new List<string>();
    bool limited=false;
    int probes=0;
    foreach(long id in ids){
      var e=d.GetElement(Id(id));
      if(!Current(e,phase)||!Selected(e,map)||Kind(e)=="other")
        return "Check the requested owners, service, level or band and phase.";
      var ends=new List<string>();
      var conflicts=new SortedSet<string>(StringComparer.Ordinal);
      try{
        var ports=Ports(e);
        if(ports.Length>64)limited=true;
        else if(!Cap(Part(e)))foreach(var c in ports){
                    if(!Accepted(c))continue;
          if(!OpenEnd(c)){
            // A conflicting service can stop a real physical trace. Show
            // what caused the stop without traversing or reclassifying it.
            int scanned=0;
            foreach(Connector b in c.AllRefs){
              if(++scanned>64){limited=true;break;}
              if(!Physical(b)||b.Owner==null||Key(b.Owner.Id)==id||!c.IsConnectedTo(b)||!b.IsConnectedTo(c)||
                !Current(b.Owner,phase)||Accepted(b))continue;
              if(conflicts.Count>=4){limited=true;break;}
              conflicts.Add("{\"from\":"+PinLabel(c,map)+",\"to\":"+PinLabel(b,map)+"}");
            }
            continue;
          }
          if(++probes>12){limited=true;break;}
          ends.Add(ReviewGap(d,phase,map,c,ref limited));
        }
      }catch{limited=true;}
      owners.Add("{\"id\":"+id+",\"ends\":"+List(ends)+",\"serviceStops\":"+List(conflicts)+"}");
    }
    return Bound(header+",\"searchIn\":48,\"limited\":"+(limited?"true":"false")+
      ",\"scope\":\"Service stops are physical peers outside the requested classification. Do not cross them. Opposing open ports are for drawing review only. Along distances are signed from each face. Behind means overlap or reversal. Recheck both sizes, slope, service, drawings and nearby equipment. No connections inferred. Never use as a route page.\",\"owners\":"+List(owners)+"}");
  }
`;
}
