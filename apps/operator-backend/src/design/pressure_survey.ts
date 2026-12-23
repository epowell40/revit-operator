import { nearbyDuctEnds } from "./pressure_nearby.js";
import type { DesignSurveyQuery } from "./survey.js";
import { lossEvidenceBody, scheduleEvidenceBody } from "./pressure_evidence.js";
import { gapEvidenceBody } from "./pressure_gaps.js";

const categories = {
  terminal: "OST_DuctTerminal", equipment: "OST_MechanicalEquipment", duct: "OST_DuctCurves",
  pipe: "OST_PipeCurves", accessory: "OST_DuctAccessory", fitting: "OST_DuctFitting"
} as const;

// Never put query text into the native program. Match the complete
// designation even when a family uses a space or underscore instead of "-".
function tagSearch(tag:string) {
  const chars=Array.from(tag,c=>"(char)"+c.charCodeAt(0)).join(",");
  return String.raw`
  static bool IsTag(string field,string needle){
    if(String.IsNullOrWhiteSpace(field)||field.Length>512)return false;
    var value=field.ToUpperInvariant();
    for(int i=0;i<value.Length;i++){
      if(i>0&&char.IsLetterOrDigit(value[i-1])||value[i]!=needle[0])continue;
      int j=i,k=0;
      while(j<value.Length&&k<needle.Length){
        char c=value[j++];
        if(c=='-'||c=='_'||c==' ')continue;
        if(c!=needle[k])break;
        k++;
      }
      if(k!=needle.Length||j<value.Length&&char.IsLetterOrDigit(value[j]))continue;
      // A trailing revision or subunit is part of the designation.
      if(j+1<value.Length&&"-./".Contains(value[j])&&char.IsLetterOrDigit(value[j+1]))continue;
      return true;
    }
    return false;
  }
  static bool IdentityField(string name){
    switch(Compact(name)){
      case "TAG":case "TAGNUMBER":case "TAGID":case "DESIGNATION":case "IDENTIFICATION":
      case "EQUIPMENTTAG":case "EQUIPMENTMARK":case "EQUIPMENTNUMBER":case "EQUIPMENTID":
      case "EQUIPMENTDESIGNATION":case "UNITTAG":case "UNITNUMBER":case "UNITMARK":
      case "AHUTAG":case "FANTAG":case "PUMPTAG":case "DEVICETAG":case "ASSETNUMBER":
      case "MECHANICALEQUIPMENTTAG":case "UNITDESIGNATION":return true;
      default:return false;
    }
  }
  // Read by name instead of enumerating hundreds of unrelated parameters
  // for every candidate. GetParameters retains duplicate definitions.
  static string[] IdentityLabels(){
    return new[]{"Tag","TAG","TagNumber","Tag Number","Tag ID","Tag #","Designation","DESIGNATION","Desig.","DESIG.","Desig","DESIG","Identification",
      "Equipment Tag","Equipment Number","Equipment ID","Equipment Mark","Equipment Designation","Equipment #",
      "Unit Tag","Unit Number","Unit Mark","Unit Designation","Unit #","AHU_TAG","AHU Tag","Fan Tag","FAN_TAG",
      "Pump Tag","PUMP_TAG","Device Tag","Asset Number","Mechanical Equipment Tag","TAG_NUMBER","TAG_ID",
      "EQUIPMENT_TAG","EQUIPMENT_NUMBER","UNIT_TAG","UNIT_NUMBER"};
  }
  static void Identity(Element e,string scope,string needle,string[] labels,ISet<string> hits,ref bool gap){
    if(e==null)return;
    // Probe the per-element index once. Never reuse another instance's labels
    // or read a single map value where multiple definitions could exist.
    ParameterMap index=null;
    try{index=e.ParametersMap;}catch{}
    foreach(var name in labels){
      if(index!=null){
        try{if(!index.Contains(name))continue;}catch{index=null;}
      }
      try{
        var parameters=e.GetParameters(name);
        if(parameters.Count>4)gap=true;
        foreach(Parameter p in parameters.Take(4)){
          if(p.Definition==null||!p.HasValue)continue;
          string value=p.StorageType==StorageType.String?p.AsString():
            p.StorageType==StorageType.Integer?p.AsInteger().ToString(CultureInfo.InvariantCulture):"";
          if(value!=null&&value.Length>512)gap=true;
          if(IsTag(value,needle))hits.Add(scope+"."+p.Definition.Name);
        }
      }catch{gap=true;}
    }
  }
  static string TagNeedle(){
    return new string(new char[]{${chars}}).ToUpperInvariant().Replace("-","").Replace("_","").Replace(" ","");
  }
  static List<Element> Matches(Document d,List<Element> candidates,Dictionary<long,string> matches,out string summary){
    string needle=TagNeedle();
    var labels=IdentityLabels();
    var found=new List<Element>();
    var typeHits=new Dictionary<long,string[]>();
    var incompleteTypes=new HashSet<long>();
    int gaps=0;
    foreach(var e in candidates.Take(1500)){
      var hits=new SortedSet<string>(StringComparer.Ordinal);
      bool gap=false;
      try{
        if(IsTag(Value(e,BuiltInParameter.ALL_MODEL_MARK),needle))hits.Add("Mark");
        long key=Key(e.GetTypeId());
        if(!typeHits.ContainsKey(key)){
          var fields=new SortedSet<string>(StringComparer.Ordinal);
          var type=d.GetElement(e.GetTypeId()) as ElementType;
          if(type!=null){
            if(IsTag(type.FamilyName,needle))fields.Add("Family");
            if(IsTag(type.Name,needle))fields.Add("Type");
            if(IsTag(Value(type,BuiltInParameter.ALL_MODEL_TYPE_MARK),needle))fields.Add("Type Mark");
            Identity(type,"type",needle,labels,fields,ref gap);
          }
          typeHits.Add(key,fields.ToArray());
          if(gap)incompleteTypes.Add(key);
        }
        hits.UnionWith(typeHits[key]);
        gap=incompleteTypes.Contains(key);
        Identity(e,"instance",needle,labels,hits,ref gap);
      }catch{gap=true;}
      if(gap)gaps++;
      if(hits.Count==0)continue;
      found.Add(e);
      matches.Add(Key(e.Id),List(hits.Take(6).Select(s=>Q(s,64))));
    }
    summary=",\"identitySearch\":{\"eligible\":"+candidates.Count+",\"unsearched\":"+Math.Max(0,candidates.Count-1500)+
      ",\"parameterGaps\":"+gaps+",\"namedAliases\":"+labels.Length+
      ",\"scope\":\"Mark, type mark, family, type and common English identity labels. Other custom labels may be missed.\"}";
    return found;
  }
`;
}

