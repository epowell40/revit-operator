import {z} from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const spec=z.strictObject({
  step:z.literal("tag_fit"),source:z.literal(0),level:id,phase:id,view_id:id,
  target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  element_ids:z.array(id).min(1).max(64).optional(),offset:z.int().min(0).max(4999).optional(),
  limit:z.int().min(1).max(64).optional()
});
export const tagFitHint="tag_fit: source 0, host level, phase, view_id for the duct plan. Optional element_ids 1–64 air device tag IDs, or offset and limit (default 24). Keep the air device symbol and reading horizontal. Pass the readOperationId to study tag_fit and follow next after edits.";
export function tagFitSurvey(args:unknown){
  const p=spec.safeParse(args);
  if(!p.success)throw Error(tagFitHint);
  const q=p.data,old=q.target_revit_year==="2023";
  const all=[q.level,q.phase,q.view_id,...q.element_ids??[]];
  if(new Set(all).size!==all.length||old&&Math.max(...all)>2147483647||
      q.element_ids&&(q.limit!==undefined||q.offset!==undefined))throw Error(tagFitHint);
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Autodesk.Revit.DB;
public static class OperatorDesignSurvey {
  static ElementId Id(long n){return new ElementId(${old?"checked((int)n)":"n"});}
  static long K(ElementId id){return id.${old?"IntegerValue":"Value"};}
  static string I(long n){return n.ToString(CultureInfo.InvariantCulture);}
  static string N(double n){
    if(!(Math.Abs(n)<1e7))throw new InvalidOperationException();
    return n.ToString("0.#######",CultureInfo.InvariantCulture);
  }
  static string Pair(double x,double y){return "["+N(x)+","+N(y)+"]";}
  class Rect {
    public double l=1e8,b=1e8,r=-1e8,t=-1e8;
    public Rect Search(Rect device,double paper){
      // Positions on four sides and offsets to 10/32 of a plotted inch.
      // Include the initial label separately, even when it was far away.
      var w=r-l+.36*paper;var dx=t-b+.36*paper;
      return new Rect{l=device.l-w,b=device.b-dx,r=device.r+w,t=device.t+dx};
    }
    public bool Near(Rect a,double reach){
      return l<=a.r+reach&&a.l<=r+reach&&b<=a.t+reach&&a.b<=t+reach;
    }
    public string JSON(){
      return "["+N(Math.Floor(l*1000)/1000)+","+N(Math.Floor(b*1000)/1000)+","+
        N(Math.Ceiling(r*1000)/1000)+","+N(Math.Ceiling(t*1000)/1000)+"]";
    }
    public static Rect Read(Element e,View v){
      var bb=e.get_BoundingBox(v);if(bb==null)return null;
      var a=new Rect();var lo=bb.Min;var hi=bb.Max;var tr=bb.Transform;
      var right=v.RightDirection;var up=v.UpDirection;
      foreach(var x in new[]{lo.X,hi.X})foreach(var y in new[]{lo.Y,hi.Y})
      foreach(var z in new[]{lo.Z,hi.Z}){
        var p=tr.OfPoint(new XYZ(x,y,z));
        double u=right.DotProduct(p),w=up.DotProduct(p);
        a.l=Math.Min(u,a.l);a.r=Math.Max(u,a.r);a.b=Math.Min(w,a.b);a.t=Math.Max(w,a.t);
      }
      return a.l<a.r&&a.b<a.t?a:null;
    }
  }
  // Keep leaders held. A leader enlarges the tag's reported rectangle. For
  // review only, look for the same head dimensions on several horizontal
  // instances of this type with the same lettering and digit pattern.
  static string Pattern(IndependentTag tag){
    if(tag.IsOrphaned||tag.TagOrientation!=TagOrientation.Horizontal)return null;
    var text=tag.TagText;
    if(string.IsNullOrWhiteSpace(text)||text.Length>100)return null;
    var cs=text.ToCharArray();
    for(int i=0;i<cs.Length;i++)if(char.IsDigit(cs[i]))cs[i]='0';
    return I(K(tag.GetTypeId()))+"/"+new string(cs);
  }
  class Sample {
    public int n;public Rect dims;public bool varied;
    public void Add(IndependentTag tag,View v){
      var r=Rect.Read(tag,v);if(r==null)return;
      var h=tag.TagHeadPosition;
      var x=v.RightDirection.DotProduct(h);var y=v.UpDirection.DotProduct(h);
      if(x<r.l||x>r.r||y<r.b||y>r.t)return;
      var d=new Rect{l=r.l-x,r=r.r-x,b=r.b-y,t=r.t-y};
      if(n>0&&(Math.Abs(d.l-dims.l)>.001||Math.Abs(d.r-dims.r)>.001||
               Math.Abs(d.b-dims.b)>.001||Math.Abs(d.t-dims.t)>.001))varied=true;
      n++;dims=d;
    }
    public Rect Estimate(IndependentTag tag,View v,Rect full){
      if(n<3||varied||full==null)return null;
      var h=tag.TagHeadPosition;
      var x=v.RightDirection.DotProduct(h);var y=v.UpDirection.DotProduct(h);
      var e=new Rect{l=x+dims.l,r=x+dims.r,b=y+dims.b,t=y+dims.t};
      // At least one observed edge in each direction must agree.
      if(e.l<full.l-.001||e.b<full.b-.001||e.r>full.r+.001||e.t>full.t+.001||
         Math.Min(Math.Abs(e.l-full.l),Math.Abs(e.r-full.r))>.001||
         Math.Min(Math.Abs(e.b-full.b),Math.Abs(e.t-full.t))>.001)return null;
      return e;
    }
  }
  static bool Hidden(Element e,View v,Dictionary<long,bool> hidden){
    var id=e.Category.Id;
    long key=K(id);
    bool off;
    if(!hidden.TryGetValue(key,out off)){
      off=v.GetCategoryHidden(id);
      hidden[key]=off;
    }
    return off||e.IsHidden(v);
  }
  // A coarse host-space prefilter for physical geometry only. Annotations
  // can be larger than their model extents and always get the view check.
  static ElementFilter Candidates(View v,List<Rect> windows){
    var model=new ElementMulticategoryFilter(new List<BuiltInCategory>{
      BuiltInCategory.OST_DuctTerminal,BuiltInCategory.OST_DuctCurves,
      BuiltInCategory.OST_DuctFitting,BuiltInCategory.OST_DuctAccessory,
      BuiltInCategory.OST_FlexDuctCurves,BuiltInCategory.OST_MechanicalEquipment
    });
    var notes=new ElementMulticategoryFilter(new List<BuiltInCategory>{
      BuiltInCategory.OST_DuctTerminalTags,BuiltInCategory.OST_DuctTags,
      BuiltInCategory.OST_FlexDuctTags,BuiltInCategory.OST_DuctFittingTags,
      BuiltInCategory.OST_DuctAccessoryTags,BuiltInCategory.OST_MechanicalEquipmentTags,
      BuiltInCategory.OST_RoomTags,BuiltInCategory.OST_MEPSpaceTags,BuiltInCategory.OST_TextNotes
    });
    var u=v.RightDirection;var d=v.UpDirection;
    if(Math.Abs(u.Z)+Math.Abs(d.Z)>1e-9)return new LogicalOrFilter(notes,model);
    var ranges=new List<ElementFilter>();
    double pad=v.Scale/12.0+.1;
    foreach(var a in windows){
      double midX=(a.l+a.r)/2,midY=(a.b+a.t)/2;
      double wx=u.X*midX+d.X*midY,wy=u.Y*midX+d.Y*midY;
      var dx=Math.Abs(u.X)*(a.r-a.l)/2+Math.Abs(d.X)*(a.t-a.b)/2+pad;
      var dy=Math.Abs(u.Y)*(a.r-a.l)/2+Math.Abs(d.Y)*(a.t-a.b)/2+pad;
      var region=new Outline(new XYZ(wx-dx,wy-dy,-100000),new XYZ(wx+dx,wy+dy,100000));
      ranges.Add(new BoundingBoxIntersectsFilter(region));
    }
    return new LogicalOrFilter(notes,new LogicalAndFilter(model,new LogicalOrFilter(ranges)));
  }
  public static string Execute(Document doc){
    var phase=Id(${q.phase}L);var level=Id(${q.level}L);
    var v=doc.GetElement(Id(${q.view_id}L)) as ViewPlan;
    if(doc.IsFamilyDocument||v==null||v.IsTemplate||v.GenLevel==null||v.GenLevel.Id!=level||
       !(doc.GetElement(phase)is Phase)||v.get_Parameter(BuiltInParameter.VIEW_PHASE)==null||
       v.get_Parameter(BuiltInParameter.VIEW_PHASE).AsElementId()!=phase||
       v.RightDirection.CrossProduct(v.UpDirection).Z<.999999||v.Scale<1||v.Scale>1000)
      return "Check host duct plan, level, scale and phase.";
    // Read tag ownership first. A leader or a turned symbol is not a
    // reliable measurement of a horizontal label body.
    var devices=new HashSet<long>();
    var tags=new SortedDictionary<long,IndependentTag>();
    var owners=new Dictionary<long,long>();var counts=new Dictionary<long,int>();
    var rects=new Dictionary<long,Rect>();
    int missing=0,seen=0;
    var hidden=new Dictionary<long,bool>();
    using(var visible=new FilteredElementCollector(doc,v.Id)){
      foreach(var e in visible.OfCategory(BuiltInCategory.OST_DuctTerminalTags).WhereElementIsNotElementType()){
        var tag=e as IndependentTag;
        if(tag==null)continue;
        var k=K(e.Id);
        try{
          if(Hidden(tag,v,hidden))continue;
          tags[k]=tag;
          if(tags.Count>5000)return "Use a smaller duct plan.";
          if(tag.IsOrphaned||tag.GetTaggedElementIds().Count!=1)continue;
          var local=tag.GetTaggedLocalElementIds();
          if(local.Count!=1)continue;
          var j=K(local.First());
          owners[k]=j;counts[j]=counts.ContainsKey(j)?counts[j]+1:1;
        }catch(Exception){missing++;}
      }
    }
    using(var visible=new FilteredElementCollector(doc,v.Id)){
      foreach(var id in visible.OfCategory(BuiltInCategory.OST_DuctTerminal).WhereElementIsNotElementType().ToElementIds())
        devices.Add(K(id));
    }
    // Stable order by subject, never by current label position or overlap.
    var keys=${q.element_ids?"new long[]{"+q.element_ids.map(k=>k+"L").join(",")+"}":"tags.Keys.OrderBy(k=>owners.ContainsKey(k)?owners[k]:long.MaxValue).ThenBy(k=>k).ToArray()"};
    int at=${q.offset??0};
    if(keys.Length>5000||keys.Length<=at)return "Check selected air device tags and starting offset in this view.";
    var turned=new List<string>();var leaders=new List<string>();
    var held=new List<string>();var rows=new List<string>();var used=new HashSet<long>();
    var windows=new List<Rect>();var rivals=new List<Rect>();
    int batch=${q.element_ids?.length??q.limit??24};
    foreach(var k in keys.Skip(at).Take(batch)){
      try{
        var tag=tags[k];
        var sideways=tag.TagOrientation!=TagOrientation.Horizontal;
        if(sideways)turned.Add(I(k));
        if(tag.HasLeader)leaders.Add(I(k));
        long j=owners[k];
        if(!devices.Contains(j)||counts[j]!=1||tag.Pinned||tag.GroupId!=ElementId.InvalidElementId||
            tag.DesignOption!=null||tag.HasLeader||tag.OwnerViewId!=v.Id||sideways)
          throw new InvalidOperationException();
        var p=tag.TagHeadPosition;
        double x=v.RightDirection.DotProduct(p),y=v.UpDirection.DotProduct(p);
        var device=doc.GetElement(Id(j));
        if(device==null||Hidden(device,v,hidden))throw new InvalidOperationException();
        var area=Rect.Read(tag,v);var target=Rect.Read(device,v);
        if(area==null||target==null){missing++;throw new InvalidOperationException();}
        rects[k]=area;rects[j]=target;
        if(x<area.l||x>area.r||y<area.b||y>area.t)throw new InvalidOperationException();
        var head=Pair(x,y);
        rows.Add("["+I(k)+","+I(j)+","+head+","+rects[k].JSON()+","+rects[j].JSON()+"]");
        windows.Add(area);windows.Add(area.Search(rects[j],v.Scale/12.0));
        rivals.Add(rects[j]);used.Add(k);used.Add(j);
      }catch(Exception){held.Add(I(k));}
    }
    var estimates=new List<string>();
    if(leaders.Count>0){
      var samples=new Dictionary<string,Sample>();
      var heldKeys=new Dictionary<long,string>();
      foreach(var k in keys.Skip(at).Take(batch)){
        try{
          var tag=tags[k];var j=owners[k];
          if(!tag.HasLeader||tag.OwnerViewId!=v.Id||!devices.Contains(j)||counts[j]!=1)continue;
          var code=Pattern(tag);if(code==null)continue;
          samples[code]=new Sample();heldKeys[k]=code;
        }catch(Exception){ /* Leave ambiguous leaders for visual review. */ }
      }
      int inspected=0;
      foreach(var item in tags){
        if(samples.Count==0||++inspected>180)break;
        try{
          var peer=item.Value;
          if(peer.HasLeader||peer.OwnerViewId!=v.Id||!owners.ContainsKey(item.Key))continue;
          var code=Pattern(peer);Sample sample;
          if(code!=null&&samples.TryGetValue(code,out sample)&&sample.n<12&&!sample.varied)
            sample.Add(peer,v);
        }catch(Exception){ /* Ignore unreadable exemplars. */ }
      }
      foreach(var row in heldKeys){
        try{
          var tag=tags[row.Key];var s=samples[row.Value];var full=Rect.Read(tag,v);
          var head=s.Estimate(tag,v,full);if(head==null)continue;
          estimates.Add("["+I(row.Key)+","+I(s.n)+","+head.JSON()+","+full.JSON()+"]");
          windows.Add(head);used.Add(row.Key);
        }catch(Exception){ /* Unmeasured; keep held. */ }
      }
    }
    if(windows.Count>0){
      using(var filter=Candidates(v,windows))
      using(var visible=new FilteredElementCollector(doc,v.Id)){
        foreach(var e in visible.WhereElementIsNotElementType().WherePasses(filter)){
          if(++seen>50000)return "Use a smaller duct plan.";
          var k=K(e.Id);
          if(used.Contains(k))continue;
          try{
            if(Hidden(e,v,hidden))continue;
            var rect=Rect.Read(e,v);
            if(rect==null)missing++;else rects[k]=rect;
          }catch(Exception){missing++;}
        }
      }
    }
    var near=new List<string>();var fixedItems=new List<string>();
    foreach(var x in rects){
      if(used.Contains(x.Key))continue;
      var subject=devices.Contains(x.Key);
      if(!windows.Any(b=>b.Near(x.Value,.01))&&
         !(subject&&rivals.Any(b=>b.Near(x.Value,v.Scale/12.0))))continue;
      if(subject)near.Add(x.Value.JSON());else fixedItems.Add(x.Value.JSON());
    }
    var result="{\"schema\":\"operator.design-input.v1\",\"method\":\"tag_fit\",\"items\":[{\"source\":\"device_tags\",\"levelId\":${q.level},\"phaseId\":${q.phase},\"viewId\":${q.view_id},"+
      "\"scale\":"+I(v.Scale)+",\"right\":"+Pair(v.RightDirection.X,v.RightDirection.Y)+",\"up\":"+Pair(v.UpDirection.X,v.UpDirection.Y)+
      ",\"total\":"+I(keys.Length)+",\"offset\":"+I(at)+",\"labels\":["+String.Join(",",rows)+"],\"held\":["+String.Join(",",held)+
      "],\"turned\":["+String.Join(",",turned)+"],\"leaders\":["+String.Join(",",leaders)+"],"+
      "\"leaderEstimates\":["+String.Join(",",estimates)+"],\"missing\":"+I(missing)+",\"nearby\":["+String.Join(",",near)+"],\"fixed\":["+String.Join(",",fixedItems)+"]}]}";
    if(result.Length>30000||near.Count>512||fixedItems.Count>1800)
      throw new InvalidOperationException("Repeat tag_fit with half as many tag IDs or a smaller limit in the same view.");
    return result;
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
