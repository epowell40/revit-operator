import {z} from 'zod';

export const sheetSections=['sheets','titleblock_types','titleblocks','views','placements'] as const;
export const sheetYears=['2023','2024','2025','2026','2027'] as const;
export const sheetInventoryQuery=z.strictObject({
  target_revit_year:z.enum(sheetYears),
  step:z.literal('sheet_inventory'),
  section:z.enum(sheetSections),
  offset:z.int().min(0).max(19999).optional(),
  limit:z.int().min(1).max(32).optional(),
  sheet_id:z.int().positive().optional()
}).superRefine((q,ctx)=>{
  if(q.sheet_id!==undefined && !['placements','titleblocks'].includes(q.section))
    ctx.addIssue({code:'custom',message:'A specific sheet applies only to placements or placed title blocks.'});
  if(q.target_revit_year==='2023' && q.sheet_id!==undefined && q.sheet_id>2147483647)
    ctx.addIssue({code:'custom',message:'Use a positive 32-bit sheet ID for the 2023 host.'});
});
export type SheetInventoryQuery=z.infer<typeof sheetInventoryQuery>;
export const inventorySchema='operator.host-sheet-inventory.v1';
export const maxPageBytes=7800;
export const maxCandidates=20000;
/** Only a validated enum or number can become part of generated source.
 * The existing host must separately authorize and bind the native read. */
export function expandSheetInventory(input:unknown) {
  const q=sheetInventoryQuery.parse(input);
  const source=program
    .replaceAll('__YEAR__',q.target_revit_year)
    .replaceAll('__SECTION__',q.section)
    .replaceAll('__SHEET__',String(q.sheet_id??0))
    .replaceAll('__OFFSET__',String(q.offset??0))
    .replaceAll('__LIMIT__',String(q.limit??16))
    .replaceAll('__SCHEMA__',inventorySchema)
    .replaceAll('__CAP__',String(maxCandidates))
    .replaceAll('__BUDGET__',String(maxPageBytes))
    .replaceAll('__ID_MEMBER__',q.target_revit_year==='2023'?'IntegerValue':'Value')
    .replaceAll('__ID_CAST__',q.target_revit_year==='2023'?'(int)':'');
  return {mode:'read' as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:'OperatorDesignSurvey',deadline_ms:10000},source};
}

