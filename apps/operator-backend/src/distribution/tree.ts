import type { Grid,Link } from "./grid.js";
import type { Request,Destination,Option } from "./schema.js";

// Terminal-to-tree search on an orthogonal visibility grid. End a new
// branch at its first contact. Crossings therefore become nodes, and no
// route can continue along a competing parent or close a hidden loop.
interface Vertex {
  site:number;
  parent?:Vertex;
  edge?:Link;
  children:Vertex[];
  leaf?:Destination;
  rooms:Set<string>;
  off:number;
  total:number;
}
type Step={state:number,cost:number};
class Queue{
  items:Step[]=[];
  push(item:Step){
    const q=this.items;
    let j=q.length;
    while(j>0){
      const k=(j-1)>>1;
      if(q[k].cost<=item.cost)break;
      q[j]=q[k];j=k;
    }
    q[j]=item;
  }
  pop(){
    const q=this.items,top=q[0],last=q.pop()!;
    if(q.length){
      let k=0;
      while(2*k+1<q.length){
        let j=k*2+1;
        if(j+1<q.length&&q[j+1].cost<q[j].cost)j++;
        if(q[j].cost>=last.cost)break;
        q[k]=q[j];k=j;
      }
      q[k]=last;
    }
    return top;
  }
}

function cost(s:Link,passage:boolean){
  if(!passage)return s.feet;
  const ordinary=Math.max(0,s.feet-s.passage);
  // Relative planning weights only. A surveyed tile helps, but does not
  // demonstrate service clearance. Do not infer a permitted penetration.
  return .64*s.feet+.81*ordinary+.20*(s.feet-s.tile)+.34*s.hard;
}
function vertex(site:number,parent?:Vertex,edge?:Link):Vertex{
  const off=edge?edge.passage>=edge.feet-.00001?0:Math.max(0,(parent?.off??0)+edge.feet-edge.passage):0;
  const child={site,parent,edge,children:[],rooms:new Set<string>(),off,total:(parent?.total??0)+(edge?.feet??0)};
  parent?.children.push(child);
  return child;
}
export type Target={id:string,reason:string};
export function tree(g:Grid,q:Request,option:Option){
  const root=vertex(g.start);
  const blocked=new Set(g.prefix.slice(0,-1));
  const nodes=new Map<number,Vertex>([[g.start,root]]);
  let next=root;
  const extend=(parent:Vertex,s:number)=>{
    if(nodes.has(s))throw Error("Review duplicate path vertices.");
    const e=g.links[parent.site].find(t=>t.a===s||t.b===s);
    if(!e)throw Error("Missing path segment.");
    const end=vertex(s,parent,e);
    nodes.set(s,end);
    return end;
  };
  for(const site of g.prefix.slice(1))next=extend(next,site);
  const rejected:Target[]=[];
  const freq=new Map<number,number>();
  const active=q.destinations.map((leaf,i)=>{
    const p=g.sites[i];
    const a=g.point(g.first),b=p<0?a:g.point(p);
    const d=Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1]);
    if(!leaf.hold)freq.set(p,(freq.get(p)??0)+1);
    return {p,leaf,d};
  }).sort((a,b)=>b.d-a.d||a.p-b.p||a.leaf.id.localeCompare(b.leaf.id));
  const distance=new Float64Array(2*g.size);
  const previous=new Int32Array(2*g.size);
  const straight=new Float64Array(2*g.size);
  function crowded(old:Vertex){
    if(old===root||old===next&&old.children.length===0)return false;
    if(old.leaf||old.children.length!==1)return true;
    // Adding a third leg at an existing elbow substitutes a tee. Check
    // adjacent fitting space on both sides before splitting a straight.
    const clear=(up:boolean)=>{
      let n=old,span=0;
      while(span+.00001<g.gap){
        const to=up?n.parent:n.children[0];
        if(!to)return false;
        span+=(up?n.edge!:to.edge!).feet;
        if(!to.parent||to.leaf||to.children.length!==1||to.edge!.axis!==to.children[0].edge!.axis)break;
        n=to;
      }
      return span+.00001>=g.gap;
    };
    return !clear(true)||!clear(false);
  }
  const passage=option==="passage";
  let work=0;
  function connect(p:number,leaf:Destination){
    if(nodes.has(p))return nodes.get(p);
    distance.fill(Infinity);
    const queue=new Queue();
    for(let axis=0;axis<2;axis++){
      distance[2*p+axis]=0;previous[2*p+axis]=-1;straight[2*p+axis]=0;
      queue.push({state:2*p+axis,cost:0});
    }
    let end=-1,min=Infinity;
    while(queue.items.length){
      if(++work>4500000)throw Error("Large routing search. Split into smaller areas at approved branch starts.");
      const {state,cost:base}=queue.pop();
      if(base>=min)break;
      if(base!==distance[state])continue;
      const at=state>>1;
      const old=nodes.get(at);
      if(old){
        // Prefer tying different rooms back to a serviceable spine. Drops
        // in one room can share a short takeoff from the same wall.
        const same=leaf.room&&old.rooms.has(leaf.room);
        const extra=(passage&&!same?Math.min(old.off,35)*1.12:0)+
          (crowded(old)||straight[state]+.00001<g.gap?12:0);
        if(base+extra<min){end=state;min=base+extra;}
        continue;
      }
      for(const s of g.links[at]){
        const i=s.a===at?s.b:s.a;
        const k=i*2+s.axis;
        if(blocked.has(i))continue;
        const bend=(state&1)===s.axis?0:passage?2:.6;
        const short=bend&&straight[state]>0&&straight[state]+.00001<g.gap;
        const score=base+cost(s,passage)+bend+(short?12:0);
        if(score+1e-8>=distance[k]||score>=min)continue;
        straight[k]=(bend?0:straight[state])+s.feet;
        distance[k]=score;previous[k]=state;queue.push({state:k,cost:score});
      }
    }
    if(end<0)return;
    let cur=nodes.get(end>>1)!;
    for(let k=previous[end];k!==-1;k=previous[k])cur=extend(cur,k>>1);
    return cur;
  }
  for(const {p,leaf}of active){
    const hold=leaf.hold?"scope_hold":p<0||!g.links[p].length?"outside_or_obstructed":
      blocked.has(p)||p===g.start?"source_clearance":freq.get(p)!>1?"coincident_demand":undefined;
    if(hold){rejected.push({id:leaf.id,reason:hold});continue;}
    const end=connect(p,leaf);
    if(!end){rejected.push({id:leaf.id,reason:"no_accessible_path"});continue;}
    end.leaf=leaf;
    if(leaf.room)for(let v:Vertex|undefined=end;v;v=v.parent)v.rooms.add(leaf.room);
  }
  return {root,nodes,rejected,option};
}
export type Tree=ReturnType<typeof tree>;
