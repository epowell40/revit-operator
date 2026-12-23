// A linked ceiling can overlap neighbouring ceilings in plan. Use the
// instance face reference. A missing reference never establishes access.
export const outletRead=String.raw`
  static string CeilingHost(FamilyInstance f,ElementId phase){
    const string Missing="0,0,0,\"?\"";
    try{
      var face=f.HostFace;
      var host=f.Host;
      if(host==null||face==null||host.Id!=face.ElementId)return Missing;
      var link=host as RevitLinkInstance;
      Ceiling ceiling;
      if(link!=null){
        if(!Active(link,phase))return Missing;
        var doc=link.GetLinkDocument();
        if(doc==null||face.LinkedElementId==ElementId.InvalidElementId)return Missing;
        ceiling=doc.GetElement(face.LinkedElementId) as Ceiling;
      }else{
        if(!Active(host,phase))return Missing;
        ceiling=host as Ceiling;
      }
      if(ceiling==null||!ceiling.IsValidObject||ceiling.DesignOption!=null||ceiling.ViewSpecific||
         K(ceiling.GetTypeId())<=0)return Missing;
      // A short cue for review only. Actual rules key on source and type.
      var name=ceiling.Document.GetElement(ceiling.GetTypeId()).Name;
      if(String.IsNullOrWhiteSpace(name)||name.Length>320)return Missing;
      var cue=System.Text.RegularExpressions.Regex.Replace(name,"[^A-Za-z0-9 ._-]"," ").Trim();
      if(cue.Length>72)cue=cue.Substring(0,72);
      return I(link==null?0:K(link.Id))+","+I(K(ceiling.Id))+","+I(K(ceiling.GetTypeId()))+",\""+cue+"\"";
    }catch(Exception){return Missing;}
  }
  static string Device(FamilyInstance f,ElementId level,ElementId phase){
    Check(f.LevelId==level||f.LevelId==ElementId.InvalidElementId);
    Connector end=null;
    foreach(Connector p in f.MEPModel.ConnectorManager.Connectors){
      if(p.ConnectorType==ConnectorType.Logical||p.Domain!=Domain.DomainHvac)continue;
      Check(end==null&&p.ConnectorType==ConnectorType.End);
      end=p;
    }
    Check(end!=null&&(end.Shape==ConnectorProfileType.Round&&end.Radius>0||
      end.Shape==ConnectorProfileType.Rectangular&&end.Width>0&&end.Height>0));
    var sys=end.DuctSystemType;
    var service=sys==DuctSystemType.SupplyAir?"S":sys==DuctSystemType.ReturnAir?"R":sys==DuctSystemType.ExhaustAir?"E":"?";
    var peer=Other(end);
    var kind=peer==null?"open":peer is FlexDuct?"flex":peer is Duct?"rigid":"trace";
    var dia=end.Shape==ConnectorProfileType.Round?24*end.Radius:0;
    return "["+I(K(f.Id))+",\""+service+"\","+Loc(end.Origin)+","+N(dia)+",\""+kind+"\","+
      I(peer==null?0:K(peer.Id))+","+CeilingHost(f,phase)+"]";
  }
`;