const program=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Electrical;
public static class OperatorDesignSurvey {
  const string Section="__SECTION__", Schema="__SCHEMA__", Year="__YEAR__";
  const long Sheet=__SHEET__L;
  const int Offset=__OFFSET__, Limit=__LIMIT__, Cap=__CAP__, Budget=__BUDGET__;
  static long Key(ElementId id){return id==null?-1L:id.__ID_MEMBER__;}
  static string Num(long n){return n.ToString(CultureInfo.InvariantCulture);}
  static string Id(ElementId id){
    long k=Key(id);
    if(k<=0||k>9007199254740991L)throw new InvalidOperationException();
    return Num(k);
  }
  static string OptionalId(ElementId id){return Key(id)>0?Id(id):"null";}
  static string Inch(double ft){
    var n=12.0*ft;
    if(double.IsInfinity(n)||double.IsNaN(n))throw new InvalidOperationException();
    return n.ToString("R",CultureInfo.InvariantCulture);
  }
  static string Flag(bool b){return b?"true":"false";}
  // ASCII JSON makes the exact byte budget independent of the active locale.
  // Long names yield an unsupported row. Identity text is never clipped.
  static string Q(string value){
    if(value==null||value.Length>200)throw new InvalidOperationException();
    var b=new StringBuilder();
    b.Append('"');
    foreach(char c in value){
      if(c=='"'||c=='\\'){b.Append('\\');b.Append(c);}
      else if(c<32||c>126){b.Append("\\u");b.Append(((int)c).ToString("x4",CultureInfo.InvariantCulture));}
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }
  static string Obj(params string[] fields){
    var pairs=new List<string>();
    for(int i=0;i<fields.Length;i+=2)pairs.Add(Q(fields[i])+":"+fields[i+1]);
    return "{"+string.Join(",",pairs)+"}";
  }
  static string Point(XYZ pt){
    if(pt==null)throw new InvalidOperationException();
    return "["+Inch(pt.X)+","+Inch(pt.Y)+"]";
  }
  static string Box(Outline box){
    if(box==null)return "null";
    var lo=box.MinimumPoint;var hi=box.MaximumPoint;
    return "["+Inch(lo.X)+","+Inch(lo.Y)+","+Inch(hi.X)+","+Inch(hi.Y)+"]";
  }
  static string Label(Viewport vp){
    try{return Box(vp.GetLabelOutline());}catch{return "null";}
  }
  static string SheetOutline(ViewSheet sheet){
    if(sheet.IsPlaceholder)return "null";
    var bounds=sheet.Outline;
    if(bounds==null)return "null";
    return "["+Inch(bounds.Min.U)+","+Inch(bounds.Min.V)+","+Inch(bounds.Max.U)+","+Inch(bounds.Max.V)+"]";
  }
  // Model revision scheduling only. GetCurrentRevision excludes unnumbered
  // revisions, which is why absence and a nonempty unnumbered list differ.
  static string CurrentRevision(ViewSheet sheet){
    try {
      if(sheet.IsPlaceholder)return "null";
      var ids=sheet.GetAllRevisionIds();
      var latest=sheet.GetCurrentRevision();
      if(Key(latest)>0&&!ids.Contains(latest))return "null";
      var label=Key(latest)>0?sheet.GetRevisionNumberOnSheet(latest):null;
      return Obj("count",Num(ids.Count),"currentId",OptionalId(latest),
        "number",string.IsNullOrWhiteSpace(label)?"null":Q(label));
    }catch{return "null";}
  }
  // Opposed or mirrored axes can put a nominally correct title strip on the wrong side.
  static string AsAuthored(FamilyInstance instance){
    try{
      var basis=instance.GetTransform();
      return Flag(!instance.Mirrored&&basis.BasisX.IsAlmostEqualTo(XYZ.BasisX)
        &&basis.BasisY.IsAlmostEqualTo(XYZ.BasisY));
    }catch{return "null";}
  }
  // A bounding box can include non-plotting geometry. It is a conservative
  // envelope only. Never synthesize a schedule box around its insertion point.
  static string ScheduleEnvelope(Element instance){
    try{
      var sheet=instance.Document.GetElement(instance.OwnerViewId) as ViewSheet;
      if(sheet==null||sheet.IsPlaceholder)return "null";
      var box=instance.get_BoundingBox(sheet);
      if(box==null||!box.IsSet||!box.Enabled||!box.Transform.IsIdentity)return "null";
      var lo=box.Min;var hi=box.Max;
      if(lo.X>=hi.X||lo.Y>=hi.Y)return "null";
      return "["+Inch(lo.X)+","+Inch(lo.Y)+","+Inch(hi.X)+","+Inch(hi.Y)+"]";
    }catch{return "null";}
  }
  static string Segments(ScheduleSheetInstance instance){
    try{
      var view=instance.Document.GetElement(instance.ScheduleId) as ViewSchedule;
      if(view==null||instance.IsTitleblockRevisionSchedule)return "null";
      var total=view.GetSegmentCount();var index=instance.SegmentIndex;
      if(total<1||index< -1||index>=total)return "null";
      return Obj("count",Num(total),"index",Num(index));
    }catch{return "null";}
  }
  static string SheetName(ViewSheet sheet){
    // Mirror ListSheetsHandler.ReadSheetName after a committed rename.
    var p=sheet.get_Parameter(BuiltInParameter.SHEET_NAME);
    var observed=p!=null&&p.HasValue?p.AsString():null;
    return string.IsNullOrWhiteSpace(observed)?sheet.Name:observed;
  }
  static string Dimension(Element e,BuiltInParameter parameter){
    var p=e.get_Parameter(parameter);
    if(p==null||!p.HasValue||p.StorageType!=StorageType.Double)return "null";
    var ft=p.AsDouble();
    return ft>0?Inch(ft):"null";
  }
  static string Kind(View v){
    var schedule=v as ViewSchedule;
    if(schedule!=null){
      if(schedule.IsTitleblockRevisionSchedule)return "revision-schedule";
      return Key(schedule.Definition.CategoryId)==(long)BuiltInCategory.OST_Sheets?"sheet-list":"schedule";
    }
    if(v is PanelScheduleView)return "panel-schedule";
    if(v is ViewPlan)return "plan";
    if(v is View3D)return "3d";
    if(v.ViewType==ViewType.DraftingView)return "drafting";
    if(v.ViewType==ViewType.Legend)return "legend";
    return "other";
  }
  static string Item(Element e){
    string id=Id(e.Id);
    if(Section=="sheets"){
      var s=(ViewSheet)e;
      var appears=s.get_Parameter(BuiltInParameter.SHEET_SCHEDULED);
      return Obj("id",id,"number",Q(s.SheetNumber),"name",Q(SheetName(s)),"placeholder",Flag(s.IsPlaceholder),
        "sheetList",appears!=null&&appears.HasValue&&appears.StorageType==StorageType.Integer?Flag(appears.AsInteger()!=0):"null",
        "outlineIn",SheetOutline(s),"revision",CurrentRevision(s));
    }
    if(Section=="titleblock_types"){
      var t=(FamilySymbol)e;
      return Obj("id",id,"family",Q(t.FamilyName),"type",Q(t.Name));
    }
    if(Section=="titleblocks"){
      var tb=(FamilyInstance)e;
      return Obj("id",id,"sheetId",Id(tb.OwnerViewId),"typeId",Id(tb.GetTypeId()),
        "axesAsAuthored",AsAuthored(tb),"widthIn",Dimension(tb,BuiltInParameter.SHEET_WIDTH),"heightIn",Dimension(tb,BuiltInParameter.SHEET_HEIGHT));
    }
    if(Section=="views"){
      var v=(View)e;
      return Obj("id",id,"name",Q(v.Name),"kind",Q(Kind(v)),"nativeType",Q(v.ViewType.ToString()),
        "isTemplate",Flag(v.IsTemplate),"templateId",OptionalId(v.ViewTemplateId),
        "scale",v.Scale>0?Num(v.Scale):"null");
    }
    var vp=e as Viewport;
    if(vp!=null)return Obj("id",id,"sheetId",Id(vp.SheetId),"viewId",Id(vp.ViewId),"kind",Q("viewport"),
      "centerIn",Point(vp.GetBoxCenter()),"boxIn",Box(vp.GetBoxOutline()),"labelIn",Label(vp),
      "rotation",Q(vp.Rotation.ToString()));
    var ssi=e as ScheduleSheetInstance;
    if(ssi!=null)return Obj("id",id,"sheetId",Id(ssi.OwnerViewId),"viewId",Id(ssi.ScheduleId),
      "kind",Q("schedule"),"pointIn",Point(ssi.Point),"boxIn",ScheduleEnvelope(ssi),"segments",Segments(ssi));
    var panel=(PanelScheduleSheetInstance)e;
    return Obj("id",id,"sheetId",Id(panel.OwnerViewId),"viewId",Id(panel.ScheduleId),
      "kind",Q("panel-schedule"),"pointIn",Point(panel.Origin),"boxIn",ScheduleEnvelope(panel));
  }
  static IEnumerable<Element> Read(Document doc){
    if(Section=="sheets")return new FilteredElementCollector(doc).OfClass(typeof(ViewSheet));
    if(Section=="views")return new FilteredElementCollector(doc).OfClass(typeof(View)).Where(e=>!(e is ViewSheet));
    if(Section=="titleblock_types")return new FilteredElementCollector(doc)
      .OfCategory(BuiltInCategory.OST_TitleBlocks).WhereElementIsElementType();
    if(Section=="titleblocks")return new FilteredElementCollector(doc)
      .OfCategory(BuiltInCategory.OST_TitleBlocks).WhereElementIsNotElementType();
    return new FilteredElementCollector(doc).OfClass(typeof(Viewport)).Cast<Element>()
      .Concat(new FilteredElementCollector(doc).OfClass(typeof(ScheduleSheetInstance)).Cast<Element>())
      .Concat(new FilteredElementCollector(doc).OfClass(typeof(PanelScheduleSheetInstance)).Cast<Element>());
  }
  static long Owner(Element e){var vp=e as Viewport;return Key(vp==null?e.OwnerViewId:vp.SheetId);}
  static string Problem(string code,string document){
    return Obj("schema",Q(Schema),"year",Q(Year),"section",Q(Section),"sheetId",Sheet>0?Num(Sheet):"null",
      "offset",Num(Offset),"complete","false","document",document,"problem",Q(code));
  }
  public static string Execute(Document doc){
    string binding="null";
    try{
      if(doc==null||doc.IsFamilyDocument||doc.IsLinked)return Problem("active-host-project-required",binding);
      var info=doc.ProjectInformation;
      if(info==null||string.IsNullOrWhiteSpace(info.UniqueId))return Problem("missing-project-identity",binding);
      var version=Document.GetDocumentVersion(doc);
      if(version==null)return Problem("missing-document-version",binding);
      binding=Obj("projectUid",Q(info.UniqueId),"saveVersion",Q(version.VersionGUID.ToString("D")),
        "saveCount",Num(version.NumberOfSaves),"modified",Flag(doc.IsModified));
      if(Sheet>0&&!(doc.GetElement(new ElementId(__ID_CAST__Sheet)) is ViewSheet))return Problem("unknown-sheet",binding);
      var all=Read(doc).Take(Cap+1).ToList();
      if(all.Count>Cap)return Problem("section-scan-cap",binding);
      var sorted=all.Where(e=>Sheet==0||Owner(e)==Sheet).OrderBy(e=>Key(e.Id)).ToList();
      if(Offset>sorted.Count||Offset==sorted.Count&&Offset>0)return Problem("invalid-offset",binding);
      var rows=new List<string>();int used=0;bool supported=true;
      foreach(var e in sorted.Skip(Offset).Take(Limit)){
        string row;bool valid=true;
        try {row=Item(e);}catch{valid=false;row=Obj("id",OptionalId(e.Id),"unsupported",Q("unreadable-or-unsupported"));}
        if(used+row.Length+1>Budget-1800)break;
        if(!valid)supported=false;
        rows.Add(row);used+=row.Length+1;
      }
      if(rows.Count==0&&Offset<sorted.Count)return Problem("individual-row-too-large",binding);
      int next=Offset+rows.Count;
      var data=Obj("schema",Q(Schema),"year",Q(Year),"section",Q(Section),"sheetId",Sheet>0?Num(Sheet):"null",
        "offset",Num(Offset),"limit",Num(Limit),"total",Num(sorted.Count),"returned",Num(rows.Count),
        "next",next<sorted.Count?Num(next):"null","supported",Flag(supported),
        "complete",Flag(Offset==0&&next==sorted.Count&&supported),"document",binding,
        "units",Q("paper-inches-sheet-axes"),"rows","["+string.Join(",",rows)+"]");
      return data.Length<=Budget?data:Problem("packet-too-large",binding);
    }catch{return Problem("host-read-unavailable",binding);}
  }
}`;
