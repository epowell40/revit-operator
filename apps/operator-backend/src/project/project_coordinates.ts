/** Bounded host and already-loaded link observations. The provider may choose a
 * link to inspect. It cannot send coordinates, file names, control IDs or flags.
 * Any control triples come separately from a trusted, document-bound register. */
import {z} from 'zod'

export const coordinateSchema='operator.project-coordinate-read.v1'
export const coordinateBytes=7800
export const years=['2023','2024','2025','2026','2027'] as const
export const coordinateQuery=z.strictObject({
  step:z.literal('project_coordinates'),target_revit_year:z.enum(years),
  source:z.int().nonnegative().optional()
}).refine(x=>x.target_revit_year!=='2023'||(x.source??0)<=2147483647)
const id=z.int().positive()
const selections=z.array(z.tuple([id,id,id])).max(4)
export type GridSelection=z.infer<typeof selections>[number]

export function expandProjectCoordinates(raw:unknown,confirmed:GridSelection[]=[]){
  const q=coordinateQuery.parse(raw), keys=selections.parse(confirmed)
  if(keys.length===1||keys.some(k=>new Set(k).size!==3||
     q.target_revit_year==='2023'&&k.some(x=>x>2147483647)))throw Error('Invalid confirmed grid selection')
  const source=program.replaceAll('__SCHEMA__',coordinateSchema)
    .replaceAll('__YEAR__',q.target_revit_year).replaceAll('__SOURCE__',String(q.source??0))
    .replaceAll('__BUDGET__',String(coordinateBytes))
    .replaceAll('__MEMBER__',q.target_revit_year==='2023'?'IntegerValue':'Value')
    .replaceAll('__CAST__',q.target_revit_year==='2023'?'(int)':'')
    .replaceAll('__KEYS__',keys.map(t=>'new long[]{'+t.map(k=>String(k)+'L').join(',')+'}').join(','))
  return {mode:'read' as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:'OperatorDesignSurvey',deadline_ms:10000},source}
}

