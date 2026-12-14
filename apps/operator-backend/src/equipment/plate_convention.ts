/** A transverse bar expresses intended counter use. A mounting note is
 * separate. Both may appear on the same plate. None of the outputs moves
 * a device, chooses a circuit or creates an annotation.
 *
 * Invoke only with a project legend defining this convention. The author
 * provides independent service and worktop evidence. Missing context is
 * distinct from a checked open wall. All heights are inches above floor.
 */
export type SymbolUse =
  | "counter" | "below" | "display" | "charging" | "headwall" | "equipment"
  | "wall" | "unspecified";
export type PlateEvidence = {
  aff: number;
  use: SymbolUse;
  /** Import only from the applicable symbol or an approved instruction. */
  explicitCross?: boolean;
  explicitHeight?: number;
  surface: {state:"open"|"unknown"} | {state:"counter";height:number};
  /** Inherited family or layout mark. Never default from Z in this routine. */
  provisionalCross?: boolean;
  /** A normal wall outlet need not repeat a standard height note. */
  standardLow?: number;
};
export type PlateConvention = {
  aboveCounter: boolean|null;
  heightNote: number|null;
  source: "explicit"|"service"|"surface"|"inherited"|"unresolved";
  issues: string[];
};
const uses = new Set<SymbolUse>(["counter","below","display","charging","headwall","equipment","wall","unspecified"]);
const height=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<10000;
export function plateConvention(p:PlateEvidence):PlateConvention {
  if(!p || !uses.has(p.use)||!height(p.aff)||
    [p.explicitHeight,p.standardLow].some(v=>v!==undefined&&!height(v))||
    [p.explicitCross,p.provisionalCross].some(v=>v!==undefined&&typeof v!=="boolean")||
    !p.surface||!["counter","open","unknown"].includes(p.surface.state)||
    (p.surface.state==="counter"&&!height(p.surface.height)))throw Error("Invalid plate evidence");
  const issues:string[]=[];
  const annotated=p.explicitHeight!==undefined;
  const aff=p.explicitHeight??p.aff;
  if(annotated&&Math.abs(aff-p.aff)>.125)issues.push("Check tagged height against modeled height");
  const top=p.surface.state==="counter"?p.surface.height:null;
  const atTop=top!==null&&aff>=top+2.4&&aff<=top+18;
  const fixed=p.use==="counter"?true:
    (p.use==="display"||p.use==="headwall"||p.use==="below")?false:null;
  let source:PlateConvention["source"];
  let cross:boolean|null;
  if(p.explicitCross!==undefined){
    source="explicit";cross=p.explicitCross;
    if(fixed!==null&&fixed!==cross)issues.push("Reconcile service with printed counter convention");
  }else if(fixed!==null){
    source="service";cross=fixed;
  }else if(atTop){
    source="surface";cross=true;
  }else if(p.surface.state==="open"&&(p.use==="wall"||p.use==="charging"||p.use==="equipment")){
    source="service";cross=false;
  }else if(p.provisionalCross!==undefined){
    source="inherited";cross=p.provisionalCross;
  }else{
    source="unresolved";cross=null;
  }
  if(cross===true&&(top!==null&&!atTop||p.surface.state==="open"))
    issues.push("Confirm work surface and clearance");
  if(cross===false&&atTop&&p.use!=="headwall"&&p.use!=="display")
    issues.push("Reconcile work surface with plain mark");
  if(p.use==="below"&&top!==null&&aff>=top)
    issues.push("Check lower service against counter height");
  // No arbitrary height threshold creates a cross or a note. Generated
  // nonstandard plain marks need a known project datum before annotation.
  const needNote=cross===false&&p.standardLow!==undefined&&Math.abs(aff-p.standardLow)>.5&&
    (p.use==="charging"||p.use==="wall"||p.use==="equipment"||p.use==="display");
  const heightNote=annotated||needNote?aff:null;
  return {aboveCounter:cross,heightNote,source,issues};
}
