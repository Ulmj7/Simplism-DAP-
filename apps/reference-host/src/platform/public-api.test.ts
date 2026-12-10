import { fastify } from "fastify";
import { expect, it, vi } from "vitest";
import type { TenantPool } from "../authoring/tenant-tx.js";
import { createGuidanceModels } from "../guidance/models.js";
import { registerWidget } from "./public-api.js";
import type { WidgetInstallation } from "./store.js";

const installation: WidgetInstallation = {
  tenantId: "b16b32e3-f425-4ece-87d0-8f30dfcedd83",
  applicationId: "48516d86-9bae-4425-a6c7-a9eface35dc8",
  installationId: "792a6c5a-378c-474b-bb84-e8626cc63f66",
  origin: "https://example.test",
  agentName: "Support",
  sessionEpoch: 1,
};

it("uses Luna for widget questions and checks selected IDs against the supplied candidates", async () => {
  const fetchImpl = vi.fn<typeof fetch>(async () => { throw new Error("Unexpected request"); });
  const guidance = createGuidanceModels({ DAP_GUIDANCE_MODEL: "openai", OPENAI_API_KEY: "widget-test-key" }, { fetchImpl });
  const pool = {
    connect: async () => ({
      query: async (sql: string) => ({ command: sql, rows: [], rowCount: 1 }),
      release() {},
    }),
  } as unknown as TenantPool;
  const app = fastify();
  registerWidget(app, {
    pool, guidance, sessionKey: "widget-test-session-signing-key-with-valid-length",
    platform: {
      resolve: async () => installation,
      connect: async () => {},
      documents: async () => [
        { id: "1", title: "Profile settings", content: "To edit your profile, open Settings." },
        { id: "2", title: "Billing", content: "Invoices are available on the billing page." },
        { id: "3", title: "Notifications", content: "Notification preferences are listed under Alerts." },
      ],
    } as unknown as Parameters<typeof registerWidget>[1]["platform"],
    applications: { get: async () => null } as unknown as Parameters<typeof registerWidget>[1]["applications"],
    walkthroughs: {} as Parameters<typeof registerWidget>[1]["walkthroughs"],
    resolver: {} as Parameters<typeof registerWidget>[1]["resolver"],
  });
  function replyWith(decision: object) {
    fetchImpl.mockResolvedValueOnce(Response.json({
      status: "completed",
      output: [{ type: "message", role: "assistant", status: "completed", content: [
        { type: "output_text", text: JSON.stringify({ decision }) },
      ] }],
    }));
  }
  try {
    const baseUrl = `/api/widget/v1/${installation.installationId}`;
    const bootstrap = await app.inject({ url: baseUrl + "/bootstrap", headers: { origin: installation.origin } });
    expect(bootstrap.statusCode).toBe(200);
    const headers = { origin: installation.origin, authorization: `Bearer ${bootstrap.json().session}` };
    const query = "Where can I open settings to edit my profile?";
    replyWith({ kind: "answer", answer: "Open Settings.", sources: ["doc-1.1"] });
    const ask = await app.inject({ method: "POST", url: baseUrl + "/ask", headers, payload: { query } });
    expect(ask.statusCode).toBe(200);
    expect(ask.json()).toEqual({ kind: "answer", answer: "Open Settings.", sources: [{ id: "doc-1", title: "Profile settings" }] });

    const candidates = [{ id: 1, kind: "element", role: "button", match: 100, invalid: false }];
    const assist = () => app.inject({ method: "POST", url: baseUrl + "/ui-assist", headers, payload: { query, candidates } });
    replyWith({ kind: "target", id: 1 });
    expect((await assist()).json()).toEqual({ kind: "target", id: 1 });
    replyWith({ kind: "target", id: 2 });
    expect((await assist()).json()).toEqual({ kind: "clarify" });
    expect(fetchImpl.mock.calls.map(([, init]) => JSON.parse(init!.body as string).text.format.name))
      .toEqual(["guidance", "ui_assist", "ui_assist"]);
  } finally {
    await app.close();
  }
});

