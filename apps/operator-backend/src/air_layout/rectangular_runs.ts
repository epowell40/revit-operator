type Point=readonly number[];
type Edge<K>={id:K;parent:K;a:Point;b:Point;size:readonly number[];pickup?:boolean};
export const rectFeet=5;
export const minFeet=1;
const round=(x:number)=>Math.round(x*1e5)/1e5;

// Use fan-to-outlet order. A modeled section limit at a tap is a load
// station, not automatically a cut in the constant-size straight duct.
export function ductRuns<K extends string|number>(edges:Edge<K>[],options:{endDrops?:boolean;tapProjectionIn?:number}={}){
  const steps=edges.map(e=>{
    const v=[0,1,2].map(i=>(e.b[i]??0)-(e.a[i]??0));
    const ft=Math.hypot(...v);
    if(!(ft>0))throw Error("A duct section needs a positive length.");
    return {...e,ft,u:v.map(x=>x/ft)};
  });
  const next=new Map<K,typeof steps>();
  for(const e of steps){
    const children=next.get(e.parent)??[];
    children.push(e);next.set(e.parent,children);
  }
  const continuation=new Map<K,typeof steps[number]>(),after=new Set<K>();
  const startFt=new Map<K,number>(),endFt=new Map<K,number>();
  const takeoff=options.tapProjectionIn??0;
  if(!Number.isFinite(takeoff)||takeoff<0||takeoff>60)throw Error("Check projection past the main face in inches.");
  let sideTaps=0,dropTurns=0;
  const elbows:[K,K,number][]=[],review:K[]=[];
  let junctions=0;
  for(const e of steps){
    const children=next.get(e.id)??[];
    const straight=children.filter(c=>e.u.every((v,i)=>Math.abs(v-c.u[i])<1e-7));
    if(straight.length===1){continuation.set(e.id,straight[0]);after.add(straight[0].id);}
    if(children.length+Number(!!e.pickup)>1){
      junctions++;
      // A square side takeoff on a through main starts at the face.
      // Never deduct this allowance from the through run itself.
      if(straight.length===1&&Math.abs(e.u[2])<1e-7){
        const through=straight[0];
        for(const c of children){
          if(c===through)continue;
          const dot=e.u.reduce((s,x,i)=>s+x*c.u[i],0);
          const rise=Math.abs(c.u[2]);
          if(Math.abs(dot)>1e-7||rise>1e-7&&rise<1-1e-7)continue;
          const span=(v:typeof e)=>rise>1e-7?v.size[1]??v.size[0]:v.size[0];
          startFt.set(c.id,Math.max(span(e),span(through))/24+takeoff/12);
          sideTaps++;
        }
      }
      continue;
    }
    // Only a plan ending at an upward collar implies an unmodeled turn
    // down. An explicit vertical edge already reserves the actual bend.
    if(options.endDrops&&e.pickup&&!children.length&&Math.abs(e.u[2])<1e-7){
      endFt.set(e.id,1.5*(e.size[1]??e.size[0])/12);
      dropTurns++;
    }
    if(children.length!==1||straight.length)continue;
    const c=children[0];
    // R tan(turn / 2) at each end. A round elbow can roll. For
    // rectangular sections keep only plan and single vertical-plane
    // bends with unchanged dimensions. Compound offsets need review.
    const plan=Math.abs(e.u[2])+Math.abs(c.u[2])<1e-7;
    const vertical=!plan&&Math.abs(e.u[0]*c.u[1]-e.u[1]*c.u[0])<1e-7;
    const dot=e.u.reduce((s,x,i)=>s+x*c.u[i],0);
    if(dot< -1e-7||dot>=1-1e-9||!e.size.every((x,i)=>c.size[i]===x)||
      e.size.length!==c.size.length||(!plan&&!vertical&&e.size.length===2)){
      review.push(e.id);continue;
    }
    const r=1.5*(vertical&&e.size.length===2?e.size[1]:e.size[0]);
    const tangent=r/12*Math.sqrt((1-dot)/(1+dot));
    endFt.set(e.id,tangent);startFt.set(c.id,tangent);
    elbows.push([e.id,c.id,round(r)]);
  }
  const skip=new Set<K>(),short:[K,K,number,string][]=[];
  const tight:[K,K,number][]=[];
  let count=0,runs=0;
  for(const e of steps){
    if(skip.has(e.id))continue;
    runs++;
    let last=e,n=continuation.get(e.id),ft=e.ft;
    while(n&&n.size.length===e.size.length&&n.size.every((x,i)=>x===e.size[i])){
      if(n===e||skip.has(n.id))throw Error("Loop or repeated section in duct run.");
      skip.add(n.id);ft+=n.ft;last=n;n=continuation.get(n.id);
    }
    const straightFt=ft-(startFt.get(e.id)??0)-(endFt.get(last.id)??0);
    if(straightFt<minFeet-1e-7)tight.push([e.id,last.id,round(straightFt)]);
    if(e.size.length!==2)continue;
    count++;
    if(ft<rectFeet-1e-7){
      const kind=after.has(e.id)||n?"transition":next.has(last.id)?"turn":"end";
      short.push([e.id,last.id,round(ft),kind]);
    }
  }
  return {
    reserves:{startFt,endFt},
    rectangular:count?{count,preferFt:rectFeet,short,
      key:"[first,last,centerline ft,reason] under 5 ft. Carry one size through taps when practical. Round exempt."}:undefined,
    fabrication:{runs,minFt:minFeet,tight,elbows,review,junctions,sideTaps,dropTurns,tapProjectionIn:options.tapProjectionIn??null,
      key:"Prefer fewer fittings. Elbows [in,out,radius in] use 1.5W and angle-specific tangents through 90 degrees. Check review IDs. Tight [first,last,ft] under 12 in after bends, side taps and assumed 1.5H terminal turns down. Negative means overlap. Null projection stops at main face. Verify actual fittings and fit."}
  };
}
