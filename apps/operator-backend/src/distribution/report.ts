import { parallelStudy } from "./parallel.js";
import type { Point } from "../thermal/geometry.js";
import type { Grid } from "./grid.js";
import type { Tree } from "./tree.js";

type Node=Tree["root"];
type Load={points:number,ports:number,paired:number,unknownHot:number,units:number,missing:number};
export const round=(n:number)=>Math.round(n*100)/100;

function rollup(t:Tree){
  const totals=new Map<Node,Load>();
  // Insertion is always parent-first. Reverse traversal also handles long runs.
  for(const p of Array.from(t.nodes.values()).reverse()){
    const leaf=p.leaf;
    const agg={
      points:Number(!!leaf),ports:Number(leaf?.basis==="port"),
      paired:Number(leaf?.hot==="also_hot"),unknownHot:Number(!!leaf&&(!leaf.hot||leaf.hot==="verify")),
      units:leaf?.units??0,missing:Number(!!leaf&&!leaf.units)
    };
    for(const c of p.children){
      const q=totals.get(c)!;
      agg.points+=q.points;agg.ports+=q.ports;agg.units+=q.units;
      agg.paired+=q.paired;agg.unknownHot+=q.unknownHot;agg.missing+=q.missing;
    }
    totals.set(p,agg);
  }
  return totals;
}
function duty(a:Load){
  return {points:a.points,ports:a.ports,alsoHot:a.paired,hotUnknown:a.unknownHot,
    knownUnits:round(a.units),unitsMissing:a.missing,units:a.missing?null:round(a.units)};
}
export function report(g:Grid,t:Tree){
  const toHost=(i:number)=>g.host(g.point(i)).map(v=>Math.round(v*1e6)/1e6) as Point;
  const sums=rollup(t),all=sums.get(t.root)!;
  const runs=[],destinations=[];
  const junction=(n:Node)=>!n.parent||!!g.solo&&n.site===g.first||n.leaf!==undefined||n.children.length!==1||
    n.children[0].edge!.axis!==n.edge!.axis;
  const barriers=new Set<string>();
  let total=0,shared=0,passage=0,main=0,mainInPassage=0,mainTile=0,mainHard=0,turns=0,tees=0,crosses=0,
    maxBranch=0,longest=0,tiny=0,commonHot=0;
  const junctionId=new Map<Node,number>([[t.root,0]]);
  for(const p of t.nodes.values()){
    const demand=sums.get(p)!;
    if(p===t.root||!junction(p)||!demand.points)continue;
    const id=junctionId.size;
    junctionId.set(p,id);
    let from=p,len=0,corridor=0,tile=0,hard=0;
    const crossing=new Set<string>();
    do{
      const link=from.edge!;
      len+=link.feet;corridor+=link.passage;tile+=link.tile;hard+=link.hard;
      for(const key of link.barriers){barriers.add(key);crossing.add(key);}
      from=from.parent!;
    }while(!junction(from));
    total+=len;passage+=corridor;
    if(demand.points>=2)shared+=len;
    const starter=g.solo&&p.site===g.first;
    if(demand.paired&&!starter)commonHot+=len;
    // A reporting class only. An actual main still depends on load and system design.
    if(demand.points>=5){
      main+=len;mainInPassage+=corridor;mainTile+=tile;mainHard+=hard;
    }
    if(len+.00001<g.gap)tiny++;
    const outlets=p.children.length+Number(!!p.leaf);
    if(outlets===1&&!p.leaf&&p.children[0].edge?.axis!==p.edge?.axis)turns++;
    if(outlets===2)tees++;
    if(outlets>2)crosses++;
    if(p.leaf){
      let dedicated=0;
      for(let n=p;n.edge&&sums.get(n)!.points===1;n=n.parent!)dedicated+=n.edge.feet;
      maxBranch=Math.max(maxBranch,dedicated);longest=Math.max(longest,p.total);
      destinations.push({id:p.leaf.id,basis:p.leaf.basis,room:p.leaf.room,end:id,
        ...(g.shifted.has(p.leaf.id)?{approachOffsetIn:round(g.shifted.get(p.leaf.id)!),verifyFinalConnection:true}:{}),
        pathFt:round(p.total),dedicatedFt:round(dedicated),atJunction:p.children.length>0});
    }
    runs.push({id,from:junctionId.get(from)!,a:toHost(from.site),b:toHost(p.site),
      ...(starter?{starter:g.solo}:{}),feet:round(len),passageFt:round(corridor),tileFt:round(tile),hardFt:round(hard),
      barriers:[...crossing],rooms:p.rooms.size,...duty(demand),outlets,
      ...(demand.points>=2&&p.rooms.size>1&&outlets>1?{checkIsolation:true}:{})});
  }
  // Count only represented demand-bearing legs. No upstream geometry was
  // provided for the valve. Never infer an elbow, tee or a second supply.
  const sourceLegs=t.root.children.filter(c=>sums.get(c)!.points>0).length;
  const checks=parallelStudy(g.request,runs,destinations);
  const summary={option:t.option,parallel:checks.summary,sourceLegs,reached:all.points,approaches:destinations.filter(d=>d.verifyFinalConnection).length,held:t.rejected.length,load:duty(all),
    horizontalFt:round(total),sharedFt:round(shared),inPassageFt:round(passage),
    mainFt:round(main),mainInPassageFt:round(mainInPassage),mainTileFt:round(mainTile),mainHardFt:round(mainHard),
    longestFt:round(longest),maxDedicatedFt:round(maxBranch),alsoHotPathFt:round(commonHot),
    bends:turns,forks:tees,complexJunctions:crosses,jointScreenIn:round(g.gap*12),shortRuns:tiny,barriers:barriers.size};
  return {summary,runs,destinations,review:t.rejected,parallel:checks.rows};
}
