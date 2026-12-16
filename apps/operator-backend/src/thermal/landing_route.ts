import { z } from "zod";
import { at, boxNear, contains, dist, distanceTo, edge, type Edge, type Point, type Shape } from "./geometry.js";
import { key, point } from "./schema.js";

export const travelSchema = z.strictObject({
  entry: key,
  xy: point.describe("Measured clear opening center on the room boundary in host XY ft, with the entry leaf open."),
  widthIn: z.number().positive().max(600).describe("Measured clear width at this entrance, in inches."),
  complete: z.boolean().describe("True only after gathering the whole occupied room, including furnishings and active door positions."),
  barriers: z.array(z.strictObject({
    id: key,
    heat:z.boolean().optional().describe("Flag every nearby heat source in plan, including sources behind a return or outside the forward section."),
    footprints: z.array(z.array(z.number().min(-1e7).max(1e7)).min(4).max(512)).min(1).max(128)
      .describe("Filled physical XY outlines in host ft, each flat [x,y,...] or [minX,minY,maxX,maxY]. Include open entry panels and neighboring swept leaves.")
  })).max(256)
});

type Travel = z.output<typeof travelSchema>;
type Polygon = {points:Point[], edges:Edge[]};

function polygon(coords:number[]): Polygon {
  if (coords.length % 2) throw Error("Missing travel obstacle coordinate");
  const [x,y,X,Y]=coords;
  if (coords.length===4) {
    if (x>=X || y>=Y) throw Error("Invalid travel box");
    coords=[x,y,X,y,X,Y,x,Y];
  }
  const points:Point[]=[];
  for (let i=0;i<coords.length;i+=2) points.push([coords[i], coords[i+1]]);
  if (dist(points[0],points.at(-1)!)<1e-7) points.pop();
  if (points.length<3) throw Error("Travel outlines need at least three vertices");
  return {points, edges:points.map((p,i)=>edge(p,points[(i+1)%points.length]))};
}

function inside(p:Point, poly:Polygon) {
  let hit=false;
  for (const {a,b} of poly.edges)
    if ((a[1]>p[1])!==(b[1]>p[1]) && p[0]<a[0]+(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])) hit=!hit;
  return hit;
}

function near(point:Point, e:Edge, r:number) {
  const [x,y,X,Y]=e.box;
  return x<=point[0]+r && X>=point[0]-r && y<=point[1]+r && Y>=point[1]-r &&
    distanceTo(point,e)<=r;
}

function crosses(a:Edge,b:Edge,r:number) {
  if (!boxNear(a.box,b.box,r)) return false;
  if (near(a.a,b,r) || near(a.b,b,r) || near(b.a,a,r) || near(b.b,a,r)) return true;
  const side=(p:Point,e:Edge)=>(p[1]-e.a[1])*e.x-(p[0]-e.a[0])*e.y;
  return side(a.a,b)*side(a.b,b)<0 && side(b.a,a)*side(b.b,a)<0;
}

/** Test a continuous center path for a circular footprint. For each segment
 * between neighboring cells, every point is within half a cell diagonal
 * of an endpoint. Check nearby edges against the entire swept segment
 * instead of enlarging the traveler and losing narrow but viable turns.
 * A coarse grid may still miss a route. A miss never authorizes a placement.
 */
