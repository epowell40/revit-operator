// Optional evidence reads. They never enter pressure_path's retained geometry
// packet. A designation match corroborates displayed text only, not identity,
// calculation method, operating state or which losses should be applied.
export function scheduleEvidenceBody(water:boolean,hostFan=false) {
  return String.raw`
  class Search {
    public int Examined,Unsupported,Truncated,Linked,OtherPhase,Stale,Cells,Matched;
    public List<string> Rows=new List<string>();
    ${hostFan?String.raw`
    public bool FanIndex;
    public int FanViews;
    public List<string> FanOptions=new List<string>();`:""}
  }
  ${hostFan?String.raw`
  // Rank the one body we can afford to open. Fan-powered terminals and
  // filter units also have FAN in their names. Keep those alternatives.
  static int FanTitleRank(string name){
    string n=Compact(name);
    if(n.Contains("FANPOWERED")||n.Contains("FANARRAY")||n.Contains("FANFILTER")||
       n.Contains("FILTERMODULE")||n.Contains("FANREBALANCE"))return 2;
    if(n.Contains("EXHAUSTFAN")||n.Contains("UTILITYSET"))return 0;
    return 1;
  }`:""}
  static int Priority(ViewSchedule v,string tag){
    var n=Compact(v.Name);
    ${water?String.raw`
    if(n.Contains("PUMP"))return 0;
    if(n.Contains("HYDRONIC")||n.Contains("WATER"))return 1;`:String.raw`
    if(tag.StartsWith("AHU")&&(n.Contains("AIRHANDL")||n.Contains("AHU")))return 0;
    if(n.Contains("FAN")&&!n.Contains("COIL")&&!n.Contains("TERMINAL"))return 1;
    if(n.Contains("TERMINAL")&&n.Contains("SUPPLY")&&Service=="SupplyAir")return 0;
    if(n.Contains("AIRHANDL")||n.Contains("AHU")||n.Contains("TERMINAL"))return 2;`}
    return n.Contains("EQUIPMENT")?3:4;
  }
  static bool Designation(string value){
    if(IdentityField(value))return true;
    switch(Compact(value).TrimEnd("0123456789".ToCharArray())){
      case "DESIG":case "DESIGN":case "DESIGNATOR":case "MARK":case "TYPEMARK":case "IDENTIFIER":
      case "FANNO":case "PUMPNO":case "UNITNO":case "UNITID":case "EQUIPNO":
      case "FAMILYANDTYPE":case "TYPE":case "UNIT":case "UNITTAG":case "EQUIPTAG":case "EQUIPID":
      case "EQUIPMENTNO":case "ID":case "NUMBER":return true;
      default:return false;
    }
  }
  ${!water?String.raw`
  // Bare inches and parameter names identify possible displayed readings
  // only. They establish neither a water column nor pressure planes.
  static bool AirSp(string label){
    string key=Compact(label);
    if(key=="EXTERNALSP"||key=="TOTALEXTERNALSP")return true;
    if(key.StartsWith("FSP")||key.StartsWith("ESP")||key.StartsWith("TSP"))key=key.Substring(1);
    return key=="SPINCH"||key=="SPINCHES"||key=="SPINWC"||key=="SPINCHESOFWATER";
  }`:""}
  static bool Metric(string label){
    var n=Compact(label).TrimEnd("0123456789".ToCharArray());
    ${water?String.raw`
    return n.Contains("GPM")||n.Contains("HEAD")||n.Contains("FLOWRATE")||n.Contains("TDH")||
      n.Contains("PSI")||n.Contains("PRESSURE")||n=="FLOW";`:String.raw`
    return AirSp(label)||n.Contains("AIRFLOW")||n.Contains("CFM")||n.Contains("PRESSURE")||
      n.Contains("INWG")||n.Contains("INCHESWG")||n.StartsWith("MAXAPD")||n=="SP"||n=="ESP"||n=="TSP"||n=="FLOW";`}
  }
  static string DisplayUnit(string text){
    var n=Compact(text).TrimEnd("0123456789".ToCharArray());
    var units=new List<string>();
    ${water?String.raw`
    if(n.Contains("GPM"))units.Add("US_gpm");
    if(n.Contains("PSI"))units.Add("psi");
    if(n.Contains("FTWG")||n.Contains("FTWC")||n.Contains("FEETOFWATER"))units.Add("ft_wg");
    else if(n.EndsWith("FT")||n.EndsWith("FEET"))units.Add("ft");`:String.raw`
    if(n.Contains("CFM"))units.Add("cfm");
    if(n.Contains("INWG")||n.Contains("INCHESWG")||n.Contains("INWC")||n.Contains("INCHESOFWATER"))
      units.Add("in_wg");`}
    return units.Count==1?units[0]:units.Count>1?"conflict":"";
  }
  // Read the visible Body grid, not the definition order. The latter includes
  // hidden fields. Revit places grouped column labels in Body above Parameter
  // cells; Header may contain only the title with a different column count.
  static string ParameterLabel(ViewSchedule v,long parameter){
    try{
      if(parameter>0){
        var p=v.Document.GetElement(Id(parameter)) as ParameterElement;
        if(p!=null)return p.Name??"";
      }else if(parameter< -1)return LabelUtils.GetLabelFor((BuiltInParameter)parameter)??"";
    }catch{}
    return "";
  }
  static List<string> Heading(ViewSchedule v,TableSectionData body,int start,int col){
    var parts=new List<string>();
    if(!v.Definition.ShowHeaders)return parts;
    for(int r=body.FirstRowNumber;r<start;r++){
      var m=body.GetMergedCell(r,col);
      int top=m==null?r:m.Top, left=m==null?col:m.Left;
      if(top!=r||m!=null&&m.Right-m.Left+1>=body.NumberOfColumns)continue;
      string label=(v.GetCellText(SectionType.Body,top,left)??"").Trim();
      if(label.Length>0&&label.Length<=72&&!parts.Contains(label))parts.Add(label);
    }
    return parts;
  }
  static string Reading(ViewSchedule v,TableSectionData body,List<string> labels,int row,int col){
    if(body.GetCellType(row,col)==CellType.Text)return null;
    long parameter=Key(body.GetCellParamId(row,col));
    string name=ParameterLabel(v,parameter);
    string title=labels.LastOrDefault()??"";
    string header=string.Join(" / ",labels.Take(Math.Max(0,labels.Count-1)));
    if(!Metric(title)&&!Metric(name)&&!Metric(header))return null;
    string text=(v.GetCellText(SectionType.Body,row,col)??"").Trim();
    // Keep the displayed decimal/grouping convention and any unit. Skip notes.
    if(text.Length>48||!text.Any(char.IsDigit))return null;
    var suffix=new string(text.Where(char.IsLetter).ToArray()).ToUpperInvariant();
    if(suffix!=""&&!new[]{${water?'"FT","FEET","GPM","PSI","FTWG","FTWC","FEETOFWATER"':'"CFM","INWG","INWC","INCHESWG","INCHESOFWATER"'}}.Contains(suffix))return null;
    var unit=DisplayUnit(header+" "+title);
    var suffixUnit=DisplayUnit(suffix);
    var groupUnit=DisplayUnit(header);
    var titleUnit=DisplayUnit(title);
    bool conflict=groupUnit!=""&&titleUnit!=""&&groupUnit!=titleUnit||unit=="conflict"||suffixUnit=="conflict"||unit!=""&&suffixUnit!=""&&unit!=suffixUnit;
    ${!water?String.raw`
    if((unit=="cfm"||suffixUnit=="cfm")&&(AirSp(header)||AirSp(title)||AirSp(name)))conflict=true;`:""}
    string source=unit!=""?"heading":suffixUnit!=""?"display":"unconfirmed";
    if(unit=="")unit=suffixUnit;
    return "{\"column\":"+col+",\"field\":"+Q(name,50)+",\"parameter\":"+parameter+
      ",\"heading\":"+Q(title,56)+",\"group\":"+Q(header,72)+",\"display\":"+Q(text,48)+
      ",\"unit\":"+(unit==""||conflict?"null":Q(unit))+",\"basis\":"+Q(conflict?"conflict":source)+"}";
  }
  static void ReadTable(ViewSchedule v,List<string> sheets,Search check,string tag){
    var def=v.Definition;
    if(def.IsMaterialTakeoff||def.IsKeySchedule){check.Unsupported++;return;}
    if(def.CanIncludeLinkedFiles()&&def.IncludeLinkedFiles){check.Linked++;return;}
    var phase=v.get_Parameter(BuiltInParameter.VIEW_PHASE);
    long phaseId=phase!=null&&phase.HasValue&&phase.StorageType==StorageType.ElementId?Key(phase.AsElementId()):-1;
    if(phaseId>0&&phaseId!=PhaseKey){check.OtherPhase++;return;}
    if(def.GetFieldCount()>80){check.Unsupported++;return;}
    ${hostFan?String.raw`
    // Rebuilding several closed bodies can consume an entire native read.
    // A listed alternative passes the same scope checks but has no row claim.
    if(check.FanIndex){
      check.FanViews++;
      if(check.FanViews<=12)check.FanOptions.Add("{\"scheduleId\":"+Key(v.Id)+",\"name\":"+Q(v.Name,96)+
        ",\"phase\":"+phaseId+",\"sample\":"+List(sheets.Take(1))+
        ",\"bodyAttempted\":"+(check.FanViews==1?"true":"false")+"}");
      if(check.FanViews>1)return;
    }`:""}
    // A closed schedule may have an out-of-date cached body. Refresh the
    // view's read cache only. Never edit the document or set NeedsRefresh.
    if(v.IsDataOutOfDate()&&!v.RefreshData()){check.Stale++;return;}
    var body=v.GetTableData().GetSectionData(SectionType.Body);
    if(body==null||v.IsDataOutOfDate()||body.IsDataOutOfDate()){check.Stale++;return;}
    if(body.NumberOfColumns<2||body.NumberOfColumns>48||body.NumberOfRows==0){check.Unsupported++;return;}
    int start=body.FirstRowNumber;
    while(start<=body.LastRowNumber&&start<body.FirstRowNumber+6){
      bool data=false;
      for(int column=body.FirstColumnNumber;column<=body.LastColumnNumber;column++)
        if(body.GetCellType(start,column)==CellType.Parameter){data=true;break;}
      if(data)break;
      start++;
    }
    if(start>body.LastRowNumber||start>=body.FirstRowNumber+6){check.Unsupported++;return;}
    var headings=new Dictionary<int,List<string>>();
    var keys=new List<int>();
    for(int column=body.FirstColumnNumber;column<=body.LastColumnNumber;column++){
      var labels=Heading(v,body,start,column);
      headings.Add(column,labels);
      if(Designation(labels.LastOrDefault()??"")||Designation(ParameterLabel(v,Key(body.GetCellParamId(start,column)))))
        keys.Add(column);
    }
    if(keys.Count==0){check.Unsupported++;return;}
    if(keys.Count>3)check.Truncated++;
    if(body.LastRowNumber-start+1>160)check.Truncated++;
    for(int row=start;row<=body.LastRowNumber&&row<start+160;row++){
      foreach(int col in keys.Take(3)){
        if(check.Cells>=1200){check.Truncated++;return;}
        check.Cells++;
        if(body.GetCellType(row,col)!=CellType.Parameter)continue;
        string text=v.GetCellText(SectionType.Body,row,col);
        // Tag-like substrings are useful clues on an equipment family.
        // In a schedule identity cell, P-AHU-1 is a different unit from AHU-1.
        if(String.IsNullOrWhiteSpace(text)||text.Length>512||
          text.Trim().ToUpperInvariant().Replace("-","").Replace("_","").Replace(" ","")!=tag)continue;
        check.Matched++;
        if(check.Rows.Count>=4)break;
        var values=new List<string>();
        for(int j=body.FirstColumnNumber;j<=body.LastColumnNumber;j++){
          if(j==col)continue;
          try{
            string reading=Reading(v,body,headings[j],row,j);
            if(reading!=null)values.Add(reading);
          }catch{check.Unsupported++;}
        }
        check.Rows.Add("{\"schedule\":"+Key(v.Id)+",\"name\":"+Q(v.Name,96)+",\"phase\":"+phaseId+
          ",\"itemized\":"+(def.IsItemized?"true":"false")+",\"placements\":"+List(sheets.Take(3))+
          ",\"placementCount\":"+sheets.Count+",\"row\":"+row+",\"idColumn\":"+col+
          ",\"designation\":"+Q(text,96)+",\"readings\":"+List(values.Take(6))+
          ",\"omittedReadings\":"+Math.Max(0,values.Count-6)+"}");
        break;
      }
    }
  }
  static string Evidence(Document d,Phase phase,Transform map,string header){
    var hits=new Dictionary<long,string>();
    string summary;
    var all=new FilteredElementCollector(d).OfCategory(BuiltInCategory.OST_MechanicalEquipment)
      .WhereElementIsNotElementType().ToElements().Where(e=>Current(e,phase)&&Selected(e,map))
      .OrderBy(e=>Key(e.Id)).ToList();
    var owners=Matches(d,all,hits,out summary);
    var ids=owners.Take(6).Select(e=>{
      var type=d.GetElement(e.GetTypeId()) as ElementType;
      return "{\"id\":"+Key(e.Id)+",\"mark\":"+Q(Value(e,BuiltInParameter.ALL_MODEL_MARK),64)+
        ",\"family\":"+Q(type==null?"":type.FamilyName,80)+",\"type\":"+Q(type==null?"":type.Name,80)+
        ",\"matches\":"+hits[Key(e.Id)]+"}";
    });
    header+=summary+",\"owners\":"+List(ids)+",\"ownerCount\":"+owners.Count;
    if(owners.Count==0)return Bound(header+",\"hold\":\"no_scoped_owner\",\"rows\":[]}");
    var check=new Search();
    var locations=new Dictionary<long,List<string>>();
    var tables=new Dictionary<long,ViewSchedule>();${hostFan?String.raw`
    var listedTables=new HashSet<long>();`:""}
    int placements=0;
    foreach(var inst in new FilteredElementCollector(d).OfClass(typeof(ScheduleSheetInstance)).Cast<ScheduleSheetInstance>()){
      if(++placements>800){check.Truncated++;break;}
      if(inst.IsTitleblockRevisionSchedule)continue;
      try{
        var sheet=d.GetElement(inst.OwnerViewId) as ViewSheet;
        if(sheet==null||sheet.IsPlaceholder)continue;
        var v=d.GetElement(inst.ScheduleId) as ViewSchedule;
        if(v==null||v.IsTemplate)continue;
        long category=Key(v.Definition.CategoryId);
        if(category!=(long)BuiltInCategory.OST_MechanicalEquipment)continue;
        long id=Key(v.Id);
        if(!tables.ContainsKey(id)){tables.Add(id,v);locations.Add(id,new List<string>());}
        var listed=sheet.get_Parameter(BuiltInParameter.SHEET_SCHEDULED);
        string listedFlag=listed!=null&&listed.HasValue&&listed.StorageType==StorageType.Integer?
          (listed.AsInteger()==0?"false":"true"):"null";
        string placement="{\"sheet\":"+Key(sheet.Id)+",\"number\":"+Q(sheet.SheetNumber,32)+
          ",\"inSheetList\":"+listedFlag+",\"segment\":"+inst.SegmentIndex+"}";
        ${hostFan?String.raw`// A split schedule can also appear on an unlisted coordination sheet.
        // Prefer a listed example even if a working copy was collected first.
        if(listedFlag=="true"&&listedTables.Add(id))locations[id].Insert(0,placement);
        else `:""}locations[id].Add(placement);
      }catch{check.Unsupported++;}
    }
    string tag=TagNeedle();
    // Keep same-priority alternatives, but do not regenerate unrelated
    // schedule bodies after finding a usable candidate. Unread schedules
    // stay explicit and a match never certifies owner identity.
    int matchedPriority=-1;
    foreach(var v in tables.Values.OrderBy(s=>Priority(s,tag))${hostFan?String.raw`
      .ThenBy(s=>listedTables.Contains(Key(s.Id))?0:1).ThenBy(s=>FanTitleRank(s.Name))`:""}.ThenBy(s=>Key(s.Id))){
      if(check.Examined>=12||check.Cells>=1200)break;
      int priority=Priority(v,tag);
      ${hostFan?String.raw`
      if(check.Examined==0)check.FanIndex=priority==1;
      if(check.FanIndex&&priority!=1)break;`:""}
      if(matchedPriority>=0&&priority>matchedPriority)break;
      check.Examined++;
      try{ReadTable(v,locations[Key(v.Id)],check,tag);}catch{check.Unsupported++;}
      if(check.Rows.Count>0&&matchedPriority<0)matchedPriority=priority;
    }
    ${hostFan?String.raw`
    if(check.FanIndex){
      check.Examined-=Math.Max(0,check.FanViews-1);
      header+=",\"fanOptions\":"+List(check.FanOptions)+",\"omittedFanOptions\":"+Math.Max(0,check.FanViews-12)+
        ",\"fanScope\":\"One body attempted at most, favoring listed sheets and likely fan tables. Options cover screened views only. Read alternatives with mechanical_schedule by schedule_id. Verify full designation, phase and units.\"";
    }`:""}
    return Bound(header+",\"tables\":"+tables.Count+",\"examined\":"+check.Examined+
      ",\"unexamined\":"+(tables.Count-check.Examined)+",\"unsupported\":"+check.Unsupported+
      ",\"skippedLinked\":"+check.Linked+",\"otherPhase\":"+check.OtherPhase+",\"stale\":"+check.Stale+
      ",\"boundedReads\":"+check.Truncated+",\"identityCellsRead\":"+check.Cells+
      ",\"matchedRows\":"+check.Matched+",\"rows\":"+List(check.Rows)+
      ",\"multipleCandidates\":"+(owners.Count>1||check.Matched>1${hostFan?"||check.FanViews>1":""}?"true":"false")+
      ",\"scope\":\"Placed mechanical equipment tables only. Search ends after the first matching priority group or read budget. If unexamined is positive, verify other possible tables with mechanical_schedule. A whole-cell designation match does not bind a row to an owner or sheet segment. Sheet list inclusion does not prove issuance. Check itemization, phase, alternatives, notes, condition and units. Missing or ambiguous values stay unresolved. Never replace connected flow.\"}");
  }
`;
}

