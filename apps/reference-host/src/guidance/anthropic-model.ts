/** One bounded Anthropic Messages call. Credentials never become diagnostic data. */
import type { GuidanceTimers } from "@dap/ai";
import {
  bindGuidancePrompt, decodeModelText, GuidanceProviderError, hostTimers, requestModelEnvelope, validateProviderConfig,
} from "./provider.js";
import type { GuidanceFetch, GuidancePromptModel } from "./provider.js";

export const ANTHROPIC_ENDPOINT = "https://api.anthropic.com/v1/messages";

export function createAnthropicModels({ apiKey, modelId = "claude-haiku-5-5", fetchImpl = fetch, timers = hostTimers }: {
  apiKey: unknown; modelId?: string; fetchImpl?: GuidanceFetch; timers?: GuidanceTimers;
}) {
  validateProviderConfig("ANTHROPIC_API_KEY", apiKey, modelId);
  const uiModel: GuidancePromptModel = {
    async generate(prompt) {
      const envelope = await requestModelEnvelope(signal => fetchImpl(ANTHROPIC_ENDPOINT, {
        method: "POST",
        signal,
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({
          model: modelId, max_tokens: 1024, temperature: 0, system: prompt.system,
          messages: [{ role: "user", content: prompt.user }],
        }),
      }), timers);
      const content = (envelope as { content?: unknown } | null)?.content;
      if (!Array.isArray(content)) throw new GuidanceProviderError("bad_envelope");
      const texts = content.filter((block): block is { type: string; text: string } =>
        block !== null && typeof block === "object" && block.type === "text" && typeof block.text === "string");
      if (!texts.length) throw new GuidanceProviderError("bad_envelope");
      const text = texts.map(block => block.text).join("").trim();
      if (text.includes(apiKey)) throw new GuidanceProviderError("bad_envelope");
      const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(text);
      return decodeModelText(fence ? fence[1]! : text, apiKey);
    },
  };
  return { model: bindGuidancePrompt(uiModel), uiModel, semanticUiModel: uiModel };
}
