/**
 * One enclosed office, one inward leaf, suspended grid. Concept reservations only.
 * All dimensions are inches in the caller's local, axis-aligned room frame.
 * No I/O, external services, room identities, learned counts or completed designs.
 */
export type Point = [number, number];
export type Box = [number, number, number, number];
export type Side = 'left' | 'right' | 'bottom' | 'top';
export type CeilingKind = 'light' | 'supply' | 'return' | 'sensor';
export type CeilingMark = [CeilingKind, ...Box];
export type WallMark = ['switch' | 'data' | 'power', string, number, number, number];

export type SiteNeed = {
  service:'power'|'data'|'both'|'unknown';
  basis:'specified'|'proposed';
  height:number|null;
  wall?:Side;
};
export type AirGap = {inches:number; measure:'centers'|'edges'};
export interface Office {
  room: Box;
  door: {wall: Side; hinge: Point; closedTip: Point; openTip: Point; height: number; reserveFloor: Box};
  ceiling: {height: number; gridOrigin: Point; module: Point; reservedAccessTile?: Box | null};
  sites: Record<string, Box>;
  // Omission preserves the explicit paired-station exercise. Once a schedule
  // is supplied every site needs its own entry, including unknown services.
  requirements?: Record<string, SiteNeed>;
  airGap?: AirGap;
  // Physical local X/Y span in inches. Rotation requires an explicit opt-in.
  luminaire?: {footprint:Point;count?:number;rotate?:boolean};
  // Optional measured keep-outs. Wall boxes use [alongMin, zMin, alongMax, zMax].
  exclusions?: {overhead?: Box[]; walls?: {side: Side; box: Box}[]};
}
export interface Assumptions {
  taskHeight: number;
  plateSize: number;
  pairClearance: number;
  outletHeight: number;
  switchHeight: number;
  latchOffset: number;
}
export const defaults: Readonly<Assumptions> = Object.freeze({
  taskHeight: 30, plateSize: 4, pairClearance: 4, outletHeight: 18, switchHeight: 44, latchOffset: 6
});
export interface Answer {
  ceiling: CeilingMark[];
  wall: WallMark[];
  rationale: string;
  plumbing: string;
  review: string;
}
export interface Result {
  state: 'SKETCH' | 'HOLD';
  gaps: string[];
  assumptions: Assumptions;
  availableCells: number;
  answer: Answer | null;
}
const sides: Side[] = ['left','right','bottom','top'];
const eps = 1e-7;
const eq = (a:number,b:number) => Math.abs(a-b) < eps;
const vector = (p:unknown,n:number) => Array.isArray(p) && p.length===n && p.every(Number.isFinite);
const box = (r:Box) => vector(r,4) && r[2]>r[0] && r[3]>r[1];
const contains = (a:Box,b:Box) => b[0]>=a[0]-eps && b[1]>=a[1]-eps && b[2]<=a[2]+eps && b[3]<=a[3]+eps;
const intersect = (a:Box,b:Box) => Math.min(a[2],b[2])-Math.max(a[0],b[0])>eps &&
  Math.min(a[3],b[3])-Math.max(a[1],b[1])>eps;
const center = (a:Box):Point => [(a[0]+a[2])/2,(a[1]+a[3])/2];
const dist2 = (a:Point,b:Point) => (a[0]-b[0])**2+(a[1]-b[1])**2;
const axis = (s:Side):0|1 => s==='bottom'||s==='top' ? 0 : 1;
const edge = (s:Side,r:Box) => r[{left:0,right:2,bottom:1,top:3}[s]];
const fixed = (n:number) => Math.round(n*1e7)/1e7;
const numberPositive = (x:number) => Number.isFinite(x) && x>0;

export function serviceNeed(o:Office,id:string,a:Assumptions):SiteNeed {
  if(o.requirements&&Object.hasOwn(o.requirements,id))return o.requirements[id];
  return {service:'both',basis:'proposed',height:a.outletHeight};
}

export function airDistance(a:Box,b:Box,rule:AirGap) {
  if(rule.measure==='centers')return Math.sqrt(dist2(center(a),center(b)));
  const d=(k:number)=>Math.max(0,a[k]-b[k+2],b[k]-a[k+2]);
  return Math.hypot(d(0),d(1));
}

