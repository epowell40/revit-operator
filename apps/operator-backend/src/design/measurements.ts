import {pressureBody} from "./pressure_survey.js";
import { roomShapesBody } from "./room_shapes.js";
import { webBody } from "./light_web.js";
import { accessBody } from "./access_survey.js";
import { inlineBody } from "./inline_survey.js";
import { profileBody } from "./round_profile.js";
import { pipeBody } from "./pipe_survey.js";
import { deviceScope } from "./device_scope.js";
import { lightBody } from "./light_survey.js";
import { airContextBody } from "../air_layout/context_survey.js";
import { airCatalogBody } from "../air_layout/survey.js";
import { airBody } from "./air_survey.js";
import { sightBody } from "./sight_survey.js";
import { ceilingBody } from "./ceiling_survey.js";
import { controlBody } from "./control_survey.js";
import { facadeBody } from "./facade.js";
import { mountFaceBody } from "./mount_face.js";
import { panelFacesBody } from "./panel_faces.js";
import type { DesignSurveyQuery } from "./survey.js";

// Only validated numeric literals, bounded collections and closed enums reach
// the generated program. Exact room numbers become numeric character codes.
// Model names are data serialized inside Revit.
const ids=(a:number[]|undefined)=>(a??[]).map(k=>k+"L").join(",");
const roomNumberLiterals=(a:string[]|undefined)=>(a??[]).map(s=>
  "new string(new char[]{"+[...s].map(c=>"(char)"+c.charCodeAt(0)).join(",")+"})").join(",");
const point=(a:number[]|undefined)=>"new XYZ("+(a??[]).map(n=>String(n)+"d").join(",")+")";
function preamble(q:DesignSurveyQuery){
  const legacy=q.target_revit_year==="2023";
  return String.raw`using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Architecture;
public static class OperatorDesignSurvey {
  const long Source=${q.source}L, LevelKey=${q.level}L, PhaseKey=${q.phase}L;
  const int Offset=${q.offset??0}, Limit=${q.limit??80};
  static long Key(ElementId id){return id==null?-1L:id.${legacy?"IntegerValue":"Value"};}
  static ElementId Id(long k){return new ElementId(${legacy?"(int)k":"k"});}
  static string N(double d){return d.ToString("0.######",CultureInfo.InvariantCulture);}
  static string XY(XYZ p){return "["+N(p.X)+","+N(p.Y)+"]";}
  static string Pt(XYZ p){return p==null?"null":"["+N(p.X)+","+N(p.Y)+","+N(p.Z)+"]";}
  static string Q(string value,int length=200){
    string s=(value??"").Trim();
    if(s.Length>length) s=s.Substring(0,length-1)+"…";
    if(s.Any(char.IsControl))s=new string(s.Select(c=>char.IsControl(c)?' ':c).ToArray());
    return "\""+s.Replace("\\","\\\\").Replace("\"","\\\"")+"\"";
  }
  static string Value(Element e,BuiltInParameter key){
    var p=e==null?null:e.get_Parameter(key);
    return p==null?"":p.AsString()??"";
  }
  static string List(IEnumerable<string> rows){return "["+string.Join(",",rows)+"]";}
  static Document Resolve(Document host,out Transform map){
    map=Transform.Identity;
    if(Source==0)return host;
    var inst=host.GetElement(Id(Source)) as RevitLinkInstance;
    if(inst==null)return null;
    map=inst.GetTotalTransform();
    return inst.GetLinkDocument();
  }
  static bool Current(Element e,Phase ph){
    if(e==null||e.ViewSpecific||e.DesignOption!=null||!e.HasPhases())return false;
    var state=e.GetPhaseStatus(ph.Id);
    return state==ElementOnPhaseStatus.New||state==ElementOnPhaseStatus.Existing;
  }
  static string Bound(string text){
    return text.Length>30000?"Survey too large. Reduce rooms or element_ids, or read fewer bodies. No complete packet.":text;
  }
`;
}

export function facadeProgram(q:DesignSurveyQuery){
  return preamble(q)+facadeBody(q);
}

