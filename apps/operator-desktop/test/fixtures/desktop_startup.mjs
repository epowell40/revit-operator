import {parseAssignmentDispatchControlV1} from '@revitoperator/assignment-kernel-v2-contracts';
// Explicit test backend responses. They traverse the real production parsers;
// neither helper enrolls input authority or invokes an OS/provider boundary.
export const imageCapacityResponse=()=>({ok:true,capacity:{schema:'operator.image-evidence-capacity.v1',observed_at_utc:new Date().toISOString(),remaining_objects:100,remaining_bytes:128*1024**2,minimum_start_objects:32,minimum_start_bytes:32*1024**2,free_bytes:4*1024**3,min_free_bytes:1024**3,reservation:false,ready_for_task:true}});
export function dispatchControlResponse(binding){
 const current_binding={principal_id:'synthetic-test-principal',...binding};
 return {assignment_dispatch_control_v1:parseAssignmentDispatchControlV1({schema:'revit-operator.assignment-dispatch-control/v1',assignment_id:binding.assignment_id,assignment_version:1,snapshot:{assignment_version:1,current_binding,execution_control:null,outcome:'active',terminal:false,quiescent:true,provider_budget_exhausted:false,provider_usage_hold:false,completion_proposal:false,pending_review_ids:[],pending_input_variable_ids:[],unresolved_unknown_operation_ids:[],in_flight_operation_ids:[],in_flight_provider_call_ids:[]}})};
}
