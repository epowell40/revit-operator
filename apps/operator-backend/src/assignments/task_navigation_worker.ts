import { parentPort } from "node:worker_threads";
import { readNavigationProjection } from "./task_navigation_projection.js";
import { listAssignmentProjections } from './projection.js';

// Fixed read-only module: no dynamic code, provider, native calls or controls.
parentPort?.on("message", (message: { request_id: number; filePath?: string; history?: {workspace:string;args:Parameters<typeof listAssignmentProjections>[0]} }) => {
  if (!Number.isSafeInteger(message?.request_id)) return;
  if(message.history){
    const prior=process.env.OPERATOR_WORKSPACE_ROOT;
    try{process.env.OPERATOR_WORKSPACE_ROOT=message.history.workspace;parentPort!.postMessage({request_id:message.request_id,history:listAssignmentProjections(message.history.args)});}
    catch{parentPort!.postMessage({request_id:message.request_id,error:'assignment_history_read_failed'});}
    finally{if(prior===undefined)delete process.env.OPERATOR_WORKSPACE_ROOT;else process.env.OPERATOR_WORKSPACE_ROOT=prior;}
    return;
  }
  if(typeof message.filePath !== "string")return;
  try { parentPort!.postMessage({ request_id: message.request_id, projection: readNavigationProjection(message.filePath) }); }
  catch { parentPort!.postMessage({ request_id: message.request_id, error: "navigation_projection_read_failed" }); }
});
