// npm run typecheck && node scripts/widget-guidance-smoke.mjs
// Set DAP_GUIDE_SMOKE_LIVE=1 and load provider variables to exercise the real model with synthetic data.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fastify } from "fastify";
import { chromium } from "playwright-core";
import { registerWidget } from "../apps/reference-host/dist/platform/public-api.js";
import { createGuidanceModels } from "../apps/reference-host/dist/guidance/models.js";
import { readWidgetAsset } from "../apps/reference-host/dist/platform/installation-servers.js";

const origin = "http://localhost:32147";
const widgetOrigin = "http://localhost:32148";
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
  ["shine emchilgee yaj nemeh we?", tasks[1].id],
  ["How do I add a treatment configuration?", tasks[2].id],
]);
const generalQuestion = "sain bnu, 2 deer 2 nemvel hed we?";
const diagnosisQuestion = "yagaad ene talbariig bugluj bolohgui bna?";
const progressiveQuestion = "Тайлбараас хайлт хийж үр дүнг нь хаана харах вэ?";
const boardQuestion = "Шинэ board яаж үүсгэх вэ?";
const passwordQuestion = "password-oo yaj solih we";
const diagnosisReply = "Тайлбар талбар дээр алдаа тэмдэглэгдсэн байна.";
const generalReply = "Сайн байна уу! 2 + 2 = 4.";
const live = process.env.DAP_GUIDE_SMOKE_LIVE === "1";
const guidance = live ? createGuidanceModels(process.env) : {
  semanticUiModel: { async generate({ user }) {
    const request = JSON.parse(user);
    assert.equal(request.screen, "Эмчилгээний жагсаалт");
    assert.ok(request.targets.some(item => item.label === "Тохиргоо"));
    assert.ok(!user.includes("Synthetic Patient") && !user.includes("Synthetic Secret"));
    assert.ok(!user.includes("Local-only password") && !user.includes("Current password"));
    if (request.question === boardQuestion || request.question === passwordQuestion) {
      const board = request.question === boardQuestion;
      assert.equal(request.guidedReplies, true);
      assert.equal(request.intent, board ? "create" : "password");
      const completed = request.completed ?? [];
      if (!completed.length && request.conversation) {
        return { kind: "answer", scope: "general",
          answer: board ? "Шинэ board үүсгэхийн тулд “New” дээрээс эхлээрэй." : "Нууц үгээ солих тохиргоог Settings хэсгээс хайж эхлээрэй.",
          sources: [] };
      }
      const label = (board ? ["New", "Board name", "Create board"] : ["Settings", "Change password"])[completed.length];
      assert.ok(label, "Local password guidance should not send a further model call");
      const target = request.targets.find(item => item.label === label);
      assert.ok(target, `Missing guide target ${label}`);
      return { kind: "target", id: target.id };
    }
    if (request.question === generalQuestion) return { kind: "answer", scope: "general", answer: generalReply, sources: [] };
    if (request.question === diagnosisQuestion) {
      assert.equal(request.previousQuestion, generalQuestion);
      const field = request.targets.find(item => item.label === "Тайлбар");
      assert.ok(field?.invalid && field.required);
      return { kind: "target", id: field.id, message: diagnosisReply };
    }
    if (request.question === progressiveQuestion) {
      assert.equal(request.progressive, true);
      const completed = (request.completed ?? []).map(item => item.label);
      if (completed.length === 0) {
        return { kind: "next", id: request.targets.find(item => item.label === "Тайлбарын хуудас").id, wait: "click" };
      }
      if (completed.length === 1) {
        assert.deepEqual(completed, ["Тайлбарын хуудас"]);
        return { kind: "next", id: request.targets.find(item => item.label === "Тайлбарын хайлт").id, wait: "click" };
      }
      if (completed.length === 2) {
        assert.deepEqual(completed, ["Тайлбарын хуудас", "Тайлбарын хайлт"]);
        return { kind: "next", id: request.targets.find(item => item.label === "Хайлтын үг").id, wait: "input" };
      }
      assert.deepEqual(completed, ["Тайлбарын хуудас", "Тайлбарын хайлт", "Хайлтын үг"]);
      assert.ok(!user.includes("Local search value"));
      return { kind: "target", id: request.targets.find(item => item.label === "Хайлтын үр дүн").id };
    }
    return { kind: "workflow", id: mockSelections.get(request.question) };
  } },
};
assert.ok(guidance.semanticUiModel, "Configure a live guidance provider or run without DAP_GUIDE_SMOKE_LIVE.");
const app = fastify();
registerWidget(app, {
  pool, guidance, sessionKey: "local-widget-smoke-key-only-for-test-data",
  platform: {
    resolve: async (id, requestedOrigin) => id === installation.installationId && requestedOrigin === origin ? installation : undefined,
    connect: async () => {}, documents: async () => [],
  },
  applications: { get: async () => ({ id: installation.applicationId, name: "Synthetic clinic", enabled: true }) },
  walkthroughs: { listPublished: async () => guides, get: async (_, id) => guides.find(guide => guide.id === id), recordEvent: async () => true },
  resolver: { resolve: async () => ({ source: "studio-managed", pages: { "/": "home" }, registry: { routes: ["home"], postconditionNames: [], elements } }) },
});
const asset = await readWidgetAsset();
const integrity = "sha384-" + createHash("sha384").update(asset).digest("base64");
function fixture(task, confirmSave, apiOrigin) {
  return `<!doctype html><html lang="mn"><head><meta charset="utf-8"></head><body data-ai-page-label="Эмчилгээний жагсаалт">
    <button data-ai-id="settings.open" data-ai-label="Тохиргоо" aria-expanded="false">Тохиргоо</button>
    <label>Тайлбар<input aria-invalid="true" required value="Synthetic Secret"></label>
    <button id="new-board" type="button">New</button>
    <form id="board-form" hidden><label>Board name<input id="board-name" name="title" required></label>
      <button type="submit">Create board</button></form>
    <div id="settings-panel" hidden><button id="change-password" type="button">Change password</button></div>
    <button id="settings" type="button">Settings</button>
    <form id="password-form" hidden>
      <label>Current password<input id="current-password" type="password" autocomplete="current-password" required></label>
      <label>New password<input id="new-password" type="password" autocomplete="new-password" required></label>
      <label>Confirm new password<input id="confirm-password" type="password" autocomplete="new-password" required></label>
      <button type="submit">Save password</button>
    </form>
    <a href="/search">Тайлбарын хуудас</a>
    <details><summary>Тайлбарын хайлт</summary>
      <label>Хайлтын үг<input id="search-term"></label>
      <button type="button" id="search-result" hidden>Хайлтын үр дүн</button>
    </details>
    <section data-ai-private><button data-ai-label="Synthetic Patient">Synthetic Patient</button><input value="Synthetic Secret"></section>
    <table><tbody><tr><td><a href="/record">Synthetic Patient</a></td></tr></tbody></table>
    <section id="menu" hidden><button data-ai-id="${task.key}.open">${task.title}</button></section>
    <section id="editor" hidden>
      <label>${task.label}<input data-ai-id="${task.key}.field"></label>
      <button data-ai-id="${task.key}.save">Хадгалах</button>
    </section>
    <script>
      document.querySelector("#new-board").onclick = () => { document.querySelector("#board-form").hidden = false; };
      document.querySelector("#settings").onclick = () => { document.querySelector("#settings-panel").hidden = false; };
      document.querySelector("#change-password").onclick = () => { document.querySelector("#password-form").hidden = false; };
      document.querySelector("#board-form").onsubmit = event => event.preventDefault();
      document.querySelector("#password-form").onsubmit = event => event.preventDefault();
      document.querySelector("#search-term").onchange = () => { document.querySelector("#search-result").hidden = false; };
      document.querySelector('[data-ai-id="settings.open"]').onclick = (event) => {
        event.currentTarget.setAttribute("aria-expanded", "true");
        document.querySelector("#menu").hidden = false;
      };
      document.querySelector('[data-ai-id="${task.key}.open"]').onclick = () => { document.querySelector("#editor").hidden = false; };
      document.querySelector('[data-ai-id="${task.key}.save"]').onclick = () => {
        ${confirmSave ? `setTimeout(() => document.dispatchEvent(new CustomEvent("dap:workflow-result", {detail: "${task.key}.saved"})), 150);` : ""}
      };
    </script>
    <script src="${apiOrigin}/widget.js" crossorigin="anonymous" integrity="${integrity}"
      data-install="${installation.installationId}" data-api-origin="${apiOrigin}" defer></script>
  </body></html>`;
}

