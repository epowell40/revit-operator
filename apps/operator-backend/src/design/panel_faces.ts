import type { DesignSurveyQuery } from "./survey.js";

// Restrict candidate geometry to actual side references of the selected room.
// The response uses the existing retained design-input envelope. No inferred
// wall ownership, infinite planes, or bounding-box silhouettes.
export function panelFacesBody(q:DesignSurveyQuery) {
  return String.raw`
  static string WallSamples(PlanarFace face, string key, Transform map, double floor){
    XYZ normal=map.OfVector(face.FaceNormal).Normalize();
    if(Math.Abs(normal.Z)>1e-8)return null;
    var loops=face.GetEdgesAsCurveLoops();
    if(loops.Count==0||loops.Count>64)return null;
    var edges=new List<Line>();
    foreach(var loop in loops)foreach(var edge in loop){
      var line=edge as Line;
      if(line==null||edges.Count>=512)return null;
      edges.Add(line);
    }
    var right=new XYZ(-normal.Y,normal.X,0);
    var slices=new List<string>();
    foreach(int height in new int[]{24,48,72}){
      var crossings=new List<XYZ>();
      foreach(Line line in edges){
        var a=map.OfPoint(line.GetEndPoint(0));
        var b=map.OfPoint(line.GetEndPoint(1));
        double lo=a.Z-floor-height/12.0,hi=b.Z-floor-height/12.0;
        // A vertex or horizontal edge on the sampling plane is ambiguous.
        if(Math.Abs(lo)<1e-6||Math.Abs(hi)<1e-6)return null;
        if((lo<0)==(hi<0))continue;
        crossings.Add(a+(b-a)*(lo/(lo-hi)));
      }
      if(crossings.Count%2!=0||crossings.Count>64)return null;
      var sorted=crossings.OrderBy(p=>p.DotProduct(right)).ToArray();
      var spans=new List<string>();
      for(int i=0;i<sorted.Length;i+=2){
        if(sorted[i].DistanceTo(sorted[i+1])<=.0011)return null;
        spans.Add("["+XY(sorted[i])+","+XY(sorted[i+1])+"]");
      }
      slices.Add("{\"affIn\":"+height+",\"spansFt\":"+List(spans)+"}");
    }
    return "{\"id\":"+Q(key)+",\"normal\":"+XY(normal)+",\"slices\":"+List(slices)+"}";
  }
  public static string Execute(Document doc){
    Transform map;
    var d=Resolve(doc,out map);
    if(d==null||Math.Abs(map.BasisZ.Z-1)>1e-8)return "Use a loaded upright direct source.";
    var level=d.GetElement(Id(LevelKey)) as Level;
    var phase=d.GetElement(Id(PhaseKey)) as Phase;
    var room=d.GetElement(Id(${q.room_ids![0]}L)) as Room;
    var panel=d.GetElement(Id(${q.element_ids![0]}L)) as FamilyInstance;
    if(level==null||phase==null||!InScope(room)||room.Area<=0||panel==null||!Current(panel,phase))
      return "Verify the room and assembly in this phase and source.";
    var at=panel.Location as LocationPoint;
    long panelLevel=Key(panel.LevelId);
    if(panelLevel<1){
      var p=panel.get_Parameter(BuiltInParameter.FAMILY_LEVEL_PARAM);
      if(p!=null && p.StorageType==StorageType.ElementId)panelLevel=Key(p.AsElementId());
    }
    if(at==null || panelLevel!=LevelKey)return "Verify the assembly insertion level in this source.";
    var faceAxis=map.OfVector(panel.FacingOrientation);
    if(Math.Abs(faceAxis.Z)>.001||Math.Abs(faceAxis.GetLength()-1)>.001)return "Verify horizontal family direction.";
    var foot=map.OfPoint(at.Point);
    double floor=map.OfPoint(new XYZ(0,0,level.ProjectElevation)).Z;
    var walls=new SortedSet<long>();
    var missing=new SortedSet<string>();
    var faces=new List<string>();
    string rings;
    using(var opt=new SpatialElementBoundaryOptions()){
      if(opt.SpatialElementBoundaryLocation!=SpatialElementBoundaryLocation.Finish)return "Require finish boundary settings.";
      rings=ShapeFrom(room,map,opt,"",false);
      if(rings==null)return "Incomplete room boundary. Verify the finish and other sources.";
      foreach(var loop in room.GetBoundarySegments(opt))foreach(var edge in loop){
        long owner=Key(edge.ElementId),linked=Key(edge.LinkElementId);
        if(owner<=0||linked>0)missing.Add(owner+"/"+linked);
        else walls.Add(owner);
      }
    }
    if(walls.Count>64)return "Too many boundary owners. Review a smaller area.";
    foreach(long owner in walls){
      var wall=d.GetElement(Id(owner)) as Wall;
      if(wall==null||!Current(wall,phase)){missing.Add(owner.ToString());continue;}
      foreach(var side in new[]{ShellLayerType.Interior,ShellLayerType.Exterior}){
        try{
          var refs=HostObjectUtils.GetSideFaces(wall,side);
          if(refs.Count==0||refs.Count>8){missing.Add(owner.ToString());continue;}
          for(int i=0;i<refs.Count;i++){
            var face=wall.GetGeometryObjectFromReference(refs[i]) as PlanarFace;
            var label=owner+(side==ShellLayerType.Interior?":I":":E")+(refs.Count==1?"":":"+i);
            var sample=face==null?null:WallSamples(face,label,map,floor);
            if(sample==null)missing.Add(owner.ToString());
            else faces.Add(sample);
          }
        }catch(Autodesk.Revit.Exceptions.ArgumentException){missing.Add(owner.ToString());}
        catch(Autodesk.Revit.Exceptions.InvalidOperationException){missing.Add(owner.ToString());}
      }
    }
    if(faces.Count>128 || missing.Count>128)return "Too many face records to retain together.";
    string frame="source/"+Source+"/level/"+LevelKey+"/phase/"+PhaseKey;
    return Bound("{\"schema\":\"operator.design-input.v1\",\"method\":\"call_backing\",\"items\":[{\"frame\":"+Q(frame)+
      ",\"id\":"+Q(Key(panel.Id).ToString())+",\"roomId\":"+Q(Key(room.Id).ToString())+",\"insertionFt\":"+XY(foot)+
      ",\"facing\":"+XY(faceAxis)+",\"ringsFt\":"+rings+",\"missingOwners\":"+List(missing.Select(k=>Q(k)))+
      ",\"faces\":"+List(faces)+"}]}");
  }
}
`;
}