const program=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using Autodesk.Revit.DB;
public static class OperatorDesignSurvey {
  const long Source=__SOURCE__L;
  const int Budget=__BUDGET__;
  const string Year="__YEAR__", Schema="__SCHEMA__";
  static string Flag(bool b){return b?"true":"false";}
  static string N(double n){
    if(double.IsNaN(n)||double.IsInfinity(n))throw new InvalidOperationException();
    return n.ToString("R",CultureInfo.InvariantCulture);
  }
  static string Num(long k){return k.ToString(CultureInfo.InvariantCulture);}
  static long Key(ElementId id){return id==null?-1L:id.__MEMBER__;}
  static ElementId Id(long k){return new ElementId(__CAST__k);}
  static string E(ElementId id){
    long n=Key(id);
    if(n<1||n>9007199254740991L)throw new InvalidOperationException();
    return Num(n);
  }
  static string Q(string value){
    if(value==null||value.Length>200)throw new InvalidOperationException();
    var text=new StringBuilder();
    text.Append('"');
    foreach(char c in value){
      if(c=='"'||c=='\\'){text.Append('\\');text.Append(c);}
      else if(c<32||c>126){text.Append("\\u");text.Append(((int)c).ToString("x4",CultureInfo.InvariantCulture));}
      else text.Append(c);
    }
    return text.Append('"').ToString();
  }
  static string Obj(params string[] f){
    var parts=new List<string>();
    for(int i=0;i<f.Length;i+=2)parts.Add(Q(f[i])+":"+f[i+1]);
    return "{"+string.Join(",",parts)+"}";
  }
  static string List(IEnumerable<string> v){return "["+string.Join(",",v)+"]";}
  static string XYZs(double x,double y,double z){return "["+N(x)+","+N(y)+","+N(z)+"]";}
  static string Pt(XYZ p){return XYZs(p.X,p.Y,p.Z);}
  static string Frame(Transform t){
    return List(new[]{Pt(t.Origin),Pt(t.BasisX),Pt(t.BasisY),Pt(t.BasisZ)});
  }
  static string At(ProjectLocation loc,XYZ point){
    using var p=loc.GetProjectPosition(point);
    return XYZs(p.EastWest,p.NorthSouth,p.Elevation);
  }
  static string Stamp(Document d){
    string saved="null";
    try{
      var v=Document.GetDocumentVersion(d);
      if(v!=null)saved=Obj("version",Q(v.VersionGUID.ToString("D")),"count",Num(v.NumberOfSaves));
    }catch{}
    return Obj("uid",Q(d.ProjectInformation.UniqueId),"saved",saved,"modified",Flag(d.IsModified),
      "workshared",Flag(d.IsWorkshared),"location",E(d.ActiveProjectLocation.Id));
  }
  static string InstanceRow(RevitLinkInstance link){
    bool loaded=link.GetLinkDocument()!=null;
    return Obj("id",E(link.Id),"type",E(link.GetTypeId()),"available",Flag(loaded),
      "option",link.DesignOption==null?"null":E(link.DesignOption.Id),
      "inherent",loaded?Frame(link.GetTransform()):"null","total",loaded?Frame(link.GetTotalTransform()):"null");
  }
  static string TypeRow(Document d,RevitLinkType t){
    return Obj("id",E(t.Id),"nested",Flag(t.IsNestedLink),"loaded",Flag(RevitLinkType.IsLoaded(d,t.Id)));
  }
  static string GridLine(Document d,long key){
    var g=d.GetElement(Id(key)) as Grid;
    if(g==null||g.DesignOption!=null)throw new InvalidOperationException();
    var line=g.Curve as Line;
    if(line==null||!line.IsBound)throw new InvalidOperationException();
    return Obj("id",E(g.Id),"uid",Q(g.UniqueId),"a",Pt(line.GetEndPoint(0)),"b",Pt(line.GetEndPoint(1)));
  }
  static string Witness(Document d,long[] k){
    var level=d.GetElement(Id(k[2])) as Level;
    if(level==null||level.DesignOption!=null)throw new InvalidOperationException();
    return Obj("x",GridLine(d,k[0]),"y",GridLine(d,k[1]),"level",E(level.Id),"levelUid",Q(level.UniqueId));
  }
  static string Problem(string code){
    return Obj("schema",Q(Schema),"year",Q(Year),"source",Num(Source),"complete","false","problem",Q(code));
  }
  public static string Execute(Document doc){
    try{
      if(doc==null||doc.IsFamilyDocument||doc.IsLinked)return Problem("active-project-required");
      var host=Stamp(doc);
      var types=new FilteredElementCollector(doc).OfClass(typeof(RevitLinkType)).Cast<RevitLinkType>().Take(25).ToList();
      var links=new FilteredElementCollector(doc).OfClass(typeof(RevitLinkInstance)).Cast<RevitLinkInstance>().Take(25).ToList();
      if(types.Count>24||links.Count>24)return Problem("link-cap");
      var target=doc;
      if(Source>0){
        var selected=links.FirstOrDefault(x=>Key(x.Id)==Source);
        if(selected==null||selected.DesignOption!=null)return Problem("instance-unavailable");
        var type=types.FirstOrDefault(x=>Key(x.Id)==Key(selected.GetTypeId()));
        if(type==null||type.IsNestedLink||!RevitLinkType.IsLoaded(doc,type.Id))return Problem("unresolved-link-type");
        target=selected.GetLinkDocument();
        if(target==null||!target.IsLinked||target.IsFamilyDocument)return Problem("link-not-loaded");
      }
      var levels=new FilteredElementCollector(target).OfClass(typeof(Level)).Cast<Level>().Take(33).ToList();
      if(levels.Count>32)return Problem("level-cap");
      if(levels.Any(x=>x.DesignOption!=null))return Problem("ambiguous-level-option");
      var loc=target.ActiveProjectLocation;
      var samples=List(new[]{At(loc,XYZ.Zero),At(loc,new XYZ(128,0,0)),At(loc,new XYZ(0,128,0)),
        At(loc,new XYZ(0,0,128)),At(loc,new XYZ(37,-53,11))});
      string controls;
      try{controls=List(new long[][]{__KEYS__}.Select(k=>Witness(target,k)));}
      catch{return Problem("control-datums-unsupported");}
      var packet=Obj("schema",Q(Schema),"year",Q(Year),"source",Num(Source),"complete","true",
        "units",Q("ft"),"host",host,"linked",Source>0?Stamp(target):"null",
        "samples",samples,"locationTransform",Frame(loc.GetTotalTransform()),
        "levels",List(levels.OrderBy(l=>Key(l.Id)).Select(l=>Obj("id",E(l.Id),"name",Q(l.Name),"z",N(l.ProjectElevation)))),
        "types",List(types.OrderBy(t=>Key(t.Id)).Select(t=>TypeRow(doc,t))),
        "instances",List(links.OrderBy(l=>Key(l.Id)).Select(l=>InstanceRow(l))),
        "controls",controls);
      return packet.Length<=Budget?packet:Problem("coordinate-packet-too-large");
    }catch{return Problem("native-read-unavailable");}
  }
}`
