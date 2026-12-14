/** The caller supplies a common clear circulation outline in project feet.
 * Rings follow even/odd fill and include door cuts and holes. Sample centers
 * alone cannot tell whether a line crosses a narrow wall. Test the geometry
 * of every link, including the first part of the cord on the room side.
 */
import type { XY } from "./fire_alarm.js";
import { routedNetwork } from "./general_power.js";

type Edge = {a:XY; b:XY; ring:number; minX:number; maxX:number; minY:number; maxY:number};
export type WallPoint = XY & {nx:number; ny:number; aff:number};
type Pair = [number,number];

const tol=1e-8;
function same(a:XY,b:XY) {return Math.hypot(a.x-b.x,a.y-b.y)<=tol;}
function direction(a:XY,b:XY,p:XY) {
  const cross=(b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x);
  return Math.abs(cross)<=tol*(Math.abs(b.y-a.y)+Math.abs(b.x-a.x)) ? 0 : Math.sign(cross);
}
function meet(a:XY,b:XY,e:Edge) {
  return Math.max(a.x,b.x)>=e.minX-tol && Math.min(a.x,b.x)<=e.maxX+tol &&
    Math.max(a.y,b.y)>=e.minY-tol && Math.min(a.y,b.y)<=e.maxY+tol &&
    direction(a,b,e.a)*direction(a,b,e.b)<=0 && direction(e.a,e.b,a)*direction(e.a,e.b,b)<=0;
}

function outline(loops:Pair[][]) {
  if (!loops.length || loops.reduce((n,r)=>n+r.length,0)>2048) throw Error("Check or subdivide circulation outlines");
  const edges:Edge[]=[];
  const counts:number[]=[];
  for (const [ring,points] of loops.entries()) {
    const row=points.map(([x,y])=>({x,y}));
    if (row.length>1 && same(row[0],row[row.length-1])) row.pop();
    if (row.length<3 || !row.every(p=>Number.isFinite(p.x) && Number.isFinite(p.y)))
      throw Error("Invalid circulation ring");
    counts.push(row.length);
    const root=row[0];
    let twiceArea=0;
    for(const [i,a] of row.entries()){
      const b=row[(i+1)%row.length];
      if(same(a,b)) throw Error("Short or duplicate edge");
      twiceArea+=(a.x-root.x)*(b.y-root.y)-(a.y-root.y)*(b.x-root.x);
      edges.push({a,b,ring,minX:Math.min(a.x,b.x),minY:Math.min(a.y,b.y),maxX:Math.max(a.x,b.x),maxY:Math.max(a.y,b.y)});
    }
    if(Math.abs(twiceArea)<tol) throw Error("Empty circulation ring");
  }
  // Distinct loops can touch at a single vertex. A link cannot use that
  // vertex to pass through a wall. Shared lengths require a measured union.
  let touches=0;
  for(let i=0;i<edges.length;i++){
    const {a,b,ring}=edges[i];
    for(let j=0;j<i;j++){
      const e=edges[j];
      if(!meet(a,b,e)) continue;
      const neighbor=ring===e.ring && (i-j===1 || i-j===counts[ring]-1);
      if(ring===e.ring && !neighbor)throw Error("Self-intersecting circulation outline");
      if(direction(a,b,e.a)===0 && direction(a,b,e.b)===0){
        const overlap=Math.max(Math.min(edges[i].maxX,e.maxX)-Math.max(edges[i].minX,e.minX),
          Math.min(edges[i].maxY,e.maxY)-Math.max(edges[i].minY,e.minY));
        if(overlap>tol) throw Error("Overlapping circulation edges");
      }
      if(neighbor)continue;
      if(!(same(a,e.a)||same(a,e.b)||same(b,e.a)||same(b,e.b)))throw Error("Crossing circulation outlines");
      touches++;
    }
  }
  return {edges,touches};
}

/** Checks a single simple outline using the same closed-edge convention.
 * Keep all coordinates in one unit. Touching an edge is an intersection. */
export function planBoundary(ring:Pair[]) {
  const {edges}=outline([ring]);
  const intersectsEdge=(a:XY,b:XY)=>edges.some(e=>meet(a,b,e));
  function inside(p:XY) {
    return interior(edges,p);
  }
  return {
    inside,
    encloses:(a:XY,b:XY)=>inside(a) && !intersectsEdge(a,b),
    intersects:(a:XY,b:XY)=>inside(a) || intersectsEdge(a,b)
  };
}

