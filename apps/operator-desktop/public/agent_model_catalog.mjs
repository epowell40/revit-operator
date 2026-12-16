/** Explicit UI choices. Unknown names must not silently select another model. */
export const agentModelIds = Object.freeze([
  'gpt-5.6-sol', 'gpt-6.1-sol', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-astra',
  'gpt-6-luna', 'gpt-5.6-terra', 'gpt-5.6-luna',
  'gemini-4-neon', 'gemini-4-carbon', 'claude-opus-5-5'
]);

export function isOptionalProviderModel(model) {
  return ['gemini-4-neon', 'gemini-4-carbon', 'claude-opus-5-5'].includes(model);
}

export function agentModelRequiresReasoning(model) {
  return model === 'gpt-6.3-astra' || model === 'gpt-6.1-sol' || model === 'gpt-6.2-sol' || isOptionalProviderModel(model);
}

export function normalizeAgentModel(value, fallback) {
  const model = String(value ?? '').trim();
  return agentModelIds.includes(model) ? model : fallback;
}
