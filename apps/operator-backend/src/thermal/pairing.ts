/**
 * Maximum-cardinality disjoint pairs among eligible physical contacts.
 * A greedy preference for the longest shared wall can leave both end rooms
 * of a four-office run stranded. Contract odd cycles during an alternating
 * path search so the result does not depend on a rectangular floor grid.
 * Input rows already rank preferred edges. Ranking breaks ties during search,
 * not a claim of globally optimal comfort, cost or duct routing.
 */
export function matching(graph:number[][]):[number,number][] {
  const n=graph.length,mate=Array<number>(n).fill(-1);
  function augment(root:number) {
    const previous=Array<number>(n).fill(-1);
    const base=Array.from({length:n},(_,i)=>i);
    const queued=Array<boolean>(n).fill(false);
    const queue=[root];queued[root]=true;
    function ancestors(i:number) {
      const path=[];
      while(i>=0){
        i=base[i];
        path.push(i);
        i=mate[i]<0?-1:previous[mate[i]];
      }
      return path;
    }
    function contract(a:number,b:number){
      const up=new Set(ancestors(a));
      const common=ancestors(b).find(i=>up.has(i))!;
      const cycle=new Set<number>();
      function rotate(start:number,other:number){
        let p=start;
        while(base[p]!==common){
          cycle.add(base[p]);cycle.add(base[mate[p]]);
          previous[p]=other;
          other=mate[p];p=previous[other];
        }
      }
      rotate(a,b);rotate(b,a);
      for(let i=0;i<n;i++)if(cycle.has(base[i])){
        base[i]=common;
        if(!queued[i]){queue.push(i);queued[i]=true;}
      }
    }
    for(let j=0;j<queue.length;j++){
      const u=queue[j];
      for(const v of graph[u]){
        if(base[u]===base[v]||mate[u]===v)continue;
        if(v===root||(mate[v]>=0&&previous[mate[v]]>=0)){
          contract(u,v);
        }else if(previous[v]<0){
          previous[v]=u;
          if(mate[v]<0){
            // Flip the entire alternating path, increasing cardinality by one.
            let k=v;
            while(k>=0){
              const next=previous[k],prior=mate[next];
              mate[k]=next;mate[next]=k;k=prior;
            }
            return;
          }
          queued[mate[v]]=true;queue.push(mate[v]);
        }
      }
    }
  }
  for(let i=0;i<n;i++)if(mate[i]<0)augment(i);
  const pairs:[number,number][]=[];
  for(let i=0;i<n;i++)if(mate[i]>i)pairs.push([i,mate[i]]);
  return pairs;
}