it("uses semantic context to select reachable targets and filters workflow access before model calls", async () => {
  const { createHash, generateKeyPairSync, sign } = await import("node:crypto");
  const { uiTargetDigest } = await import("../studio/ui-map-guide.js");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const unsigned = [
    encode({ alg: "EdDSA" }),
    encode({ aud: installation.installationId, origin: installation.origin, role: "billing", iat: now, exp: now + 120 }),
  ].join(".");
  const roleToken = unsigned + "." + sign(null, Buffer.from(unsigned), privateKey).toString("base64url");
  const page = createHash("sha256").update("/").digest("hex");
  const menu = { page: "/", section: [], name: "Settings", role: "button", marker: null, guideLabel: "Тохиргоо" };
  const field = { page: "/", section: ["Treatments"], name: "Amount", role: "textbox", marker: "price.amount", guideLabel: "Үнэ", guideSection: "Эмчилгээ" };
  const map = {
    start: "home", limited: false,
    states: [{ id: "home", page: "/", targets: [menu] }, { id: "settings", page: "/", targets: [menu, field] }],
    transitions: [{ from: "home", to: "settings", status: "observed", action: { kind: "menu", target: menu, href: null } }],
  };
  const id = "wt-000000000101";
  const updatedAt = "2026-01-01T00:00:00.000Z";
  let revoked = false;
  const pool = {
    connect: async () => ({
      async query(sql: string, params?: unknown[]) {
        const rows = sql.includes("SELECT public_key") ? [{ key: pem, endpoint: "/api/dap/role" }]
          : sql.includes("DISTINCT ON") ? params?.[3] === "billing" && !revoked ? [{ guideId: id, version: updatedAt, successSignal: "price.saved" }] : []
          : sql.includes("FROM public.studio_ui_maps") && params?.[3] === "billing" ? [{ revision: 1, map }]
          : [];
        return { command: sql, rows, rowCount: rows.length || 1 };
      },
      release() {},
    }),
  } as unknown as TenantPool;
  const generate = vi.fn<(prompt: { user: string; system: string }) => Promise<unknown>>()
    .mockResolvedValue({ kind: "workflow", id });
  const registry = {
    routes: ["home"], postconditionNames: [],
    elements: [
      { id: "price.amount", route: "home", role: "textbox", privacy: "public", operations: ["input", "highlight"], label: "Price", description: "Treatment price" },
      { id: "price.save", route: "home", role: "button", privacy: "public", operations: ["click", "highlight"], label: "Save", description: "Save treatment price" },
    ],
  };
  const definition = {
    id, title: "Change treatment price", description: "Update the base fee", start: "amount",
    steps: [
      { id: "amount", kind: "guide", target: "price.amount", text: "Enter the price", wait: "input", next: "save" },
      { id: "save", kind: "guide", target: "price.save", text: "Save the price", wait: "click", next: "done" },
      { id: "done", kind: "complete", text: "Completed" },
    ],
  };
  const app = fastify();
  registerWidget(app, {
    pool, sessionKey: "widget-test-session-signing-key-with-valid-length", guidance: { semanticUiModel: { generate } },
    platform: { resolve: async () => installation, connect: async () => {} } as unknown as Parameters<typeof registerWidget>[1]["platform"],
    applications: { get: async () => ({ id: installation.applicationId, name: "Practice", enabled: true }) } as unknown as Parameters<typeof registerWidget>[1]["applications"],
    walkthroughs: { listPublished: async () => [{ id, applicationId: installation.applicationId, status: "published", definition, updatedAt }] } as unknown as Parameters<typeof registerWidget>[1]["walkthroughs"],
    resolver: { resolve: async () => ({ source: "studio-managed", registry, pages: { "/": "home" } }) } as unknown as Parameters<typeof registerWidget>[1]["resolver"],
  });
  try {
    const root = `/api/widget/v1/${installation.installationId}`;
    const bootstrap = await app.inject({ url: root + "/bootstrap", headers: { origin: installation.origin } });
    const headers = { origin: installation.origin, authorization: `Bearer ${bootstrap.json().session}` };
    const payload = { query: "Эмчилгээний төлбөрийг өөрчилмөөр байна", page, title: "Дадлагын эмнэлэг",
      controls: [{ id: uiTargetDigest(menu), role: "button", label: "Тохиргоо", section: "", marker: null }] };
    const request = (body: object, path = "") => app.inject({ method: "POST", url: root + "/ui-guide" + path, headers, payload: body });
    expect((await request(payload)).json()).toEqual({ kind: "unsupported" });
    expect(JSON.parse(generate.mock.calls[0]![0].user).workflows).toEqual([]);
    const workflow = (await request({ ...payload, roleToken })).json();
    expect(workflow).toMatchObject({ kind: "workflow", id, successSignal: "price.saved",
      steps: [{ marker: "price.amount", wait: "input" }, { marker: "price.save", wait: "click" }] });
    const modelInput = JSON.parse(generate.mock.calls[1]![0].user);
    expect(modelInput).toMatchObject({ question: payload.query, screen: payload.title,
      targets: expect.arrayContaining([{ id: uiTargetDigest(field), role: "textbox", label: "Үнэ", section: "Эмчилгээ", current: false }]) });
    expect(generate.mock.calls[1]![0].user).not.toContain("Amount");
    expect((await request({ guideId: id, version: workflow.version }, "/resume")).statusCode).toBe(404);
    expect((await request({ guideId: id, version: workflow.version, roleToken }, "/resume")).json()).toEqual(workflow);
    revoked = true;
    expect((await request({ guideId: id, version: workflow.version, roleToken }, "/resume")).statusCode).toBe(404);
    generate.mockResolvedValueOnce({ kind: "target", id: uiTargetDigest(field) });
    expect((await request({ ...payload, roleToken })).json()).toMatchObject({ kind: "route", steps: [
      { kind: "menu", target: uiTargetDigest(menu) }, { kind: "target", target: uiTargetDigest(field) },
    ] });
    generate.mockResolvedValueOnce({ kind: "clarify" });
    expect((await request({ ...payload, roleToken })).json()).toEqual({ kind: "clarify" });
    generate.mockRejectedValueOnce(new Error("timeout"));
    expect((await request({ ...payload, roleToken })).statusCode).toBe(503);
    expect((await request({ ...payload, controls: [{ ...payload.controls[0], value: "Patient data" }] })).statusCode).toBe(422);
  } finally {
    await app.close();
  }
});
