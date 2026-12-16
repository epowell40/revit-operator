import { insideRoom, type XY } from "./fire_alarm.js";

// Host-coordinate outlines of horizontal bottom faces. Keep disconnected
// faces separate. A point in a bbox alone never establishes support.
type Surface = { ceiling: number; z: number; loops: XY[][] };
const finite = (p:XY) => Number.isFinite(p.x) && Number.isFinite(p.y);
function segmentDistance(p: XY, a: XY, b: XY) {
  const dx=b.x-a.x, dy=b.y-a.y;
  const t=Math.min(1,Math.max(0,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));
  return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}

export function ceilingIndex(surfaces: Surface[], edgeFt: number) {
  if (!Number.isFinite(edgeFt)||edgeFt<0) throw Error("invalid ceiling margin");
  const index=surfaces.map(s=>{
    if (!Number.isSafeInteger(s.ceiling)||s.ceiling<=0||!Number.isFinite(s.z)||
        !s.loops.length||s.loops.some(l=>l.length<3||!l.every(finite)))
      throw Error("invalid ceiling face");
    const xs=s.loops.flat().map(p=>p.x), ys=s.loops.flat().map(p=>p.y);
    return {...s,left:Math.min(...xs),right:Math.max(...xs),bottom:Math.min(...ys),top:Math.max(...ys)};
  }).sort((a,b)=>a.z-b.z||a.ceiling-b.ceiling);
  return (p:XY)=>{
    if (!finite(p)) throw Error("invalid point");
    // An upper face cannot rescue an edge clash on the lower surface.
    for (const s of index) {
      if(p.x<s.left||p.x>s.right||p.y<s.bottom||p.y>s.top) continue;
      if(s.loops.some(l=>l.some((a,i)=>segmentDistance(p,a,l[(i+1)%l.length])<1e-8))) return null;
      if(!insideRoom(p,s.loops)) continue;
      if(s.loops.some(l=>l.some((a,i)=>segmentDistance(p,a,l[(i+1)%l.length])<edgeFt))) return null;
      return {ceiling:s.ceiling,z:s.z};
    }
    return null;
  };
}

// A printed symbol can be asymmetric. Dimensions depend on view scale and
// active family graphics. Do not treat these extents as mounting dimensions.
type Extents = {left:number;right:number;top:number;bottom:number};
export function footprint(p:XY, offsets:Extents) {
  const {left,right,top,bottom}=offsets;
  if(!finite(p)||![left,right,top,bottom].every(d=>Number.isFinite(d)&&d>=0)||left+right<=0||top+bottom<=0)
    throw Error("invalid symbol");
  return {left:p.x-left,right:p.x+right,top:p.y+top,bottom:p.y-bottom};
}
export function overlap(a:Extents,b:Extents) {
  return a.left<=b.right&&a.right>=b.left&&a.bottom<=b.top&&a.top>=b.bottom;
}