async function openWidget(browser, task, confirmSave, apiOrigin = widgetOrigin) {
  const page = await browser.newPage();
  if (!confirmSave) await page.clock.install();
  const failures = [];
  page.on("pageerror", error => failures.push(error.message));
  page.on("requestfailed", request => failures.push(`${new URL(request.url()).pathname} ${request.failure()?.errorText}`));
  page.on("response", response => {
    if (!response.ok()) failures.push(`${new URL(response.url()).pathname} HTTP ${response.status()}`);
  });
  const serveFixture = async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/" || url.pathname === "/search") {
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture(task, confirmSave, apiOrigin) });
    }
    if (url.pathname === "/widget.js") return route.fulfill({
      contentType: "text/javascript; charset=utf-8", headers: { "access-control-allow-origin": "*" }, body: asset,
    });
    const request = route.request();
    const response = await app.inject({
      url: url.pathname, method: request.method(),
      headers: request.headers(), payload: request.postData() ?? undefined,
    });
    await route.fulfill({ status: response.statusCode, headers: response.headers, body: response.body });
  };
  await page.route(`${origin}/**`, serveFixture);
  if (apiOrigin !== origin) await page.route(`${apiOrigin}/**`, serveFixture);
  page.setDefaultTimeout(12_000);
  await page.goto(origin);
  try {
    await page.getByRole("button", { name: "Туслах" }).click();
  } catch (cause) {
    throw new Error(`Widget failed to mount. ${failures.join("; ")}`, { cause });
  }
  return page;
}

