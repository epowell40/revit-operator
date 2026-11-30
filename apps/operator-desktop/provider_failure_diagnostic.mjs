// Content-free troubleshooting only. Never retry, usage or effect authority.
export function safeProviderFailureDiagnostic(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const pick = (v, allowed) => allowed.includes(v) ? v : null;
  const kinds = ['timeout','connection','aborted','http','response_parse','unclassified'];
  const reasons = ['computer_multiple_image_inputs','missing_reasoning_item','missing_tool_output',
    'unexpected_tool_output','previous_response_unavailable','context_limit','invalid_image','unsupported_parameter','unclassified'];
  const codes = ['ECONNRESET','ECONNREFUSED','ENOTFOUND','EAI_AGAIN','ETIMEDOUT',
    'UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET',
    'CERT_HAS_EXPIRED','DEPTH_ZERO_SELF_SIGNED_CERT','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID'];
  return {
    status: Number.isInteger(value.status) && value.status >= 400 && value.status <= 599 ? value.status : null,
    type: pick(value.type,['invalid_request_error','authentication_error','permission_error','rate_limit_error','server_error']),
    reason: pick(value.reason,reasons) ?? 'unclassified',
    parameter: typeof value.parameter === 'string' && /^(?:input|tools|previous_response_id|context_management|model|reasoning)(?:\[\d{1,5}\]|\.(?:content|type|image_url|output|call_id|name|parameters|compact_threshold|effort)){0,6}$/.test(value.parameter) ? value.parameter : null,
    request_id: typeof value.request_id === 'string' && /^req_[A-Za-z0-9]{1,96}$/.test(value.request_id) ? value.request_id : null,
    failure_kind: pick(value.failure_kind,kinds) ?? 'unclassified',
    transport_code: pick(value.transport_code,codes)
  };
}