function roomGeometry(q:DesignSurveyQuery){
  return preamble(q)+String.raw`
  const string Step="${q.step}";
  static long RoomPhase(Room r){
    var p=r.get_Parameter(BuiltInParameter.ROOM_PHASE_ID);
    return p==null||p.StorageType!=StorageType.ElementId?-1L:Key(p.AsElementId());
  }
  static bool InScope(Room r){
    return r!=null && Key(r.LevelId)==LevelKey && r.DesignOption==null && RoomPhase(r)==PhaseKey;
  }
  static string Row(Room r){
    return "{\"id\":"+Key(r.Id)+",\"number\":"+Q(r.Number,80)+",\"name\":"+Q(Value(r,BuiltInParameter.ROOM_NAME),80)+
      ",\"department\":"+Q(Value(r,BuiltInParameter.ROOM_DEPARTMENT),80)+",\"areaSqFt\":"+N(r.Area);
  }
  // A linked room can retain a valid enclosed solid while its boundary
  // segments omit runs owned by a nested attachment. Never span a gap.
  static bool SameArea(double measured,double expected){
    return expected>0 && Math.Abs(measured-expected)<=Math.Max(.01,expected*.005);
  }
  static string Owner(BoundarySegment e){
    long k=Key(e.ElementId),linked=Key(e.LinkElementId);
    return linked>0&&k>0?"["+k+","+linked+"]":k.ToString();
  }
  static string ShapeFrom(Room room,Transform xf,SpatialElementBoundaryOptions opt,string prefix,bool shell){
    var rings=new List<string>();
    var owners=new List<string>();
    var areas=new List<double>();
    // Real adjacent analytical endpoints can differ by fractions of an
    // inch. Do not coalesce more than the smaller of Revit's short-curve
    // length and 1/32 inch. A missing partition is never a tolerance issue.
    double join=Math.Min(1.0/384.0,room.Document.Application.ShortCurveTolerance);
    var sequences=new List<IEnumerable<KeyValuePair<Curve,string>>>();
    if(shell){
      var solids=room.ClosedShell;
      if(solids==null)return null;
      PlanarFace bottom=null;
      foreach(var g in solids){
        var solid=g as Solid;
        if(solid==null || solid.Faces.Size==0)continue;
        foreach(Face face in solid.Faces){
          var f=face as PlanarFace;
          if(f==null||f.FaceNormal.Z>-.999999)continue;
          if(bottom!=null)return null;
          bottom=f;
        }
      }
      if(bottom==null || !SameArea(bottom.Area,room.Area))return null;
      foreach(var ring in bottom.GetEdgesAsCurveLoops())
        sequences.Add(ring.Select(c=>new KeyValuePair<Curve,string>(c,"-1")));
    }else{
      var edges=room.GetBoundarySegments(opt);
      if(edges==null)return null;
      foreach(var ring in edges)
        sequences.Add(ring.Select(e=>new KeyValuePair<Curve,string>(e.GetCurve(),Owner(e))));
    }
    if(sequences.Count==0 || sequences.Count>12)return null;
    foreach(var sequence in sequences) {
      var xy=new List<string>();
      var edgeIds=new List<string>();
      XYZ first=null,last=null,previous=null;
      double twiceArea=0;
      foreach(var e in sequence) {
        var pts=e.Key.Tessellate();
        if(pts.Count<2||last!=null&&last.DistanceTo(pts[0])>join)return null;
        if(first==null)first=pts[0];
        last=pts[pts.Count-1];
        for(int j=0;j<pts.Count-1;j++){
          if(xy.Count==384)return null;
          var p=xf.OfPoint(pts[j]);
          var v=p-xf.OfPoint(first);
          if(previous!=null)twiceArea+=previous.X*v.Y-previous.Y*v.X;
          previous=v;
          if(Step=="zone_rooms")xy.Add(N(p.X)+","+N(p.Y));
          else{xy.Add(XY(p));edgeIds.Add(e.Value);}
        }
      }
      if(xy.Count<3||last.DistanceTo(first)>join||Math.Abs(twiceArea)<1e-9)return null;
      areas.Add(Math.Abs(twiceArea)/2);
      rings.Add(List(xy));
      owners.Add(List(edgeIds));
    }
    int main=areas.IndexOf(areas.Max());
    if(!SameArea(2*areas[main]-areas.Sum(),room.Area))return null;
    if(main!=0){
      rings.Insert(0,rings[main]);rings.RemoveAt(main+1);
      owners.Insert(0,owners[main]);owners.RemoveAt(main+1);
    }
    var provenance=shell?",\"footprintSource\":\"closed_shell\"":"";
    if(Step=="panel_faces")return List(rings);
    if(Step=="zone_rooms"){
      string department=Value(room,BuiltInParameter.ROOM_DEPARTMENT).Trim();
      string label=Value(room,BuiltInParameter.ROOM_NAME).Trim();
      return "{\"id\":"+Q(prefix+Key(room.Id))+",\"name\":"+Q(label,80)+",\"loops\":"+List(rings)+provenance+
        (department==""?"":",\"department\":"+Q(department,80))+"}";
    }
    return Row(room)+",\"ringsFt\":"+List(rings)+",\"edgeOwners\":"+List(owners)+provenance+"}";
  }
  static string Shape(Room room,Transform xf,SpatialElementBoundaryOptions opt,string prefix){
    var raw=ShapeFrom(room,xf,opt,prefix,false);
    return raw??ShapeFrom(room,xf,opt,prefix,true);
  }
`;
}

