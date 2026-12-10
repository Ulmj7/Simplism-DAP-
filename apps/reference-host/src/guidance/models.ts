import type { GuidanceModel, GuidanceTimers } from "@dap/ai";
import type { Environment } from "../config.js";
import { createAnthropicModels } from "./anthropic-model.js";
import { createOpenAiModels } from "./openai-model.js";
import { GuidanceConfigError } from "./provider.js";
import type { GuidanceFetch, GuidancePromptModel } from "./provider.js";

export interface GuidanceModels {
  readonly model?: GuidanceModel;
  readonly uiModel?: GuidancePromptModel;
  readonly semanticUiModel?: GuidancePromptModel;
}

export function createGuidanceModels(env: Environment, {
  defaultProvider = env.OPENAI_API_KEY ? "openai" : env.ANTHROPIC_API_KEY ? "anthropic" : undefined, fetchImpl, timers,
}: {
  defaultProvider?: "fake" | "anthropic" | "openai";
  fetchImpl?: GuidanceFetch | undefined;
  timers?: GuidanceTimers;
} = {}): GuidanceModels {
  const provider = env.DAP_GUIDANCE_MODEL || defaultProvider;
  const options = {
    ...(env.DAP_GUIDANCE_MODEL_ID ? { modelId: env.DAP_GUIDANCE_MODEL_ID } : {}),
    ...(fetchImpl ? { fetchImpl } : {}),
    ...(timers ? { timers } : {}),
  };
  switch (provider) {
    case undefined:
    case "fake":
      // Only the dev guidance API uses the fake fixture. Widget AI routes stay unavailable.
      return {};
    case "anthropic":
      return createAnthropicModels({ apiKey: env.ANTHROPIC_API_KEY, ...options });
    case "openai":
      return createOpenAiModels({ apiKey: env.OPENAI_API_KEY, ...options });
    default:
      throw new GuidanceConfigError("DAP_GUIDANCE_MODEL must be fake, anthropic, or openai");
  }
}
