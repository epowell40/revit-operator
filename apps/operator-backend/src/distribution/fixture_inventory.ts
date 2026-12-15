import {z} from 'zod';

const id=z.int().positive(),ordinate=z.number().min(-1e7).max(1e7);
const qSchema=z.strictObject({
  step:z.literal('fixture_inventory'),target_revit_year:z.enum(['2023','2024','2025','2026','2027']),
  source:z.int().nonnegative(),level:id,phase:id,page:id.max(8).optional(),
  band_ft:z.tuple([ordinate,ordinate]).optional()
}).refine(q=>q.target_revit_year!=='2023'||Math.max(q.source,q.level,q.phase)<=2147483647)
  .refine(q=>!q.band_ft||q.band_ft[1]>q.band_ft[0]&&q.band_ft[1]-q.band_ft[0]<=100);
export const fixtureSchema='operator.fixture-inventory.v1';
export const fixtureBytes=30000;
// No labels, filters, paths or parameter names supplied by the model enter this code.
export function expandFixtureInventory(input:unknown) {
  const q=qSchema.parse(input),legacy=q.target_revit_year==='2023';
  const source=program.replaceAll('__SCHEMA__',fixtureSchema).replaceAll('__YEAR__',q.target_revit_year)
    .replaceAll('__MEMBER__',legacy?'IntegerValue':'Value').replaceAll('__CAST__',legacy?'(int)':'')
    .replaceAll('__SOURCE__',String(q.source)).replaceAll('__LEVEL__',String(q.level))
    .replaceAll('__PHASE__',String(q.phase)).replaceAll('__PAGE__',String(q.page??1))
    .replaceAll('__BAND__',q.band_ft?'new double[]{'+q.band_ft.map(v=>String(v)+'d').join(',')+'}':'null')
    .replaceAll('__BYTES__',String(fixtureBytes));
  return {mode:'read' as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:'OperatorDesignSurvey',deadline_ms:10000},source};
}