export function roomProgram(q:DesignSurveyQuery){
  if(q.step==="room_shapes")return roomGeometry(q)+roomShapesBody(q);
  if(q.step==="round_profile")return preamble(q)+deviceScope(q)+profileBody(q);
  if(q.step==="inline_examples"||q.step==="inline_fit")return preamble(q)+deviceScope(q)+inlineBody(q);
  if(q.step==="access_path")return preamble(q)+accessBody(q);
  if(q.step==="pipe_devices"||q.step==="pipe_branch"||q.step==="pipe_coils"||q.step==="pipe_fixtures"||q.step==="pipe_drops")return preamble(q)+deviceScope(q)+pipeBody(q);
  if(q.step==="air_context")return roomGeometry(q)+airContextBody(q);
  if(q.step==="air_catalog")return preamble(q)+airCatalogBody();
  if(q.step==="pressure_ports"||q.step==="pressure_path")return preamble(q)+deviceScope(q)+pressureBody(q);
  if(q.step==="air_floor"||q.step==="air_runouts"||q.step==="air_devices"||q.step==="air_branch")return preamble(q)+deviceScope(q)+airBody(q);
  if(q.step==="light_web")return preamble(q)+deviceScope(q)+webBody(q);
  if(q.step==="light_instances"||q.step==="light_types")return preamble(q)+deviceScope(q)+lightBody(q);
  if(q.step==="sightlines")return preamble(q)+sightBody(q);
  if(q.step==="panel_faces")return roomGeometry(q)+panelFacesBody(q);
  if(q.step==="ceiling_context")return roomGeometry(q)+ceilingBody(q);
  if(q.step==="zone_controls")return roomGeometry({...q,step:"zone_rooms"})+controlBody(q);
  return roomGeometry(q)+String.raw`
  static void Include(Room r,List<ElementFilter> filters) {
    var b=r.get_BoundingBox(null);
    if(b!=null)filters.Add(new BoundingBoxIntersectsFilter(new Outline(b.Min-new XYZ(.75,.75,.25),b.Max+new XYZ(.75,.75,.25))));
  }
  // Focus is a candidate screen, never proof a service or clearance exists.
  // Use both insertion and body center. Casework, pods and some nested
  // families may have very remote insertion points.
  const string Focus="${q.focus??"all"}";
  static string[] Words(){
    if(Focus=="call")return new string[]{"BED","HEADWALL","HEAD WALL","WATER CLOSET","TOILET","SHOWER","TUB","NURSE CALL",
    "PATIENT STATION","GRAB","POD","BATH","TELEVIS"," TV ","CURTAIN","PAPER","ASSIST","CALL STATION"," WC ",
    "LAVAT","SIDE RAIL","PULL","DOME","STAFF STATION","MASTER STATION","NURSE STATION","MIRROR","HANDRAIL","BOOM"};
    return new string[]{"TV ","TELEVISION","DISPLAY","SCREEN","MONITOR","TELEPHONE","HANDSET","PHONE","WORKSTATION",
    "MED CAB","MEDICATION","OMNI","PYXIS","DISPENSING","STERIL","BAS ","BMS ","CONTROL PANEL","AUTOMATION","CLOCK",
    "DATA","NETWORK","TELECOM","RACEWAY","COMPUTER"," PC ","CLIENT","DESKTOP","PRINTER","COPIER"," MFP ","REFRIG",
    "FREEZER","FRIDGE","ACCESS POINT","CAMERA","SCANNER","CARD READER","PATIENT INFORMATION","SIGNAGE","KIOSK","INTERCOM",
    "TABLET","WALL JACK","COMMUNICATION","PNEUMATIC","WIRELESS"," VOIP ","ETHERNET"," RJ45 "," CABLE ","DISPENSER MED"};
  }
  static bool Relevant(FamilyInstance e,string[] words){
    long cat=Key(e.Category.Id);
    if(Focus=="all" || Focus=="call" && (cat==(long)BuiltInCategory.OST_Doors||cat==(long)BuiltInCategory.OST_PlumbingFixtures||
        cat==(long)BuiltInCategory.OST_NurseCallDevices) ||
        Focus=="data" && (cat==(long)BuiltInCategory.OST_DataDevices||cat==(long)BuiltInCategory.OST_CommunicationDevices||
        cat==(long)BuiltInCategory.OST_TelephoneDevices))return true;
    if(Focus=="call" && cat==(long)BuiltInCategory.OST_GenericModel){
      var bb=e.get_BoundingBox(null);
      if(bb!=null && bb.Max.Z-bb.Min.Z>3 && Math.Max(bb.Max.X-bb.Min.X,bb.Max.Y-bb.Min.Y)>2)return true;
    }
    var t=e.Symbol;
    string s=(" "+t.FamilyName+" "+t.Name+" "+Value(t,BuiltInParameter.ALL_MODEL_DESCRIPTION)+" ")
      .ToUpperInvariant().Replace('_',' ').Replace('-',' ').Replace('/',' ');
    return words.Any(word=>s.Contains(word));
  }
  static bool NearAt(XYZ pt,List<Room> rooms) {
    if(pt==null)return false;
    foreach(Room room in rooms){
      var loc=room.Location as LocationPoint;
      if(loc==null)continue;
      XYZ p=new XYZ(pt.X,pt.Y,loc.Point.Z+1.5);
      if(room.IsPointInRoom(p))return true;
      foreach(var v in new XYZ[]{XYZ.BasisX,XYZ.BasisY})
        if(room.IsPointInRoom(p+.35*v)||room.IsPointInRoom(p-.35*v))return true;
    }
    return false;
  }
  static bool Near(FamilyInstance e,List<Room> rooms,Phase phase) {
    if(Key(e.Category.Id)==(long)BuiltInCategory.OST_Doors){
      Room a=e.get_FromRoom(phase), b=e.get_ToRoom(phase);
      if(rooms.Any(r=>Key(r.Id)==Key(a==null?null:a.Id)||Key(r.Id)==Key(b==null?null:b.Id)))return true;
    }
    var point=e.Location as LocationPoint;
    if(point!=null&&NearAt(point.Point,rooms))return true;
    var bb=e.get_BoundingBox(null);
    return bb!=null&&NearAt((bb.Min+bb.Max)*.5,rooms);
  }
  static string Instance(FamilyInstance e,Transform xf,Phase phase,SortedDictionary<long,string> adjacency){
    var t=e.Symbol;
    var loc=e.Location as LocationPoint;
    var b=e.get_BoundingBox(null);
    var at=loc==null?null:xf.OfPoint(loc.Point);
    var center=b==null?null:xf.OfPoint((b.Min+b.Max)*.5);
    var facing=xf.OfVector(e.FacingOrientation);
    var size=b==null?null:b.Max-b.Min;
    long built=Key(e.Category.Id);
    var joins="null";
    if(built==(long)BuiltInCategory.OST_Doors){
      var a=e.get_FromRoom(phase);
      var z=e.get_ToRoom(phase);
      if(a!=null&&z!=null&&InScope(a)&&InScope(z)){
        joins="["+Key(a.Id)+","+Key(z.Id)+"]";
        foreach(var r in new Room[]{a,z})
          adjacency[Key(r.Id)]="{\"id\":"+Key(r.Id)+",\"name\":"+Q(Value(r,BuiltInParameter.ROOM_NAME),80)+"}";
      }
    }
    return "{\"id\":"+Key(e.Id)+",\"type\":"+Key(t.Id)+",\"category\":"+Q(e.Category.Name,96)+
      ",\"label\":"+Q(t.FamilyName+" / "+t.Name,300)+",\"description\":"+Q(Value(t,BuiltInParameter.ALL_MODEL_DESCRIPTION),240)+
      ",\"parent\":"+Key(e.SuperComponent==null?null:e.SuperComponent.Id)+",\"position\":"+Pt(at)+",\"center\":"+Pt(center)+
      ",\"sizeInSourceFt\":"+Pt(size)+",\"facing\":"+XY(facing)+",\"joins\":"+joins+"}";
  }
  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null)return "Unavailable direct link. Check sources.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Wrong level or phase in this source. Check sources.";
    var header="{\"source\":"+Source+",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+
      ",\"floorFt\":"+N(map.OfPoint(new XYZ(0,0,level.ProjectElevation)).Z);
    if(Step=="rooms"){
      var numbers=new HashSet<string>(new string[]{${roomNumberLiterals(q.room_numbers)}},StringComparer.OrdinalIgnoreCase);
      var rooms=new FilteredElementCollector(d).OfCategory(BuiltInCategory.OST_Rooms)
        .WhereElementIsNotElementType().OfType<Room>().Where(InScope).Where(r=>numbers.Count==0 || numbers.Contains((r.Number??"").Trim())).OrderBy(r=>r.Id.${q.target_revit_year==="2023"?"IntegerValue":"Value"}).ToList();
      var page=rooms.Skip(Offset).Take(Limit).Select(r=>Row(r)+"}").ToList();
      int next=Offset+page.Count;
      return Bound(header+",\"count\":"+rooms.Count+",\"offset\":"+Offset+",\"next\":"+(next<rooms.Count?next.ToString():"null")+
        ",\"rooms\":"+List(page)+"}");
    }
    var filters=new List<ElementFilter>();
    var selected=new List<Room>();
    var adjacency=new SortedDictionary<long,string>();
    string prefix=Source+":";
    var rows=new List<string>();
    using(var opt=new SpatialElementBoundaryOptions()){
      if(opt.SpatialElementBoundaryLocation!=SpatialElementBoundaryLocation.Finish)return "Finish boundaries unavailable. Check boundary options.";
      foreach(long key in new long[]{${ids(q.room_ids)}}){
        var room=d.GetElement(Id(key)) as Room;
        if(!InScope(room)||room.Area<=0)return "Room missing, unenclosed, in an option or outside the selected scope: "+key;
        var shape=Shape(room,map,opt,prefix);
        if(shape==null)return "Incomplete/complex footprint for room "+key+". Inspect the room and shell.";
        rows.Add(shape);
        if(Step=="room_context"){Include(room,filters);selected.Add(room);}
      }
    }
    if(Step=="zone_rooms"){
      return Bound("{\"schema\":\"operator.design-input.v1\",\"method\":\"zone_layout\","+
        ${q.pages?`"\\"series\\":\\"${q.source}:${q.level}:${q.phase}:${q.series}\\",\\"page\\":${q.page},\\"pages\\":${q.pages},\\"floorFt\\":"+N(map.OfPoint(new XYZ(0,0,level.ProjectElevation)).Z)+","+`:""}
        "\"shared\":{\"floor\":\"${q.floor_number??0}\"},\"items\":[{\"rooms\":"+List(rows)+"}]}");
    }
    if(filters.Count!=rows.Count)return "Missing room bounds.";
    var wanted=new HashSet<long>(new long[]{${ids(q.element_ids)}});
    var items=new List<string>();
    int held=0,screened=0,outside=0;
    var words=Words();
    var nearby=new FilteredElementCollector(d).OfClass(typeof(FamilyInstance)).WhereElementIsViewIndependent()
      .WherePasses(new LogicalOrFilter(filters));
    foreach(FamilyInstance e in nearby) {
      if(wanted.Count>0&&!wanted.Contains(Key(e.Id)))continue;
      if(e.Category==null||e.Category.CategoryType!=CategoryType.Model)continue;
      if(!Current(e,phase)){held++;continue;}
      if(!Relevant(e,words)){screened++;continue;}
      if(Focus!="all"&&!Near(e,selected,phase)){outside++;continue;}
      if(items.Count==64)return "More than 64 nearby instances. Use focus call or data, fewer rooms or specified element_ids. No complete packet.";
      items.Add(Instance(e,map,phase,adjacency));
    }
    if(wanted.Count>0&&items.Count!=wanted.Count)return "Some selected elements were absent, phased out, in options, or outside the room bounds.";
    foreach(var r in selected)adjacency.Remove(Key(r.Id));
    return Bound(header+",\"focus\":"+Q(Focus)+",\"screened\":"+screened+",\"outside\":"+outside+",\"adjacent\":"+List(adjacency.Values)+
      ",\"schema\":\"operator.space-survey.v1\",\"rooms\":"+List(rows)+",\"instances\":"+List(items)+
      ",\"excluded\":"+held+",\"restricted\":"+(wanted.Count==0?"false":"true")+"}");
  }
}`;
}

