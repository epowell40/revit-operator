/** Estimate independent plug demand from a complete workstation census.
 * Only a component of the same product belongs under a parent. A computer
 * placed on a desk is its own product, even when face hosted by that desk.
 */
export interface StationProduct {
  key:string;
  role:"computer"|"table"|"printer"|"component";
  label:string;
  componentOf?:string;
  /** Use only for a table with a project or manufacturer source. */
  motor?: "powered"|"manual";
  evidence?:string;
}

export function desktopMonitors(input:string) {
  // Treat only a singular desktop with an explicit, unambiguous screen
  // count as a kit. A size, model suffix or equipment number is no count.
  const text=input.toUpperCase().replace(/[_\s]+/g," ").trim();
  if(/\b(?:NO|WITHOUT|DUAL MODE|ALL IN ONE|INTEGRATED|FUTURE|EXISTING|LAPTOP|TABLET|EMBEDDED|NONE|MULTIPLE|OPTIONAL|EXCLUDES|MONITOR ONLY)\b/.test(text))return null;
  const words:Record<string,number>={ONE:1,TWO:2,THREE:3,FOUR:4,SINGLE:1,DUAL:2};
  const result=/^([A-Z ]*?)\b(?:DESKTOP COMPUTER|DESKTOP PC|PC)\b[, ]+(?:WITH )?([1-9]|ONE|TWO|THREE|FOUR|SINGLE|DUAL)\s*(MONITORS?|DISPLAYS?)(?:,? KEYBOARD,? (?:AND )?MOUSE(?: [0-9]+)?)?$/.exec(text);
  if(!result||/\b(?:PC|SERVER|COMPUTER|DESKTOP|MONITORS?|ONE|TWO|THREE|FOUR|FIVE|SINGLE|DUAL)\b/.test(result[1]!))return null;
  const n=words[result[2]!]??Number(result[2]);
  if(n===1&&result[3]!.endsWith("S"))return null;
  return n;
}

export function stationInventory({products}:{products:readonly StationProduct[]}) {
  const keys=new Map(products.map((p,i)=>[p.key,i]));
  if(keys.size!==products.length)throw Error("Duplicate product key");
  const parts=new Map<number,number[]>(), items=[];
  for(const [i,p] of products.entries()){
    if((p.motor!==undefined)!==(p.evidence!==undefined) || (p.motor!==undefined&&p.role!=="table"))
      throw Error("Use a table-specific source with each motor designation");
    if((p.role==="component")!==(p.componentOf!==undefined))throw Error("Identify each actual product separately from its components");
    if(p.role!=="component")continue;
    const seen=new Set<number>([i]);
    let q=p, owner=i;
    while(q.componentOf!==undefined) {
      const id=keys.get(q.componentOf);
      if(id===undefined||seen.has(id))throw Error("Incomplete or cyclic product tree");
      seen.add(id);
      owner=id;
      q=products[owner]!;
    }
    if(q.role==="component")throw Error("No owning product");
    const entries=parts.get(owner)??[];
    entries.push(i);
    parts.set(owner,entries);
  }
  for(const [i,p] of products.entries()) {
    if(p.role==="component")continue;
    const components=parts.get(i)??[];
    if(p.role==="table"){
      const conflict=(p.motor==="powered"&&/\b(?:manual|pneumatic|hand[ -]?crank(?:ed)?|non[ -]?electric)\b/i.test(p.label))
        || (p.motor==="manual"&&/\b(?:electric|motorized|motorised)\b/i.test(p.label));
      const drive=conflict?"conflict":p.motor??"unverified";
      items.push({index:i,components,role:p.role,drive,
        estimatedPlugs:drive==="powered"?1:drive==="manual"?0:null});
    } else if(p.role==="computer") {
      const monitors=desktopMonitors(p.label);
      items.push({index:i,components,role:p.role,monitors,estimatedPlugs:monitors===null?null:1+monitors});
    } else {
      items.push({index:i,components,role:p.role,estimatedPlugs:1});
    }
  }
  return {items,review:"Assumes separate plugs for the PC and each screen, one for a printer and one per powered table drive assembly. Confirm actual packages, movement, shared feeds and equipment already included."};
}
