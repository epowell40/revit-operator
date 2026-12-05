import { createHash } from 'node:crypto';

/** Host-only adapter contract. Never construct this from model/tool JSON. The
 * adapter must obtain observations from the actual application/native receipt,
 * and implement compare-and-send for the exact observed draft. This module is
 * not a coordinate-click classifier or a mail provider integration. */
export type DeliveryBinding = { assignment_id: string; session_id: string; run_id: string; generation: number };
type FileIdentity = { path: string; sha256: string; size: number };
export type DeliveryArtifact = { role: string; path: string; filename: string };
export type ArtifactSaveObservation = {
  binding: DeliveryBinding; save_id: string; read_id: string; editor_revision: string;
  save_sequence: number; read_sequence: number;
  save_completed: boolean; editor_modified: boolean; pending_dialog: boolean;
  content_verified: boolean; saved: FileIdentity; reopened: FileIdentity; bytes: Uint8Array;
};
export type DeliveryIntent = {
  from: string; to: readonly string[]; cc: readonly string[]; bcc: readonly string[];
  subject: string; body: string; artifacts: readonly DeliveryArtifact[];
};
type AttachmentIdentity = { filename: string; sha256: string; size: number };
export type DraftObservation = {
  binding: DeliveryBinding; draft_id: string; revision: string; from: string;
  to: readonly string[]; cc: readonly string[]; bcc: readonly string[];
  subject: string; body: string; attachments: readonly AttachmentIdentity[];
};
export type DeliveryHost = {
  /** Trusted filesystem/remote-host policy, never inferred from backend OS. */
  artifactPathKey(path: string): string;
  assertCurrentControl(binding: DeliveryBinding): Promise<void>;
  observeSavedArtifact(artifact: DeliveryArtifact, binding: DeliveryBinding): Promise<ArtifactSaveObservation | null>;
  observeDraft(binding: DeliveryBinding): Promise<DraftObservation>;
  /** Must recheck draft, target, artifact and editor revisions at dispatch;
   * reject changes, never fall back to an unguarded coordinate click. */
  compareAndSend(expected: DraftObservation, artifacts: readonly ArtifactCommitCondition[], binding: DeliveryBinding): Promise<{ message_id: string }>;
  /** Independent received/sent bytes, not the send call's own assertion. */
  observeDeliveredMessage(messageId: string, binding: DeliveryBinding): Promise<(DraftObservation & {message_id:string}) | null>;
};
type ArtifactCommitCondition = FileIdentity & { save_id: string; editor_revision: string };
function fail(code: string): never { throw Error(code); }
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const sameBinding = (a: DeliveryBinding, b: DeliveryBinding) =>
  a && b && ['assignment_id','session_id','run_id','generation'].every(k => a[k as keyof DeliveryBinding] === b[k as keyof DeliveryBinding]);
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const sameFile = (a: FileIdentity, b: FileIdentity, pathKey: (path:string)=>string) => a && b && text(a.path) && text(b.path)
  && pathKey(a.path) === pathKey(b.path) && /^[a-f0-9]{64}$/.test(a.sha256)
  && a.sha256 === b.sha256 && Number.isSafeInteger(a.size) && a.size > 0 && a.size === b.size;
const sameList = (a: readonly string[], b: readonly string[]) => Array.isArray(a) && Array.isArray(b)
  && a.length === b.length && [...a].sort().every((v,i) => v === [...b].sort()[i]);

