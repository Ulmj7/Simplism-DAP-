import { fitRequestToBudget } from "@dap/ai";
import type { GuidanceModel, GuidanceTimers } from "@dap/ai";

export type GuidanceFetch = typeof globalThis["fetch"];
export type GuidancePrompt = { readonly system: string; readonly user: string };
export interface GuidancePromptModel {
  generate(prompt: GuidancePrompt): Promise<unknown>;
}

export type ProviderCode = "network" | "timeout" | "http_status" | "bad_envelope" | "empty_response" | "fit_mismatch";
export class GuidanceConfigError extends Error {}
export class GuidanceProviderError extends Error {
  constructor(readonly code: ProviderCode) {
    super(`Guidance provider: ${code}`);
    this.name = "GuidanceProviderError";
  }
}

export const hostTimers: GuidanceTimers = {
  set(callback, ms) {
    const handle = setTimeout(callback, ms);
    return () => clearTimeout(handle);
  },
};

export function validateProviderConfig(keyName: string, apiKey: unknown, modelId: string): asserts apiKey is string {
  if (typeof apiKey !== "string" || !/^[\x21-\x7e]{1,4096}$/.test(apiKey)) {
    throw new GuidanceConfigError(`${keyName} must be non-empty printable text without whitespace`);
  }
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(modelId)) throw new GuidanceConfigError("DAP_GUIDANCE_MODEL_ID is invalid");
}

export function bindGuidancePrompt(model: GuidancePromptModel): GuidanceModel {
  return {
    async generate(request) {
      const fitted = fitRequestToBudget(request);
      if (!fitted.ok || JSON.stringify(fitted.request) !== JSON.stringify(request)) {
        throw new GuidanceProviderError("fit_mismatch");
      }
      return model.generate(fitted.prompt);
    },
  };
}

async function readEnvelope(response: Response, controller: AbortController): Promise<unknown> {
  if (!response.body) throw new GuidanceProviderError("bad_envelope");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(65_536);
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if (size + next.value.byteLength > bytes.length) {
        controller.abort();
        void reader.cancel().catch(() => {});
        throw new GuidanceProviderError("bad_envelope");
      }
      bytes.set(next.value, size);
      size += next.value.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size))) as unknown;
  } finally {
    reader.releaseLock();
  }
}

/** One bounded HTTP call. Provider response bodies and dependency errors never reach diagnostics. */
export async function requestModelEnvelope(
  send: (signal: AbortSignal) => Promise<Response>,
  timers: GuidanceTimers,
): Promise<unknown> {
  const controller = new AbortController();
  let expired = false;
  let cancel = () => {};
  const operation = async () => {
    let response: Response;
    try {
      response = await send(controller.signal);
    } catch {
      throw new GuidanceProviderError(expired ? "timeout" : "network");
    }
    if (!response.ok) throw new GuidanceProviderError("http_status");
    try {
      return await readEnvelope(response, controller);
    } catch {
      throw new GuidanceProviderError(expired ? "timeout" : "bad_envelope");
    }
  };

  try {
    let armed = false;
    const deadline = new Promise<never>((_, reject) => {
      const handle = timers.set(() => {
        expired = true;
        controller.abort();
        reject(new GuidanceProviderError("timeout"));
      }, 7000);
      if (typeof handle !== "function") {
        reject(new GuidanceProviderError("network"));
        return;
      }
      cancel = handle;
      armed = true;
    });
    if (!armed || expired) return await deadline;
    return await Promise.race([deadline, operation()]);
  } catch (error) {
    if (error instanceof GuidanceProviderError) throw error;
    throw new GuidanceProviderError(expired ? "timeout" : "network");
  } finally {
    controller.abort();
    try { cancel(); } catch { /* Timer cleanup never exposes a dependency error. */ }
  }
}

export function decodeModelText(text: string, apiKey: string): unknown {
  if (text.includes(apiKey)) throw new GuidanceProviderError("bad_envelope");
  if (!text) throw new GuidanceProviderError("empty_response");
  let decoded: unknown;
  try { decoded = JSON.parse(text) as unknown; } catch { return text; }
  if (JSON.stringify(decoded).includes(JSON.stringify(apiKey).slice(1, -1))) {
    throw new GuidanceProviderError("bad_envelope");
  }
  return decoded;
}
