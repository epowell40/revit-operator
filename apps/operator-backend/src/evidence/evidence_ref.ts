export const EVIDENCE_REF_SCHEMA = "revit-operator.evidence-ref.v1" as const;
export const EVIDENCE_PROJECTION_SCHEMA = "revit-operator.evidence-projection.v1" as const;
export const EVIDENCE_RETRIEVAL_SCHEMA = "revit-operator.evidence-retrieval.v1" as const;
export const EVIDENCE_TELEMETRY_SCHEMA = "revit-operator.evidence-telemetry.v1" as const;
// Same decoded-image bound as native MCP captures; text selections stay at1MiB.
export const MAX_RETAINED_IMAGE_BYTES_V1 = 5 * 1024 * 1024;

export type EvidenceTrustLevel =
  | "untrusted_caller"
  | "host_observed"
  | "trusted_projection"
  | "authoritative_native"
  | "authoritative_readback";

export type EvidenceVerificationRelevance = "none" | "supporting" | "required" | "authoritative";

export type EvidenceScope = {
  session_id: string;
  assignment_id?: string | null;
  run_id?: string | null;
  attempt_id?: string | null;
  generation?: number | null;
};

export type EvidenceRelationship = {
  evidence_id: string;
  relation: "parent" | "derived_from" | "before" | "after" | "receipt_for" | "capture_for";
};

export type EvidenceRefV1 = {
  schema: typeof EVIDENCE_REF_SCHEMA;
  evidence_id: string;
  content_hash: string;
  byte_count: number;
  media_type: string;
  source: string;
  trust_level: EvidenceTrustLevel;
  assignment_id: string | null;
  run_id: string | null;
  attempt_id: string | null;
  generation: number | null;
  session_id: string;
  target_scope: string[];
  bounded_summary: string;
  key_typed_facts: Record<string, string | number | boolean | null>;
  /** Internal storage path. Large JSON objects may be gzip-compressed; use the
   * evidence reader to recover and hash-check the original logical bytes. */
  artifact_location: string;
  redaction_status: "not_needed" | "screened";
  secret_screening_status: "passed";
  created_at_utc: string;
  verification_relevance: EvidenceVerificationRelevance;
  relationships: EvidenceRelationship[];
};

export type EvidenceProjectionV1 = {
  schema: typeof EVIDENCE_PROJECTION_SCHEMA;
  evidence_id: string;
  content_hash: string;
  byte_count: number;
  media_type: string;
  source: string;
  trust_level: EvidenceTrustLevel;
  effect_state: "none" | "unknown" | "applied" | null;
  assignment_id: string | null;
  run_id: string | null;
  attempt_id: string | null;
  generation: number | null;
  target_scope: string[];
  key_counts: Record<string, number>;
  key_facts: Record<string, string | number | boolean | null>;
  // Exact small native JSON payload, retained with the same evidence identity.
  // Its presence does not change observation class or prove inventory coverage.
  inline_payload?: unknown;
  /** Exact supporting calculation or schema. Never a native observation. */
  supporting_study?: {
    schema: 'operator.supporting-study.v1';
    usage: string;
    value: Record<string, unknown>;
  };
  /** Existing paged work records, not native evidence or completion authority. */
  work_plan_status?: Record<string, unknown>;
  /** Host documentation only: not eligible for task completion or verification. */
  tool_documentation?: import("./tool_documentation_projection.js").ToolDocumentationProjection;
  /** Observed native topology presentation; raw evidence remains authoritative. */
  connector_graph?: import("./connector_graph_projection.js").ConnectorGraphProjection;
  /** Screened, scoped helper claims for iteration; never native or completion proof. */
  helper_findings?: import("./scoped_helper_projection.js").ScopedHelperFindings;
  /** Host-attached, model-only supporting review feedback. Never native proof.
   * Full raw review and images remain in their scoped evidence artifacts. */
  visual_work_review?: {
    schema: "operator.visual_work_review_feedback.v1";
    source_evidence_id: string;
    authority: "supporting_visual_assessment";
    native_postcondition_verified: false;
    whole_task_verified: false;
    state: string;
    checks: Array<{ id: string; expected: string; status: string; observed: string; correction: string }>;
    coverage: { total: number; returned: number; complete: boolean; next_start: number | null };
    retrieval: { evidence_id: string; checks_path: string; reason_path: string; full_context_path: string };
  };
  before_hash: string | null;
  after_hash: string | null;
  diagnostics: string[];
  artifact_ref: string;
  verification_relevance: EvidenceVerificationRelevance;
  additional_evidence: boolean;
  retrieval: {
    tool_name: "operator_retrieve_evidence";
    selector_forms: string[];
    max_bytes: number;
  };
  projected_bytes: number;
  truncated: boolean;
};

