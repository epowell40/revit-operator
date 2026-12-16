// Selection must start from all loaded air terminal types. A pre-design
// floor can have no placed instances, and type marks are not unique keys.
export function airCatalogBody() {
  return String.raw`
  static HashSet<string> TypeFields(){return new HashSet<string>{
    "DESIG","DESIGNATION","TYPEMARK","SERVICE","TYPECOMMENTS","DESCRIPTION","BASISOFDESIGN",
    "MODEL","REMARKS","MANUFACTURER","MOUNTING","MOUNT","APPLICATION","INLETNECKSIZEINCHES",
    "INLETDIAMETER","INLETWIDTH","INLETLENGTH","NECKSIZE","NOMINALSIZE","FACESIZE","FACEWIDTH","FACELENGTH",
    "MODULARSIZE","MODULARSIZEWIDTH","MODULARLENGTH","MODULARWIDTH","MODULELENGTH","MODULEWIDTH","MODULESIZE",
    "MINFLOW","MAXFLOW","MAXCFM","MINCFM","MINAIRFLOW","MAXAIRFLOW","MINIMUMFLOW","MAXIMUMFLOW",
    "MAXNCLEVEL","NCRATING","NOISECRITERIA","MAXSTATICDROP","MAXSTATICPRESSUREDROP"
  };}
  static string FieldName(string name) {
    return new string((name??"").Where(char.IsLetterOrDigit).ToArray()).ToUpperInvariant();
  }
  static string NativeValue(Parameter p) {
    if(p.StorageType==StorageType.String)return p.AsString();
    if(p.StorageType==StorageType.Double){
      var t=p.Definition.GetDataType();
      if(t==SpecTypeId.AirFlow)return N(UnitUtils.ConvertFromInternalUnits(p.AsDouble(),UnitTypeId.CubicFeetPerMinute))+" CFM";
      if(t==SpecTypeId.Length)return N(UnitUtils.ConvertFromInternalUnits(p.AsDouble(),UnitTypeId.Inches))+" in";
    }
    return p.AsValueString();
  }
  public static string Execute(Document doc){
    var level=doc.GetElement(Id(LevelKey)) as Level;
    var phase=doc.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null||Source!=0)return "Use a verified host level and phase.";
    var fields=TypeFields();
    var types=new FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_DuctTerminal)
      .OfClass(typeof(FamilySymbol)).WhereElementIsElementType().OfType<FamilySymbol>()
      .OrderBy(t=>Key(t.Id)).ToList();
    var rows=new List<string>();
    foreach(var t in types.Skip(Offset).Take(Limit)){
      var pairs=new List<string>();
      int held=0;
      foreach(Parameter p in t.Parameters){
        if(!p.HasValue||p.Definition==null)continue;
        var name=p.Definition.Name;
        if(!fields.Contains(FieldName(name)))continue;
        string v;
        try{v=NativeValue(p);}
        catch(Autodesk.Revit.Exceptions.InvalidOperationException){held++;continue;}
        if(string.IsNullOrWhiteSpace(v))continue;
        if(name.Length>64||v.Length>200)held++;
        pairs.Add("["+Q(name,64)+","+Q(v,200)+"]");
      }
      pairs.Sort(StringComparer.Ordinal);
      if(t.FamilyName.Length>160||t.Name.Length>160)held++;
      rows.Add("{\"id\":"+Key(t.Id)+",\"family\":"+Q(t.FamilyName,160)+",\"type\":"+Q(t.Name,160)+
        ",\"held\":"+(held+Math.Max(0,pairs.Count-40))+",\"fields\":"+List(pairs.Take(40))+"}");
    }
    var next=Offset+rows.Count;
    return Bound("{\"schema\":\"operator.air-catalog.v1\",\"source\":0,\"level\":"+LevelKey+
      ",\"phase\":"+PhaseKey+",\"total\":"+types.Count+",\"offset\":"+Offset+
      ",\"next\":"+(next<types.Count?next.ToString():"null")+",\"types\":"+List(rows)+"}");
  }
}`;
}