function scheduleEvidence(water:boolean) {
  // Unitless project parameters can be useful corroboration, but never
  // assign a unit, duty, pressure convention or connected flow by position.
  return String.raw`
  static bool ScheduleField(string name){
    var n=Compact(name).TrimEnd("0123456789".ToCharArray());
    switch(n){
      case "FLOW":case "FLOWRATE":case "DESIGNFLOW":case "DESIGNFLOWRATE":case "SCHEDULEDFLOW":
      case "RATEDFLOW":case "PRESSURE":case "PRESSURECHANGE":case "PRESSUREDROP":
      case "DESIGNPRESSURE":case "DIFFERENTIALPRESSURE":
      case "SYSTEMPRESSUREDROP":
      ${water?String.raw`
      case "GPM":case "PUMPGPM":case "FLOWGPM":case "DESIGNGPM":case "GPMFLOW":
      case "WATERFLOW":case "WATERFLOWRATE":case "HEAD":case "HEADFT":case "PUMPHEAD":
      case "PUMPHEADFT":case "TDH":case "TDHFT":case "TOTALDYNAMICHEAD":case "DESIGNHEAD":
      case "PRESSUREPSI":case "PRESSUREDROPPSI":case "DESIGNHEADFT":`:String.raw`
      case "CFM":case "AHUCFM":case "AIRFLOW":case "AIRFLOWCFM":case "FANAIRFLOWCFM":
      case "DESIGNAIRFLOW":case "MINAIRFLOW":case "MAXAIRFLOW":case "DESIGNCFM":case "MAXCFM":
      case "MINCFM":case "SUPPLYCFM":case "RETURNCFM":case "EXHAUSTCFM":case "FANCFM":
      case "DESIGNSUPPLYAIRFLOW":case "DESIGNRETURNAIRFLOW":case "DESIGNEXHAUSTAIRFLOW":
      case "ACTUALSUPPLYAIRFLOW":case "ACTUALRETURNAIRFLOW":case "ACTUALEXHAUSTAIRFLOW":
      case "STATICPRESSURE":case "STATICPRESSUREDROP":case "EXTERNALSTATICPRESSURE":
      case "FANSTATICPRESSURE":case "TOTALSTATICPRESSURE":case "ESP":case "SP":case "TSP":
      case "SUPPLYFANTOTALSTATICPRESSURE":case "SUPPLYFANEXTERNALSTATICPRESSURE":
      case "RETURNFANTOTALSTATICPRESSURE":case "RETURNFANEXTERNALSTATICPRESSURE":
      case "EXHAUSTFANTOTALSTATICPRESSURE":case "EXHAUSTFANEXTERNALSTATICPRESSURE":
      case "SPINWG":case "ESPINWG":case "STATICPRESSUREINWG":`}
        return true;
      default:return false;
    }
  }
  static string NamedUnit(string n){
    ${water?String.raw`
    if(n.Contains("GPM"))return "US_gpm";
    if(n.EndsWith("PSI"))return "psi";
    if(n.EndsWith("FT"))return "ft";
    `:String.raw`
    if(n.Contains("CFM"))return "cfm";
    if(n.EndsWith("INWG"))return "in_wg";
    `}
    return "";
  }
  static string Candidate(Parameter p,string scope){
    var d=p.Definition;
    if(d==null||!p.HasValue||!ScheduleField(d.Name))return null;
    string field=Compact(d.Name).TrimEnd("0123456789".ToCharArray());
    string unit=null,basis="unconfirmed";
    double value;
    if(p.StorageType==StorageType.Double){
      var s=d.GetDataType();
      value=p.AsDouble();
      if(s==SpecTypeId.${water?"Flow":"AirFlow"}){
        value=UnitUtils.ConvertFromInternalUnits(value,UnitTypeId.${water?"UsGallonsPerMinute":"CubicFeetPerMinute"});
        unit="${water?"US_gpm":"cfm"}";
      }else if(s==SpecTypeId.${water?"PipingPressure":"HvacPressure"}){
        value=UnitUtils.ConvertFromInternalUnits(value,UnitTypeId.${water?"PoundsForcePerSquareInch":"InchesOfWater60DegreesFahrenheit"});
        unit="${water?"psi":"in_wg"}";
      }${water?String.raw`else if(s==SpecTypeId.Length&&field.Contains("HEAD")){
        value=UnitUtils.ConvertFromInternalUnits(value,UnitTypeId.Feet);
        unit="ft";
      }`:""}else if(s!=SpecTypeId.Number)return null;
      if(unit!=null)basis="Revit spec";
    }else if(p.StorageType==StorageType.Integer){
      if(d.GetDataType()!=SpecTypeId.Int.Integer)return null;
      value=p.AsInteger();
    }else if(p.StorageType==StorageType.String){
      string raw=(p.AsString()??"").Trim().ToUpperInvariant();
      if(raw.Length>48)return null;
      var digits=new string(raw.TakeWhile(c=>char.IsDigit(c)||"+-.".Contains(c)).ToArray());
      if(!double.TryParse(digits,NumberStyles.AllowDecimalPoint|NumberStyles.AllowLeadingSign,
        CultureInfo.InvariantCulture,out value))return null;
      var suffix=raw.Substring(digits.Length).Trim().Replace(" ","").Replace(".","").Replace("-","");
      if(suffix!=""){
        if(!new[]{${water?'"GPM","PSI","FT"':'"CFM","INWG"'}}.Contains(suffix))return null;
        unit=NamedUnit(suffix);
        basis="value label";
      }
    }else return null;
    if(!(Math.Abs(value)<=2000000))return null;
    var named=NamedUnit(field);
    if(unit==null&&named!=""){unit=named;basis="field label";}
    return "{\"scope\":"+Q(scope)+",\"name\":"+Q(d.Name,60)+",\"value\":"+N(value)+
      ",\"storage\":"+Q(p.StorageType.ToString())+
      ",\"unit\":"+(unit==null?"null":Q(unit))+",\"basis\":"+Q(basis)+
      (named!=""&&unit!=named?",\"unitConflict\":true":"")+"}";
  }
  static string Schedule(Element e,ElementType type){
    var fields=new SortedSet<string>(StringComparer.Ordinal);
    int gaps=0,limited=0;
    foreach(var item in new Element[]{e,type}){
      if(item==null)continue;
      try{
        int count=0;
        foreach(Parameter p in item.Parameters){
          if(++count>1536){limited++;break;}
          try{
            var evidence=Candidate(p,item==e?"instance":"type");
            if(evidence!=null)fields.Add(evidence);
          }catch{gaps++;}
        }
      }catch{gaps++;}
    }
    return "{\"parameters\":"+List(fields.Take(12))+",\"omitted\":"+Math.Max(0,fields.Count-12)+
      ",\"scanLimits\":"+limited+",\"gaps\":"+gaps+"}";
  }
`;
}

