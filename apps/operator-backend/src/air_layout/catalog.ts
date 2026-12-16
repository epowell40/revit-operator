import {z} from "zod";
import {catalog,selection,type Grade} from "./schema.js";

const key=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const count=z.int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const txt=z.string().trim().min(1);
const entry=z.strictObject({id:key,family:txt.max(160),type:txt.max(160),held:count,
  fields:z.array(z.tuple([txt.max(64),txt.max(200)])).max(40)});
export const catalogPage=z.strictObject({schema:z.literal("operator.air-catalog.v1"),source:z.literal(0),
  phase:key,level:key,total:count,offset:count,next:key.nullable(),types:z.array(entry).max(12)});
type Row=z.output<typeof entry>;
const normalized=(s:string)=>s.toUpperCase().replace(/[^A-Z0-9]/g,"");
const eq=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

// Never derive a flow from an unqualified number in the type name.
// Accept inches or architectural feet and inches for lengths.
function inch(s:string,inchLabel=false) {
  const m=s.trim().match(/^(?:(\d+(?:\.\d+)?)\s*'\s*-?\s*)?(\d+(?:\.\d+)?)\s*("|IN|INCHES)?$/i);
  if(!m||(!m[1]&&!m[3]&&!inchLabel))return;
  return Number(m[1]??0)*12+Number(m[2]);
}
function dimensions(s:string,inchLabel=false) {
  const parts=s.replace(/[Øø⌀]/g,"").split(/\s*[x×]\s*/i);
  const nums=parts.map(v=>inch(v,inchLabel));
  if(nums.some(v=>!v)||nums.length>2)return;
  return nums as number[];
}
const flow=(s:string,defaultCfm=false)=>{
  const m=s.match(/^(\d+(?:[.]\d{1,2})?)\s*(CFM|FT³\/MIN)?$/i);
  return m&&(defaultCfm||m[2])?Number(m[1]):undefined;
};

function extract(row:Row){
  const conflicts=new Set<string>();
  function field(...keys:string[]){
    const set=new Set(row.fields.filter(([name])=>keys.includes(normalized(name))).map(([,v])=>v));
    if(set.size>1)conflicts.add(keys[0]);
    return set.size===1?[...set][0]:"";
  }
  const mark=field("DESIG","DESIGNATION")||field("TYPEMARK");
  const svc=normalized(field("SERVICE"));
  const role=({SUPPLY:"supply",SUPPLYAIR:"supply",RETURN:"return",RETURNAIR:"return",
    EXHAUST:"exhaust",EXHAUSTAIR:"exhaust"}as Record<string,string>)[svc];
  const name=(row.family+" "+row.type+" "+row.fields.filter(([k])=>
    ["DESCRIPTION","MOUNT","MOUNTING","APPLICATION"].includes(normalized(k))).map(x=>x[1]).join(" ")).replace(/[_-]/g," ");
  const forms=[/\blouv(?:er|ered|re|red)\b/i,/\bfixed\s*blade\b/i,/\bperforated\b/i,/\b(?:double|single) deflection\b/i]
    .flatMap((x,i)=>x.test(name)?[["louvered","fixed_blade","perforated","adjustable"][i]]:[]);
  const style=forms.length===1?forms[0]:undefined;
  const mountData=[/\bside\s*wall\b/i,/\bduct mounted\b/i,/\bceiling\b/i]
    .flatMap((test,i)=>test.test(name)?[["sidewall","duct","ceiling"][i]]:[]);
  const mount=mountData.length===1?mountData[0]:undefined;
  if(mountData.length>1||/\b(?:floor|baseboard|underfloor)\b/i.test(name))conflicts.add("mounting");
  if(forms.length>1)conflicts.add("face_style");
  const model=field("MODEL");
  const product=model||row.type;
  // Keep even one measured axis. A partial measurement can disprove a
  // schedule size, although it cannot establish a complete face by itself.
  function panel(kind:string,label:string,width:string,length:string){
    const stated=dimensions(label);
    const axes=[inch(width),inch(length)].map((n,i)=>{
      if(n!==undefined&&stated&&n!==stated[i])conflicts.add(kind+"_parameters");
      return n??stated?.[i];
    });
    return {axes,size:axes.every(n=>n!==undefined)?axes:undefined};
  }
  const face=panel("face",field("NOMINALSIZE","FACESIZE"),field("FACEWIDTH"),field("FACELENGTH"));
  const faceIn=face.size;
  const stated=dimensions(field("INLETNECKSIZEINCHES"),true)??dimensions(field("NECKSIZE"));
  const w=inch(field("INLETWIDTH")),l=inch(field("INLETLENGTH"));
  const measured=dimensions(field("INLETDIAMETER"))??(w&&l?[w,l]:undefined);
  if(measured&&stated&&!eq(measured,stated))conflicts.add("inlet_parameters");
  const neckIn=measured??stated;
  const module=panel("module",field("MODULESIZE"),field("MODULARSIZEWIDTH","MODULEWIDTH","MODULARWIDTH"),
    field("MODULARSIZE","MODULELENGTH","MODULARLENGTH"));
  const moduleIn=module.size;
  function limit(label:string,...keys:string[]){
    const rated=flow(field(...keys)),numeric=flow(field(label),true);
    if(rated!==undefined&&numeric!==undefined&&rated!==numeric)conflicts.add("capacity");
    return rated??numeric;
  }
  const minCfm=limit("MINCFM","MINFLOW","MINAIRFLOW","MINIMUMFLOW");
  const maxCfm=limit("MAXCFM","MAXFLOW","MAXAIRFLOW","MAXIMUMFLOW");
  if(minCfm!==undefined&&maxCfm!==undefined&&minCfm>maxCfm)conflicts.add("capacity");
  const nc=field("MAXNCLEVEL","NCRATING","NOISECRITERIA").match(/^(?:NC\s*)?(\d{1,2})$/i);
  const ncLimit=nc?Number(nc[1]):undefined;
  const flags=["confirm_project_schedule"];
  if(!moduleIn)flags.push("assumed_module");
  // If an ordinary return/exhaust lacks mounting data, allow only an
  // explicitly provisional ceiling reservation. Never treat it as a face.
  const allowance=!mount&&style==="fixed_blade"&&(role==="return"||role==="exhaust");
  if(allowance)flags.push("unconfirmed_ceiling_mount");
  const paired=row.type.match(/\b(\d+(?:[.]\d+)?)\s*"?\s*[x×]\s*(\d+(?:[.]\d+)?)\s*"?/i);
  if(paired&&faceIn&&neckIn){
    const size=[Number(paired[1]),Number(paired[2])];
    if(![faceIn,neckIn,moduleIn].some(d=>eq(d,size)))conflicts.add("type_name_size");
  }
  if(/\b(?:FR|fire\s*rated|fire\s*resistive|fire\s*resistant)\b/i.test(name))flags.push("verify_rated_assembly");
  if(/\b(?:laminar|slot|linear|special|HEPA|isolation|swirl|critical)\b/i.test(name))conflicts.add("special_pattern");
  const proposed=selection.safeParse({
    typeId:String(row.id),mark,role,product,mount:allowance?"ceiling":mount,style,neckIn,faceIn,minCfm,maxCfm,ncLimit,
    moduleIn:moduleIn??(mount==="ceiling"||allowance?[24,24]:faceIn),
    ref:"Host type "+row.id+" values. Verify the scheduled assembly and model.",flags
  });
  const ok=proposed.success&&!row.held&&!conflicts.size;
  return {row,mark,role,style,mount,model,face,neckIn,module,minCfm,maxCfm,ncLimit,conflicts:[...conflicts],
    grade:ok?proposed.data:undefined};
}

type Scope={source:number,level:number,phase:number,floorFt:number};
export function readTypes(raw:unknown[],given:Grade[]|undefined,room:Scope,
    host?:{level:number,phase:number}){
  const failed=()=>Error("Use ordered, complete air_catalog pages in host 0. For linked rooms provide shared.host with the verified host level and phase.");
  const pages=raw.map(v=>{
    const p=catalogPage.safeParse(v);
    if(!p.success)throw failed();
    return p.data;
  });
  if(!pages.length){
    if(host||given?.some(g=>g.typeId!==null))throw failed();
    return {choices:given,info:{loaded:null,scheduleOnly:given?.length??0}};
  }
  const scope=room.source===0?room:host;
  if(!scope||room.source===0&&host&&(host.phase!==room.phase||host.level!==room.level))throw failed();
  const rows:Row[]=[];
  for(const p of pages){
    if(p.phase!==scope.phase||p.level!==scope.level||p.total!==pages[0].total||p.offset!==rows.length||
       (!p.types.length&&(pages.length>1||p.total)))throw failed();
    for(const r of p.types){
      if(r.id<=(rows.at(-1)?.id??0))throw failed();
      rows.push(r);
    }
    if(rows.length>p.total||p.next!==(rows.length===p.total?null:rows.length))throw failed();
  }
  if(rows.length!==pages[0].total)throw failed();
  const parsed=rows.map(extract);
  const flags=new Set<string>();
  const add=(g:Grade,key:string)=>{
    flags.add(String(g.typeId));
    const items=[...new Set([...(g.flags??[]),key])];
    if(items.length>6)throw Error("Condense the type review notes.");
    return {...g,flags:items};
  };
  // An explicitly supplied set is the full approved shortlist. Never insert
  // an unrequested loaded alternative with a similar designation.
  const wanted=given??parsed.flatMap(p=>p.grade?[p.grade]:[]);
  const combine=(a:number|undefined,b:number|undefined,fn:typeof Math.min)=>
    a===undefined?b:b===undefined?a:fn(a,b);
  const choices=wanted.map(g=>{
    if(!g.typeId)return g;
    const p=parsed.find(v=>String(v.row.id)===g.typeId);
    if(!p||p.row.held||p.conflicts.length||p.mark&&normalized(p.mark)!==normalized(g.mark)||
       p.role&&p.role!==g.role||p.style&&p.style!==g.style||p.mount&&p.mount!==g.mount||
       p.face.axes.some((n,i)=>n!==undefined&&n!==g.faceIn[i])||p.neckIn&&!eq(p.neckIn,g.neckIn))
      throw Error("Unresolved host type or conflicting schedule for "+g.typeId+". Check measured values or leave typeId null.");
    let t=g;
    if(!p.mark||!p.role||!p.style||!p.mount||!p.face.size||!p.neckIn||g.performance&&!p.model)
      t=add(t,"check_host_fields");
    // A type ID and mark do not transfer another product's acoustic or
    // pressure table. A generic Revit type name is not a model number.
    if(p.model&&p.model.toUpperCase()!==g.product.toUpperCase()){
      t=add({...t,product:p.model,performance:undefined,
        minCfm:p.minCfm===undefined?undefined:t.minCfm,
        maxCfm:p.maxCfm===undefined?undefined:t.maxCfm},"verify_product_model");
    }
    if(p.module.axes.some((n,i)=>n!==undefined&&n!==g.moduleIn[i])){
      const [w,h]=p.module.axes;
      t=add({...t,moduleIn:[Math.max(w??0,g.moduleIn[0]),Math.max(h??0,g.moduleIn[1])]},"verify_module_change");
    }
    const minCfm=combine(t.minCfm,p.minCfm,Math.max),maxCfm=combine(t.maxCfm,p.maxCfm,Math.min);
    if(minCfm!==undefined&&maxCfm!==undefined&&minCfm>maxCfm)
      throw Error("No overlapping flow range for host type "+g.typeId+". Resolve the schedule or leave typeId null.");
    if((["minCfm","maxCfm","ncLimit"] as const).some(k=>p[k]!==undefined&&g[k]!==undefined&&p[k]!==g[k]))
      t=add(t,"verify_performance_limits");
    if(parsed.filter(v=>v.mark&&normalized(v.mark)===normalized(t.mark)).length>1)t=add(t,"multiple_types");
    return {...t,minCfm,maxCfm,ncLimit:combine(t.ncLimit,p.ncLimit,Math.min)};
  });
  const info={hostLevel:scope.level,hostPhase:scope.phase,loaded:rows.length,choices:choices.length,
    selection:given?"supplied shortlist":"loaded candidates only",
    needsFieldReview:parsed.filter(p=>!p.grade).map(p=>p.row.id),
    conflicts:parsed.filter(r=>r.conflicts.length).map(r=>[r.row.id,r.conflicts]),
    provisionalMounts:choices.filter(t=>t.flags?.includes("unconfirmed_ceiling_mount")).map(t=>t.typeId),flagged:[...flags]};
  if(choices.length>64)throw Error("Use shared.catalog for the applicable project shortlist of at most 64 types.");
  return {choices:catalog.parse(choices),info};
}
