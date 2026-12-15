import { runoutReaders,runoutWalk } from "../air_layout/runout_survey.js";
import { floorWalk } from "./air_floor.js";
import { branchWalk,connectorBody } from "./connector_survey.js";
import type { DesignSurveyQuery } from "./survey.js";

// The selection is level scoped. Connected duct can legitimately change
// levels. The walk stays in the same model and active phase and never follows
// a logical MEP system edge. Referenced but unvisited ports remain visible.
export function airBody(q:DesignSurveyQuery){
  return String.raw`
  static long Cat(Element e){return e.Category==null ? -1 : Key(e.Category.Id);}
  static string Part(Element e){
    var c=Cat(e);
    if(c==(long)BuiltInCategory.OST_DuctTerminal)return "terminal";
    if(c==(long)BuiltInCategory.OST_DuctCurves)return "duct";
    if(c==(long)BuiltInCategory.OST_FlexDuctCurves)return "flex";
    if(c==(long)BuiltInCategory.OST_DuctAccessory)return "accessory";
    if(c==(long)BuiltInCategory.OST_DuctFitting)return "fitting";
    if(c==(long)BuiltInCategory.OST_MechanicalEquipment)return "equipment";
    return "other";
  }
  static string Remarks(Element e){
    if(e==null)return "";
    var notes=new SortedSet<string>(StringComparer.Ordinal);
    foreach(Parameter p in e.Parameters){
      if(p.Definition==null||p.StorageType!=StorageType.String)continue;
      string k=p.Definition.Name.Trim().ToUpperInvariant();
      if(k!="REMARKS"&&k!="REMARK"&&k!="SCHEDULE NOTES"&&k!="TYPE COMMENTS")continue;
      var s=(p.AsString()??"").Trim();
      if(s.Length>0&&s!="-")notes.Add(s);
    }
    return string.Join(" | ",notes);
  }
  ${connectorBody(false)}
  ${q.step==="air_runouts"?runoutReaders:""}
  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null)return "Unavailable direct link. Check sources.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Wrong level or phase in this source. Check sources.";
    var header="{\"source\":"+Source+",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+",\"bandFt\":${q.band_ft?JSON.stringify(q.band_ft):"null"}";
    ${q.step==="air_runouts"?runoutWalk:q.step==="air_floor"?floorWalk(q):q.step==="air_devices"?String.raw`
    var terminals=new FilteredElementCollector(d).OfCategory(BuiltInCategory.OST_DuctTerminal)
      .WhereElementIsNotElementType().ToElements().Where(e=>Current(e,phase)).ToList();
    var picks=terminals.Where(e=>Selected(e,map)).OrderBy(e=>Key(e.Id)).ToList();
    var devices=new List<string>();
    foreach(var e in picks.Skip(Offset).Take(Limit)){
      var t=d.GetElement(e.GetTypeId()) as ElementType;
      var location=e.Location as LocationPoint;
      devices.Add("{\"id\":"+Key(e.Id)+",\"typeId\":"+Key(e.GetTypeId())+
        ",\"mark\":"+Q(Value(e,BuiltInParameter.ALL_MODEL_MARK),60)+",\"family\":"+Q(t==null?"":t.FamilyName,100)+
        ",\"type\":"+Q(t==null?"":t.Name,100)+",\"assignedLevel\":"+OnLevel(e)+",\"typeRemarks\":"+Q(Remarks(t),160)+",\"pointFt\":"+Pt(location==null?null:map.OfPoint(location.Point))+"}");
    }
    return Bound(header+",\"schema\":\"operator.air-devices.v1\",\"activeInSource\":"+terminals.Count+
      ",\"noLevelInSource\":"+terminals.Count(e=>OnLevel(e)<=0)+",\"unlocatedInSource\":"+terminals.Count(e=>!(e.Location is LocationPoint))+",\"total\":"+picks.Count+
      ",\"offset\":"+Offset+",\"devices\":"+List(devices)+"}");
    `:String.raw`
    long[] targets={${q.element_ids!.map(n=>n+"L").join(",")}};
    int page=${q.page??1};
    var seen=new HashSet<long>(targets);
    var pending=new Queue<long>(targets);
    foreach(long k in targets){
      var t=d.GetElement(Id(k));
      if(!Current(t,phase)||!Selected(t,map)||Part(t)!="terminal")
        return "Select current air devices from the requested source, level and phase.";
    }
    ${branchWalk(false)}
    return Bound(header+",\"schema\":\"operator.air-branch.v1\",\"terminalIds\":["+string.Join(",",targets)+
      "],\"page\":"+page+",\"pages\":"+groups.Count+",\"count\":"+rows.Count+
      ",\"stamp\":"+stamp+",\"cut\":"+(cut?"true":"false")+",\"nodes\":"+List(groups[page-1])+"}");
    `}
  }
}
`;
}