export function mountFaceProgram(q:DesignSurveyQuery) {
  return preamble(q)+mountFaceBody(q);
}

export function sectionProgram(q:DesignSurveyQuery) {
  return preamble(q)+String.raw`
  const double Half=${(q.width_in??36)/2}d, Height=${q.height_in??84}d, Reach=${q.reach_in??18}d;
  static string Pair(double lo,double hi){return "["+N(lo)+","+N(hi)+"]";}
  // Each mesh is already in source coordinates via GetInstanceGeometry().
  // Project real vertices, not the corners of the entire family box.
  static void Parts(GeometryElement g,Transform map,XYZ origin,XYZ along,XYZ normal,
      long owner,int depth,int[] counters,List<string> rows){
    if(depth>12)throw new InvalidOperationException("Geometry nesting exceeds survey limits.");
    foreach(var entry in g){
      var child=entry as GeometryInstance;
      if(child!=null){
        var sub=child.GetInstanceGeometry();
        if(sub!=null)Parts(sub,map,origin,along,normal,owner,depth+1,counters,rows);
        else counters[1]++;
        continue;
      }
      var mesh=entry as Mesh;
      var solid=entry as Solid;
      if(mesh==null&&(solid==null||solid.Faces.Size==0))continue;
      int k=counters[0]++;
      if(k<Offset||k>=Offset+Limit)continue;
      var surfaces=new List<Mesh>();
      if(mesh!=null)surfaces.Add(mesh);
      else foreach(Face face in solid.Faces)surfaces.Add(face.Triangulate());
      double a=1e20,b=-1e20,c=1e20,d=-1e20,e=1e20,f=-1e20;
      int vertices=0;
      foreach(var s in surfaces) {
        if(s==null){counters[1]++;continue;}
        var points=s.Vertices;
        if(points.Count>80000||vertices+points.Count>100000)
          throw new InvalidOperationException("Dense body requires detailed geometry review.");
        foreach(XYZ p in points){
          XYZ v=map.OfPoint(p)-origin;
          double u=12*v.DotProduct(along),z=12*v.Z,t=12*v.DotProduct(normal);
          a=Math.Min(a,u); b=Math.Max(b,u);
          c=Math.Min(c,z); d=Math.Max(d,z);
          e=Math.Min(e,t); f=Math.Max(f,t);
          vertices++;
        }
      }
      if(vertices==0){counters[1]++;continue;}
      if(a>Half||b< -Half||c>Height||d<0||e>Reach||f<-.01)continue;
      string sid=Source+":"+owner+"#"+k;
      rows.Add("{\"id\":"+Q(sid)+",\"alongIn\":"+Pair(a,b)+",\"affIn\":"+Pair(c,d)+
        ",\"depthIn\":"+Pair(e,f)+",\"source\":"+Q((mesh==null?"triangulated solid ":"mesh ")+sid+" bounds")+"}");
    }
  }
  public static string Execute(Document doc){
    Transform xf;
    Document d=Resolve(doc,out xf);
    if(d==null)return "Unavailable direct link.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Check the source level and phase.";
    var origin=${point(q.origin_ft)};
    if(Math.Abs(xf.OfPoint(new XYZ(0,0,level.ProjectElevation)).Z-origin.Z)>3)
      return "Floor datum more than 3 feet from level. Check host coordinates.";
    var normal=${point([...(q.inward??[]),0])}.Normalize();
    var along=normal.CrossProduct(XYZ.BasisZ);
    using(var opt=new Options()){
    var rows=new List<string>();
    int[] counters={0,0};
    foreach(long key in new long[]{${ids(q.element_ids)}}){
      var e=d.GetElement(Id(key));
      if(!(e is FamilyInstance||e is Wall)||!Current(e,phase)||Key(e.LevelId)>0&&Key(e.LevelId)!=LevelKey)
        return "Missing, out-of-scope or unsupported geometry: "+key;
      var g=e.get_Geometry(opt);
      if(g==null)return "Visible geometry unavailable: "+key;
      int before=counters[0];
      Parts(g,xf,origin,along,normal,key,0,counters,rows);
      if(before==counters[0])return "No mesh or solid geometry: "+key;
    }
    int next=Offset+Limit;
    if(Offset>=counters[0])return "No body at offset.";
    return Bound("{\"scope\":\"Default visible body bounds in inches. Detail-dependent bodies may be absent. Occupancy, finish and accessibility are not verified. Collect every page with the same inputs.\",\"detailLevel\":"+Q(opt.DetailLevel.ToString())+",\"originFt\":"+
      Pt(origin)+",\"along\":"+XY(along)+",\"inward\":"+XY(normal)+",\"bodies\":"+counters[0]+",\"geometryGaps\":"+counters[1]+
      ",\"offset\":"+Offset+",\"next\":"+(next<counters[0]?next.ToString():"null")+",\"obstacles\":"+List(rows)+"}");
    }
  }
}`;
}