function validate(o:Office,a:Assumptions):string | undefined {
  if(!o || !box(o.room)) return 'A positive rectangular room is required.';
  const {room:r,door:d,ceiling:c,sites}=o;
  if(!c || !numberPositive(c.height) || !vector(c.module,2) || !c.module.every(numberPositive)
    || !vector(c.gridOrigin,2)) return 'Confirm ceiling height, module and grid origin.';
  if(!Object.values(a).every(numberPositive) || c.height<=a.taskHeight)
    return 'Check task height and mounting assumptions.';
  if(!d || !sides.includes(d.wall) || ![d.hinge,d.openTip,d.closedTip].every(v=>vector(v,2))
    || !box(d.reserveFloor) || !contains(r,d.reserveFloor) || !numberPositive(d.height) || d.height>=c.height)
    return 'Confirm the single inward door and its floor reserve.';
  const k=axis(d.wall), j=1-k, boundary=edge(d.wall,r);
  const length=Math.abs(d.hinge[k]-d.closedTip[k]);
  const endpoints=[d.hinge,d.closedTip,d.openTip];
  if(!length || !eq(d.hinge[j],boundary) || !eq(d.closedTip[j],boundary) ||
    !eq(d.hinge[k],d.openTip[k]) || !eq(length,Math.abs(d.openTip[j]-boundary)) ||
    !endpoints.every(([x,y])=>contains(d.reserveFloor,[x,y,x,y])) ||
    !contains(d.reserveFloor,[d.closedTip[0]+d.openTip[0]-d.hinge[0],
      d.closedTip[1]+d.openTip[1]-d.hinge[1],d.closedTip[0]+d.openTip[0]-d.hinge[0],
      d.closedTip[1]+d.openTip[1]-d.hinge[1]]))
    return 'Door endpoints or swing reserve are inconsistent.';
  if(!sites || typeof sites!=='object' || Array.isArray(sites) || !Object.keys(sites).length)
    return 'Confirm the equipment and service locations.';
  if(o.luminaire!==undefined){
    const spec=o.luminaire;
    if(!spec||!vector(spec.footprint,2)||!spec.footprint.every(numberPositive)||
       spec.count!==undefined&&(!Number.isSafeInteger(spec.count)||spec.count<1||spec.count>57)||
       spec.rotate!==undefined&&typeof spec.rotate!=='boolean')
      return 'Confirm a positive luminaire footprint, whole count from 1 to 57 and rotation permission.';
  }
  if(o.airGap&&(!numberPositive(o.airGap.inches)||!['centers','edges'].includes(o.airGap.measure)))
    return 'Confirm the air spacing and its measurement basis.';
  if(o.requirements&&Object.keys(o.requirements).some(k=>!Object.hasOwn(sites,k)))return 'Unexpected service site.';
  for(const [name,b] of Object.entries(sites)) {
    if(o.requirements){
      if(!Object.hasOwn(o.requirements,name))return 'Missing service schedule entry for '+name+'.';
      const need=o.requirements[name];
      if(!need || !['specified','proposed'].includes(need.basis) || !['power','data','both','unknown'].includes(need.service)
        || need.height!==null&&!numberPositive(need.height) || need.wall&&!sides.includes(need.wall))
        return 'Confirm service evidence, wall and height for '+name+'.';
    }
    if(!name.trim() || !box(b) || !contains(r,b)) return 'Check the bounds or identifier of service site '+name+'.';
    if(intersect(b,d.reserveFloor)) return 'Service site '+name+' overlaps the door reserve.';
  }
  const over=o.exclusions?.overhead??[], walls=o.exclusions?.walls??[];
  if(!Array.isArray(over) || !Array.isArray(walls) ||
    [...over,...(c.reservedAccessTile!=null?[c.reservedAccessTile]:[])].some(b=>!box(b)||!contains(r,b)))
    return 'Review access and overhead exclusion geometry.';
  if(walls.some(e=>!e||!sides.includes(e.side)||!box(e.box))) return 'Check wall exclusion geometry.';
}

