import {z} from "zod";
import { ductBandPlan, ductBandAxes } from "../air_layout/duct_band.js";
import { hostDuctBounds } from "./duct_bounds.js";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const choice=z.strictObject({
  step:z.literal("duct_band"),target_revit_year:z.enum(["2023","2024","2025","2026","2027"]),
  source:z.literal(0),phase:id,level:id,route_bands:z.array(ductBandPlan).min(1).max(4)
});
export const ductBandHint="duct_band: source 0, phase, level, route_bands [{axis X/Y, extentFt, lateralFt, elevationFt, widthIn, heightIn, clearanceIn, optional preferredFt, stepIn, limit}]. Give 1-4 nearby runs in order, host centerline ranges as pairs and outer size including insulation. Up to 96 ft long, 24 ft across, 12 ft vertical each. Pass readOperationId to study duct_band. Check links and actual geometry separately.";

// One quick filter for every candidate. Keep all alternative searches
// outside the model. Level is context, never a filter on obstacles.
export function ductBandSurvey(value:unknown){
  const v=choice.safeParse(value);
  if(!v.success)throw Error(ductBandHint);
  const q=v.data,old=q.target_revit_year==="2023";
  if(q.level===q.phase||old&&Math.max(q.phase,q.level)>2147483647)throw Error(ductBandHint);
  const split:string[]=[],single:string[]=[];
  const calls=q.route_bands.map((r,index)=>{
    ductBandAxes(r);
    const [a,b]=r.extentFt, [u,vv]=r.lateralFt,[z,h]=r.elevationFt;
    if(Math.abs(a-b)<.01-1e-8||Math.abs(a-b)>96+1e-8||vv-u>24+1e-8||h-z>12+1e-8)throw Error(ductBandHint);
    // Bound the entire search, including extrapolated touches at all six sides.
    const g=r.clearanceIn/12+.0001,w=r.widthIn/24+g,d=r.heightIn/24+g;
    const xyz=(along:number,across:number,vertical:number)=>{
      const p=r.axis==="X"?[along,across,vertical]:[across,along,vertical];
      if(p.some(n=>Math.abs(n)>1e7))throw Error(ductBandHint);
      return "new XYZ("+p.map(n=>n+"d").join(",")+")";
    };
    const low=xyz(Math.min(a,b)-g,u-w,z-d),high=xyz(Math.max(a,b)+g,vv+w,h+d);
    // Only validated numbers and fixed enums go into source. A packet is
    // complete only for the current host filter, single phase and main model.
    const packet={source:"host_bounds",levelId:q.level,phaseId:q.phase,...r,complete:true,held:[]};
    // A dense band may need two measurements. Keep the other complete
    // bands in their original slots, including any following the dense one.
    const retry=(why:string)=>JSON.stringify({...packet,complete:false,boxes:[],retry:why});
    split.push(retry("split"));
    single.push(retry("alone"));
    const prefix=JSON.stringify(packet).slice(0,-1)+',"boxes":';
    return [`var low${index}=${low};`,`var high${index}=${high};`,
      "try {",
      `  items.Add(${JSON.stringify(prefix)}+ReadBounds(doc,phase,low${index},high${index},0L,new HashSet<long>())+"}");`,
      ` }catch(Hold h){if(h.note!=Narrow)throw;items.Add(split[${index}]);}`].join("\n      ");
  });
  const source=String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Plumbing;

public static class OperatorDesignSurvey {
  const long LevelId=${q.level}L;
  const string Narrow="Duct band too large. Use fewer runs, split the extent or narrow the lateral or elevation range. Increasing stepIn cannot shrink the measured area.";
  const string Review=" No usable packet. Keep the section open and continue other runs.";
${hostDuctBounds(old)}
  public static string Execute(Document doc){
    try{
      var phase=Id(${q.phase}L);
      if(doc.IsFamilyDocument||!(doc.GetElement(phase)is Phase)||!(doc.GetElement(Id(${q.level}L))is Level))
        throw new Hold("Check host phase and level.");
      var split=new string[]{${split.map(s=>JSON.stringify(s)).join(",")}};
      var alone=new string[]{${single.map(s=>JSON.stringify(s)).join(",")}};
      var items=new List<string>();
      ${calls.join("\n      ")}
      var result="{\"schema\":\"operator.design-input.v1\",\"method\":\"duct_band\",\"items\":["+String.Join(",",items)+"]}";
      // Keep as many full measurements as will fit. Replacing the largest
      // records first avoids dropping all four due to one busy crossing.
      while(result.Length>32768){
        int best=-1,bytes=0;
        for(int j=0;j<items.Count;j++){
          int delta=items[j].Length-alone[j].Length;
          if(delta>bytes){bytes=delta;best=j;}
        }
        if(best<0)throw new Hold(Narrow);
        items[best]=items[best].Length+128>32768?split[best]:alone[best];
        result="{\"schema\":\"operator.design-input.v1\",\"method\":\"duct_band\",\"items\":["+String.Join(",",items)+"]}";
      }
      return result;
    }catch(Hold ex){return ex.note+Review;}
     catch(Exception){return "Check the local host bounds and phase."+Review;}
  }
}`;
  return {mode:"read" as const,target_revit_year:q.target_revit_year,
    native_program:{entry_type:"OperatorDesignSurvey",deadline_ms:10000},source};
}