export function travelCheck(s:Shape, input:Travel, widthIn:number) {
  const polygons=input.barriers.flatMap(b=>b.footprints.map(polygon));
  const edges=s.edges.concat(polygons.flatMap(b=>b.edges));
  if (edges.length>3000) throw Error("Simplify travel outlines outward or inspect a smaller room");
  const empty=()=>false;
  if (!input.complete || input.widthIn<widthIn) return empty;
  const door=s.outer.find(e=>distanceTo(input.xy,e)<.003);
  if (!door) return empty;
  const radius=widthIn/24;
  const [x,y,X,Y]=s.bounds;
  const pitch=Math.max(1/6,(X-x)/700,(Y-y)/700,Math.sqrt((X-x)*(Y-y)/50000));
  if (pitch>.75) return empty;
  const pad=pitch/Math.SQRT2;
  const along=(input.xy[0]-door.a[0])*door.x+(input.xy[1]-door.a[1])*door.y;
  const root=at(door,along,radius+pad+.005);
  const first=edge(at(door,along),root);
  // A long finish edge often has extra vertices at partition joins. Only
  // exempt contiguous collinear pieces of the selected entrance wall.
  const aperture=new Set([door]);
  const index=s.outer.indexOf(door), count=s.outer.length;
  for (const direction of [-1,1]) for (let i=1;i<count;i++) {
    const e=s.outer[(index+direction*i+count)%count];
    if (door.x*e.x+door.y*e.y<.9999999 ||
        Math.abs((e.a[1]-door.a[1])*door.x-(e.a[0]-door.a[0])*door.y)>.0005) break;
    aperture.add(e);
  }
  if (!contains(s,root) || polygons.some(b=>inside(root,b)) ||
    edges.some(e=>!aperture.has(e) && crosses(first,e,radius))) return empty;

  const left=Math.floor((x-root[0])/pitch), bottom=Math.floor((y-root[1])/pitch);
  const cols=Math.ceil((X-root[0])/pitch)-left+1, rows=Math.ceil((Y-root[1])/pitch)-bottom+1;
  const visited=new Uint8Array(cols*rows);
  // Rasterize each edge only near its expanded bounds. Long narrow rooms
  // retain useful resolution even if many obstacles are far from the route.
  const gap=radius+pad+1e-6;
  const nearby=new Map<number,Edge[]>();
  let budget=5_000_000, pairs=0;
  for (const e of edges) {
    const [u,v,U,V]=e.box;
    const x0=Math.max(0,Math.floor((u-gap-root[0])/pitch)-left);
    const y0=Math.max(0,Math.floor((v-gap-root[1])/pitch)-bottom);
    const x1=Math.min(cols-1,Math.ceil((U+gap-root[0])/pitch)-left);
    const y1=Math.min(rows-1,Math.ceil((V+gap-root[1])/pitch)-bottom);
    if (x0>x1 || y0>y1) continue;
    budget-=(x1-x0+1)*(y1-y0+1);
    if (budget<0) return empty;
    for (let i=x0;i<=x1;i++) for (let j=y0;j<=y1;j++) {
      const k=i+cols*j;
      if (visited[k]) continue;
      const p:Point=[root[0]+(i+left)*pitch,root[1]+(j+bottom)*pitch];
      if (!near(p,e,gap)) continue;
      if (distanceTo(p,e)<=radius+1e-6) {
        visited[k]=1;
        nearby.delete(k);
      } else {
        if (++pairs>250_000) return empty;
        const hits=nearby.get(k);
        if (hits) hits.push(e);
        else nearby.set(k,[e]);
      }
    }
  }
  const todo:number[]=[];
  const center=(k:number):Point=>[root[0]+(k%cols+left)*pitch,root[1]+(Math.floor(k/cols)+bottom)*pitch];
  const valid=(a:number,p:Point,b?:number)=>{
    const left=nearby.get(a),right=b===undefined?undefined:nearby.get(b);
    if (!left && !right) return true;
    const origin=center(a);
    if (dist(origin,p)<1e-7) return true;
    const step=edge(origin,p);
    const hit=(e:Edge)=>crosses(step,e,radius+1e-6);
    return !left?.some(hit) && !right?.some(hit);
  };
  function visit(i:number,j:number,from?:number) {
    if (i<0 || i>=cols || j<0 || j>=rows) return;
    const k=i+cols*j;
    if (visited[k]) return;
    if (from!==undefined && !valid(from,center(k),k)) return;
    visited[k]=2;
    todo.push(k);
  }
  visit(-left,-bottom);
  for (let n=0;n<todo.length;n++) {
    const i=todo[n]%cols,j=Math.floor(todo[n]/cols);
    for (let u=i-1;u<=i+1;u++) for (let v=j-1;v<=j+1;v++) visit(u,v,todo[n]);
  }
  return (p:Point)=>{
    const i=Math.round((p[0]-root[0])/pitch)-left, j=Math.round((p[1]-root[1])/pitch)-bottom;
    return i>=0 && i<cols && j>=0 && j<rows && visited[i+cols*j]===2 && valid(i+cols*j,p);
  };
}
