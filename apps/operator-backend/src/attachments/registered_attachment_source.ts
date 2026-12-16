import path from "node:path";
import {createHash} from "node:crypto";
import {findSessionUploadById} from "./upload_index.js";
import {readLocalWorkspaceFile} from "./inline_images.js";
import {getWorkspaceRoot} from "../workspace.js";

/** A conversation upload is not evidence that a particular task may use it. */
export function redirectSpecialistAttachment(mime:string|undefined){
  if(mime==="application/x-ies")
    throw Error("Keep the original .ies. No paste, rename or text read is needed. For a current Desktop task attachment, use operator_design_study method lighting_grid with iesAttachmentIds=[attachment_id] and shared fixtures (source ies/1) and pointsFt. If deferred, use native__describe_tool then native__invoke on Desktop or tool search in Codex.");
  const office=mime==="application/vnd.openxmlformats-officedocument.wordprocessingml.document" ? "read_word"
    : mime==="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ? "read_excel" : "";
  if(office)
    throw Error("For a content preview, look up "+office+" via native__describe_tool then native__invoke on Desktop or tool search in Codex. If available, pass only this task's supplied registered relative_path as filePath. Never invent a path. "+
      (office==="read_excel"?"Rows only. Use the workbook inspection_hint for formulas and source verification.":"Extracted text alone cannot verify layout or import a specification."));
}

/** Current host-owned conversation + immutable upload namespace, never a caller path. */
export function readRegisteredAttachmentSource(sessionId:string,attachmentId:string){
  if(!sessionId.trim()||sessionId.length>300)throw Error("No current conversation is bound to the attachment read.");
  if(!/^[A-Za-z0-9_-]{1,160}$/.test(attachmentId))throw Error("A registered attachment ID is required, not a path.");
  const record=findSessionUploadById(sessionId,attachmentId);
  if(!record)throw Error("This attachment is not registered in the current conversation. Use an ID from its uploaded attachments.");
  const relative=record.relative_path??"";
  if(!/^artifacts\/uploads\/[^/\\]+$/.test(relative)||relative.includes(":"))throw Error("The registered attachment path is invalid.");
  if(!/^[a-f0-9]{64}$/i.test(record.sha256??""))throw Error("The attachment has no immutable upload hash; upload the intended version again.");
  redirectSpecialistAttachment(record.mime);
  const bytes=readLocalWorkspaceFile(path.resolve(getWorkspaceRoot(),relative),32*1024*1024);
  if(!bytes)throw Error("Cannot safely read this attachment within the 32 MiB limit.");
  const sha256=createHash("sha256").update(bytes).digest("hex");
  if(sha256!==record.sha256!.toLowerCase())throw Error("The attachment changed since upload; upload the intended version again.");
  return{bytes,sha256,record,relativePath:relative};
}
