import {z} from "zod";

const ft=z.number().min(-1e7).max(1e7);
const wallRow=z.tuple([z.string().trim().min(1).max(40),ft,ft,ft,ft,z.number().positive().max(360)]);
export const wallLines=z.array(wallRow).min(1).max(2048).describe("Full-story wall axes [id,x1,y1,x2,y2,thickness inches] in host plan feet. Continue through openings. Include headers, furring, low walls and tiled or curved spans. Project all to structure.");

type Point=readonly number[];
type Leg<K>={id:K;parent:K;a:Point;b:Point;size:readonly number[]};

// Oriented rectangle contact in plan. A wall's supports can reach the deck
// even where its modeled top is below the route. Never clear it on Z alone.
export function wallCheck<K extends string|number>(walls:z.output<typeof wallLines>|undefined,
  legs:Leg<K>[],elbows:[K,K,number][],
  reserves?:{startFt:ReadonlyMap<K,number>;endFt:ReadonlyMap<K,number>},includeCrossings=false){
  if(!walls)return undefined;
  const axes=walls.map(([id,x,y,X,Y,thickness])=>{
    const dx=X-x,dy=Y-y,l=Math.hypot(dx,dy);
    if(l<1e-6)throw Error("Give nonzero wall axes.");
    return {id,x:(x+X)/2,y:(y+Y)/2,u:dx/l,v:dy/l,a:l/2,b:thickness/24};
  });
  const setback=new Map(elbows.map(([i,,r])=>[i,r/12]));
  const issues:[K,string,string][]=[],square:[K,string][]=[];
  const slack=1e-7;
  for(const {id,parent,a,b,size} of legs){
    const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
    const vertical=length<slack;
    const u=vertical?1:dx/length,v=vertical?0:dy/length;
    // Orientation of vertical and sloped runs needs a field or solid check.
    const pitched=Math.abs((b[2]??0)-(a[2]??0))>slack;
    const width=(vertical?Math.max(...size):size[0])/24;
    const half=vertical?width:length/2;
    const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;
    for(const w of axes){
      const px=w.x-x,py=w.y-y;
      const along=u*px+v*py,across=u*py-v*px;
      const dot=Math.abs(u*w.u+v*w.v),cross=Math.abs(u*w.v-v*w.u);
      if(Math.abs(along)>half+dot*w.a+cross*w.b+slack||
         Math.abs(across)>width+cross*w.a+dot*w.b+slack||
         Math.abs(w.u*px+w.v*py)>w.a+dot*half+cross*width+slack||
         Math.abs(w.u*py-w.v*px)>w.b+cross*half+dot*width+slack)continue;
      if(vertical||pitched){issues.push([id,w.id,"rise"]);continue;}
      if(dot>1e-6){issues.push([id,w.id,cross<1e-6?"parallel":"skew"]);continue;}
      if(half+along<w.b+(reserves?.startFt.get(id)??setback.get(parent)??0)+slack||
         half-along<w.b+(reserves?.endFt.get(id)??setback.get(id)??0)+slack){
        issues.push([id,w.id,"station"]);continue;
      }
      if(Math.abs(across)+width>w.a+slack){issues.push([id,w.id,"edge"]);continue;}
      square.push([id,w.id]);
    }
  }
  return {walls:walls.length,square:square.length,issues:issues.length,
    alongOrSkew:issues.filter(([, ,why])=>why==="parallel"||why==="skew").length,
    ...(includeCrossings?{crossings:square.slice(0,64),additionalCrossings:Math.max(0,square.length-64)}:{}),
    exceptions:issues.slice(0,40),more:Math.max(0,issues.length-40),
    key:"Full-height screen [section,wall,reason]. Shift parallel or skew runs. Check rises, wall ends and stations or bends within walls. Square crossings still need opening, ratings, supports, insulation and fitting checks."};
}