// Minimum-cost distinct tile assignment. Rows are conceptual functions and columns are full tiles.
function match(cost:number[][]):number[] {
  const n=cost.length, m=cost[0].length;
  const u=Array(n+1).fill(0),v=Array(m+1).fill(0),p=Array(m+1).fill(0),prior=Array(m+1).fill(0);
  for(let i=1;i<=n;i++) {
    p[0]=i;
    const min=Array(m+1).fill(Infinity),seen=Array(m+1).fill(false);
    let k=0;
    do {
      seen[k]=true;
      const row=p[k];
      let delta=Infinity,next=0;
      for(let j=1;j<=m;j++) if(!seen[j]){
        const c=cost[row-1][j-1]-u[row]-v[j];
        if(c<min[j]) { min[j]=c; prior[j]=k; }
        if(min[j]<delta) { delta=min[j]; next=j; }
      }
      if(!Number.isFinite(delta)) throw Error('No finite assignment.');
      for(let j=0;j<=m;j++) {
        if(seen[j]) {u[p[j]]+=delta;v[j]-=delta;} else min[j]-=delta;
      }
      k=next;
    } while(p[k]!==0);
    do { const prev=prior[k]; p[k]=p[prev]; k=prev; } while(k!==0);
  }
  const assigned:number[]=[];
  for(let j=1;j<=m;j++) if(p[j]) assigned[p[j]-1]=j-1;
  return assigned;
}

// For an explicit count distribute stripes along the short axis, including
// non-factor counts. Otherwise retain the existing geometric sample regions.
export function lightZones(r:Box,nx:number,ny:number,count?:number):Box[] {
  const w=r[2]-r[0],h=r[3]-r[1],n=count??nx*ny;
  if(!Number.isSafeInteger(n)||n<1||n>60)return [];
  const landscape=w>=h;
  const rows=count===undefined?(landscape?ny:nx):Math.max(1,Math.round(Math.sqrt(n*Math.min(w,h)/Math.max(w,h))));
  if(!Number.isSafeInteger(rows)||rows<1||rows>n)return [];
  const zones:Box[]=[];
  for(let j=0;j<rows;j++){
    const cols=Math.round((j+1)*n/rows)-Math.round(j*n/rows);
    const at=(x:number,y:number):Point=>landscape?[r[0]+x*w,r[1]+y*h]:[r[0]+y*w,r[1]+x*h];
    for(let i=0;i<cols;i++)zones.push([...at(i/cols,j/rows),...at((i+1)/cols,(j+1)/rows)]);
  }
  return zones;
}

export function lightZoneIndex(zones:Box[],fixture:Box){
  const [x,y]=center(fixture);
  return zones.findIndex(([l,b,r,t])=>x>=l-eps&&x<r-eps&&y>=b-eps&&y<t-eps);
}

