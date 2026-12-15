import type { DesignSurveyQuery } from "./survey.js";

// Deduplicate type declarations and port codes. Preserve explicit connector
// identity, direction, service, open ends and unreadable fields. No XYZ in
// this survey. Use a small air_branch for dimensions at a proposed change.
export function floorWalk(q: DesignSurveyQuery){
  return String.raw`
    int page=${q.page??1};
    var all=new FilteredElementCollector(d).OfCategory(BuiltInCategory.OST_DuctTerminal)
      .WhereElementIsNotElementType().ToElements().Where(e=>Current(e,phase)).ToList();
    var unlocated=all.Count(e=>${q.band_ft?"Origin(e)==null":"OnLevel(e)<=0"});
    var selected=all.Where(e=>Selected(e,map)).OrderBy(e=>Key(e.Id)).ToList();
    var targets=selected.Skip(Offset).Take(Limit).Select(e=>Key(e.Id)).ToList();
    if(targets.Count==0)return "No selected air devices. Verify source, phase and offset. "+unlocated+
      "${q.band_ft?' active devices lack positions in this source. Verify the host elevation band.':' active devices lack levels in this source. Check air_devices with a verified host band_ft before reporting absence.'}";
    var queue=new Queue<long>(targets);
    var seen=new HashSet<long>(targets);
    var types=new List<string>();var codes=new List<string>();
    var rows=new List<string>();
    bool cut=false;
    while(queue.Count!=0){
      if(rows.Count>=4400)return "Survey too large. Reduce limit and advance offset in a new series.";
      long key=queue.Dequeue();
      var e=d.GetElement(Id(key));
      if(!Current(e,phase)){cut=true;continue;}
      string kind=Part(e);
      bool gap=false;
      var t=d.GetElement(e.GetTypeId()) as ElementType;
      var f=e as FamilyInstance;
      var fitting=f==null?null:f.MEPModel as Autodesk.Revit.DB.Mechanical.MechanicalFitting;
      string part="";
      if(fitting!=null){try{part=fitting.PartType.ToString();}catch{gap=true;}}
      string family=t==null?"":t.FamilyName,name=t==null?"":t.Name,mark=Value(e,BuiltInParameter.ALL_MODEL_MARK);
      string desc=Value(t,BuiltInParameter.ALL_MODEL_DESCRIPTION),remark=kind=="terminal"?Remarks(t):"";
      if(t==null||family.Length>240||name.Length>240||mark.Length>80||desc.Length>240||
         part.Length>80||remark.Length>240)gap=true;
      string attr=List(new[]{Q(kind),Key(e.GetTypeId()).ToString(),Q(family,240),Q(name,240),Q(desc,240),Q(part,80),Q(remark,240)});
      int typeIndex=types.IndexOf(attr);
      if(typeIndex<0){typeIndex=types.Count;types.Add(attr);}
      var ports=new List<string>();
      var peers=new SortedSet<long>();
      try{
        var cm=Manager(e);
        var ends=cm.Connectors.Cast<Connector>().Where(Physical).OrderBy(c=>c.Id).ToList();
        if(ends.Count==0||ends.Count>64)gap=true;
        foreach(var c in ends.Take(64)){
          string flow="",system="";
          bool incomplete=false;
          try{flow=c.Direction.ToString();}catch{}
          try{system=c.DuctSystemType.ToString();}catch{}
          var links=new List<string>();
          try{
            var connected=c.AllRefs.Cast<Connector>().Where(o=>Physical(o)&&o.Owner!=null&&
              Key(o.Owner.Id)!=key&&c.IsConnectedTo(o)).OrderBy(o=>Key(o.Owner.Id)).ThenBy(o=>o.Id).ToList();
            if(connected.Count>8||c.IsConnected!=(connected.Count>0))incomplete=true;
            foreach(var other in connected.Take(8)){
              long id=Key(other.Owner.Id);
              links.Add(id.ToString());links.Add(other.Id.ToString());peers.Add(id);
            }
          }catch{incomplete=true;}
          string code=List(new[]{Q(flow),Q(system),incomplete?"1":"0"});
          int index=codes.IndexOf(code);
          if(index<0){index=codes.Count;codes.Add(code);}
          ports.Add(List(new[]{c.Id.ToString(),index.ToString()}.Concat(links)));
        }
      }catch{gap=true;}
      rows.Add(List(new[]{key.ToString(),typeIndex.ToString(),Q(mark,80),gap?"1":"0",List(ports)}));
      // Never use one piece of serving equipment to join separate networks.
      if(kind=="equipment"||kind=="other"||kind=="terminal"&&!targets.Contains(key))continue;
      foreach(long peer in peers)if(seen.Add(peer))queue.Enqueue(peer);
    }
    long stamp=1;
    var groups=new List<List<string>>();int used=0;
    var records=types.Concat(codes).Concat(rows);
    foreach(string record in records){
      foreach(char c in record)stamp=(stamp*131+(int)c)%2147483647;
      int size=1+record.Sum(c=>c<128?1:c<2048?2:3);
      if(size>25200)return "Large connector record. Review this device with air_branch.";
      if(groups.Count==0||used+size>25200){groups.Add(new List<string>());used=0;}
      groups.Last().Add(record);used+=size;
    }
    if(types.Count>1024||codes.Count>512||groups.Count>8)return "More than one survey is needed. Reduce limit and use consecutive offset values.";
    if(page>groups.Count)return "Check page count.";
    return Bound(header+",\"schema\":\"operator.air-floor.v1\",\"total\":"+selected.Count+
      ",\"unlocated\":"+unlocated+",\"offset\":"+Offset+",\"selected\":"+targets.Count+
      ",\"count\":"+rows.Count+",\"types\":"+types.Count+",\"codes\":"+codes.Count+
      ",\"page\":"+page+",\"pages\":"+groups.Count+",\"stamp\":"+stamp+
      ",\"cut\":"+(cut?"true":"false")+",\"records\":"+List(groups[page-1])+"}");
`;
}