// Discover possible anchors only. Every proposed link must still pass the
// independent pressure_path trace. Stay on one service from each seed port.
const peerDiscovery=String.raw`
  static string Pin(Connector p){return "["+Key(p.Owner.Id)+","+p.Id+"]";}
  static string Checkpoint(Connector p){
    return "{\"pin\":"+Pin(p)+",\"level\":"+OnLevel(p.Owner)+"}";
  }
  static long SystemOf(Connector c){
    var system=c.MEPSystem;
    return system==null?-1:Key(system.Id);
  }
  static string FirstStop(Connector c,string kind,bool unsure){
    try{
      return ",\"firstStop\":{\"kind\":"+Q(kind)+",\"pin\":"+Pin(c)+",\"level\":"+OnLevel(c.Owner)+
        ",\"directionUnconfirmed\":"+(unsure?"true":"false")+"}";
    }catch{return "";}
  }
  static Connector SinglePeer(Connector c,out bool clear){
    clear=true;
    Connector peer=null;
    int refs=0;
    foreach(Connector b in c.AllRefs){
      if(++refs>32){clear=false;return null;}
      // Revit includes a curve's own other end in AllRefs. That end is
      // already traversed via Ports(owner), never an external joint.
      if(Physical(b)&&b.Owner!=null&&Key(b.Owner.Id)==Key(c.Owner.Id)&&b.Id!=c.Id&&
         c.Owner is MEPCurve&&c.IsConnectedTo(b)&&b.IsConnectedTo(c))continue;
      if(!Connected(c,b)){if(b==null||Physical(b))clear=false;continue;}
      if(peer!=null||!b.IsConnectedTo(c)){clear=false;return null;}
      peer=b;
    }
    return peer;
  }
  static bool Through(string kind,string part,int count){
    if(count<2||count>64)return false;
    if(kind=="duct"||kind=="pipe")return true;
    if(kind=="flex"||kind=="accessory")return count==2;
    if(kind!="fitting"||Cap(part))return false;
    return count==2||new[]{"Tee","Wye","Cross","Pants","YBend","MultiPort"}.Contains(part);
  }
  static string Discover(Element e,Phase phase){
    int visited=0,omitted=0,open=0,blocked=0,excluded=0,loops=0,cut=0,capped=0;
    int directionGaps=0;
    var ends=new List<string>();
    var byPort=new List<string>();
    var resume=new List<string>();
    var branches=new List<string>();
    try{
      var starts=Ports(e);
      if(starts.Length>64)cut++;
      // Reserve a share for each port. Do not bridge the two pump sides
      // or let a large first network exhaust the entire survey.
      int budget=256/Math.Max(1,Math.Min(8,starts.Count(c=>Classification(c)==Service)));
      int used=0;
      foreach(var seed in starts){
        if(Classification(seed)!=Service){excluded++;continue;}
        if(++used>8){cut++;if(resume.Count<6)resume.Add(Checkpoint(seed));continue;}
        try{
          int remaining=budget;
          int prior=ends.Count,missed=omitted,opens=open,blocks=blocked,cuts=cut,gaps=directionGaps;
          var seen=new HashSet<long>{Key(e.Id)};
          var queue=new Queue<Tuple<Connector,string,bool>>();
          queue.Enqueue(new Tuple<Connector,string,bool>(seed,seed.Direction.ToString(),false));
          var serviceId=SystemOf(seed);
          // Only the unbranched prefix can supply a stop for this seed. The
          // existing search may still discover endpoints beyond a branch.
          bool linear=serviceId>0&&starts.Length<=64&&starts.Count(c=>c.Id==seed.Id)==1;
          string first="";
          while(queue.Count>0){
            var entry=queue.Dequeue();
            var a=entry.Item1;
            var direction=entry.Item2;
            remaining--;
            visited++;
            try{
              bool clear,reverseClear;
              var b=SinglePeer(a,out clear);
              if(b==null&&!a.IsConnected){
                open++;
                if(linear&&clear&&Key(a.Owner.Id)!=Key(e.Id))
                  first=FirstStop(a,"open",entry.Item3||a.Direction.ToString()=="Bidirectional");
                continue;
              }
              if(b==null||!a.IsConnected||!b.IsConnected||!Current(b.Owner,phase)){blocked++;continue;}
              var mirror=SinglePeer(b,out reverseClear);
              if(mirror==null||mirror.Id!=a.Id||Key(mirror.Owner.Id)!=Key(a.Owner.Id)){blocked++;continue;}
              long n=Key(b.Owner.Id);
              var kind=Kind(b.Owner);
              var part=Part(b.Owner);
              var sa=SystemOf(a);
              var sb=SystemOf(b);
              if(Classification(b)!=Service||sa>0&&sb>0&&sa!=sb||
                  serviceId>0&&(sa>0&&serviceId!=sa||sb>0&&serviceId!=sb)){blocked++;continue;}
              if(kind=="fitting"&&Cap(part)){capped++;continue;}
              var bd=b.Direction.ToString();
              var ad=a.Direction.ToString();
              bool unknown=entry.Item3||ad=="Bidirectional"||bd=="Bidirectional";
              if(ad=="Bidirectional"||bd=="Bidirectional")directionGaps++;
              if(direction=="Bidirectional")direction=ad;
              if(direction=="Bidirectional"&&bd!="Bidirectional")direction=bd=="In"?"Out":"In";
              if(bd!="Bidirectional"&&bd!=(direction=="In"?"Out":"In")){blocked++;continue;}
              if(kind=="terminal"||kind=="equipment"){
                if(n==Key(e.Id)){loops++;continue;}
                if(ends.Count>=8){omitted++;continue;}
                string rate="null";
                try{rate=Flow(b.Flow);}catch{}
                ends.Add("{\"origin\":"+Pin(seed)+",\"peer\":"+Pin(b)+",\"level\":"+OnLevel(b.Owner)+
                  ",\"kind\":"+Q(kind)+",\"direction\":"+Q(bd)+",\"flow\":"+rate+
                  ",\"directionUnconfirmed\":"+(unknown?"true":"false")+"}");
                continue;
              }
              if(!seen.Add(n)){loops++;continue;}
              var ports=Ports(b.Owner);
              if(!Through(kind,part,ports.Length)){blocked++;continue;}
              if(linear){
                linear=clear&&reverseClear&&sa==serviceId&&sb==serviceId&&ports.Length<=64&&
                  ports.Count(c=>c.Id==b.Id)==1&&ports.Select(c=>c.Id).Distinct().Count()==ports.Length;
                if(linear&&ports.Length>2){
                  first=FirstStop(b,"branch",unknown);
                  linear=false;
                }
              }
              if(ports.Length>2&&branches.Count<6)branches.Add(Checkpoint(b));
              foreach(var c in ports){
                if(c.Id==b.Id)continue;
                long sc=SystemOf(c);
                if(sc!=serviceId)linear=false;
                if(Classification(c)!=Service||sb>0&&sc>0&&sb!=sc){blocked++;continue;}
                var next=c.Direction.ToString();
                if(direction!="Bidirectional"&&next!="Bidirectional"&&next!=direction){blocked++;continue;}
                if(queue.Count>=remaining){cut++;if(resume.Count<6)resume.Add(Checkpoint(c));continue;}
                queue.Enqueue(new Tuple<Connector,string,bool>(c,direction,unknown));
              }
            }catch{blocked++;}
          }
          byPort.Add("{\"port\":"+seed.Id+",\"systemId\":"+serviceId+",\"returned\":"+(ends.Count-prior)+
            ",\"omitted\":"+(omitted-missed)+",\"open\":"+(open-opens)+",\"blocked\":"+(blocked-blocks)+
            ",\"directionGaps\":"+(directionGaps-gaps)+",\"cut\":"+(cut-cuts)+first+"}");
        }catch{
          blocked++;
          byPort.Add("{\"port\":"+seed.Id+",\"unavailable\":true}");
        }
      }
    }catch{blocked++;}
    return "{\"endpoints\":"+List(ends)+",\"omittedEndpoints\":"+omitted+",\"open\":"+open+",\"capEnds\":"+capped+
      ",\"blocked\":"+blocked+",\"excludedServicePorts\":"+excluded+",\"revisits\":"+loops+
      ",\"directionGaps\":"+directionGaps+",\"byPort\":"+List(byPort)+
      ",\"visitedPorts\":"+visited+",\"cut\":"+cut+",\"continueAt\":"+List(resume)+",\"branchPins\":"+List(branches)+"}";
  }
`;

