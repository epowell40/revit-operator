import type { DesignSurveyQuery } from "./survey.js";

// Retain only normalized numerical photometry and a few title fields. A
// model parameter can never authorize a file read, an external TILT record
// or an instruction. The built-in cache and project copies are distinct.
export function webBody(q:DesignSurveyQuery){
  return String.raw`
  static string Label(string[] lines,string name){
    var parts=lines.Where(s=>s.TrimStart().StartsWith("["+name+"]",StringComparison.OrdinalIgnoreCase)).ToList();
    return parts.Count==1?parts[0].TrimStart().Substring(name.Length+2).Trim():"";
  }
  static bool WebEdition(string s){
    return s=="IESNA:LM-63-2002"||s=="IESNA:LM-63-1995"||s=="IESNA91";
  }
  // Some built-in caches expose two ASCII bytes per UTF-16 code unit,
  // low byte first. Only the unused final high byte may be zero.
  static string UnpackWeb(string raw){
    var chars=new char[2*raw.Length];
    int count=chars.Length;
    for(int i=0;i<count;i++){
      int b=(raw[i/2]>>(8*(i%2)))&255;
      if(b==0&&i==count-1){count--;break;}
      if((b<32||b>126)&&b!=9&&b!=10&&b!=13)return null;
      chars[i]=(char)b;
    }
    var text=new string(chars,0,count);
    int end=text.IndexOfAny(new[]{'\r','\n'});
    return end>0&&WebEdition(text.Substring(0,end).TrimEnd().ToUpperInvariant())?text:null;
  }
  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null)return "Unavailable direct link. Check sources.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    if(level==null||phase==null)return "Wrong level or phase in this source. Check sources.";
    var f=d.GetElement(Id(${q.element_ids![0]}L)) as FamilyInstance;
    if(!Current(f,phase)||f.Category==null||Key(f.Category.Id)!=(long)BuiltInCategory.OST_LightingFixtures||
       !Selected(f,map)||f.Symbol==null)return "Select an active fixture on this level or in the verified elevation band.";
    var type=f.Symbol;
    string origin="${q.web_field??"cache"}";
    Parameter data=null;
    if(origin=="cache")data=type.get_Parameter(BuiltInParameter.FBX_LIGHT_PHOTOMETRIC_FILE_CACHE);
    else{
      var fields=type.GetParameters("Photometric File Data").Where(a=>Key(a.Id)>0).ToList();
      if(fields.Count==1)data=fields[0];
    }
    if(data==null||!data.HasValue||data.StorageType!=StorageType.String)
      return "No unambiguous text web in this field. Check the other field and catalog evidence.";
    string raw=data.AsString()??"";
    // The first packed pair spells IE (case-insensitive). Never reinterpret project text.
    bool packed=origin=="cache"&&raw.Length>0&&(raw[0]&0xDFDF)==0x4549;
    if(raw.Length>(packed?131072:262144))return "Large photometric source. Verify externally.";
    if(packed){
      raw=UnpackWeb(raw);
      if(raw==null)return "Unrecognized packed photometric cache. Verify externally.";
    }
    var lines=raw.Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries);
    var markers=lines.Select((v,i)=>new {line=v.Trim(),index=i}).Where(x=>x.line.StartsWith("TILT",StringComparison.OrdinalIgnoreCase)).ToList();
    if(markers.Count!=1||!markers[0].line.Replace(" ","").Equals("TILT=NONE",StringComparison.OrdinalIgnoreCase))
      return "Need a single TILT=NONE data set. Resolve optics before calculation.";
    var labels=lines.Take(markers[0].index).ToArray();
    string edition=labels.Length==0?"":labels[0].Trim().ToUpperInvariant();
    if(!WebEdition(edition))edition="UNKNOWN";
    var terms=lines.Skip(markers[0].index+1).SelectMany(v=>v.Split(new[]{' ','\t',','},StringSplitOptions.RemoveEmptyEntries));
    string numbers=string.Join(" ",terms);
    if(numbers.Length<25||numbers.Length>130980||numbers.Any(c=>"0123456789 eE.-+".IndexOf(c)<0))
      return "Check the photometric data table, extent and format.";
    long stamp=1;
    foreach(char c in numbers)stamp=(stamp*131+(int)c)%2147483647;
    int size=23500,page=${q.page??1},pages=(numbers.Length+size-1)/size;
    if(page>pages)return "Invalid photometry page.";
    int first=(page-1)*size;
    // Preserve leading and trailing spaces, even when a chunk splits a token.
    var chunk=numbers.Substring(first,Math.Min(size,numbers.Length-first));
    return Bound("{\"schema\":\"operator.light-web.v1\",\"source\":"+Source+",\"level\":"+LevelKey+",\"phase\":"+PhaseKey+
      ",\"bandFt\":${q.band_ft?JSON.stringify(q.band_ft):"null"}"+
      ",\"fixture\":"+Key(f.Id)+",\"typeId\":"+Key(type.Id)+",\"field\":"+Q(origin)+",\"edition\":"+Q(edition)+
      ",\"catalog\":"+Q(Label(labels,"LUMCAT"),90)+",\"manufacturer\":"+Q(Label(labels,"MANUFAC"),90)+",\"test\":"+Q(Label(labels,"TEST"),90)+
      ",\"page\":"+page+",\"pages\":"+pages+",\"count\":"+numbers.Length+",\"stamp\":"+stamp+",\"numbers\":\""+chunk+"\"}");
  }
}
`;
}
