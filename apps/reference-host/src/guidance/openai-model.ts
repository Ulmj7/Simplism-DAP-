import type { GuidanceTimers } from "@dap/ai";
import { z } from "zod";
import {
  bindGuidancePrompt, decodeModelText, GuidanceProviderError, hostTimers, requestModelEnvelope, validateProviderConfig,
} from "./provider.js";
import type { GuidanceFetch, GuidancePromptModel } from "./provider.js";

const endpoint = "https://api.openai.com/v1/responses";

function objectSchema(properties: Record<string, object>) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

const text = { type: "string" };
const kind = (value: string) => ({ type: "string", enum: [value] });
// Structured Outputs requires an object at the root. Wrap the decision union for transport.
const guidanceSchema = objectSchema({
  decision: {
    anyOf: [
      objectSchema({ kind: kind("start_walkthrough"), walkthroughId: text }),
      objectSchema({ kind: kind("answer"), answer: text, sources: { type: "array", items: text } }),
      objectSchema({ kind: kind("clarify"), message: text }),
      objectSchema({ kind: kind("unsupported"), message: text }),
    ],
  },
});
const uiAssistSchema = objectSchema({
  decision: {
    anyOf: [
      objectSchema({ kind: kind("target"), id: { type: "integer" } }),
      objectSchema({ kind: kind("clarify") }),
    ],
  },
});
const semanticUiSchema = objectSchema({
  decision: {
    anyOf: [
      objectSchema({ kind: kind("target"), id: text, message: text }),
      objectSchema({ kind: kind("next"), id: text, wait: { type: "string", enum: ["click", "input"] }, message: text }),
      objectSchema({ kind: kind("finish"), id: text, message: text }),
      objectSchema({ kind: kind("workflow"), id: text, message: text }),
      objectSchema({ kind: kind("overview") }),
      objectSchema({ kind: kind("clarify"), ids: { type: "array", items: text }, message: text }),
      objectSchema({ kind: kind("answer"), answer: text, scope: { type: "string", enum: ["general", "application"] },
        sources: { type: "array", items: text } }),
      objectSchema({ kind: kind("unsupported") }),
    ],
  },
});

const envelopeSchema = z.object({
  status: z.literal("completed"),
  output: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("reasoning") }),
    z.object({
      type: z.literal("message"),
      role: z.literal("assistant"),
      status: z.literal("completed"),
      content: z.array(z.object({ type: z.literal("output_text"), text: z.string() })).min(1),
    }),
  ])),
});
const wrapperSchema = z.strictObject({ decision: z.unknown() });

export function createOpenAiModels({ apiKey: configuredKey, modelId = "gpt-6-luna", fetchImpl = fetch, timers = hostTimers }: {
  apiKey: unknown; modelId?: string; fetchImpl?: GuidanceFetch; timers?: GuidanceTimers;
}) {
  validateProviderConfig("OPENAI_API_KEY", configuredKey, modelId);
  const apiKey = configuredKey;

  function promptModel(name: string, schema: object): GuidancePromptModel {
    return {
      async generate(prompt) {
        const envelope = await requestModelEnvelope(signal => fetchImpl(endpoint, {
          method: "POST",
          redirect: "error",
          signal,
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({
            model: modelId,
            instructions: prompt.system + '\nPut the decision JSON in the "decision" field of the response schema.',
            input: prompt.user,
            store: false,
            reasoning: { effort: "none" },
            max_output_tokens: 1024,
            text: { format: { type: "json_schema", name, strict: true, schema } },
          }),
        }), timers);
        const response = envelopeSchema.safeParse(envelope);
        if (!response.success) throw new GuidanceProviderError("bad_envelope");
        const messages = response.data.output.filter(item => item.type === "message");
        if (messages.length !== 1) throw new GuidanceProviderError("bad_envelope");
        const output = messages[0]!.content.map(part => part.text).join("").trim();
        const wrapper = wrapperSchema.safeParse(decodeModelText(output, apiKey));
        if (!wrapper.success) throw new GuidanceProviderError("bad_envelope");
        return wrapper.data.decision;
      },
    };
  }

  return {
    model: bindGuidancePrompt(promptModel("guidance", guidanceSchema)),
    uiModel: promptModel("ui_assist", uiAssistSchema),
    semanticUiModel: promptModel("semantic_ui_guide", semanticUiSchema),
  };
}
