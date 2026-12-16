// Emit only the physical ports of the requested domain. For a piping tap
// the root is a cut plane at an explicitly chosen downstream connector.
// Keep visible any unresolved refs and stop at opposite-service ports.
export function connectorBody(piping:boolean){
  return String.raw`
  static ConnectorManager Manager(Element e){
    var curve=e as MEPCurve;
    if(curve!=null)return curve.ConnectorManager;
    var fi=e as FamilyInstance;
    return fi==null||fi.MEPModel==null?null:fi.MEPModel.ConnectorManager;
  }
  static bool Physical(Connector c){
    return c!=null&&c.Domain==Domain.${piping?"DomainPiping":"DomainHvac"}&&
      (c.ConnectorType==ConnectorType.End||c.ConnectorType==ConnectorType.Curve||
       c.ConnectorType==ConnectorType.Physical||c.ConnectorType==ConnectorType.EndSurface);
  }
  static string End(Connector c,Transform map,SortedSet<long> peers${piping?"":",ref bool portGap"}){
    string xyz="null",flow="",system="";
    bool incomplete=false;
    try{xyz=Pt(map.OfPoint(c.Origin));}catch{incomplete=true;}
    try{flow=c.Direction.ToString();}catch{}
    try{system=c.${piping?"PipeSystemType":"DuctSystemType"}.ToString();}catch{}
    ${piping?'if(!InService(c,false))incomplete=true;':""}
    var links=new SortedSet<string>(StringComparer.Ordinal);
    try{
      foreach(Connector other in c.AllRefs){
        if(!Physical(other)||other.Owner==null||Key(other.Owner.Id)==Key(c.Owner.Id))continue;
        if(!c.IsConnectedTo(other))continue;
        ${piping?'if(!InService(other,false))incomplete=true;':""}
        var k=Key(other.Owner.Id);
        links.Add("["+k+","+other.Id+"]");
        ${piping?'if(InService(c,false)&&InService(other,false))':""}peers.Add(k);
      }
      if(c.IsConnected!=(links.Count>0)||links.Count>8)incomplete=true;
    }catch{incomplete=true;}${piping?"":`
    portGap|=incomplete;`}
    return "["+c.Id+","+List(links.Take(8))+","+xyz+","+Q(flow)+","+Q(system)+","+(incomplete?"1":"0")+"]";
  }
  static string Node(Document d,Element e,Transform map,SortedSet<long> peers){
    var ports=new List<string>();${piping?"":`
    bool portGap=false;`}
    bool incomplete=false;
    var type=d.GetElement(e.GetTypeId()) as ElementType;
    string part="",length="null",kind=Part(e);
    try{
      var m=Manager(e);
      if(m==null)incomplete=true;
      else{
        var sorted=m.Connectors.Cast<Connector>().Where(Physical)${piping?'.Where(p=>AtRoot(e,p)&&(!IsEndpoint(e)||InService(p,false)))':""}.OrderBy(c=>c.Id).ToList();
        if(sorted.Count==0||sorted.Count>64)incomplete=true;
        foreach(var c in sorted.Take(64))ports.Add(End(c,map,peers${piping?"":",ref portGap"}));
      }
    }catch{incomplete=true;}
    var curve=e.Location as LocationCurve;
    // Only an actual straight rigid run is a placement span.
    if(kind=="${piping?"pipe":"duct"}"&&curve!=null&&curve.Curve is Line)length=N(curve.Curve.Length);
    var inst=e as FamilyInstance;
    var fitting=inst==null?null:inst.MEPModel as Autodesk.Revit.DB.Mechanical.MechanicalFitting;
    if(fitting!=null){try{part=fitting.PartType.ToString();}catch{incomplete=true;}}
    string family=type==null?"":type.FamilyName, name=type==null?"":type.Name;
    string desc=Value(type,BuiltInParameter.ALL_MODEL_DESCRIPTION),mark=Value(e,BuiltInParameter.ALL_MODEL_MARK);
    // A plumbing fixture is an endpoint by category. Its specification text
    // may be long. Keep the clipping marker without hiding intact topology.
    if(type==null||family.Length>240||name.Length>240||${piping?'(kind!="fixture"&&desc.Length>240)':'desc.Length>240'})incomplete=true;${piping?"":`
    // Flex length is a model measurement, never a rigid placement span.
    if(kind=="flex"&&!incomplete&&!portGap&&ports.Count==2&&e is Autodesk.Revit.DB.Mechanical.FlexDuct){
      try{
        var p=e.get_Parameter(BuiltInParameter.CURVE_ELEM_LENGTH);
        if(p!=null&&p.HasValue&&p.StorageType==StorageType.Double&&p.Definition!=null&&
           p.Definition.GetDataType()==SpecTypeId.Length){
          double feet=p.AsDouble();
          if(feet>0&&feet<=1000000)length=feet.ToString("R",CultureInfo.InvariantCulture);
        }
      }catch{length="null";}
    }`}
    return "["+Key(e.Id)+","+Q(kind)+","+Key(e.GetTypeId())+","+Q(family,240)+","+Q(name,240)+","+
      Q(mark,80)+","+Q(desc,240)+","+Q(part,80)+","+length+","+(incomplete?"1":"0")+","+List(ports)+","+${piping?'OnLevel(e)+","+Q(SystemText(e),180)':'Q(kind=="terminal"?Remarks(type):"",240)'}+"]";
  }
`;
}

export function branchWalk(piping:boolean){
  return String.raw`
    var rows=new List<string>();
    bool cut=false;
    int bytes=0;
    long stamp=1;
    while(pending.Count!=0){
      if(rows.Count>=300||bytes>=76000){cut=true;break;}
      long k=pending.Dequeue();
      var e=d.GetElement(Id(k));
      if(!Current(e,phase)){cut=true;continue;}
      var peers=new SortedSet<long>();
      var row=Node(d,e,map,peers);
      if(row.Length>25800)return "Connector fanout too large. Inspect this element separately.";
      rows.Add(row);
      bytes+=row.Length+1;
      foreach(char c in row)stamp=(stamp*131+(int)c)%2147483647;
      var kind=Part(e);
      ${piping?'if(k!=Root&&(IsEndpoint(e)||kind=="other"))continue;':'if(kind=="equipment"||kind=="other"||kind=="terminal"&&!targets.Contains(k))continue;'}
      foreach(long peer in peers)if(seen.Add(peer))pending.Enqueue(peer);
    }
    var groups=new List<List<string>>();
    int used=0;
    foreach(string row in rows){
      if(groups.Count==0||used+row.Length+1>26500){groups.Add(new List<string>());used=0;}
      groups[groups.Count-1].Add(row);
      used+=row.Length+1;
    }
    if(page>groups.Count||groups.Count>8)return "Check the page count or reduce the selected devices.";
`;
}