function interior(row:Edge[],p:XY) {
  let hit=false;
  for(const e of row){
    if(meet(p,p,e))return false;
    const {a,b}=e;
    if((a.y>p.y)!==(b.y>p.y) && p.x<a.x+(p.y-a.y)*(b.x-a.x)/(b.y-a.y))hit=!hit;
  }
  return hit;
}

/** A one-foot grid with an explicit offset in model coordinates. Closed
 * segments that graze a corner are deliberately excluded. Preserve isolated
 * samples. A pocket smaller than the grid can still be missed. */
export function corridorGrid(loops:Pair[][], offset:Pair=[0,0]) {
  const {edges,touches}=outline(loops);
  const minY=Math.floor(Math.min(...edges.map(e=>e.minY)));
  const maxY=Math.ceil(Math.max(...edges.map(e=>e.maxY)));
  const minX=Math.floor(Math.min(...edges.map(e=>e.minX)));
  const maxX=Math.ceil(Math.max(...edges.map(e=>e.maxX)));
  if(maxY-minY>2048 || maxX-minX>2048 || (maxX-minX)*(maxY-minY)>300000)
    throw Error("Subdivide the circulation bounds");
  const byRow:Edge[][]=Array.from({length:maxY-minY+3},()=>[]);
  for(const e of edges)for(let j=Math.floor(e.minY-tol);j<=Math.floor(e.maxY+tol);j++)byRow[j-minY+1].push(e);
  const boundaries=(j:number)=>byRow[j-minY+1]??[];
  let budget=25_000_000;
  const use=(n:number)=>{if((budget-=n)<0)throw Error("Subdivide the circulation geometry")};
  function crossing(a:XY,b:XY) {
    for(let k=Math.floor(Math.min(a.y,b.y));k<=Math.floor(Math.max(a.y,b.y));k++){
      const row=boundaries(k);
      use(row.length);
      for(const e of row)if(meet(a,b,e))return true;
    }
    return false;
  }
  function inside(p:XY) {
    const row=boundaries(Math.floor(p.y));
    use(row.length);
    return interior(row,p);
  }
  if(!offset.every(t=>Number.isFinite(t)&&t>=0&&t<1))throw Error("Invalid sample grid offset");
  const x0=minX+.5+offset[0],y0=minY+.5+offset[1];
  const width=maxX-minX+1,height=maxY-minY+1;
  // Cell coordinates start one unit before the origin to include shifted centers.
  const at=new Int32Array(width*height).fill(-1);
  const nodes:XY[]=[],links:Pair[]=[];
  const index=(i:number,j:number)=>i<0||j<0||i>=width||j>=height ? -1 : at[i*height+j];
  for(let i=0;i<width;i++)for(let j=0;j<height;j++){
    const p={x:x0+i-1,y:y0+j-1};
    if(!inside(p))continue;
    if(nodes.length>=20000)throw Error("Subdivide large circulation networks");
    at[i*height+j]=nodes.length;
    for(const other of [index(i,j-1),index(i-1,j-1),index(i-1,j),index(i-1,j+1)]){
      if(other>=0&&!crossing(nodes[other],p))links.push([other,nodes.length]);
    }
    nodes.push(p);
  }
  if(!nodes.length)throw Error("No interior samples");
  const evaluate=routedNetwork(nodes,links);
  function launch(p:WallPoint) {
    if(![p.x,p.y,p.nx,p.ny,p.aff].every(Number.isFinite)||p.aff<0||Math.abs(Math.hypot(p.nx,p.ny)-1)>.001)
      throw Error("Invalid wall point or inward unit direction");
    const lead=.16;
    const start={x:p.x+p.nx*lead,y:p.y+p.ny*lead};
    const back={x:p.x-p.nx*lead,y:p.y-p.ny*lead};
    if(!inside(start) || inside(back) || !crossing(back,start))return null;
    const ii=Math.round(p.x-x0)+1,jj=Math.round(p.y-y0)+1;
    const sources=[];
    for(let i=ii-2;i<=ii+2;i++)for(let j=jj-2;j<=jj+2;j++){
      const node=index(i,j);
      if(node<0)continue;
      const q=nodes[node];
      if(Math.hypot(p.x-q.x,p.y-q.y)<=2.1 && !crossing(start,q))
        sources.push({node,lead:p.aff/12+lead+Math.hypot(start.x-q.x,start.y-q.y)});
    }
    return sources;
  }
  return {nodes,links,launch,evaluate,touches};
}