let browser;
try {
  browser = await chromium.launch();
  if (!live) {
    const page = await openWidget(browser, tasks[0], true, origin);
    await page.locator("#dap-agent-question").fill(generalQuestion);
    await page.getByRole("button", { name: "Илгээх" }).click();
    await page.getByRole("log").getByText(generalReply).waitFor();
    await page.locator("#dap-agent-question").fill(diagnosisQuestion);
    await page.getByRole("button", { name: "Дэлгэц дээр заах" }).click();
    await page.getByRole("log").getByText(diagnosisReply).waitFor();
    await page.locator("form [role=status]").filter({ hasText: "Тохирох элемент тодорлоо." }).waitFor();
    const status = text => page.locator("form [role=status]").filter({ hasText: text });
    await page.locator("#dap-agent-question").fill(progressiveQuestion);
    await page.getByRole("button", { name: "Дэлгэц дээр заах" }).click();
    await status("«Тайлбарын хуудас» дээр дарна уу.").waitFor();
    await page.getByRole("link", { name: "Тайлбарын хуудас" }).click();
    await page.waitForURL(`${origin}/search`);
    await status("«Тайлбарын хайлт» дээр дарна уу.").waitFor();
    await page.locator("summary").click();
    await status("«Хайлтын үг» талбарыг бөглөж дуусгана уу.").waitFor().catch(async cause => {
      throw new Error(await page.locator("form [role=status]").textContent(), { cause });
    });
    await page.locator("#search-term").fill("Local search value");
    await page.locator("#search-term").press("Tab");
    await status("Тохирох элемент тодорлоо.").waitFor();
    assert.equal(await page.locator("#search-result").isVisible(), true);
    const submit = async query => {
      await page.locator("#dap-agent-question").fill(query);
      await page.getByRole("button", { name: "Илгээх" }).click();
    };
    await submit(boardQuestion);
    await status("«New» дээр дарна уу.").waitFor();
    await page.locator("#new-board").click();
    await status("«Board name» талбарыг бөглөж дуусгана уу.").waitFor();
    await page.locator("#board-name").fill("A test board");
    await page.locator("#board-name").press("Tab");
    await status("«Create board» дээр дарна уу.").waitFor();
    await page.getByRole("button", { name: "Create board" }).click();
    await status("Хүсэлтийг вебд илгээлээ.").waitFor();
    await submit(passwordQuestion);
    await status("«Settings» дээр дарна уу.").waitFor();
    await page.locator("#settings").click();
    await status("«Change password» дээр дарна уу.").waitFor();
    await page.locator("#change-password").click();
    await status("Алхам 1 · Одоогийн нууц үгээ оруулна уу.").waitFor();
    for (const [field, instruction] of [
      ["#current-password", "Алхам 2 · Шинэ нууц үгээ оруулна уу."],
      ["#new-password", "Алхам 3 · Шинэ нууц үгээ давтан оруулна уу."],
      ["#confirm-password", "Алхам 4 · Нууц үг солих товчийг дарна уу."],
    ]) {
      await page.locator(field).fill("Local-only password");
      await page.locator(field).press("Tab");
      await status(instruction).waitFor();
    }
    await page.getByRole("button", { name: "Save password" }).click();
    await status("Хүсэлтийг вебд илгээлээ.").waitFor();
    await page.close();
    console.log("Mock provider: chat, diagnosis, progressive navigation, board creation and local password change guidance");
  }
  const cases = [...mockSelections].map(([question, id]) => ({ question, id, confirmSave: true }));
  if (!live) cases.push({ question: [...mockSelections.keys()][0], id: tasks[0].id, confirmSave: false });
  for (const { question, id, confirmSave } of cases) {
    const task = tasks.find(candidate => candidate.id === id);
    const page = await openWidget(browser, task, confirmSave);
    const status = text => page.locator("form [role=status]").filter({ hasText: text });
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
    if (confirmSave) {
      await status("Амжилттай хадгаллаа.").waitFor();
    } else {
      await status("Хадгалалтын үр дүнг хүлээж байна…").waitFor();
      await page.clock.fastForward(5 * 60_000 + 1000);
      await status("Хадгалалт баталгаажаагүй байна.").waitFor();
      assert.equal(await status("Амжилттай хадгаллаа.").count(), 0);
    }
    await page.close();
    console.log(`${live ? "Live provider" : "Mock provider"}: ${question} → ${task.title} → ${confirmSave ? "verified save" : "unconfirmed save"}`);
  }
} finally {
  await browser?.close();
  await app.close();
}