export function lossEvidenceBody(water:boolean,ids:readonly number[]) {
  const scale=water?"PoundsForcePerSquareInch":"InchesOfWater60DegreesFahrenheit";
  const pressure=water?"psi":"in_wg";
  return String.raw`
  static string Scalar(Func<double> read,bool pressure=false){
    try{
      double value=read();
      if(pressure)value=UnitUtils.ConvertFromInternalUnits(value,UnitTypeId.${scale});
      if(Math.Abs(value)<=2000000)return value.ToString("R",CultureInfo.InvariantCulture);
    }catch{}
    return "null";
  }
  static string ConnectorLoss(Connector c){
    string direction="",method="",rate="null",connected="null";
    long system=-1;
    try{direction=c.Direction.ToString();}catch{}
    try{connected=c.IsConnected?"true":"false";}catch{}
    try{var s=c.MEPSystem;if(s!=null)system=Key(s.Id);}catch{}
    try{rate=Scalar(()=>UnitUtils.ConvertFromInternalUnits(c.Flow,UnitTypeId.${water?"UsGallonsPerMinute":"CubicFeetPerMinute"}));}catch{}
    try{method=c.Assigned${water?"Pipe":"Duct"}LossMethod.ToString();}catch{}
    return "{\"id\":"+c.Id+",\"direction\":"+Q(direction)+",\"connected\":"+connected+
      ",\"systemId\":"+system+",\"flow\":"+rate+",\"calculatedPressureDrop\":"+Scalar(()=>c.PressureDrop,true)+
      ",\"assignedPressureDrop\":"+Scalar(()=>c.AssignedPressureDrop,true)+",\"velocityPressure\":"+Scalar(()=>c.VelocityPressure,true)+
      ",\"coefficient\":"+Scalar(()=>c.Coefficient)+",\"${water?"assignedKCoefficient":"assignedLossCoefficient"}\":"+
      Scalar(()=>c.${water?"AssignedKCoefficient":"AssignedLossCoefficient"})+
      ",\"assignedMethod\":"+(method==""?"null":Q(method,48))+"}";
  }
  static string FieldLoss(Parameter p,string scope,bool restrict){
    var d=p.Definition;
    if(d==null||!p.HasValue)return null;
    long id=Key(p.Id);
    string name=Compact(d.Name).TrimEnd("0123456789".ToCharArray());
    string what="";
    var partName=new string(name.Where(c=>!char.IsDigit(c)).ToArray());
    if(new[]{${water?'"COOLINGCOILWATERPRESSUREDROP","HEATINGCOILWATERPRESSUREDROP","COILWATERPRESSUREDROP"':
      '"COOLINGCOILAIRPRESSUREDROP","HEATINGCOILAIRPRESSUREDROP","FILTERAIRPRESSUREDROP","COILAIRPRESSUREDROP"'}}.Contains(partName))
      what="partPressureDrop";
    else if(restrict)return null;
    else if(name=="MAXSTATICPRESSUREDROP"||name=="MAXIMUMSTATICPRESSUREDROP"||
      name=="MAXPRESSUREDROP"||name=="MAXIMUMPRESSUREDROP")what="limit";
    else if(id==(long)BuiltInParameter.RBS_PRESSURE_DROP||id==(long)BuiltInParameter.${water?"RBS_PIPE_PRESSUREDROP_PARAM":"RBS_DUCT_PRESSURE_DROP"}||
        name=="PRESSUREDROP"||name=="PRESSURELOSS"||name=="STATICPRESSUREDROP"||name=="TOTALPRESSURELOSS"||
        ${water?'name=="WATERPRESSUREDROP"||name=="PRESSUREDROPPSI"':'name=="AIRPRESSUREDROP"||name=="PRESSUREDROPINWG"'})what="pressureDrop";
    else if(id==(long)BuiltInParameter.RBS_LOSS_COEFFICIENT||name=="LOSSCOEFFICIENT"||name=="PRESSURELOSSCOEFFICIENT")
      what="lossCoefficient";
    ${water?String.raw`else if(id==(long)BuiltInParameter.RBS_PIPE_FITTING_LOSS_KFACTOR_PARAM||
        id==(long)BuiltInParameter.RBS_PIPE_TYPE_FITTING_LOSS_KFACTOR_PARAM||name=="KCOEFFICIENT")what="K";
    else if(id==(long)BuiltInParameter.RBS_PIPE_VALVE_LOSS_CVFACTOR_PARAM||
        id==(long)BuiltInParameter.RBS_PIPE_TYPE_VALVE_LOSS_CVFACTOR_PARAM||name=="CV"||name=="VALVECV")what="Cv";
    `:""}else if(id==(long)BuiltInParameter.RBS_${water?"PIPE":"DUCT"}_FITTING_LOSS_METHOD_SERVER_PARAM||
        id==(long)BuiltInParameter.RBS_${water?"PIPE":"DUCT"}_FITTING_LOSS_METHOD_PARAM||name=="LOSSMETHOD")
      what="method";
    else return null;
    string head="{\"scope\":"+Q(scope)+",\"id\":"+id+",\"name\":"+Q(d.Name,56)+",\"field\":"+Q(what);
    if(what=="method"){
      string text=p.StorageType==StorageType.String?p.AsString():p.AsValueString();
      Guid guid;
      return String.IsNullOrWhiteSpace(text)||Guid.TryParse(text,out guid)?null:head+",\"display\":"+Q(text,64)+"}";
    }
    string unit=null,value="null",display=null;
    if(p.StorageType==StorageType.Double){
      var spec=d.GetDataType();
      if((what=="pressureDrop"||what=="partPressureDrop"||what=="limit")&&spec==SpecTypeId.${water?"PipingPressure":"HvacPressure"}){
        value=Scalar(()=>p.AsDouble(),true);
        unit="${pressure}";
      }else if(spec==SpecTypeId.Number||spec==SpecTypeId.Factor)value=Scalar(()=>p.AsDouble());
      else display=p.AsValueString();
    }else if(p.StorageType==StorageType.String)display=p.AsString();
    else if(p.StorageType==StorageType.Integer&&d.GetDataType()==SpecTypeId.Int.Integer)
      value=Scalar(()=>p.AsInteger());
    if(value=="null"&&(String.IsNullOrWhiteSpace(display)||display.Length>48||!display.Any(char.IsDigit)))return null;
    return head+",\"value\":"+value+",\"unit\":"+(unit==null?"null":Q(unit))+
      (display==null?"":",\"display\":"+Q(display,48))+"}";
  }
  static string Evidence(Document d,Phase phase,Transform map,string header){
    var records=new List<string>();
    foreach(long id in new long[]{${ids.map(n=>n+"L").join(",")}}){
      string start="{\"id\":"+id;
      try{
        var e=d.GetElement(Id(id));
        if(!Current(e,phase)||!Selected(e,map)){records.Add(start+",\"hold\":\"scope\"}");continue;}
        string kind=Kind(e);
        if(kind!="fitting"&&kind!="accessory"&&kind!="terminal"&&kind!="equipment"){
          records.Add(start+",\"hold\":\"component_only\"}");continue;
        }
        var all=Ports(e);
        if(all.Length>64){records.Add(start+",\"hold\":\"port_limit\"}");continue;}
        var ports=all.Where(c=>Classification(c)==Service).ToArray();
        if(ports.Length==0){records.Add(start+",\"hold\":\"no_exact_service\"}");continue;}
        var fields=new SortedSet<string>(StringComparer.Ordinal);
        int gaps=0,limited=0;
        // Keep a pump's supply and return ports separate. Never silently
        // apply owner-level parameters across services or system identities.
        bool mixed=all.Length!=ports.Length;
        try{
          if(ports.Select(c=>c.MEPSystem).Where(s=>s!=null).Select(s=>Key(s.Id)).Distinct().Count()>1)mixed=true;
          if(kind=="equipment"){
            var cm=((FamilyInstance)e).MEPModel.ConnectorManager;
            if(cm.Connectors.Size>128||cm.Connectors.Cast<Connector>().Any(c=>c.Domain==Domain.${water?"DomainHvac":"DomainPiping"}))
              mixed=true;
          }
        }catch{mixed=true;}
        if(!mixed||kind=="equipment"){
          foreach(var item in new Element[]{e,d.GetElement(e.GetTypeId())}){
            if(item==null)continue;
            try{
              int count=0;
              foreach(Parameter p in item.Parameters){
                if(++count>1536){limited++;break;}
                try{
                  var field=FieldLoss(p,item==e?"instance":"type",mixed);
                  if(field!=null)fields.Add(field);
                }catch{gaps++;}
              }
            }catch{gaps++;}
          }
        }
        var bodyType=d.GetElement(e.GetTypeId()) as ElementType;
        records.Add(start+",\"kind\":"+Q(kind)+",\"type\":"+Key(e.GetTypeId())+
          ",\"familyAndType\":"+Q(bodyType==null?"":bodyType.FamilyName+" / "+bodyType.Name,136)+
          ",\"ports\":"+List(ports.Take(4).Select(ConnectorLoss))+",\"omittedPorts\":"+Math.Max(0,ports.Length-4)+
          ",\"otherServiceOrUnknown\":"+(all.Length-ports.Length)+",\"mixedOrUnresolved\":"+(mixed?"true":"false")+
          ",\"parameters\":"+(mixed?"[]":List(fields.Take(5)))+
          (mixed?",\"unallocatedPartFields\":"+List(fields.Take(5)):"")+",\"omittedParameters\":"+Math.Max(0,fields.Count-5)+
          ",\"parameterGaps\":"+gaps+",\"scanLimits\":"+limited+"}");
      }catch{records.Add(start+",\"hold\":\"unreadable\"}");}
    }
    return Bound(header+",\"pressureUnit\":\"${pressure}\",\"flowUnit\":\"${water?"US_gpm":"cfm"}\",\"owners\":"+List(records)+
      ",\"scope\":\"Exact-service connectors with signed flow. Confirm functional role with family and type. A Union can be a valve, damper or detector. Pressure unit applies to connector pressure fields. Parameters have separate units. Unallocated part fields have no service or path assignment. Limits are not actual losses. Null means unavailable. Zero does not prove zero loss. Verify direction, flow basis and method. Ports and assignments can describe the same loss. Never sum these readings or treat Cv as K.\"}");
  }
`;
}
