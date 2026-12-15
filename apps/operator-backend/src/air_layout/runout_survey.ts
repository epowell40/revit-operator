// Inspect the device and its own adjacent duct only. Never walk through a
// split or substitute the diameter of a more remote run. Only the native
// instance balance and measured physical round ports are used here.
export const runoutReaders=String.raw`
  static string Airflow(Element terminal){
    try{
      var p=terminal.get_Parameter(BuiltInParameter.RBS_DUCT_FLOW_PARAM);
      if(p!=null&&p.HasValue&&p.StorageType==StorageType.Double&&p.Definition.GetDataType()==SpecTypeId.AirFlow){
        double v=UnitUtils.ConvertFromInternalUnits(p.AsDouble(),UnitTypeId.CubicFeetPerMinute);
        if(v>=0&&v<=50000)return N(v);
      }
    }catch{}
    return "null";
  }
  static string RoundIn(Connector port){
    if(port.Shape!=ConnectorProfileType.Round)return "null";
    double dia=24*port.Radius;
    return dia>0&&dia<=120?N(dia):"null";
  }
  static bool PortDirection(Connector c,string system,bool atDevice){
    string d=c.Direction.ToString();
    return c.DuctSystemType.ToString()==system&&d!=((atDevice==(system=="SupplyAir"))?"Out":"In");
  }
  static Connector Across(Connector c,string system,Phase ph){
    if(!PortDirection(c,system,true)||!c.IsConnected)return null;
    var links=c.AllRefs.Cast<Connector>().Where(o=>Physical(o)&&o.Owner!=null&&
      Key(o.Owner.Id)!=Key(c.Owner.Id)&&c.IsConnectedTo(o)).Take(2).ToList();
    if(links.Count!=1)return null;
    var b=links[0];
    if(!Current(b.Owner,ph)||!PortDirection(b,system,false)||!b.IsConnectedTo(c)||
       b.Origin.DistanceTo(c.Origin)>.0001)return null;
    var refs=b.AllRefs.Cast<Connector>().Where(o=>Physical(o)&&o.Owner!=null&&
      Key(o.Owner.Id)!=Key(b.Owner.Id)&&b.IsConnectedTo(o)).Take(2).ToList();
    if(refs.Count!=1||refs[0].Id!=c.Id||Key(refs[0].Owner.Id)!=Key(c.Owner.Id))return null;
    return b;
  }
  static string Runout(Element e,Phase ph){
    var t=e.Document.GetElement(e.GetTypeId()) as ElementType;
    string row="{\"id\":"+Key(e.Id)+",\"typeId\":"+Key(e.GetTypeId())+
      ",\"family\":"+Q(t==null?"":t.FamilyName,120)+",\"type\":"+Q(t==null?"":t.Name,120)+
      ",\"description\":"+Q(Value(t,BuiltInParameter.ALL_MODEL_DESCRIPTION),120)+",\"cfm\":"+Airflow(e);
    try{
      var ends=Manager(e).Connectors.Cast<Connector>().Where(Physical).Take(2).ToList();
      if(ends.Count!=1)return row+",\"issue\":\"check_device_ports\"}";
      var c=ends[0];
      var sys=c.DuctSystemType.ToString();
      row+=",\"system\":"+Q(sys,40)+",\"neckIn\":"+RoundIn(c);
      if(sys!="SupplyAir"&&sys!="ReturnAir"&&sys!="ExhaustAir")return row+",\"issue\":\"check_service\"}";
      var b=Across(c,sys,ph);
      if(b!=null&&Part(b.Owner)=="fitting"){
        var f=b.Owner as FamilyInstance;
        var m=f==null?null:f.MEPModel as Autodesk.Revit.DB.Mechanical.MechanicalFitting;
        var pair=Manager(b.Owner).Connectors.Cast<Connector>().Where(Physical).Take(3).ToList();
        if(m==null||m.PartType.ToString()!="Transition"||pair.Count!=2)return row+",\"issue\":\"check_fitting\"}";
        row+=",\"transitionId\":"+Key(b.Owner.Id);
        var from=pair.Single(o=>o.Id!=b.Id);
        b=Across(from,sys,ph);
      }
      if(b==null||(Part(b.Owner)!="duct"&&Part(b.Owner)!="flex"))
        return row+",\"issue\":\"inspect_local_link\"}";
      if(b.ConnectorType!=ConnectorType.End)return row+",\"issue\":\"check_shared_run\"}";
      var pair2=Manager(b.Owner).Connectors.Cast<Connector>().Where(Physical).Take(3).ToList();
      if(pair2.Count!=2||pair2.Any(o=>o.DuctSystemType.ToString()!=sys||RoundIn(o)!=RoundIn(b)))
        return row+",\"issue\":\"check_shared_run\"}";
      return row+",\"branch\":{\"id\":"+Key(b.Owner.Id)+",\"kind\":"+Q(Part(b.Owner))+
        ",\"diameterIn\":"+RoundIn(b)+"}}";
    }catch{return row+",\"issue\":\"unreadable_connection\"}";}
  }
`;

export const runoutWalk=String.raw`
    var active=new FilteredElementCollector(d).OfCategory(BuiltInCategory.OST_DuctTerminal)
      .WhereElementIsNotElementType().ToElements().Where(e=>Current(e,phase)).ToList();
    var scope=active.Where(e=>Selected(e,map)).OrderBy(e=>Key(e.Id)).ToList();
    var rows=scope.Skip(Offset).Take(Limit).Select(e=>Runout(e,phase)).ToList();
    return Bound(header+",\"schema\":\"operator.air-runouts.v1\",\"total\":"+scope.Count+
      ",\"unlocatedInSource\":"+active.Count(e=>Origin(e)==null)+",\"noLevelInSource\":"+active.Count(e=>OnLevel(e)<=0)+
      ",\"offset\":"+Offset+",\"limit\":"+Limit+",\"devices\":"+List(rows)+"}");
`;
