import { grid } from "./grid.js";
import { tree } from "./tree.js";
import { detours } from "./detours.js";
import { report } from "./report.js";
import { treeInput,type Request,type Option } from "./schema.js";

export function design(q:Request){
  const g=grid(q);
  const option=(key:Option)=>report(g,tree(g,q,key));
  return {passage:option("passage"),compact:option("compact"),
    passages:g.passages,exclusions:g.exclusions};
}

function study(q:Request){
  const plan=design(q);
  const option=q.option??"passage",view=q.report??"compare",start=q.start??0;
  if(view==="compare"&&start)throw Error("Use start only with a paged report.");
  const paths={passage:detours(plan.passage,plan.compact),compact:detours(plan.compact,plan.passage)};
  const list=view==="compare"?[]:view==="detours"?paths[option].groups:plan[option][view];
  if(start>list.length)throw Error("Start exceeds this option's report.");
  const limit=Math.min(list.length,start+(view==="runs"?24:40));
  const header={frame:q.frame,valve:q.valve.id,service:q.service,basis:q.basis,
    rack:q.rack??null,starter:q.valve.starter?{...q.valve.starter,end:q.valve.leadToFt}:null,
    scope:"Horizontal study only. Count one reviewed destination per service point. Main metrics use runs feeding at least five points. Also-hot length measures the shared route opportunity only. Verify protected wall crossings, actual elevation, insulation, supports, service and access. Parallel is only a horizontal screen, with run ends checked separately. No sizing or edits.",
    comparison:[{...plan.passage.summary,paths:paths.passage.summary},{...plan.compact.summary,paths:paths.compact.summary}],
    detourBasis:"Compare paired valve paths. At least 50 ft extra AND 1.5 times the alternate. A review heuristic only. P95 uses paired horizontal distances. Inspect the highest run with all points flagged, or the individual takeoff at a mixed junction. Each row names the worst target in that group.",
    review:[
      ...(paths[option].summary.detoured?["review_shared_detours"]:[]),
      ...(plan[option].summary.parallel.status==="incomplete"?["incomplete_overlap_screen"]:[]),
      ...(plan[option].summary.parallel.midrun?["verify_sustained_parallel_bands"]:[]),
      ...(plan[option].summary.parallel.endZone?["check_neighboring_fitting_zones"]:[]),
      ...(q.valve.starter?["single_service_valve_lead_verify_width_and_transition"]:[]),
      ...(plan[option].summary.sourceLegs>1?["check_source_split"]:[]),
      ...(plan[option].summary.shortRuns?["check_joint_spacing"]:[]),
      ...(!q.rack?["centerlines_only"]:["verify_actual_rack_and_supports"]),
      ...(!plan.passages?["no_passage_evidence"]:[]),
      ...(!plan.exclusions?["no_exclusion_evidence"]:[]),
      ...(plan[option].summary.load.unitsMissing?["partial_load_basis"]:[]),
      ...(plan[option].summary.approaches?["verify_final_offsets"]:[]),
      ...(plan[option].summary.held?["inspect_held_points"]:[]),
      ...(plan[option].summary.barriers?["check_partition_penetrations"]:[])
    ],option,report:view,total:list.length,start};
  // Leave 1 KiB for the study envelope. Count actual UTF-8 JSON, including
  // punctuation and escaped labels. Keep barrier identities and whole rows.
  let used=Buffer.byteLength(JSON.stringify({...header,next:list.length,rows:[]}))+4;
  let stop=start;
  while(stop<limit){
    const bytes=Buffer.byteLength(JSON.stringify(list[stop]))+Number(stop>start);
    if(used+bytes>23*1024)break;
    used+=bytes;
    stop++;
  }
  if(stop===start&&start<list.length)
    throw Error("One route row exceeds the study limit. Use shorter unique area IDs or divide the scope while preserving all barriers.");
  return {...header,next:stop<list.length?stop:null,rows:list.slice(start,stop)};
}
export const waterLayout={
  note:"Study a domestic cold-water tree from one valve outlet. Compare a passage-led tree and a material-oriented tree. Include the aligned building footprint, circulation, shafts, stairs, lift and equipment exclusions, uncertain areas and any known partitions. Pass a planning width for the service rack. Mark ambiguous demand with hold. Use report detours to group longer paths by branch in the selected option, or runs, destinations, review or parallel (sustained overlap, paired=true for tight terminal approaches) and advance start to next on identical input. Preliminary geometry only.",
  input:treeInput,calculate:study,single:true
};
