import { z } from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const ft=z.number().min(-1e7).max(1e7);
const choice=z.strictObject({
  target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),step:z.literal("duct_sketch"),
  source:z.literal(0),level:id,phase:id,band_ft:z.tuple([ft,ft]),element_ids:z.array(id).min(1).max(64),
  pressure_service:z.enum(["ReturnAir","ExhaustAir","SupplyAir"])
});
export const ductSketchHint="duct_sketch: source 0, phase, level, band_ft, pressure_service (ReturnAir, ExhaustAir or SupplyAir), element_ids of 1-64 open upward grilles for one group. Study duct_sketch with readOperationId and shared guide lines, root, source and totalCfm.";

export function ductSketchSurvey(args:unknown){
  const result=choice.safeParse(args);
  if(!result.success)throw Error(ductSketchHint);
  const q=result.data,old=q.target_revit_year==="2023",[lo,hi]=q.band_ft;
  const all=[q.level,q.phase,...q.element_ids];
  if(new Set(all).size!==all.length||old&&all.some(i=>i>2147483647)||hi<=lo||hi-lo>100)
    throw Error(ductSketchHint);
  const duty=q.pressure_service==="ReturnAir"?"return":q.pressure_service==="SupplyAir"?"supply":"exhaust";
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Mechanical;

public static class OperatorDesignSurvey {
  static ElementId Id(long x){return new ElementId(${old?"checked((int)x)":"x"});}
  static long Key(ElementId x){return x==null?-1:x.${old?"IntegerValue":"Value"};}
  static string N(double n){
    if(!(Math.Abs(n)<=1e6))throw new InvalidOperationException();
    return n.ToString("0.########",CultureInfo.InvariantCulture);
  }
  static bool Air(Connector c){
    var k=c.ConnectorType;
    return k!=ConnectorType.Logical&&k!=ConnectorType.Reference&&k!=ConnectorType.NodeReference&&
      k!=ConnectorType.Super&&c.Domain==Domain.DomainHvac;
  }
  static string Read(Document doc,long id,ElementId phase,string name){
    var f=doc.GetElement(Id(id))as FamilyInstance;
    if(f==null||f.SuperComponent!=null||f.DesignOption!=null||f.ViewSpecific||!f.HasPhases()||
      Key(f.Category.Id)!=(long)BuiltInCategory.OST_DuctTerminal)return null;
    var state=f.GetPhaseStatus(phase);
    if(state!=ElementOnPhaseStatus.New&&state!=ElementOnPhaseStatus.Existing)return null;
    long level=Key(f.LevelId);
    foreach(var k in new[]{BuiltInParameter.INSTANCE_SCHEDULE_ONLY_LEVEL_PARAM,BuiltInParameter.SCHEDULE_LEVEL_PARAM,
      BuiltInParameter.FAMILY_LEVEL_PARAM,BuiltInParameter.INSTANCE_REFERENCE_LEVEL_PARAM}){
      var param=f.get_Parameter(k);
      if(param!=null&&param.StorageType==StorageType.ElementId&&Key(param.AsElementId())>0){
        if(Key(param.AsElementId())!=${q.level}L)return null;
        if(level<=0)level=${q.level}L;
      }
    }
    if(level!=${q.level}L)return null;
    Connector port=null;int n=0;
    foreach(Connector c in f.MEPModel.ConnectorManager.Connectors){
      if(++n>64)return null;
      if(!Air(c))continue;
      if(port!=null||Key(c.Owner.Id)!=id||c.ConnectorType!=ConnectorType.End)return null;
      port=c;
    }
    if(port==null||port.IsConnected||port.DuctSystemType!=DuctSystemType.${q.pressure_service}||
      port.AssignedFlowDirection!=FlowDirectionType.${duty==="supply"?"In":"Out"}||
      port.Direction!=port.AssignedFlowDirection&&port.Direction!=FlowDirectionType.Bidirectional||
      port.CoordinateSystem.BasisZ.Z<.999999)return null;
    int refs=0;
    foreach(Connector other in port.AllRefs)if(++refs>32||Air(other)&&Key(other.Owner.Id)!=id)return null;
    var p=port.Origin;
    if(p.Z<${lo}d||p.Z>=${hi}d)return null;
    var value=f.get_Parameter(BuiltInParameter.RBS_DUCT_FLOW_PARAM);
    if(value==null||!value.HasValue||value.StorageType!=StorageType.Double)return null;
    double cfm=Math.Round(UnitUtils.ConvertFromInternalUnits(value.AsDouble(),UnitTypeId.CubicFeetPerMinute),2);
    if(!(cfm>0&&cfm<=1e6))return null;
    string neck="";
    if(port.Shape==ConnectorProfileType.Rectangular){
      double w=12*port.Width,h=12*port.Height;
      if(!(w>=1&&h>=1&&w<=240&&h<=240))return null;
      // Square collars have an unambiguous comparison to a plan-sized run.
      if(Math.Abs(w-h)<.00001)neck=",\"neckIn\":["+N(w)+","+N(h)+"]";
    }
    return "{\"id\":"+name+",\"cfm\":"+N(cfm)+",\"xy\":["+N(p.X)+","+N(p.Y)+"]"+neck+"}";
  }
  public static string Execute(Document doc){
    var phase=Id(${q.phase}L);
    if(doc.IsFamilyDocument||!(doc.GetElement(phase)is Phase)||!(doc.GetElement(Id(${q.level}L))is Level))
      throw new InvalidOperationException("Check level and phase.");
    var rows=new List<string>();
    var held=new List<string>();
    foreach(long id in new long[]{${q.element_ids.map(i=>i+"L").join(",")}}){
      string name="\""+id.ToString(CultureInfo.InvariantCulture)+"\"";
      string row=null;
      try{row=Read(doc,id,phase,name);}catch(Exception){row=null;}
      if(row==null)held.Add(name);else rows.Add(row);
    }
    return "{\"schema\":\"operator.duct-pickups.v1\",\"duty\":\"${duty}\",\"level\":${q.level},\"phase\":${q.phase},"+
      "\"pickups\":["+String.Join(",",rows)+"],\"unmeasured\":["+String.Join(",",held)+"]}";
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