const program=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Architecture;
public static class OperatorDesignSurvey {
  const long LevelKey=__LEVEL__L,PhaseKey=__PHASE__L;
  const int Page=__PAGE__,Budget=__BYTES__;
  static long Key(ElementId id){return id==null?-1L:id.__MEMBER__;}
  static ElementId Id(long k){return new ElementId(__CAST__k);}
  static string Int(long k){
    if(k>9007199254740991L||k< -9007199254740991L)throw new InvalidOperationException();
    return k.ToString(CultureInfo.InvariantCulture);
  }
  static string Ref(ElementId id){return Key(id)>0?Int(Key(id)):"null";}
  static string N(double x){
    if(Double.IsNaN(x)||Double.IsInfinity(x))throw new InvalidOperationException();
    return x.ToString("R",CultureInfo.InvariantCulture);
  }
  static string Point(XYZ p){return p==null?"null":"["+N(p.X)+","+N(p.Y)+","+N(p.Z)+"]";}
  static string List(IEnumerable<string> rows){return "["+String.Join(",",rows)+"]";}
  static string Q(string s){
    if(s==null)return "null";
    if(s.Length>1024)throw new InvalidOperationException();
    var b=new StringBuilder();b.Append('"');
    foreach(char c in s){
      if(c=='"'||c=='\\')b.Append('\\').Append(c);
      else if(c<32||c>126)b.Append("\\u").Append(((int)c).ToString("x4",CultureInfo.InvariantCulture));
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }
  static string Text(Element e,BuiltInParameter b){
    var p=e.get_Parameter(b);
    return p!=null&&p.HasValue&&p.StorageType==StorageType.String?p.AsString():null;
  }
  static long LevelOf(FamilyInstance f){
    if(Key(f.LevelId)>0)return Key(f.LevelId);
    foreach(var b in new[]{BuiltInParameter.INSTANCE_SCHEDULE_ONLY_LEVEL_PARAM,BuiltInParameter.SCHEDULE_LEVEL_PARAM,
      BuiltInParameter.FAMILY_LEVEL_PARAM,BuiltInParameter.INSTANCE_REFERENCE_LEVEL_PARAM}){
      var p=f.get_Parameter(b);
      if(p!=null&&p.StorageType==StorageType.ElementId&&Key(p.AsElementId())>0)return Key(p.AsElementId());
    }
    return f.Host is Level?Key(f.Host.Id):-1L;
  }
  static XYZ At(FamilyInstance f,Transform m){
    var p=f.Location as LocationPoint;
    return p==null?null:m.OfPoint(p.Point);
  }
  static string Bounds(FamilyInstance f,Transform m){
    var b=f.get_BoundingBox(null);
    if(b==null)return "null";
    var tr=m.Multiply(b.Transform);
    var pts=new List<XYZ>();
    foreach(double x in new[]{b.Min.X,b.Max.X})
      foreach(double y in new[]{b.Min.Y,b.Max.Y})
        foreach(double z in new[]{b.Min.Z,b.Max.Z})pts.Add(tr.OfPoint(new XYZ(x,y,z)));
    return "["+Point(new XYZ(pts.Min(p=>p.X),pts.Min(p=>p.Y),pts.Min(p=>p.Z)))+","+
      Point(new XYZ(pts.Max(p=>p.X),pts.Max(p=>p.Y),pts.Max(p=>p.Z)))+"]";
  }
  // Same-document, same-phase FamilyInstance room hint only. Never a side probe.
  static string RoomHint(FamilyInstance f,Phase phase){
    var r=f.get_Room(phase);
    if(r==null||r.DesignOption!=null||r.Area<=0||Key(r.LevelId)!=LevelKey)return "null";
    var p=r.get_Parameter(BuiltInParameter.ROOM_PHASE_ID);
    return p!=null&&p.StorageType==StorageType.ElementId&&Key(p.AsElementId())==PhaseKey?Ref(r.Id):"null";
  }
  static string Role(string name){
    switch(new string(name.Where(char.IsLetterOrDigit).ToArray()).ToUpperInvariant()){
      case "DESIGNATION":case "FIXTUREDESIGNATION":case "DESIG":return "designation";
      case "MOUNTINGARRANGEMENT":return "mounting";
      case "REMARKS":return "remarks";
      case "ROUGHINCW":case "ROUGHINCOLDWATER":return "cold.rough";
      case "ROUGHINHW":case "ROUGHINHOTWATER":return "hot.rough";
      case "CWRUNOUTSIZE":case "COLDWATERRUNOUTSIZE":return "cold.runout";
      case "HWRUNOUTSIZE":case "HOTWATERRUNOUTSIZE":return "hot.runout";
      case "CW":return "cold.hint";
      case "HW":return "hot.hint";
      case "CWFU":return "cold.units";
      case "HWFU":return "hot.units";
      default:return null;
    }
  }
  static string ReadField(Parameter p,string key){
    if(!p.HasValue)return "null";
    if(p.StorageType==StorageType.String)return Q(p.AsString());
    if(key.EndsWith(".units",StringComparison.Ordinal)){
      if(p.StorageType==StorageType.Double)return N(p.AsDouble());
      if(p.StorageType==StorageType.Integer)return Int(p.AsInteger());
    }else if(key.Contains(".")&&p.StorageType==StorageType.Double&&p.Definition.GetDataType()==SpecTypeId.Length)
      return N(UnitUtils.ConvertFromInternalUnits(p.AsDouble(),UnitTypeId.Inches));
    return "null";
  }
  // Keep distinct parameter IDs even for identical displayed labels. Unsupported data is null, never a dash.
  static string Fields(Element e){
    var rows=new SortedDictionary<long,string>();
    foreach(Parameter p in e.Parameters){
      if(p.Definition==null)continue;
      var name=p.Definition.Name;
      var role=Role(name);
      if(role==null)continue;
      var id=Key(p.Id);
      rows.Add(id,"["+Int(id)+","+Q(name)+","+Q(role)+","+ReadField(p,role)+"]");
      if(rows.Count>40)throw new InvalidOperationException();
    }
    return List(rows.Values);
  }
  static string SymbolRow(FamilySymbol s){
    return List(new[]{"\"T\"",Ref(s.Id),Q(s.UniqueId),Q(s.FamilyName),Q(s.Name),
      Q(Text(s,BuiltInParameter.ALL_MODEL_TYPE_MARK)),Q(Text(s,BuiltInParameter.ALL_MODEL_DESCRIPTION)),
      Q(Text(s,BuiltInParameter.ALL_MODEL_MANUFACTURER)),Q(Text(s,BuiltInParameter.ALL_MODEL_MODEL)),Fields(s)});
  }
  static string Placed(FamilyInstance f,Transform m,Phase phase){
    var parent=f.SuperComponent;
    long level=LevelOf(f);
    return List(new[]{"\"I\"",Ref(f.Id),Q(f.UniqueId),Ref(f.GetTypeId()),parent==null?"null":Ref(parent.Id),
      level>0?Int(level):"null",RoomHint(f,phase),Point(At(f,m)),
      Point(m.OfVector(f.FacingOrientation)),Point(m.OfVector(f.HandOrientation)),Bounds(f,m),
      f.Mirrored?"true":"false",Q(Text(f,BuiltInParameter.ALL_MODEL_MARK)),Fields(f)});
  }
  public static string Execute(Document doc){
    try{
      if(doc==null||doc.IsFamilyDocument||doc.IsLinked)return "Select an active host project.";
      long Source=__SOURCE__L;
      var d=doc;var m=Transform.Identity;string link=null;
      var hostPhases=new SortedSet<long>();
      if(Source!=0){
        var inst=doc.GetElement(Id(Source)) as RevitLinkInstance;
        if(inst==null||inst.DesignOption!=null||inst.GetLinkDocument()==null)return "Use a loaded direct link instance.";
        var type=doc.GetElement(inst.GetTypeId()) as RevitLinkType;
        if(type==null||type.IsNestedLink)return "Use a direct link in the main design.";
        d=inst.GetLinkDocument();m=inst.GetTotalTransform();link=inst.UniqueId;
        if(m.BasisZ.DistanceTo(XYZ.BasisZ)>1e-6||Math.Abs(m.Scale-1)>1e-6)return "Check link units and orientation.";
        foreach(var pair in type.GetPhaseMap()){
          if(Key(pair.Value)!=PhaseKey||Key(pair.Key)<=0||!inst.HasPhases())continue;
          var status=inst.GetPhaseStatus(pair.Key);
          if(status==ElementOnPhaseStatus.New||status==ElementOnPhaseStatus.Existing)hostPhases.Add(Key(pair.Key));
        }
        if(hostPhases.Count==0||hostPhases.Count>64)return "Check phase mapping and link visibility.";
      }else hostPhases.Add(PhaseKey);
      var phase=d.GetElement(Id(PhaseKey)) as Phase;
      var level=d.GetElement(Id(LevelKey)) as Level;
      if(phase==null||level==null)return "Verify source, source level and source phase.";
      var version=Document.GetDocumentVersion(d);
      double[] band=__BAND__;
      var instances=new List<FamilyInstance>();
      var types=new SortedDictionary<long,FamilySymbol>();
      int scanned=0,current=0,noLevel=0,noPoint=0,other=0;
      int sameLevel=0,below=0,missing=0,omitted=0,fallback=0;
      double datum=m.OfPoint(new XYZ(0,0,level.ProjectElevation)).Z;
      using(var c=new FilteredElementCollector(d)){
        foreach(var e in c.OfCategory(BuiltInCategory.OST_PlumbingFixtures).WhereElementIsNotElementType()){
          if(++scanned>20000)return "Too many candidate fixtures. No inventory.";
          if(e.ViewSpecific||e.DesignOption!=null||!e.HasPhases())continue;
          var status=e.GetPhaseStatus(phase.Id);
          if(status!=ElementOnPhaseStatus.New&&status!=ElementOnPhaseStatus.Existing)continue;
          current++;
          var f=e as FamilyInstance;
          if(f==null){other++;continue;}
          var l=LevelOf(f);var point=At(f,m);
          if(l<1)noLevel++;
          if(point==null)noPoint++;
          bool inBand=band!=null&&point!=null&&point.Z>=band[0]&&point.Z<band[1];
          // Count direct LevelId membership before any filter. A schedule-level fallback is a separate clue.
          if(Key(f.LevelId)==LevelKey){
            sameLevel++;
            if(point==null)missing++;
            else if(point.Z<datum)below++;
            if(band!=null&&!inBand)omitted++;
          }else if(l==LevelKey)fallback++;
          if(band==null?l!=LevelKey:!inBand)continue;
          instances.Add(f);
          var symbol=f.Symbol;
          if(symbol==null||Key(symbol.Id)<=0||Key(symbol.Id)!=Key(e.GetTypeId()))return "Unresolved fixture type.";
          types[Key(symbol.Id)]=symbol;
          if(instances.Count>1024||types.Count>256)return "Use a smaller measured scope. Inventory limit.";
        }
      }
      var pages=new List<List<string>>(){new List<string>()};
      long stamp=1;int used=0;
      foreach(string row in types.Values.Select(SymbolRow).Concat(instances.OrderBy(f=>Key(f.Id)).Select(f=>Placed(f,m,phase)))){
        if(row.Length+1>Budget-2600)return "Individual fixture exceeds the row budget.";
        if(used+row.Length+1>Budget-2600){
          if(pages.Count==8)return "More than eight pages. Reduce scope using measured bands.";
          pages.Add(new List<string>());used=0;
        }
        if(used>0)stamp=(stamp*131+44)%2147483647;
        pages[pages.Count-1].Add(row);used+=row.Length+1;
        foreach(char ch in row)stamp=(stamp*131+(int)ch)%2147483647;
      }
      if(Page>pages.Count)return "Page outside this inventory.";
      var packet="{\"schema\":\"__SCHEMA__\",\"year\":\"__YEAR__\",\"source\":"+Int(Source)+
        ",\"level\":"+Int(LevelKey)+",\"phase\":"+Int(PhaseKey)+",\"bandFt\":"+(band==null?"null":List(band.Select(N)))+
        ",\"map\":"+List(new[]{Point(m.Origin),Point(m.BasisX),Point(m.BasisY),Point(m.BasisZ)})+
        ",\"datumFt\":"+N(datum)+",\"hostPhases\":"+List(hostPhases.Select(Int))+
        ",\"sameLevel\":"+Int(sameLevel)+",\"belowDatum\":"+Int(below)+",\"sameLevelNoPoint\":"+Int(missing)+
        ",\"omittedByBand\":"+(band==null?"null":Int(omitted))+",\"fallbackLevel\":"+Int(fallback)+
        ",\"identity\":"+List(new[]{Q(doc.ProjectInformation.UniqueId),Q(link),Q(d.ProjectInformation.UniqueId),
          Q(version.VersionGUID.ToString("D")),Int(version.NumberOfSaves),d.IsModified?"true":"false"})+
        ",\"scanned\":"+Int(scanned)+",\"current\":"+Int(current)+",\"nonFamily\":"+Int(other)+
        ",\"noLevel\":"+Int(noLevel)+",\"noPoint\":"+Int(noPoint)+",\"types\":"+Int(types.Count)+
        ",\"instances\":"+Int(instances.Count)+",\"stamp\":"+Int(stamp)+",\"pages\":"+Int(pages.Count)+
        ",\"page\":"+Int(Page)+",\"rows\":"+List(pages[Page-1])+"}";
      return packet.Length<=Budget?packet:"Fixture inventory page exceeds the budget.";
    }catch{return "Fixture inventory unavailable. No complete packet.";}
  }
}`;
