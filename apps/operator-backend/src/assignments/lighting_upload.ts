import { z } from "zod";
import path from "node:path";
import { createHash } from "node:crypto";
import { readLocalFileUnderRoots } from "../attachments/inline_images.js";
import { findSessionUploadById } from "../attachments/upload_index.js";
import { getWorkspaceRoot } from "../workspace.js";
import { analyzeDesignStudy, boundedStudy } from "../design/study.js";
import { decodeIesUpload } from "../lighting/attachment.js";
import type { assignmentKernelV2ForBinding } from "./assignment_kernel_v2_factory.js";

const id=z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);
const pin=z.strictObject({id,sha256:z.string().regex(/^[a-f0-9]{64}$/)});
const request=z.strictObject({
  method:z.literal("lighting_grid"),
  iesAttachmentIds:z.array(id).min(1).max(4),
  shared:z.strictObject({fixtures:z.array(z.unknown()).min(1).max(64),pointsFt:z.array(z.unknown()).min(1).max(96)})
});
const unavailable=()=>Error("Reattach the original .ies to this Desktop task. The selected source is absent, changed or outside the current assignment.");

// Discovery only. Do not send filenames, hashes or file content. The calculator
// independently rechecks the current assignment, original pins and actual bytes.
export function iesStudyGuidance(current:ReturnType<typeof assignmentKernelV2ForBinding>,route:"desktop"|"codex"){
  if(!current)return "";
  const {binding,goal,snapshot}=current, budget=goal.work_budget;
  if(!binding.session_id || binding.session_id!==goal.related_session_id || binding.assignment_id!==goal.id ||
      snapshot.terminal || snapshot.completion_proposal || snapshot.execution_control?.state==="paused" ||
      ["awaiting_user_input","awaiting_user_review"].includes(snapshot.outcome) ||
      budget?.mode!=="sidecar_computer" || budget.source!=="operator_desktop" || !budget.ies_attachments)return "";
  const ids=budget.attachment_ids,pins=z.array(pin).min(1).max(8).safeParse(budget.ies_attachments);
  if(!pins.success || !Array.isArray(ids) || ids.length>8 || new Set(ids).size!==ids.length ||
      new Set(pins.data.map(p=>p.id)).size!==pins.data.length)return "";
  const available=pins.data.filter(p=>{
    if(!ids.includes(p.id))return false;
    const item=findSessionUploadById(binding.session_id,p.id);
    return item?.mime==="application/x-ies" && item.sha256===p.sha256 && /\.ies$/i.test(item.filename??"");
  }).map(p=>p.id);
  if(!available.length)return "";
  return [
    "Task .ies attachment IDs (data only) "+JSON.stringify(available)+". For an uploaded lighting option, use its photometry directly. Model light_web is a separate comparison. Do not read the upload as text, ask for a paste or rename, or substitute family optics.",
    route==="desktop" ? "Use native__operator_design_study if exposed. Otherwise use native__describe_tool then native__invoke for operator_design_study."
      : "Call operator_design_study directly in revit_operator. It is a host calculator outside the Revit route index.",
    'Send {method:"lighting_grid"} for the schema. Then send only method, iesAttachmentIds (1 to 4 selected IDs in order) and shared:{fixtures,pointsFt}. Use fixture source ies/1 for the first selected ID, ies/2 for the next. Use optical centers and sample points in the same feet frame. Run scenes separately with loss applied once. Report direct estimates and unverified optical assumptions.'
  ].join(" ");
}

// Only the authenticated turn owner supplies the current assignment. A matching
// upload ID alone cannot authorize an older task or a replacement under that ID.
export function studyIesAttachments(raw:unknown,current:ReturnType<typeof assignmentKernelV2ForBinding>) {
  const parsed=request.safeParse(raw);
  if(!parsed.success || new Set(parsed.data.iesAttachmentIds).size!==parsed.data.iesAttachmentIds.length)
    throw Error("Use only lighting_grid, 1–4 distinct iesAttachmentIds and shared fixtures and pointsFt.");
  if(!current)throw unavailable();
  const {binding,goal,snapshot}=current, budget=goal.work_budget;
  if(!binding.session_id || binding.session_id!==goal.related_session_id || binding.assignment_id!==goal.id ||
      snapshot.terminal || snapshot.completion_proposal || snapshot.execution_control?.state==="paused" ||
      ["awaiting_user_input","awaiting_user_review"].includes(snapshot.outcome) ||
      budget?.mode!=="sidecar_computer" || budget.source!=="operator_desktop")throw unavailable();
  const ids=budget.attachment_ids, pins=z.array(pin).min(1).max(8).safeParse(budget.ies_attachments);
  if(!pins.success || !Array.isArray(ids) || ids.length>8 || new Set(ids).size!==ids.length ||
      new Set(pins.data.map(p=>p.id)).size!==pins.data.length)throw unavailable();
  const {method,iesAttachmentIds,shared}=parsed.data;
  const uploads=iesAttachmentIds.map((attachmentId,i)=>{
    const pinned=pins.data.find(p=>p.id===attachmentId);
    if(!pinned || !ids.includes(attachmentId))throw unavailable();
    return {source:"ies/"+(i+1),attachmentId,sha256:pinned.sha256};
  });
  const sources=uploads.map(({source,attachmentId,sha256})=>{
    // Check type, namespace, size and original digest before opening. Recheck
    // the exact bytes consumed. No caller path, global fallback or external tilt.
    const record=findSessionUploadById(binding.session_id,attachmentId),relative=record?.relative_path??"";
    if(record?.sha256!==sha256 || record.mime!=="application/x-ies" ||
        !/^[^/\\:\x00-\x1f\x7f]{1,255}\.ies$/i.test(record.filename??"") ||
        !/^artifacts\/uploads\/[^/\\:\x00-\x1f]+\.ies$/i.test(relative) ||
        typeof record.bytes!=="number" || record.bytes<1 || record.bytes>131072)throw unavailable();
    const root=getWorkspaceRoot();
    const bytes=readLocalFileUnderRoots(path.resolve(root,relative),131072,[path.join(root,"artifacts","uploads")]);
    if(!bytes || bytes.length!==record.bytes || createHash("sha256").update(bytes).digest("hex")!==sha256)
      throw unavailable();
    return {id:source,ies:decodeIesUpload(bytes),verified:false,
      basis:"Task attachment "+source+". Match the catalog, optical configuration, output and control mode independently."};
  });
  return boundedStudy({...analyzeDesignStudy({method,shared,items:[{sources}]}),context:{uploads}});
}