// Look for true interior loops of planar faces in an assembly, even when the
// manufacturer gave it an opaque name. Work in symbol coordinates and carry
// the transform down the tree. No volume evaluation or first-N solid sample.
export function openingProgram(q:DesignSurveyQuery) {
  return preamble(q)+String.raw`
  const long Panel=${q.element_ids?.[0]}L, RoomId=${q.room_ids?.[0]}L, Anchor=${q.anchor_id??0}L;
  static double[] Project(CurveLoop loop,Transform xf,XYZ zero,XYZ right,XYZ normal){
    double x0=1e10,x1=-1e10,z0=1e10,z1=-1e10,h=0,area=0,px=0,pz=0;
    int count=0;
    foreach (var curve in loop){
      var pts=curve.Tessellate();
      foreach(var pt in pts){
        var v=xf.OfPoint(pt)-zero;
        double x=v.DotProduct(right)*12,z=v.Z*12;
        if(count==0)h=v.DotProduct(normal)*12;
        else area+=px*z-pz*x;
        x0=Math.Min(x0,x);x1=Math.Max(x1,x);
        z0=Math.Min(z0,z);z1=Math.Max(z1,z);
        px=x;pz=z;
        if(++count>4096)throw new InvalidOperationException("Contour too complex for a planar opening survey.");
      }
    }
    return new double[]{x0,x1,z0,z1,h,Math.Abs(area)*.5};
  }
  static bool Inside(Room room,Transform inv,XYZ world){
    var p=inv.OfPoint(world);
    var loc=room.Location as LocationPoint;
    return loc!=null && room.IsPointInRoom(new XYZ(p.X,p.Y,loc.Point.Z+1.5));
  }
  static void Walk(GeometryElement g,Transform xf,XYZ zero,XYZ right,XYZ normal,
      int depth,int[] counter,Dictionary<int,List<double[]>> groups){
    if(depth>12)throw new InvalidOperationException("Assembly nesting requires separate review.");
    foreach(var x in g){
      var inst=x as GeometryInstance;
      if(inst!=null){
        var symbol=inst.GetSymbolGeometry();
        if(symbol==null){counter[2]++;continue;}
        Walk(symbol,xf.Multiply(inst.Transform),zero,right,normal,depth+1,counter,groups);
        continue;
      }
      var s=x as Solid;
      if(s==null||s.Faces.Size==0){if(x is Mesh)counter[2]++;continue;}
      if(++counter[0]>16000)throw new InvalidOperationException("Assembly too dense. Inspect a subcomponent.");
      foreach(Face face in s.Faces){
        var plane=face as PlanarFace;
        if(plane==null || xf.OfVector(plane.FaceNormal).Normalize().DotProduct(normal)<.99999 ||
            plane.Area*144<24 || plane.EdgeLoops.Size<2)continue;
        var loops=plane.GetEdgesAsCurveLoops().Select(loop=>Project(loop,xf,zero,right,normal))
            .OrderByDescending(v=>v[5]).ToList();
        if(loops.Count<2)continue;
        var border=loops[0];
        int d=(int)Math.Round(border[4]*100);
        for(int i=1;i<loops.Count;i++){
          var l=loops[i];
          if(l[1]-l[0]<.75 || l[3]-l[2]<.75 || l[5]<.5){counter[1]++;continue;}
          if(l[0]<border[0]-.01 || l[1]>border[1]+.01 || l[2]<border[2]-.01 || l[3]>border[3]+.01){
            counter[2]++;continue;
          }
          if(++counter[3]>1024)throw new InvalidOperationException("Too many openings for one assembly.");
          if(!groups.ContainsKey(d))groups.Add(d,new List<double[]>());
          groups[d].Add(l);
        }
      }
    }
  }
  public static string Execute(Document doc) {
    Transform xf;
    var d=Resolve(doc,out xf);
    if(d==null)return "Unavailable direct link.";
    var level=d.GetElement(Id(LevelKey))as Level;
    var phase=d.GetElement(Id(PhaseKey))as Phase;
    var room=d.GetElement(Id(RoomId))as Room;
    var panel=d.GetElement(Id(Panel))as FamilyInstance;
    if(level==null||phase==null||room==null||room.Area<=0||room.DesignOption!=null||
        Key(room.LevelId)!=LevelKey||Key(room.get_Parameter(BuiltInParameter.ROOM_PHASE_ID)?.AsElementId())!=PhaseKey||
        !Current(panel,phase)||Key(panel.LevelId)>0&&Key(panel.LevelId)!=LevelKey)
      return "Check the assembly, room, source level and phase.";
    var frame=xf.Multiply(panel.GetTransform());
    var zero=new XYZ(frame.Origin.X,frame.Origin.Y,xf.OfPoint(new XYZ(0,0,level.ProjectElevation)).Z);
    var inward=${point([...(q.inward??[0,0]),0])};
    if(Anchor>0){
      var e=d.GetElement(Id(Anchor))as FamilyInstance;
      var loc=e?.Location as LocationPoint;
      if(loc==null||!Current(e,phase)||Key(e.LevelId)>0&&Key(e.LevelId)!=LevelKey||
          !Inside(room,xf.Inverse,xf.OfPoint(loc.Point)))return "Verify the serving anchor within the selected room.";
      var u=xf.OfPoint(loc.Point)-zero;
      var flat=new XYZ(u.X,u.Y,0);
      if(flat.GetLength()<.25)return "Serving direction unclear. Supply a measured inward normal.";
      var axis=flat.Normalize();
      var direction=new XYZ[]{frame.BasisX,frame.BasisY,frame.BasisZ}.Select(v=>new XYZ(v.X,v.Y,0))
          .Where(v=>v.GetLength()>.999).OrderByDescending(v=>Math.Abs(v.DotProduct(axis))).FirstOrDefault();
      if(direction==null||Math.Abs(direction.DotProduct(axis))<.87)return "Off-axis anchor. Supply the measured panel normal into the room.";
      inward=direction.DotProduct(axis)>0?direction:direction.Negate();
    }
    inward=inward.Normalize();
    var right=XYZ.BasisZ.CrossProduct(inward);
    var groups=new Dictionary<int,List<double[]>>();
    var counts=new int[4];
    using(var opt=new Options()){
      var geom=panel.get_Geometry(opt);
      if(geom==null)return "No assembly geometry.";
      Walk(geom,xf,zero,right,inward,0,counts,groups);
    }
    var rows=new List<string>();
    foreach(var pair in groups.OrderByDescending(v=>v.Key)){
      var cuts=new List<string>();
      foreach(var l in pair.Value.OrderByDescending(v=>v[2]+v[3]).ThenBy(v=>v[0])){
        double x=(l[0]+l[1])*.5,z=(l[2]+l[3])*.5;
        var pt=zero+right*(x/12)+inward*(l[4]/12)+XYZ.BasisZ*(z/12);
        double w=l[1]-l[0],h=l[3]-l[2];
        cuts.Add("["+N(x)+","+N(z)+","+N(w)+","+N(h)+","+N(l[5]/(w*h))+","+Pt(pt)+","+
                 (Inside(room,xf.Inverse,pt+inward*.5)?"true":"false")+"]");
      }
      rows.Add("{\"depthIn\":"+N(pair.Key*.01)+",\"cuts\":"+List(cuts)+"}");
    }
    return Bound("{\"source\":"+Source+",\"element\":"+Panel+",\"room\":"+RoomId+
      ",\"floorOriginFt\":"+Pt(zero)+",\"right\":"+XY(right)+",\"inward\":"+XY(inward)+
      ",\"solids\":"+counts[0]+",\"smallLoops\":"+counts[1]+",\"geometryGaps\":"+counts[2]+
      ",\"columns\":\"[rightIn,levelIn,widthIn,heightIn,areaFraction,centerHostFt,roomAt6in]. View from room toward assembly. Larger depth is nearer.\""+
      ",\"limits\":\"Facing planes >=24 sq in, inner loops >=.75 in both ways. Bounds only. Check floor finish, cutout assignment, multiple layers and obstructions against elevation. Geometry does not establish service.\""+
      ",\"planes\":"+List(rows)+"}");
  }
}`;
}
