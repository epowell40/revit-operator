import {z} from "zod";
type P=readonly [number,number];
const ft=z.number().min(-1e6).max(1e6);
export const routeLimits=z.strictObject({
  outline:z.array(z.tuple([ft,ft])).min(3).max(512).optional()
    .describe("Simple closed building perimeter in plan feet. Omit on open roofs. Include interior voids in exclusions."),
  exclusions:z.array(z.tuple([ft,ft,ft,ft])).max(512)
    .describe("Hard no-go rectangles in plan feet. Include columns, shafts, protected rooms and exterior walls. Include insulation and any extra clearance."),
  serviceExclusions:z.array(z.tuple([ft,ft,ft,ft])).max(256).optional().describe("No terminal bodies here, including resuscitation, trauma, operating and sterile areas. Unlike route exclusions, crossing ducts are allowed."),
  bodyWidthIn:z.number().positive().max(240).optional()
}).describe("Survey in model coordinates. Hard ceilings are access preferences, not exclusions.");
export type Limits=z.output<typeof routeLimits>;

export function protectedRoom(name:string){
  return /\b(?:ELEV(?:ATOR)?S?|HOISTWAYS?|STAIR(?:S|WELLS?)?|SHAFTS?|ELEC(?:TRICAL)?|IT|TR|TDR|TSER|MDF|IDF|TELEPHONE|TELECOM(?:MUNICATIONS)?|(?:FIRE ALARM|FA) (?:PANEL|ROOM|CLOSET|RM))\b/.test(name.toUpperCase().replace(/[^A-Z0-9]+/g," "));
}

// Conservative swept rectangle also covers offsets in flexible tails.
export function crossesLimit(l:Limits|undefined,a:P,b:P,r:number){
  if(!l)return false;
  const x=Math.min(a[0],b[0])-r,y=Math.min(a[1],b[1])-r,
    u=Math.max(a[0],b[0])+r,v=Math.max(a[1],b[1])+r;
  for(const [i,j,k,m] of l.exclusions)
    if(Math.min(i,k)<=u&&Math.max(i,k)>=x&&Math.min(j,m)<=v&&Math.max(j,m)>=y)return true;
  const loop=l.outline;
  if(!loop)return false;
  let inside=false,prev=loop[loop.length-1]!;
  for(const p of loop){
    const [i,j]=prev,[k,m]=p;
    if((j>y)!==(m>y)&&i+(y-j)*(k-i)/(m-j)>x)inside=!inside;
    // Clip each boundary edge against the sweep, including concave notches.
    let lo=0,hi=1;
    for(const [start,d,min,max] of [[i,k-i,x,u],[j,m-j,y,v]] as const){
      if(!d){if(start<min||start>max)hi=-1;continue;}
      const s=(min-start)/d,t=(max-start)/d;
      lo=Math.max(lo,Math.min(s,t));hi=Math.min(hi,Math.max(s,t));
    }
    if(lo<=hi)return true;
    prev=p;
  }
  return !inside;
}
