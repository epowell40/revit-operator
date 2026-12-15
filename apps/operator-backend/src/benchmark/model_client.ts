import { createOpenAiClient, resolveOpenAiApiKey } from "../openai_client.js";
import { finalResponseText } from "../openai_response_text.js";
import { normalizeUsageFromResponse } from "./cost.js";
import type { BenchmarkModelClient, BenchmarkModelRequest, BenchmarkModelResponse } from "./types.js";

export class OpenAiResponsesBenchmarkClient implements BenchmarkModelClient {
  async createResponse(request: BenchmarkModelRequest): Promise<BenchmarkModelResponse> {
    const apiKey = resolveOpenAiApiKey();
    if (!apiKey) {
      throw new Error("OPERATOR_OPENAI_API_KEY (or OPENAI_API_KEY) is not set.");
    }

    const client = createOpenAiClient(apiKey);
    const response = await client.responses.create({
      model: request.model,
      ...(request.reasoning !== "none" ? { reasoning: { effort: request.reasoning } } : {}),
      instructions: request.system_prompt,
      input: request.user_prompt,
      metadata: request.metadata
    } as any);

    const outputText = finalResponseText(response);
    return {
      model: request.model,
      output_text: outputText,
      raw_response: response,
      usage: normalizeUsageFromResponse(response, `${request.system_prompt}\n${request.user_prompt}`, outputText),
      response_id: typeof (response as any)?.id === "string" ? (response as any).id : null
    };
  }
}