function blockLayout(o:Office,tiles:Box[],nx:number,ny:number,regions:number,gaps:string[]):CeilingMark[]{
  const {room:r,ceiling:c,luminaire:spec}=o;
  if(!spec)return [];
  const [dx,dy]=c.module,[ox,oy]=c.gridOrigin,[w,h]=spec.footprint;
  const fail=(reason:string)=>{gaps.push(reason);return [];};
  const spans:Point[]=[];
  function add(width:number,height:number){
    const u=Math.round(width/dx),v=Math.round(height/dy);
    if(Number.isSafeInteger(u)&&Number.isSafeInteger(v)&&u>0&&v>0&&eq(u*dx,width)&&eq(v*dy,height))spans.push([u,v]);
  }
  add(w,h);
  if(spec.rotate&&!eq(w,h))add(h,w);
  if(!spans.length)return fail('The luminaire must span whole grid modules in a permitted orientation.');
  const zones=lightZones(r,nx,ny,spec.count);
  if(!zones.length||spans.every(([u,v])=>zones.length*u*v+regions*2+1>tiles.length))
    return fail('Not enough usable full tiles for the requested luminaires, air devices and sensor.');
  type Slot={kind:CeilingKind;region:number;choices:{b:Box;cost:number}[]};
  const slots:Slot[]=zones.map((_,region)=>({kind:'light',region,choices:[]}));
  // Every constituent cell must be in the already screened tile set. Endpoints
  // alone would accept a long fixture bridging a shaft or an access opening.
  const ix=(b:Box)=>Math.round((b[0]-ox)/dx),iy=(b:Box)=>Math.round((b[1]-oy)/dy);
  const grid=new Map(tiles.map(t=>[ix(t)+','+iy(t),t]));
  for(const [u,v] of spans){
    if(u*v>tiles.length)continue;
    start: for(const tile of tiles){
      const x=ix(tile),y=iy(tile);
      let last=tile;
      for(let j=0;j<v;j++)for(let i=0;i<u;i++){
        const q=grid.get((x+i)+','+(y+j));
        if(!q)continue start;
        last=q;
      }
      const b:Box=[tile[0],tile[1],last[2],last[3]];
      const k=lightZoneIndex(zones,b);
      if(k>=0)slots[k].choices.push({b,cost:dist2(center(b),center(zones[k]))});
    }
  }
  if(slots.some(s=>!s.choices.length))
    return fail('A lighting region lacks a complete unobstructed footprint. Review orientation, spacing or count.');
  const mid=center(r),long=r[2]-r[0]>=r[3]-r[1]?0:1,across=1-long;
  const length=r[long+2]-r[long],width=r[across+2]-r[across],sites=Object.values(o.sites);
  for(let i=0;i<regions;i++)for(const kind of ['supply','return'] as const)slots.push({kind,region:i,choices:[]});
  for(const b of tiles){
    const p=center(b),offset=p[across]-mid[across];
    if(Math.abs(offset)<=eps)continue;
    const f=(p[long]-r[long])/length*regions,region=Math.floor(f);
    if(region<0||region>=regions)continue;
    const cost=((f-region-.5)*length/regions)**2+(Math.abs(offset)-width/4)**2;
    const k=zones.length+2*region;
    if(!sites.some(site=>intersect(b,site)))slots[k].choices.push({b,cost});
    slots[k+1].choices.push({b,cost});
  }
  const entry=center(o.door.reserveFloor),sensor:Point=[(mid[0]+entry[0])/2,(mid[1]+entry[1])/2];
  slots.push({kind:'sensor',region:-1,choices:tiles.map(b=>({b,cost:dist2(center(b),sensor)}))});
  if(slots.some(s=>!s.choices.length))return fail('Review the open air regions, desk exclusions and supply positions.');
  // Sort by remaining options. A failed trial rolls back only the local choice.
  // Bound the trials globally, and never emit a partial or downsized layout.
  for(const s of slots)s.choices.sort((a,b)=>a.cost-b.cost);
  const order=slots.map((_,i)=>i).sort((a,b)=>slots[a].choices.length-slots[b].choices.length);
  const picked:Box[]=[];
  const lower:number[]=Array(slots.length+1).fill(0);
  for(let i=order.length-1;i>=0;i--)lower[i]=slots[order[i]].choices[0].cost+lower[i+1];
  let checks=0,best=Infinity,winner:CeilingMark[]=[];
  function search(index:number,sum:number){
    if(index===order.length){
      winner=slots.map((s,i)=>[s.kind,...picked[i]]);
      best=sum;return;
    }
    const indexInPlan=order[index],slot=slots[indexInPlan];
    next: for(const {b,cost} of slot.choices){
      if(++checks>30000||sum+cost+lower[index+1]>=best)return;
      for(let i=0;i<index;i++){
        const k=order[i],other=slots[k],q=picked[k];
        if(intersect(b,q))continue next;
        if((slot.kind==='supply'&&other.kind==='return')||(slot.kind==='return'&&other.kind==='supply')){
          if(slot.region===other.region&&(center(b)[across]-mid[across])*(center(q)[across]-mid[across])>=0)continue next;
          if(o.airGap&&airDistance(b,q,o.airGap)<o.airGap.inches-eps)continue next;
        }
      }
      picked[indexInPlan]=b;
      search(index+1,sum+cost);
    }
  }
  search(0,0);
  return winner.length?winner:fail(checks>30000 ?
    'Layout search budget reached. Revisit lighting zones, air spacing or exclusions. Feasibility is unresolved.':
    'No joint layout found for these lighting zones, opposed air spacing and sensor. Review the assumptions.');
}