export type EvidenceStoreInput = {
  scope: EvidenceScope;
  source: string;
  media_type?: string;
  trust_level: EvidenceTrustLevel;
  target_scope?: string[];
  bounded_summary?: string;
  verification_relevance?: EvidenceVerificationRelevance;
  relationships?: EvidenceRelationship[];
  raw: Buffer | string | unknown;
};

export type EvidenceStoreResult = {
  ref: EvidenceRefV1;
  projection: EvidenceProjectionV1;
  stored_unique_bytes: number;
  duplicate_bytes_avoided: number;
};

export type EvidenceRetrievalRequest = {
  schema?: typeof EVIDENCE_RETRIEVAL_SCHEMA;
  evidence_id: string;
  scope: EvidenceScope;
  fields?: string[];
  item_range?: import("@revitoperator/assignment-kernel-v2-contracts").EvidenceItemRangeV1;
  text_range?: { start: number; length: number; path?: string };
  target_subset?: string[];
  image?: true;
  max_bytes?: number;
  purpose: string;
};

export type EvidenceRetrievalResult = {
  schema: typeof EVIDENCE_RETRIEVAL_SCHEMA;
  evidence_ref: EvidenceRefV1;
  selection: unknown;
  returned_bytes: number;
  complete: boolean;
  text_pagination?: {path:string;start:number;requested_length:number;returned_utf8_bytes:number;total_utf8_bytes:number;
    next_start:number|null;has_more:boolean;field_complete:boolean;byte_limited:boolean};
  image_byte_count?: number;
  image_byte_limit?: number;
  pagination?: { path: string; start: number; requested_count: number; returned_count: number; total_items: number;
    has_more: boolean; next_start: number | null; byte_limited: boolean; requested_rows_complete: boolean;
    source_rows_exhausted: boolean; fields?: string[]; row_projection?: "selected_fields";
    selection_query?: {cursor_basis:"selected_rank";source_total_items:number;matched_total_items:number;scanned_retained_rows:number;
      retained_scan_complete:boolean;non_comparable_filter_rows:number;unavailable_numeric_order_rows:number;selected_rows_exhausted:boolean;
      filters?:readonly import("@revitoperator/assignment-kernel-v2-contracts").EvidenceScalarFilterV1[];
      orderBy?:import("@revitoperator/assignment-kernel-v2-contracts").EvidenceNumericOrderV1} };
  missing_fields?: string[];
  selection_origins?: Record<string, "payload" | "deterministic_projection">;
};

export type EvidenceTelemetryEventV1 = {
  schema: typeof EVIDENCE_TELEMETRY_SCHEMA;
  recorded_at_utc: string;
  session_id: string;
  assignment_id: string | null;
  model_call_id: string | null;
  source: string;
  raw_evidence_bytes_produced: number;
  unique_evidence_bytes_stored: number;
  projected_bytes_sent: number;
  duplicate_bytes_avoided: number;
  evidence_items_expanded: number;
  budget_events: number;
  estimated_model_tokens_avoided: number | null;
};
