import {z} from "zod";

const id=z.string().trim().min(1).max(100);
const input=z.strictObject({
  complete:z.boolean().describe("All intended loads and their paths have been verified."),
  coils:z.array(z.strictObject({
    id,ref:z.string().trim().min(1).max(200),
    gpm:z.number().positive().max(500000).optional(),
    branches:z.array(id).min(1).max(64).describe("Common paired branch IDs from floor tap to coil, in order.")
  })).min(1).max(300)
});
export const hydronicPlan={
  input,maxBatch:1,
  calculate(q:z.output<typeof input>){
    const seen=new Set<string>(),paths=new Map<string,{parent:string|null,knownGpm:number,missing:number}>();
    let sum=0;
    for(const coil of q.coils){
      const key=coil.id.toUpperCase();
      if(seen.has(key))throw Error("Duplicate coil");
      seen.add(key);
      let parent:string|null=null;
      for(const branch of coil.branches){
        const id=branch.toUpperCase();
        const entry=paths.get(id)??{parent,knownGpm:0,missing:0};
        if(entry.parent!==parent)throw Error("Check branch path. Use distinct identifiers and a single parent.");
        if(coil.gpm===undefined)entry.missing++;
        else entry.knownGpm+=coil.gpm;
        paths.set(id,entry);
        parent=id;
      }
      sum+=coil.gpm??0;
    }
    const pending=q.coils.filter(x=>x.gpm===undefined).map(x=>x.id);
    return {knownGpm:sum,complete:q.complete&&!pending.length,pending,
      branches:Array.from(paths,([id,item])=>({id,...item,complete:q.complete&&!item.missing})),
      basis:"Connected duty per leg of a paired rack. No diversity or pressure calculation. Check the actual supply and return paths separately."};
  },
  note:"Sum scheduled heating water coil GPM once for each common paired branch. Use unique paths from tap to coil. Missing values stay open."
};
export function hydronicGuidance(s:string){
  return /\b(?:heating[ -](?:hot[ -])?water|reheat|hydronic|hhw[rs]?)\b/i.test(s)&&
    /\b(?:vavs?|coils?|terminal units?|boxes|mains?|branches|connections?)\b/i.test(s)?
    "Use hydronic_plan_duty with scheduled coil GPM and common paired branch IDs for connected loads. Keep missing flows open. Confirm both pipe paths independently. This does not size piping. Trace pipe_branch on both legs, then compare pipe_coils with pipe_endpoints. A coil stub can be attached to a disconnected group. Check heatingWalks and use pressure_ports with gap evidence to investigate each stop and load-facing port. Count only reciprocal joints.":"";
}
