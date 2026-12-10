// npm run typecheck && node scripts/widget-guidance-smoke.mjs
// Set DAP_GUIDE_SMOKE_LIVE=1 and load provider variables to exercise the real model with synthetic data.
import assert from "node:assert/strict";
import { fastify } from "fastify";
import { chromium } from "playwright-core";
import { registerWidget } from "../apps/reference-host/dist/platform/public-api.js";
import { createGuidanceModels } from "../apps/reference-host/dist/guidance/models.js";
import { readWidgetAsset } from "../apps/reference-host/dist/platform/installation-servers.js";

const origin = "http://localhost:32147";
const installation = {
  installationId: "792a6c5a-378c-474b-bb84-e8626cc63f66",
  tenantId: "b16b32e3-f425-4ece-8f30-dfcedd830001", applicationId: "app-000000000101",
  origin, agentName: "Туслах", sessionEpoch: 1,
};
const updatedAt = "2026-01-01T00:00:00.000Z";
const tasks = [
  { id: "wt-000000000101", key: "price", title: "Эмчилгээний үнэ солих", description: "Change the price or base fee of an existing treatment", label: "Үнэ" },
  { id: "wt-000000000102", key: "treatment", title: "Эмчилгээ нэмэх", description: "Add a new treatment to the catalog", label: "Эмчилгээний нэр" },
  { id: "wt-000000000103", key: "setting", title: "Эмчилгээний тохиргоо нэмэх", description: "Add a new configuration or setting for an existing treatment", label: "Тохиргооны нэр" },
];
const guides = tasks.map(task => ({
  id: task.id, applicationId: installation.applicationId, status: "published", updatedAt,
  definition: {
    id: task.id, title: task.title, description: task.description, start: "open",
    steps: [
      { kind: "guide", id: "open", target: "settings.open", text: "Тохиргоо цэсийг нээнэ үү.", wait: "click", next: "action" },
      { kind: "guide", id: "action", target: `${task.key}.open`, text: task.title + " хэсгийг нээнэ үү.", wait: "click", next: "field" },
      { kind: "guide", id: "field", target: `${task.key}.field`, text: task.label + " талбарыг бөглөнө үү.", wait: "input", next: "save" },
      { kind: "guide", id: "save", target: `${task.key}.save`, text: "Хадгалах товчийг дарна уу.", wait: "click", next: "done" },
      { kind: "complete", id: "done", text: "Алхмууд дууслаа." },
    ],
  },
}));
const element = (id, label, role = "button") => ({
  id, label, role, description: label, route: "home", privacy: "public",
  operations: role === "textbox" ? ["highlight", "input"] : ["highlight", "click"],
});
const elements = [element("settings.open", "Тохиргоо"), ...tasks.flatMap(task => [
  element(task.key + ".open", task.title), element(task.key + ".field", task.label, "textbox"), element(task.key + ".save", "Хадгалах"),
])];
const pool = { connect: async () => ({
  async query(sql) {
    const rows = sql.includes("DISTINCT ON")
      ? tasks.map(task => ({ guideId: task.id, version: updatedAt, successSignal: task.key + ".saved" })) : [];
    return { command: sql, rowCount: rows.length || 1, rows };
  },
  release() {},
}) };
const mockSelections = new Map([
  ["Эмчилгээний төлбөрийг өөрчилмөөр байна", tasks[0].id],
  ["Where can I change what an existing treatment costs?", tasks[0].id],
  ["Шинэ эмчилгээ бүртгэмээр байна", tasks[1].id],
  ["How do I add a treatment configuration?", tasks[2].id],
]);
const live = process.env.DAP_GUIDE_SMOKE_LIVE === "1";
const guidance = live ? createGuidanceModels(process.env) : {
  semanticUiModel: { async generate({ user }) {
    const request = JSON.parse(user);
    assert.equal(request.screen, "Эмчилгээний жагсаалт");
    assert.ok(request.targets.some(item => item.label === "Тохиргоо"));
    assert.ok(!user.includes("Synthetic Patient") && !user.includes("Synthetic Secret"));
    return { kind: "workflow", id: mockSelections.get(request.question) };
  } },
};
assert.ok(guidance.semanticUiModel, "Configure a live guidance provider or run without DAP_GUIDE_SMOKE_LIVE.");
const app = fastify();
registerWidget(app, {
  pool, guidance, sessionKey: "local-widget-smoke-key-only-for-test-data",
  platform: { resolve: async (id, requestedOrigin) => id === installation.installationId && requestedOrigin === origin ? installation : undefined, connect: async () => {} },
  applications: { get: async () => ({ id: installation.applicationId, name: "Synthetic clinic", enabled: true }) },
  walkthroughs: { listPublished: async () => guides, get: async (_, id) => guides.find(guide => guide.id === id), recordEvent: async () => true },
  resolver: { resolve: async () => ({ source: "studio-managed", pages: { "/": "home" }, registry: { routes: ["home"], postconditionNames: [], elements } }) },
});
const asset = await readWidgetAsset();
function fixture(task, confirmSave) {
  return `<!doctype html><html lang="mn"><head><meta charset="utf-8"></head><body data-ai-page-label="Эмчилгээний жагсаалт">
    <button data-ai-id="settings.open" data-ai-label="Тохиргоо" aria-expanded="false">Тохиргоо</button>
    <section data-ai-private><button data-ai-label="Synthetic Patient">Synthetic Patient</button><input value="Synthetic Secret"></section>
    <section id="menu" hidden><button data-ai-id="${task.key}.open">${task.title}</button></section>
    <section id="editor" hidden>
      <label>${task.label}<input data-ai-id="${task.key}.field"></label>
      <button data-ai-id="${task.key}.save">Хадгалах</button>
    </section>
    <script>
      document.querySelector('[data-ai-id="settings.open"]').onclick = (event) => {
        event.currentTarget.setAttribute("aria-expanded", "true");
        document.querySelector("#menu").hidden = false;
      };
      document.querySelector('[data-ai-id="${task.key}.open"]').onclick = () => { document.querySelector("#editor").hidden = false; };
      document.querySelector('[data-ai-id="${task.key}.save"]').onclick = () => {
        ${confirmSave ? `setTimeout(() => document.dispatchEvent(new CustomEvent("dap:workflow-result", {detail: "${task.key}.saved"})), 150);` : ""}
      };
    </script>
    <script src="/widget.js" data-install="${installation.installationId}" data-api-origin="${origin}" defer></script>
  </body></html>`;
}
let browser;
try {
  browser = await chromium.launch();
  const cases = [...mockSelections].map(([question, id]) => ({ question, id, confirmSave: true }));
  if (!live) cases.push({ question: [...mockSelections.keys()][0], id: tasks[0].id, confirmSave: false });
  for (const { question, id, confirmSave } of cases) {
    const task = tasks.find(candidate => candidate.id === id);
    const page = await browser.newPage();
    await page.route(`${origin}/**`, async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture(task, confirmSave) });
      if (url.pathname === "/widget.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: asset });
      const request = route.request();
      const response = await app.inject({
        url: url.pathname, method: request.method(),
        headers: { ...request.headers(), origin }, payload: request.postData() ?? undefined,
      });
      await route.fulfill({ status: response.statusCode, headers: response.headers, body: response.body });
    });
    page.setDefaultTimeout(12_000);
    await page.goto(origin);
    const status = text => page.locator("form [role=status]").filter({ hasText: text });
    await page.getByRole("button", { name: "Туслах" }).click();
    await page.locator("#dap-agent-question").fill(question);
    await page.getByRole("button", { name: "Дэлгэц дээр заах" }).click();
    await status("Тохиргоо цэсийг нээнэ үү.").waitFor();
    assert.equal(await page.locator("#editor").isVisible(), false);
    await page.locator('[data-ai-id="settings.open"]').click();
    await status(task.title + " хэсгийг нээнэ үү.").waitFor();
    await page.locator(`[data-ai-id="${task.key}.open"]`).click();
    await status(task.label + " талбарыг бөглөнө үү.").waitFor();
    await page.locator(`[data-ai-id="${task.key}.field"]`).fill("100");
    await status("Хадгалах товчийг дарна уу.").waitFor();
    assert.equal(await page.getByText("Амжилттай хадгаллаа.", { exact: true }).count(), 0);
    await page.locator(`[data-ai-id="${task.key}.save"]`).click();
    await status(confirmSave ? "Амжилттай хадгаллаа." : "Хадгалалт амжилттай болсон эсэхийг баталгаажуулж чадсангүй.").waitFor();
    await page.close();
    console.log(`${live ? "Live provider" : "Mock provider"}: ${question} → ${task.title} → ${confirmSave ? "verified save" : "unconfirmed save"}`);
  }
} finally {
  await browser?.close();
  await app.close();
}