function ceilingLayout(o:Office,a:Assumptions,gaps:string[]):{cells:number; marks:CeilingMark[]} {
  const {room:r,ceiling:c}=o, [dx,dy]=c.module, [ox,oy]=c.gridOrigin;
  const w=r[2]-r[0],h=r[3]-r[1], rise=c.height-a.taskHeight;
  const x0=Math.ceil((r[0]-ox)/dx-eps),x1=Math.floor((r[2]-ox)/dx+eps);
  const y0=Math.ceil((r[1]-oy)/dy-eps),y1=Math.floor((r[3]-oy)/dy+eps);
  const blocked=[...(o.exclusions?.overhead??[]),...(c.reservedAccessTile?[c.reservedAccessTile]:[])];
  const tiles:Box[]=[];
  // Bounded memory for a single room. Never truncate or sample a larger job.
  if(![x0,x1,y0,y1].every(Number.isSafeInteger) || Math.max(0,x1-x0)*Math.max(0,y1-y0)>1600) {
    gaps.push('Grid exceeds the single-room search budget. Check units and extent.');
    return {cells:0,marks:[]};
  }
  if(x1>x0 && y1>y0) for(let y=y0;y<y1;y++) for(let x=x0;x<x1;x++) {
    const t:Box=[fixed(ox+x*dx),fixed(oy+y*dy),fixed(ox+(x+1)*dx),fixed(oy+(y+1)*dy)];
    if(box(t) && contains(r,t) && !blocked.some(b=>intersect(b,t))) tiles.push(t);
  }
  const cells=tiles.length;
  // Geometric sampling pitch only. It conveys no lumen, load or airflow requirement.
  const nx=Math.max(1,Math.round(w/rise)),ny=Math.max(1,Math.round(h/rise));
  const long=Math.max(w,h), airRegions=Math.max(1,Math.ceil(long/(2*c.height)));
  const required=(o.luminaire?.count??nx*ny)+airRegions*2+1;
  if(required>60) {
    gaps.push('The candidate count exceeds the single-room search budget. Check room scope and units.');
    return {cells,marks:[]};
  }
  if(o.luminaire)return {cells,marks:blockLayout(o,tiles,nx,ny,airRegions,gaps)};
  if(required>cells) {
    gaps.push('Need '+required+' distinct trial reservations for the assumed spacing and controls but have '+cells+
      ' usable full tiles. Revisit grid, equipment, spacing or scope before assigning.');
    return {cells,marks:[]};
  }
  const seats=Object.values(o.sites), access=center(o.door.reserveFloor);
  let winner:CeilingMark[]=[],best=Infinity;
  for(const flip of [false,true]) {
    const targets:{kind:CeilingKind;at:Point}[]=[];
    for(let j=0;j<ny;j++) for(let i=0;i<nx;i++)
      targets.push({kind:'light',at:[r[0]+(i+0.5)*w/nx,r[1]+(j+0.5)*h/ny]});
    const source=flip ? 0.75:0.25;
    for(let i=0;i<airRegions;i++){
      const t=(i+0.5)/airRegions;
      const anchor=(s:number):Point=>w>=h ? [r[0]+t*w,r[1]+s*h] : [r[0]+s*w,r[1]+t*h];
      targets.push({kind:'supply',at:anchor(source)},{kind:'return',at:anchor(1-source)});
    }
    const mid=center(r);
    targets.push({kind:'sensor',at:[(mid[0]+access[0])/2,(mid[1]+access[1])/2]});
    const costs=targets.map(t=>tiles.map(tile=>{
      const overDesk=t.kind==='supply' && seats.some(b=>intersect(tile,b));
      return dist2(t.at,center(tile))+(overDesk ? rise*rise : 0);
    }));
    const rule=o.airGap;
    function consider(matrix:number[][]) {
      const assigned=match(matrix);
      const score=assigned.reduce((sum,j,i)=>sum+costs[i][j],0);
      const marks=assigned.map((j,i)=>[targets[i].kind,...tiles[j]] as CeilingMark);
      if(rule&&marks.some(([k,...b])=>k==='supply'&&marks.some(([j,...v])=>
        j==='return'&&airDistance(b,v,rule)<rule.inches-eps)))return false;
      if(score<best){winner=marks;best=score;}
      return true;
    }
    if(!consider(costs)&&rule){
      // Try opposing bands before retaining an explicit spacing exception.
      // The band is a search heuristic, never evidence of infeasibility.
      const k=w>=h?1:0;
      const limit=(rule.inches+(rule.measure==='edges'?c.module[k]:0))/2;
      const bands=costs.map((row,i)=>{
        const {at,kind}=targets[i];
        if(kind!=='supply'&&kind!=='return')return row;
        const sign=Math.sign(at[k]-mid[k]);
        return row.map((cost,j)=>cost+((center(tiles[j])[k]-mid[k])*sign<limit-eps?1e14:0));
      });
      consider(bands);
    }
  }
  if(!winner.length){
    gaps.push('No candidate found with the requested air spacing. Review the basis or try a different layout.');
    return {cells,marks:[]};
  }
  // A distant free cell cannot substitute for an entire blocked part of the room.
  const lights=winner.filter(m=>m[0]==='light').map(([, ...b])=>center(b));
  const coverage=new Set(lights.map(([x,y])=>Math.floor((x-r[0])/w*nx)+','+Math.floor((y-r[1])/h*ny)));
  if(coverage.size!==nx*ny) gaps.push('The free tiles leave a geometric lighting zone without a sample. Revisit the layout.');
  const terminals=winner.filter(m=>m[0]==='supply'||m[0]==='return').map(([, ...b])=>center(b));
  for(let i=0;i<terminals.length;i+=2) {
    const k=w>=h?1:0, mid=(r[k]+r[k+2])/2;
    if((terminals[i][k]-mid)*(terminals[i+1][k]-mid)>=0){
      gaps.push('A supply and return pair cannot be confirmed on opposite sides. Review distribution.');
      break;
    }
  }
  if(winner.some(([kind,...t])=>kind==='supply' && seats.some(b=>intersect(t,b))))
    gaps.push('A supply reservation remains above a service location. Review throw and alternative locations.');
  return {cells,marks:winner};
}