export function createDesktopDeliveryObligation(bindingValue: DeliveryBinding, intentValue: DeliveryIntent, host: DeliveryHost) {
  const binding = structuredClone(bindingValue), intent = structuredClone(intentValue);
  const pathKey = (path: string): string => {
    if (!text(path) || typeof host.artifactPathKey !== 'function') fail('delivery_path_identity_required');
    const key = host.artifactPathKey(path);
    if (!text(key)) fail('delivery_path_identity_required');
    return key;
  };
  if (!['assignment_id','session_id','run_id'].every(k => text(binding[k as keyof DeliveryBinding]))
    || !Number.isSafeInteger(binding.generation) || binding.generation < 1
    || !text(intent.from) || !text(intent.subject) || !text(intent.body) || !intent.to?.length
    || ![intent.to,intent.cc,intent.bcc].every(a => Array.isArray(a) && a.every(text))
    || !intent.artifacts?.length || intent.artifacts.some(a => !text(a.role) || !text(a.path) || !text(a.filename))
    || new Set(intent.artifacts.map(a => a.role)).size !== intent.artifacts.length
    || new Set(intent.artifacts.map(a => pathKey(a.path))).size !== intent.artifacts.length
    || new Set(intent.artifacts.map(a => a.filename)).size !== intent.artifacts.length) fail('delivery_intent_invalid');
  let state: 'unverified'|'checking'|'send_pending'|'sent_unverified'|'verified'|'unknown' = 'unverified';
  let messageId: string | null = null;
  let expectedAttachments: AttachmentIdentity[] = [];
  const matchesMessage = (draft: DraftObservation) => draft && sameBinding(draft.binding,binding)
    && draft.from === intent.from && sameList(draft.to,intent.to) && sameList(draft.cc,intent.cc) && sameList(draft.bcc,intent.bcc)
    && draft.subject === intent.subject && draft.body === intent.body
    && Array.isArray(draft.attachments) && draft.attachments.length === expectedAttachments.length
    && expectedAttachments.every(e => draft.attachments.filter(a => a.filename === e.filename
      && a.sha256 === e.sha256 && a.size === e.size).length === 1);
  return Object.freeze({
    status: () => ({ state, message_id: messageId, delivery_verified: state === 'verified' }),
    async deliver() {
      if (state !== 'unverified') fail('delivery_attempt_already_started');
      state = 'checking';
      try {
        await host.assertCurrentControl(structuredClone(binding));
        const checked: AttachmentIdentity[] = [];
        const conditions: ArtifactCommitCondition[] = [];
        for (const artifact of intent.artifacts) {
          const observation = await host.observeSavedArtifact(structuredClone(artifact),structuredClone(binding));
          if (!observation || !sameBinding(observation.binding,binding)
            || !text(observation.save_id) || !text(observation.read_id) || !text(observation.editor_revision) || observation.save_id === observation.read_id
            || !Number.isSafeInteger(observation.save_sequence) || observation.save_sequence < 1
            || !Number.isSafeInteger(observation.read_sequence) || observation.read_sequence <= observation.save_sequence
            || observation.save_completed !== true || observation.editor_modified !== false || observation.pending_dialog !== false
            || observation.content_verified !== true || !sameFile(observation.saved,observation.reopened,pathKey)
            || pathKey(observation.saved.path) !== pathKey(artifact.path) || !(observation.bytes instanceof Uint8Array)
            || observation.bytes.byteLength !== observation.saved.size || digest(observation.bytes) !== observation.saved.sha256)
            fail('delivery_current_save_and_readback_required');
          checked.push({filename:artifact.filename,sha256:observation.saved.sha256,size:observation.saved.size});
          conditions.push({...observation.saved,save_id:observation.save_id,editor_revision:observation.editor_revision});
        }
        expectedAttachments = checked;
        const draft = structuredClone(await host.observeDraft(structuredClone(binding)));
        if (!matchesMessage(draft) || !text(draft.draft_id) || !text(draft.revision)) fail('delivery_draft_mismatch');
        await host.assertCurrentControl(structuredClone(binding));
        // Once admitted to the adapter, any thrown/absent receipt is unknown.
        // No automatic repeat, optimistic completion, or clearing of outcomes.
        state = 'send_pending';
        const sent = await host.compareAndSend(draft,conditions,structuredClone(binding));
        if (!sent || !text(sent.message_id)) fail('delivery_send_receipt_missing');
        messageId = sent.message_id;
        state = 'sent_unverified';
        return { message_id: messageId, delivery_verified: false };
      } catch (error) {
        state = state === 'send_pending' ? 'unknown' : 'unverified';
        throw error;
      }
    },
    async verifyDelivery() {
      if (state !== 'sent_unverified' || !messageId) fail('delivery_independent_receipt_required');
      await host.assertCurrentControl(structuredClone(binding));
      const delivered = await host.observeDeliveredMessage(messageId,structuredClone(binding));
      if (!delivered || delivered.message_id !== messageId || !matchesMessage(delivered)) fail('delivery_received_content_mismatch');
      state = 'verified';
      return { message_id: messageId, delivery_verified: true };
    }
  });
}