// Only physical same-discipline connectors. Use actual bores rather than nominal
// pipe sizes. Leave a lined or nonstandard duct open until the clear dimensions
// are established. Native flow is model evidence, never a field measurement.
export function pressureBody(q: DesignSurveyQuery) {
  const water=q.pressure_service!.endsWith("Hydronic");
  const manager=water?"DomainPiping":"DomainHvac";
  const flowUnit=water?"UsGallonsPerMinute":"CubicFeetPerMinute";
  const cat=q.pressure_kind??"equipment";
  const category=water&&cat==="accessory"?"OST_PipeAccessory":water&&cat==="fitting"?"OST_PipeFitting":categories[cat];
  const pins=q.pins??[];
  const tree=q.branch_flow;
  const station=q.branch_root==="open_duct";
  const nearby=q.branch_context==="nearby";
  const tagged=q.pressure_tag;
  const discovery=q.step==="pressure_ports"&&!q.pressure_evidence&&!!(tagged||q.element_ids);
  // A short fan token narrows the view budget only. It never matches a row.
  const hostFan=q.source===0&&q.pressure_service==="ExhaustAir"&&
    /(?:^|[ ._/-])(?:EF|FAN)(?=$|[ ._/-]|[0-9])/i.test(tagged??"");
  const evidence=q.pressure_evidence==="schedule"?scheduleEvidenceBody(water,hostFan):
    q.pressure_evidence==="gaps"?gapEvidenceBody(water,q.element_ids!):
    q.pressure_evidence==="losses"?lossEvidenceBody(water,q.element_ids!):"";
  return String.raw`
  const string Service="${q.pressure_service}";
  ${discovery||evidence?String.raw`
  static string Compact(string name){
    return new string((name??"").Where(char.IsLetterOrDigit).ToArray()).ToUpperInvariant();
  }`:""}
  ${q.pressure_evidence==="schedule"?"":String.raw`
  static string Kind(Element e){
    long c=e.Category==null?-1:Key(e.Category.Id);
    if(c==(long)BuiltInCategory.OST_MechanicalEquipment)return "equipment";
    if(c==(long)BuiltInCategory.OST_DuctTerminal)return "terminal";
    if(c==(long)BuiltInCategory.OST_${water?"Pipe":"Duct"}Curves)return "${water?"pipe":"duct"}";
    if(c==(long)BuiltInCategory.OST_Flex${water?"Pipe":"Duct"}Curves)return "flex";
    if(c==(long)BuiltInCategory.OST_${water?"Pipe":"Duct"}Fitting)return "fitting";
    if(c==(long)BuiltInCategory.OST_${water?"Pipe":"Duct"}Accessory)return "accessory";
    return "other";
  }
  static string Part(Element e){
    var fi=e as FamilyInstance;
    var fitting=fi==null?null:fi.MEPModel as Autodesk.Revit.DB.Mechanical.MechanicalFitting;
    return fitting==null?"":fitting.PartType.ToString();
  }
  static bool Cap(string part){return part=="Cap"||part=="EndCap";}
  static bool Physical(Connector c){
    return c!=null&&c.Domain==Domain.${manager}&&(c.ConnectorType==ConnectorType.End||
      c.ConnectorType==ConnectorType.Physical||c.ConnectorType==ConnectorType.EndSurface||c.ConnectorType==ConnectorType.Curve);
  }
  static string Classification(Connector c){
    try{return c.${water?"Pipe":"Duct"}SystemType.ToString();}catch{return "";}
  }
  static bool Accepted(Connector c){
    var s=Classification(c);
    return s==Service||s==""||s=="Global"||s=="Fitting"||s=="Unknown"||s=="Undefined"||s=="UndefinedSystemType";
  }
  static string Flow(double q){
    var v=UnitUtils.ConvertFromInternalUnits(q,UnitTypeId.${flowUnit});
    return v>=0&&v<=2000000?N(v):"null";
  }
  static Connector[] Ports(Element e){
    var m=e as MEPCurve;
    var f=e as FamilyInstance;
    ConnectorManager cm=m!=null?m.ConnectorManager:(f!=null&&f.MEPModel!=null?f.MEPModel.ConnectorManager:null);
    return cm==null?new Connector[0]:cm.Connectors.Cast<Connector>().Where(Physical).Take(65).OrderBy(c=>c.Id).ToArray();
  }
  `}
  ${evidence?evidence:String.raw`
  static bool Connected(Connector c,Connector b){
    return Physical(b)&&b.Owner!=null&&Key(b.Owner.Id)!=Key(c.Owner.Id)&&c.IsConnectedTo(b);
  }
  ${nearby?nearbyDuctEnds:""}
  static string Port(Connector c, Transform map){
    string xyz="null",dir="",rate="null";
    bool gap=false;
    var links=new SortedSet<string>(StringComparer.Ordinal);
    try{xyz=Pt(map.OfPoint(c.Origin));}catch{gap=true;}
    try{dir=c.Direction.ToString();}catch{}
    try{rate=Flow(c.Flow);}catch{}
    try{
      foreach(Connector b in c.AllRefs){
        if(!Connected(c,b))continue;
        if(!b.IsConnectedTo(c)){gap=true;continue;}
        links.Add("["+Key(b.Owner.Id)+","+b.Id+"]");
      }
      if(c.IsConnected!=(links.Count>0)||links.Count>8)gap=true;
    }catch{gap=true;}
    return "["+c.Id+","+List(links.Take(8))+","+xyz+","+Q(dir)+","+Q(Classification(c))+","+
      (gap?"1":"0")+","+(c.ConnectorType==ConnectorType.Curve?"1":"0")+","+rate+"]";
  }
  static double Dim(Element e,BuiltInParameter which){
    var p=e.get_Parameter(which);
    if(p==null||!p.HasValue||p.StorageType!=StorageType.Double)return 0;
    return p.AsDouble();
  }
  static string Row(Element e,Transform map,bool gap){
    string kind=Kind(e),part="",length="null",nominal="null",size="null",rough="null",flow="null";
    long system=-1;
    var rows=new List<string>();
    try{
      var ports=Ports(e);
      if(ports.Length==0||ports.Length>64)gap=true;
      var systems=new SortedSet<long>();
      foreach(var c in ports.Take(64)){
        rows.Add(Port(c,map));
        try{var s=c.MEPSystem;if(s!=null&&Accepted(c))systems.Add(Key(s.Id));}catch{}
      }
      if(systems.Count==1)system=systems.First();
    }catch{gap=true;}
    try{
      part=Part(e);
    }catch{gap=true;}
    if(e is MEPCurve){
      try{
        var p=e.get_Parameter(BuiltInParameter.RBS_${water?"PIPE":"DUCT"}_FLOW_PARAM);
        if(p!=null&&p.HasValue&&p.StorageType==StorageType.Double&&p.Definition.GetDataType()==SpecTypeId.${water?"Flow":"AirFlow"})
          flow=Flow(p.AsDouble());
      }catch{}
      try{
        var curve=e.Location as LocationCurve;
        double ft=kind=="flex"?Dim(e,BuiltInParameter.CURVE_ELEM_LENGTH):
          curve!=null&&curve.Curve is Line?curve.Curve.Length:0;
        if(ft>0&&ft<=1000000)length=N(ft);
      }catch{gap=true;}
      double r=-1;
      ${water?String.raw`
      var pipe=e as Autodesk.Revit.DB.Plumbing.Pipe;
      if(pipe!=null){
        try{
          var n=12*Dim(e,BuiltInParameter.RBS_PIPE_DIAMETER_PARAM);
          var inside=12*Dim(e,BuiltInParameter.RBS_PIPE_INNER_DIAM_PARAM);
          if(n>0&&n<=1200)nominal=N(n);
          if(inside>0&&inside<=1200)size="["+N(inside)+"]";
        }catch{}
        try{if(pipe.PipeSegment!=null)r=pipe.PipeSegment.Roughness;}catch{}
      }`:String.raw`
      try{
        if(kind=="duct"&&InsulationLiningBase.GetLiningIds(e.Document,e.Id).Count==0){
          var ends=Ports(e).Where(p=>p.ConnectorType==ConnectorType.End).ToArray();
          if(ends.Length==2&&ends[0].Shape==ends[1].Shape){
            if(ends[0].Shape==ConnectorProfileType.Round){
              double d=24*ends[0].Radius;
              if(d>0&&d<=1200&&Math.Abs(d-24*ends[1].Radius)<.0001)size="["+N(d)+"]";
            }else if(ends[0].Shape==ConnectorProfileType.Rectangular){
              double w=12*ends[0].Width,h=12*ends[0].Height;
              if(w>0&&h>0&&w<=1200&&h<=1200&&Math.Abs(w-12*ends[1].Width)<.0001&&Math.Abs(h-12*ends[1].Height)<.0001)
                size="["+N(w)+","+N(h)+"]";
            }
          }
          var type=e.Document.GetElement(e.GetTypeId()) as MEPCurveType;
          if(type!=null)r=type.Roughness;
        }
      }catch{}`}
      if(r>0&&r<=1)rough=r.ToString("R",CultureInfo.InvariantCulture);
    }
    return "["+Key(e.Id)+","+Q(kind)+","+Key(e.GetTypeId())+","+Q(part)+","+(gap?"1":"0")+","+
      system+","+Key(e.GroupId)+","+length+","+nominal+","+size+","+rough+","+flow+","+List(rows)+"]";
  }
  ${discovery?scheduleEvidence(water)+peerDiscovery:""}
  `}
  ${tagged?tagSearch(tagged):""}
  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null)return "Unavailable direct link. Check sources.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Wrong level or phase in this source. Check sources.";
    string header="{\"source\":"+Source+",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+",\"service\":"+Q(Service);
    ${evidence?String.raw`
    return Evidence(d,phase,map,header+",\"schema\":\"operator.pressure-evidence.v1\",\"evidence\":\"${q.pressure_evidence}\"");
    `:q.step==="pressure_ports"?String.raw`
    ${q.element_ids?`long[] ids={${q.element_ids.map(k=>k+"L").join(",")}};
    var candidates=ids.Select(n=>d.GetElement(Id(n))).ToList();
    if(candidates.Any(e=>!Current(e,phase)||!Selected(e,map)))return "Check all selected owners, level or band, source and phase.";`:`var candidates=new FilteredElementCollector(d).OfCategory(BuiltInCategory.${category}).WhereElementIsNotElementType()
      .ToElements().Where(e=>Current(e,phase)&&Selected(e,map)).OrderBy(e=>Key(e.Id)).ToList();`}
    ${tagged?`var matches=new Dictionary<long,string>();
    string summary;
    candidates=Matches(d,candidates,matches,out summary);
    header+=summary;`:""}
    ${discovery?String.raw`header+=",\"flowUnit\":\"${water?"US_gpm":"cfm"}\",\"scope\":\"Candidate parameter values only. Verify against schedule, units and allowances. Never substitute for connector flow. Endpoints are bounded discovery hints. Check omissions and trace selected pins with pressure_path.\"";`:""}
    var owners=new List<string>();
    ${tagged?"int usedChars=header.Length;":""}
    foreach(var e in candidates.Skip(Offset).Take(Limit)){
      var type=d.GetElement(e.GetTypeId()) as ElementType;
      string extra="";
      ${tagged?String.raw`extra+=",\"matches\":"+matches[Key(e.Id)];`:""}
      ${discovery?String.raw`if(Kind(e)=="equipment")extra+=",\"schedule\":"+Schedule(e,type);
      extra+=",\"discovery\":"+Discover(e,phase);`:""}
      var packet="{\"mark\":"+Q(Value(e,BuiltInParameter.ALL_MODEL_MARK),72)+",\"type\":"+
        Q(type==null?"":type.FamilyName+" "+type.Name,160)+",\"node\":"+Row(e,map,false)+extra+"}";
      ${tagged?`usedChars+=packet.Length+1;
      if(usedChars>28500&&owners.Count>0)break;`:""}
      owners.Add(packet);
    }
    ${tagged?String.raw`if(Offset+owners.Count<candidates.Count)header+=",\"nextOffset\":"+(Offset+owners.Count);`:""}
    return Bound(header+",\"schema\":\"operator.pressure-ports.v1\",\"offset\":"+Offset+",\"total\":"+
      candidates.Count+",\"owners\":"+List(owners)+"}");
    `:String.raw`

    // Enumerate the connected neighborhood, then trim dead-end owners outside
    // the requested span. Keep cycles for the analyzer to report as ambiguous.
    long[] targets={${pins.map(p=>p[0]+"L").join(",")}};
    int[] ports={${pins.map(p=>p[1]).join(",")}};
    var required=new HashSet<long>(targets);
    bool selected=false;
    for(int j=0;j<targets.Length;j++){
      var e=d.GetElement(Id(targets[j]));
      if(!Current(e,phase))return "Check source and phase for all route owners.";
      ${tree&&!station?'if(Kind(e)!="equipment")return "Use an equipment port as the branch root.";':""}
      if(j==0||j==targets.Length-1)selected|=Selected(e,map);
      var pin=Ports(e).FirstOrDefault(c=>c.Id==ports[j]);
      if(pin==null||!Accepted(pin))return "Check pressure_ports in this service and use physical [ownerId,portId] pairs.";
      ${station?String.raw`
      if(Kind(e)!="duct"||Classification(pin)!=Service||pin.ConnectorType!=ConnectorType.End||pin.IsConnected||
         Ports(e).Length!=2||Ports(e).Any(x=>x.ConnectorType!=ConnectorType.End)||pin.AllRefs.Cast<Connector>().Any(b=>Connected(pin,b)))
        return "Select one open duct station on a two-end rigid duct. Do not bridge that end to equipment.";`:""}
    }
    if(!selected)return "Check the level or band for at least one route endpoint.";
    var seen=new HashSet<long>(targets);
    var queue=new Queue<long>(required.OrderBy(k=>k));
    ${nearby?"var candidates=new SortedSet<string>(StringComparer.Ordinal);int probes=0;bool held=false;":""}
    var graph=new Dictionary<long,HashSet<long>>();
    var gaps=new HashSet<long>();
    var capped=new Dictionary<long,long>();
    var tapped=new HashSet<long>();
    bool cut=false;
    while(queue.Count>0){
      long k=queue.Dequeue();
      var e=d.GetElement(Id(k));
      if(!graph.ContainsKey(k))graph.Add(k,new HashSet<long>());
      var part=Kind(e);
      bool stop=part=="terminal"||part=="equipment"||part=="other";
      if(stop&&!required.Contains(k))continue;
      try{
        var list=Ports(e);
        if(list.Length==0||list.Length>64){gaps.Add(k);continue;}
        if(part=="duct"||part=="pipe"){
          if(list.Any(c=>c.ConnectorType==ConnectorType.Curve))tapped.Add(k);
        }
        foreach(var c in list){
          if(!Accepted(c)||stop&&!Enumerable.Range(0,targets.Length).Any(j=>targets[j]==k&&ports[j]==c.Id))continue;
          ${nearby?`try{Nearby(d,phase,c,seen,queue,candidates,ref probes,ref held);}catch{held=true;}`:""}
          foreach(Connector b in c.AllRefs){
            if(!Connected(c,b))continue;
            if(!b.IsConnectedTo(c)){gaps.Add(k);continue;}
            if(!Accepted(b))continue;
            long n=Key(b.Owner.Id);
            if(!seen.Contains(n)){
              if(!Current(b.Owner,phase)){gaps.Add(k);continue;}
              if(seen.Count>=4400){cut=true;gaps.Add(k);continue;}
              seen.Add(n);
              queue.Enqueue(n);
            }
            if(!graph.ContainsKey(n))graph.Add(n,new HashSet<long>());
            graph[k].Add(n);
            graph[n].Add(k);
          }
        }
        if(part=="fitting"&&list.Length==1&&graph[k].Count==1&&Cap(Part(e)))capped.Add(k,graph[k].First());
      }catch{gaps.Add(k);}
    }
    ${tree?"":String.raw`
    var leaves=new Queue<long>(graph.Keys.Where(k=>!required.Contains(k)&&graph[k].Count<2));
    while(leaves.Count!=0){
      var k=leaves.Dequeue();
      if(!graph.ContainsKey(k))continue;
      foreach(long n in graph[k]){
        graph[n].Remove(k);
        if(graph[n].Count<2&&!required.Contains(n))leaves.Enqueue(n);
      }
      graph.Remove(k);
    }
    // A dead leg is not part of the route. Keep only the supporting
    // one-port fitting so a zero at the end of a tapped run can be checked.
    foreach(var pair in capped){
      if(!graph.ContainsKey(pair.Key)&&tapped.Contains(pair.Value)&&graph.ContainsKey(pair.Value))
        graph.Add(pair.Key,new HashSet<long>{pair.Value});
    }
    `}
    if(graph.Count>512)return "Pressure neighborhood exceeds 512 retained elements. Trace shorter legs using intermediate ports.";
    int page=${q.page??1};
    var groups=new List<List<string>>();
    int used=0;
    long stamp=1;
    foreach(var k in graph.Keys.OrderBy(n=>n)){
      var row=Row(d.GetElement(Id(k)),map,gaps.Contains(k));
      if(row.Length>23300)return "Connector fanout too large. Inspect this owner separately.";
      if(groups.Count==0||used+row.Length+1>23600){groups.Add(new List<string>());used=0;}
      groups[groups.Count-1].Add(row);
      used+=row.Length+1;
      foreach(char ch in row)stamp=(stamp*131+(int)ch)%2147483647;
    }
    ${nearby?String.raw`header+=",\"nearby\":"+List(candidates)+",\"searchHeld\":"+(held?"true":"false");`:""}
    ${station?'header+=",\\"branchRoot\\":\\"open_duct\\"";':""}
    if(groups.Count>8||page>groups.Count)return "Check page count, or measure a shorter leg.";
    return Bound(header+",\"schema\":\"operator.pressure-${tree?"branches":"path"}.v1\"${tree?`,\\"branchFlow\\":\\"${tree}\\"`:""},\"from\":${JSON.stringify(pins[0])},\"to\":${JSON.stringify(pins.at(-1))}"+
      ",\"via\":${JSON.stringify(pins.slice(1,-1))},\"page\":"+page+",\"pages\":"+groups.Count+",\"count\":"+graph.Count+
      ",\"stamp\":"+stamp+",\"cut\":"+(cut?"true":"false")+",\"nodes\":"+List(groups[page-1])+"}");
    `}
  }
}
`;
}
