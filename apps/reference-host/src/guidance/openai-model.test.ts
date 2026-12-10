import { expect, it, vi } from "vitest";
import { createOpenAiModels } from "./openai-model.js";

const key = "mock-openai-key";
const prompt = { system: "Choose a target", user: "Target 1" };
const decision = { kind: "target", id: 1 };
const content = (block: object) => [{ type: "message", role: "assistant", status: "completed", content: [block] }];
const output = (text: string, status = "completed") => Response.json({
  status, output: content({ type: "output_text", text }),
});
const make = (fetchImpl: typeof fetch) => createOpenAiModels({ apiKey: key, fetchImpl }).uiModel;

it("selects the fixed Responses endpoint, Luna model and strict output format", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => output(JSON.stringify({ decision })));
  await expect(make(fetcher).generate(prompt)).resolves.toEqual(decision);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0]!;
  expect(url).toBe("https://api.openai.com/v1/responses");
  expect(init).toMatchObject({ method: "POST", redirect: "error", headers: { authorization: `Bearer ${key}` } });
  const body = JSON.parse(init!.body as string);
  expect(body).toMatchObject({
    model: "gpt-6-luna", input: prompt.user, store: false,
    text: { format: { type: "json_schema", strict: true, name: "ui_assist", schema: {
      type: "object", required: ["decision"], additionalProperties: false,
    } } },
  });
  expect(body.instructions).toContain(prompt.system);
  expect(body).not.toHaveProperty("tools");
  expect(JSON.stringify(body)).not.toContain(key);
});

it.each([
  ["429", () => new Response(key, { status: 429 }), "http_status"],
  ["invalid JSON", () => output("not JSON"), "bad_envelope"],
  ["incomplete", () => output(JSON.stringify({ decision }), "incomplete"), "bad_envelope"],
  ["refusal", () => Response.json({ status: "completed", output: content({ type: "refusal", refusal: key }) }), "bad_envelope"],
  ["oversized body", () => new Response("x".repeat(65_537)), "bad_envelope"],
  ["key echo", () => output(JSON.stringify({ decision: { ...decision, data: key } })), "bad_envelope"],
] as const)("%s is a sanitized provider error", async (_scenario, response, code) => {
  const fetcher = vi.fn<typeof fetch>(async () => response());
  await expect(make(fetcher).generate(prompt)).rejects.toMatchObject({ code, message: `Guidance provider: ${code}` });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("settles on deadline and aborts the HTTP request", async () => {
  vi.useFakeTimers();
  try {
    const fetcher = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
    const rejected = expect(make(fetcher).generate(prompt)).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(7000);
    await rejected;
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