function wallLayout(o:Office,a:Assumptions,gaps:string[]):WallMark[] {
  const {door:d,room:r,ceiling:c}=o;
  const k=axis(d.wall),half=a.plateSize/2;
  // Leave half an assumed faceplate around supplied wall obstruction envelopes.
  // This is a drawing preference, not a manufacturer's clearance or tolerance.
  const occupied=(o.exclusions?.walls??[]).map(({side,box:[l,b,h,t]})=>({
    side,box:[l-half,b-half,h+half,t+half] as Box
  }));
  const marks:WallMark[]=[];
  occupied.push({side:d.wall,box:[Math.min(d.hinge[k],d.closedTip[k]),0,
    Math.max(d.hinge[k],d.closedTip[k]),c.height]});
  const footprint=(pos:number,z:number):Box=>[pos-half,z-half,pos+half,z+half];
  function free(side:Side,z:number,lo:number,hi:number):Point[] {
    if(z-half<0 || z+half>c.height || hi-lo<a.plateSize) return [];
    let intervals:Point[]=[[lo,hi]];
    for(const {side:s,box:b} of occupied){
      if(side!==s || b[1]>=z+half || b[3]<=z-half) continue;
      const result:Point[]=[];
      for(const [u,v] of intervals){
        if(b[0]>=v || b[2]<=u) result.push([u,v]);
        else {
          if(b[0]-u>=a.plateSize) result.push([u,b[0]]);
          if(v-b[2]>=a.plateSize) result.push([b[2],v]);
        }
      }
      intervals=result;
    }
    return intervals.map(([lo,hi])=>[lo+half,hi-half]);
  }
  const place=(kind:WallMark[0],label:string,side:Side,t:number,z:number)=>{
    const f=edge(side,r);
    const p:Point=axis(side)===0 ? [fixed(t),f] : [f,fixed(t)];
    marks.push([kind,label,...p,z]);
    occupied.push({side,box:footprint(t,z)});
  };
  const forward=Math.sign(d.closedTip[k]-d.hinge[k]), latch=d.closedTip[k];
  const goal=latch+forward*a.latchOffset;
  const nearest=(t:number,[lo,hi]:Point)=>Math.max(lo,Math.min(hi,t));
  const switches=free(d.wall,a.switchHeight,r[k],r[k+2]).map(i=>nearest(goal,i))
    .filter(x=>(x-latch)*forward>0 && Math.abs(x-latch)<=a.latchOffset+a.plateSize)
    .sort((x,y)=>Math.abs(x-goal)-Math.abs(y-goal));
  if(switches.length) place('switch','ENTRY',d.wall,switches[0],a.switchHeight);
  else gaps.push('No clear switch position near the latch. Review an accessible control location.');

  const separation=a.plateSize+a.pairClearance;
  const jobs=Object.entries(o.sites).map(([name,b])=>{
    const need=serviceNeed(o,name,a);
    const walls=sides.filter(s=>(!need.wall||s===need.wall)&&eq(edge(s,b),edge(s,r)));
    const span=(s:Side)=>b[axis(s)+2]-b[axis(s)];
    walls.sort((x,y)=>span(y)-span(x));
    return {name,b,walls,need,width:walls.length ? span(walls[0]) : 0};
  }).sort((a,b)=>Number(a.need.basis==='proposed')-Number(b.need.basis==='proposed') || a.walls.length-b.walls.length || a.width-b.width || (a.name<b.name?-1:a.name>b.name?1:0));
  // Short, constrained spans get first choice. Do not force a point through an obstacle.
  for(const {name,b,walls,need} of jobs){
    const {service,height}=need;
    if(service==='unknown'||height===null){
      const missing=[...(service==='unknown'?['service']:[]),...(height===null?['height']:[])];
      gaps.push('Site '+name+' needs a confirmed '+missing.join(' and ')+'. No service point assigned.');
      continue;
    }
    let placed=false;
    for(const side of walls){
      const j=axis(side),lo=b[j],hi=b[j+2];
      const choices=free(side,height,lo,hi);
      if(service!=='both'){
        const goal=(lo+hi)/2;
        const pos=choices.map(i=>nearest(goal,i)).sort((x,y)=>Math.abs(x-goal)-Math.abs(y-goal));
        if(!pos.length)continue;
        place(service,name,side,pos[0],height);
        placed=true;break;
      }
      // Put the pair on one continuous usable span. Never straddle a
      // window, casework support, door or an existing fitting to meet count.
      let best=Infinity,pair:Point|undefined;
      const goal=(lo+hi)/2;
      for(const [l,r] of choices){
        if(r-l<separation-eps)continue;
        const mid=nearest(goal,[l+separation/2,r-separation/2]);
        const loss=Math.abs(mid-goal);
        if(loss<best){best=loss;pair=[mid-separation/2,mid+separation/2];}
      }
      if(!pair)continue;
      place('power',name,side,pair[0],height);
      place('data',name,side,pair[1],height);
      placed=true; break;
    }
    if(!placed) gaps.push('Site '+name+' needs a usable service span for '+(service==='both'?'separate power and data':service)+'. Confirm furniture, wall, plate sizes, clear space or an alternative vertical arrangement.');
  }
  return marks;
}