// A room or floor can span several native reads. Only combine measured
// rectangles with no unsurveyed strips. A wall at a seam contributes once.
const wallPage=z.strictObject({
  schema:z.literal("operator.wall-axes.v1"),
  source:z.int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  level:z.int().positive(),phase:z.int().positive(),
  area:z.tuple([ft,ft,ft,ft]),band:z.tuple([ft,ft]),
  walls:z.array(wallRow).max(512),held:z.array(z.int().positive()).max(128)
});
function covers(area:number[],boxes:number[][]){
  const [x,y,X,Y]=area;
  const ticks=Array.from(new Set(boxes.flatMap(s=>[s[0],s[2]]))).sort((a,b)=>a-b);
  if(!(x<X&&y<Y&&X-x<=300&&Y-y<=300))return false;
  for(let i=1;i<ticks.length;i++){
    let top=y;
    const strip=boxes.filter(s=>s[0]<=ticks[i-1]&&s[2]>=ticks[i]).sort((a,b)=>a[1]-b[1]);
    for(const [,lo,,hi]of strip)if(lo<=top)top=Math.max(top,hi);
    if(top<Y)return false;
  }
  return true;
}
export function joinWallReads(raw:unknown[]){
  const fail="Use 1–7 same-revision duct_walls reads from the same source, level, phase and story. Cover one rectangle up to 300 ft per side without gaps. Verify repeated wall IDs.";
  if(!raw.length||raw.length>7)throw Error(fail);
  const pages=raw.map(input=>{
    const parsed=wallPage.safeParse(input);
    if(!parsed.success)throw Error(fail);
    return parsed.data;
  });
  const {source,level,phase,band}=pages[0];
  const merged=new Map<string,z.infer<typeof wallLines>[number]>(),excluded=new Set<number>();
  const boxes=pages.map(p=>p.area);
  const area=[Math.min(...boxes.map(s=>s[0])),Math.min(...boxes.map(s=>s[1])),
    Math.max(...boxes.map(s=>s[2])),Math.max(...boxes.map(s=>s[3]))];
  if(!covers(area,boxes)||band[1]-band[0]<4||band[1]-band[0]>100||level===phase)throw Error(fail);
  for(const p of pages){
    const [x,y,X,Y]=p.area;
    if(source!==p.source||level!==p.level||phase!==p.phase||!(x<X&&y<Y)||
        band.some((n,i)=>p.band[i]!==n))throw Error(fail);
    const seen=new Set<string>();
    for(const w of p.walls){
      const old=merged.get(w[0]);
      if(seen.has(w[0])||old&&old.some((v,i)=>v!==w[i]))throw Error(fail);
      seen.add(w[0]);merged.set(w[0],w);
    }
    for(const id of p.held)excluded.add(id);
  }
  if([...excluded].some(id=>merged.has(String(id))))throw Error(fail);
  if(!merged.size||merged.size>2048||excluded.size>256)
    throw Error("Check the selected story. Use 1–2048 measured walls with at most 256 held IDs per duct group.");
  return {source,level,phase,area,band,walls:[...merged.values()],held:[...excluded]};
}

// Full-story horizontal evidence is independent of route elevation. A
// vertical riser, a station in a partition or a wall end remains a review.
export function coversRoute(path:readonly Point[],padFt:number,extent?:number[]){
  return !extent||path.every(p=>p[0]-padFt>=extent[0]&&p[0]+padFt<=extent[2]&&
    p[1]-padFt>=extent[1]&&p[1]+padFt<=extent[3]);
}
export function wallRoute(walls:z.output<typeof wallLines>|undefined,path:readonly Point[],
  widthIn:number,elbowsIn:number[]=[],extent?:number[],endReserveIn=0){
  if(!walls)return undefined;
  if(!coversRoute(path,widthIn/24,extent))
    throw Error("Measure the full route band including outer widths and clearance before comparing wall crossings.");
  const legs=path.slice(1).map((b,i)=>({id:i+1,parent:i,a:path[i],b,size:[widthIn]}));
  const elbows=elbowsIn.map((r,i):[number,number,number]=>[i+1,i+2,r]);
  // A branch ending on a trunk axis still needs room for the tapped
  // face and the projection. A wall there is not a clear straight span.
  const reserve=endReserveIn>0?{startFt:new Map<number,number>(),
    endFt:new Map([[legs.length,endReserveIn/12]])}:undefined;
  const r=wallCheck(walls,legs,elbows,reserve)!;
  return {square:r.square,issues:r.issues,alongOrSkew:r.alongOrSkew,first:r.exceptions.slice(0,4)};
}
export const wallWindow={
  wallsFt:wallLines.optional(),wallAreaFt:z.tuple([ft,ft,ft,ft]).optional(),
  wallBandFt:z.tuple([ft,ft]).optional(),wallHeld:z.boolean().optional()
};
export function checkWallBand(q:Partial<z.infer<z.ZodObject<typeof wallWindow>>>,lo:number,hi:number){
  if(!q.wallsFt&&(q.wallAreaFt||q.wallBandFt||q.wallHeld!==undefined))
    throw Error("Supply the wall survey for the requested area.");
  if(q.wallBandFt&&(q.wallBandFt[0]>lo||q.wallBandFt[1]<hi))
    throw Error("Check the mapped wall story against all candidate elevations.");
}
