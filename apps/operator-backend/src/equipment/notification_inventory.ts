// Reconcile instance data with a project-specific, legend-verified type map.
// Visibility parameters are often shared by several different family types.
export type Appliance = "speaker" | "strobe" | "speaker-strobe" | "horn-strobe" | "chime-strobe";
type Unit = { id:string; type:string; parameters:ReadonlyArray<{name:string; value:string}> };
export function notificationInventory(units:Unit[], legend:ReadonlyMap<string,Appliance>) {
  const seen = new Set<string>();
  return units.map(({id,type,parameters})=>{
    if(!id.trim() || seen.has(id)) throw Error("missing or duplicate scoped appliance identity");
    seen.add(id);
    const kind=legend.get(type)??null;
    const audible=kind===null?null:kind!=="strobe";
    const visual=kind===null?null:kind!=="speaker";
    const values=(name:RegExp)=>parameters.filter(p=>name.test(p.name.trim())).map(p=>p.value.trim()).filter(Boolean);
    const raw=values(/^candela(?:[ _-]+value)?$/i);
    const parsed=raw.map(s=>/^\d+(?:\.\d+)?(?:\s*cd)?$/i.test(s)?parseFloat(s):NaN);
    const first=parsed[0];
    const cd=visual && first>0 && Number.isFinite(first) && parsed.every(n=>n===first)?first:null;
    const flag=(name:RegExp)=>{
      const a=values(name);
      if(!a.length)return null;
      return a.every(s=>/^(1|yes|true)$/i.test(s))?true:a.every(s=>/^(0|no|false)$/i.test(s))?false:null;
    };
    const wall=flag(/^wall mounted$/i), overhead=flag(/^ceiling mounted$/i);
    const mount=wall===true&&overhead===false?"wall":wall===false&&overhead===true?"ceiling":null;
    return {id,type,kind,audible,visual,cd,raw,mount};
  });
}