export function planOffice(input:Office,changes:Partial<Assumptions>={}):Result {
  const a:Assumptions={...defaults,...changes},gaps:string[]=[];
  const problem=validate(input,a);
  if(problem) return {state:'HOLD',gaps:[problem],answer:null,assumptions:a,availableCells:0};
  const {cells,marks}=ceilingLayout(input,a,gaps);
  const wall=wallLayout(input,a,gaps);
  const review=[
    ...gaps,
    'Check grid phase, tile footprints, access, plenum, glare, task illuminance, sensor coverage and switching.',
    'Confirm occupancy, hours, loads, outdoor air, throws, system paths and balancing before sizing.',
    'Verify wall assemblies, supports, cabinet access, faceplates, device ratings, printer supply, network and phone requirements.',
    'No routing, penetrations, clinical or life safety determinations. Obtain project criteria and discipline review.'
  ].join(' ');
  return {state:gaps.length ? 'HOLD':'SKETCH',assumptions:a,gaps,availableCells:cells,
    answer:{ceiling:marks,wall,
      rationale:(input.luminaire?
        'Lights require '+input.luminaire.footprint.join(' x ')+' in on full modules'+(input.luminaire.rotate?' with rotation allowed. ':'. ')+
        (input.luminaire.count===undefined?'Count follows geometric task-plane spacing. ':'Requested count '+input.luminaire.count+' sets the distribution zones. ')+
        'Air and sensor reservations require separate whole tiles. ':
        'Each ceiling reservation uses one full assumed tile. Light samples follow the height above an assumed '+a.taskHeight+' in task plane. ')+
      'Opposed air locations and an entry-facing sensor are concepts only. '+
      (input.requirements?'Wall points follow the supplied service and height for each site. Confirm all proposals, connection type and circuit class. ':
      'Power and data use an assumed '+a.pairClearance+' in clear gap between '+a.plateSize+' in plates at '+a.outletHeight+' in. ')+
      'Assumed switch height '+a.switchHeight+' in. Device counts, circuitry and heights need review.',
      plumbing:'No wet fixture in the brief. Confirm scope and nearby services before ruling out coordination.',
      review}};
}
