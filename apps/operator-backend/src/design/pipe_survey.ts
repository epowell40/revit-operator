import { coilInventory, dropTail } from "./coil_survey.js";
import { branchWalk, connectorBody } from "./connector_survey.js";
import type { DesignSurveyQuery } from "./survey.js";

// Survey all physical branches at a tap first. Never let Revit's nominal
// direction choose the demand side or assume domestic hot means supply.
export function pipeBody(q:DesignSurveyQuery){
  const pick=q.step==="pipe_devices";
  return String.raw`
  const long Root=${q.anchor_id??-1}L;
  const int Port=${q.port_id??-1};
  const string Service="${q.service??""}";
  static string Part(Element e){
    var c=e.Category==null?-1:Key(e.Category.Id);
    if(c==(long)BuiltInCategory.OST_PlumbingFixtures)return "fixture";
    if(c==(long)BuiltInCategory.OST_PipeCurves)return "pipe";
    if(c==(long)BuiltInCategory.OST_FlexPipeCurves)return "flex";
    if(c==(long)BuiltInCategory.OST_PipeAccessory)return "accessory";
    if(c==(long)BuiltInCategory.OST_PipeFitting)return "fitting";
    if(c==(long)BuiltInCategory.OST_MechanicalEquipment)return "equipment";
    return "other";
  }
  static bool IsEndpoint(Element e){var k=Part(e);return k=="fixture"||k=="equipment";}
  static bool AtRoot(Element e,Connector c){return Key(e.Id)!=Root||Port==c.Id;}
  static string ServiceType(Element e){
    var p=e.get_Parameter(BuiltInParameter.RBS_PIPING_SYSTEM_TYPE_PARAM);
    if(p==null||!p.HasValue)return "";
    var t=p.StorageType==StorageType.ElementId?e.Document.GetElement(p.AsElementId()):null;
    return t!=null?t.Name:p.AsValueString()??"";
  }
  static string SystemText(Element e){
    return (ServiceType(e)+" "+Value(e,BuiltInParameter.RBS_SYSTEM_NAME_PARAM)).Trim();
  }
  static bool InService(Connector c,bool measured){
    if(Service=="")return true;
    string type="";
    try{type=c.PipeSystemType.ToString();}catch{return false;}
    // SupplyHydronic includes chilled water. DomesticHotWater can
    // describe both supply and recirculation. Do not bridge explicit
    // service conflicts just because two system classifications agree.
    if(c.Owner!=null&&!IsEndpoint(c.Owner)){
      string s=ServiceType(c.Owner).Replace('_',' ').Replace('-',' ').ToUpperInvariant();
      if(s.Contains("CHILLED")||s.Contains("CONDENSER")||s.Contains("FIRE PROTECTION")||
         s.Contains("SANITARY")||s.Contains("MEDICAL GAS")||s.Contains("STORM"))return false;
      if((s.Contains("RECIRC")||s.Contains("DOMESTIC HOT WATER RETURN"))&&Service!="recirc")return false;
      if(Service=="recirc"&&s.Trim()=="DOMESTIC HOT WATER")return false;
      if(s.Contains("DOMESTIC HOT WATER SUPPLY")&&Service!="hot")return false;
      if(s.Contains("HEATING")&&!Service.StartsWith("heating_",StringComparison.Ordinal))return false;
    }
    if(type=="DomesticColdWater")return Service=="cold";
    if(type=="DomesticHotWater")return Service=="hot"||Service=="recirc";
    if(type=="SupplyHydronic")return Service=="heating_supply";
    if(type=="ReturnHydronic")return Service=="heating_return"||Service=="recirc";
    // Preserve ambiguous ports for the evaluator, without silently
    // dropping an unassigned downstream fixture or an unknown frontier.
    if(type=="Fitting"||type=="Global"||type=="UndefinedSystemType")return !measured;
    return false;
  }
  ${connectorBody(true)}
  ${q.step==="pipe_drops"?dropTail:""}
  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null)return "Unavailable direct link. Check sources.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Wrong level or phase in this source. Check sources.";
    var header="{\"source\":"+Source+",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+",\"bandFt\":${q.band_ft?JSON.stringify(q.band_ft):"null"}";
    ${q.step==="pipe_coils"||q.step==="pipe_fixtures"||q.step==="pipe_drops"?coilInventory(q):pick?String.raw`
    var cats=new List<BuiltInCategory>(){BuiltInCategory.OST_PlumbingFixtures,BuiltInCategory.OST_MechanicalEquipment,
      BuiltInCategory.OST_PipeFitting,BuiltInCategory.OST_PipeAccessory,BuiltInCategory.OST_PipeCurves};
    var active=new FilteredElementCollector(d).WherePasses(new ElementMulticategoryFilter(cats))
      .WhereElementIsNotElementType().ToElements().Where(e=>Current(e,phase)&&Part(e)=="${q.kind??"fitting"}").ToList();
    var picks=active.Where(e=>Selected(e,map)).OrderBy(e=>Key(e.Id)).ToList();
    var devices=picks.Skip(Offset).Take(Limit).Select(e=>Node(d,e,map,new SortedSet<long>())).ToList();
    return Bound(header+",\"schema\":\"operator.pipe-devices.v1\",\"kind\":\"${q.kind??"fitting"}\",\"activeInSource\":"+active.Count+
      ",\"noLevelInSource\":"+active.Count(e=>OnLevel(e)<=0)+",\"unlocatedInSource\":"+active.Count(e=>Origin(e)==null)+",\"total\":"+picks.Count+
      ",\"offset\":"+Offset+",\"devices\":"+List(devices)+"}");
    `:String.raw`
    int page=${q.page??1};
    var root=d.GetElement(Id(Root));
    if(!Current(root,phase)||!Selected(root,map)||Part(root)=="other"||Manager(root)==null||
       !Manager(root).Connectors.Cast<Connector>().Any(c=>Physical(c)&&c.Id==Port&&c.IsConnected&&InService(c,true)))
      return "Select a current physical water connector of verified service on the requested level or elevation band.";
    var seen=new HashSet<long>(){Root};
    var pending=new Queue<long>();
    pending.Enqueue(Root);
    ${branchWalk(true)}
    return Bound(header+",\"schema\":\"operator.pipe-branch.v1\",\"service\":"+Q(Service)+",\"root\":"+Root+",\"port\":"+Port+
      ",\"page\":"+page+",\"pages\":"+groups.Count+",\"count\":"+rows.Count+
      ",\"stamp\":"+stamp+",\"cut\":"+(cut?"true":"false")+",\"nodes\":"+List(groups[page-1])+"}");
    `}
  }
}
`;
}
