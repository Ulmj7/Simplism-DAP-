import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const demoOrigin = "http://127.0.0.1:4173";
const demoUrl = demoOrigin + "/";
const workbenchUrl = demoOrigin + "/workbench";
const dist = await realpath(new URL("../apps/browser-extension/dist", import.meta.url));
const manifest = JSON.parse(await readFile(join(dist, "manifest.json"), "utf8"));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.name, "SimpleFlow");
assert.equal(manifest.action.default_title, "SimpleFlow");
assert.match(manifest.content_security_policy.extension_pages, /(?:^|; )connect-src 'none';/u);
assert.match(manifest.content_security_policy.extension_pages, /(?:^|; )form-action 'none';/u);
assert.deepEqual([...manifest.permissions].sort(), ["activeTab", "scripting"]);
for (const key of ["host_permissions", "optional_host_permissions", "optional_permissions", "content_scripts"]) {
  assert.deepEqual(manifest[key] ?? [], [], `Unexpected manifest field ${key}`);
}

async function until(description, check) {
  const deadline = Date.now() + 8_000;
  do {
    const value = await check();
    if (value) return value;
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}.`);
}

const sockets = [];
async function connect(url, onEvent = () => {}) {
  const socket = new WebSocket(url);
  sockets.push(socket);
  const pending = new Map();
  let nextId = 0;
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id !== undefined) {
      pending.get(message.id)?.(message);
      return;
    }
    onEvent(message);
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", () => reject(new Error(`Could not open DevTools socket ${url}.`)), { once: true });
    AbortSignal.timeout(5_000).addEventListener("abort", () => reject(new Error("DevTools connection timed out.")));
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`DevTools command timed out: ${method}`));
    }, 5_000);
    pending.set(id, ({ result, error }) => {
      pending.delete(id);
      clearTimeout(timeout);
      if (error) reject(new Error(`${method}: ${error.message}`));
      else resolve(result);
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(send, expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}

function matchingElement(selector, label) {
  const query = JSON.stringify(selector);
  if (label === undefined) return `document.querySelector(${query})`;
  return `Array.from(document.querySelectorAll(${query})).find(element =>
    element.textContent.trim() === ${JSON.stringify(label)} && element.getClientRects().length > 0)`;
}

async function click(send, selector, label) {
  const point = await until(`visible ${selector}`, () => evaluate(send, `(() => {
    const element = ${matchingElement(selector, label)};
    if (!element || element.disabled) return null;
    if (element.getBoundingClientRect().bottom > innerHeight || element.getBoundingClientRect().top < 0) {
      element.scrollIntoView({ block: "center" });
    }
    const { x, y, width, height } = element.getBoundingClientRect();
    return width && height ? { x: x + width / 2, y: y + height / 2 } : null;
  })()`));
  const mouse = { ...point, button: "left", clickCount: 1 };
  await send("Input.dispatchMouseEvent", { type: "mousePressed", ...mouse });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...mouse });
}

const profile = await mkdtemp(join(tmpdir(), "simpleflow-browser-smoke-"));
const children = [];
function launch(command, args) {
  const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
  children.push(child);
  let diagnostic = "";
  child.stderr.on("data", bytes => { diagnostic = (diagnostic + bytes).slice(-4_000); });
  child.on("error", error => { diagnostic += error.message; });
  return () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`${command} exited before smoke test startup.\n${diagnostic}`);
    }
  };
}

const deniedHtml = await readFile(new URL("../apps/browser-extension/demo/index.html", import.meta.url));
const deniedScript = await readFile(new URL("../apps/browser-extension/demo/requests.js", import.meta.url));
const deniedServer = createServer((request, reply) => {
  const script = request.url === "/requests.js";
  reply.setHeader("content-type", script ? "text/javascript" : "text/html");
  reply.end(script ? deniedScript : deniedHtml);
});

try {
  const fixture = launch(process.execPath, [fileURLToPath(new URL("../apps/browser-extension/demo/server.mjs", import.meta.url))]);
  await until("demo fixture", async () => {
    fixture();
    return (await fetch(demoUrl, { signal: AbortSignal.timeout(1_000) }).catch(() => null))?.ok;
  });
  await new Promise((resolve, reject) => {
    deniedServer.once("error", reject);
    deniedServer.listen(0, "127.0.0.1", resolve);
  });
  const deniedUrl = `http://127.0.0.1:${deniedServer.address().port}/`;

  const browser = launch(process.env.CHROME_PATH || "google-chrome", [
    "--headless", "--no-first-run", "--disable-background-networking",
    "--disable-dev-shm-usage", "--window-size=1280,800", "--remote-debugging-port=0",
    `--user-data-dir=${profile}`, `--disable-extensions-except=${dist}`, `--load-extension=${dist}`,
    // Set only inside a disposable OS sandbox where Chrome cannot nest its own sandbox.
    ...(process.env.CHROME_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
    demoUrl,
  ]);
  const port = await until("Chrome's debugging port", async () => {
    browser();
    return (await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "")).split("\n")[0];
  });
  const endpoint = `http://127.0.0.1:${port}`;
  const debug = async path => (await fetch(endpoint + path, { signal: AbortSignal.timeout(5_000) })).json();
  const head = await connect((await debug("/json/version")).webSocketDebuggerUrl);
  const extension = await until("the unpacked extension", async () => {
    const { extensions } = await head("Extensions.getExtensions");
    return extensions.find(entry => entry.path === dist && entry.enabled);
  });
  const pageTarget = await until("the demo tab", async () => (await debug("/json/list")).find(target => target.url === demoUrl));
  const requests = [];
  const watchRequests = ({ method, params }) => {
    if (method === "Network.requestWillBeSent") requests.push(params.request.url);
  };
  const page = await connect(pageTarget.webSocketDebuggerUrl, watchRequests);
  await page("Network.enable");

  const overlay = "[data-ai-overlay]";
  const tooltip = `${overlay}[data-ai-overlay="tooltip"]`;
  const message = () => evaluate(page, 'document.querySelector(\'[data-ai-overlay="message"]\')?.textContent ?? null');
  const count = selector => evaluate(page, `document.querySelectorAll(${JSON.stringify(selector)}).length`);
  const noOverlay = async () => assert.equal(await count(overlay), 0);
  const waitForText = text => until(text, async () => (await message()) === text);
  const popupUrl = `chrome-extension://${extension.id}/${manifest.action.default_popup}`;
  const findPopup = async () => (await debug("/json/list")).find(item => item.url === popupUrl);
  const textOf = (send, selector) => evaluate(send,
    `document.querySelector(${JSON.stringify(selector)})?.textContent.trim()`);
  const first = "Маягтыг нээхийн тулд «Шинэ хүсэлт» дээр дарна уу.";
  const second = "Маягтыг шалгаад «Хүсэлт илгээх» дээр дарна уу.";
  const unavailable = "Энэ алхмыг хийх боломжгүй байна. Хуудсаа шалгаад SimpleFlow-ийг дахин нээнэ үү.";

  async function openPopup(url) {
    const { targetInfos } = await head("Target.getTargets", { filter: [{ type: "tab" }] });
    const tab = targetInfos.find(target => target.url === url);
    assert.ok(tab, `Missing Chrome tab at ${url}`);
    await head("Extensions.triggerAction", { id: extension.id, targetId: tab.targetId });
    const target = await until("SimpleFlow popup", findPopup);
    const popup = await connect(target.webSocketDebuggerUrl, watchRequests);
    await popup("Network.enable");
    const language = await until("popup document", () => evaluate(popup,
      "document.body && { lang: document.documentElement.lang }"));
    assert.equal(language.lang, "mn", "The popup document must identify Mongolian");
    return popup;
  }

  async function openChooser(url, guideId) {
    const popup = await openPopup(url);
    await until("the guide launcher", () => evaluate(popup, 'document.querySelector("#start")?.hidden === false'));
    assert.equal(await textOf(popup, "#start"), "Заавар эхлүүлэх");
    assert.equal(await textOf(popup, "#preview"), "Зааврыг урьдчилж үзэх");
    if (guideId) {
      assert.equal(await textOf(popup, "#status"), "Энэ хуудсанд зориулсан заавар сонгоно уу.");
      assert.equal(await textOf(popup, 'label[for="guide"]'), "Заавар");
      const options = await until("workbench guide choices", async () => {
        return evaluate(popup, `(() => {
          const guide = document.querySelector("#guide");
          return guide?.getClientRects().length
            ? Object.fromEntries(Array.from(guide.options, option => [option.value, option.textContent]))
            : null;
        })()`);
      });
      assert.deepEqual(options, {
        "workbench-it-access": "МТ-ийн хандалтын хүсэлт",
        "workbench-purchasing": "Худалдан авалтын хүсэлт",
        "workbench-travel": "Томилолтын хүсэлт",
      });
      assert.equal(await evaluate(popup, `(() => {
        const guide = document.querySelector("#guide");
        guide.value = ${JSON.stringify(guideId)};
        guide.dispatchEvent(new Event("change", { bubbles: true }));
        return guide.value;
      })()`), guideId);
    }
    return popup;
  }

  async function startLive(popup) {
    await click(popup, "#start");
    await until("the popup to close after injection", async () => !(await findPopup()));
  }

  async function start(url = demoUrl, guideId) {
    await startLive(await openChooser(url, guideId));
  }

  async function preview(url, instructions, guideId) {
    const popup = await openChooser(url, guideId);
    const snapshot = () => evaluate(page, `[
      location.href, document.documentElement.outerHTML,
      Array.from(document.querySelectorAll("input,select,textarea"), control => [control.value, control.checked]),
    ]`);
    const initial = await snapshot();
    const beforeRequests = requests.length;
    await evaluate(page, `(() => {
      const tracker = { records: 0, actions: [], events: new AbortController() };
      tracker.observer = new MutationObserver(records => { tracker.records += records.length; });
      tracker.observer.observe(document.documentElement, { attributes: true, characterData: true, childList: true, subtree: true });
      for (const type of ["click", "input", "change", "submit"]) {
        window.addEventListener(type, event => tracker.actions.push(event.type), { capture: true, signal: tracker.events.signal });
      }
      window.__simpleFlowPreviewSmoke = tracker;
    })()`);
    await evaluate(popup, `(() => {
      const api = globalThis.browser ?? globalThis.chrome;
      const methods = [[api.scripting, "executeScript"], [api.tabs, "sendMessage"]];
      const calls = [];
      const restore = methods.map(([namespace, name]) => {
        const original = namespace[name];
        const blocked = () => {
          calls.push(name);
          return Promise.reject(new Error("Preview attempted to use " + name));
        };
        namespace[name] = blocked;
        if (namespace[name] !== blocked) throw new Error("Could not instrument " + name);
        return () => { namespace[name] = original; };
      });
      window.__simpleFlowPreviewApis = { calls, restore };
    })()`);

    const visible = selector => evaluate(popup,
      `Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
    const text = selector => textOf(popup, selector);
    const instruction = expected => until(`preview instruction ${expected}`, async () =>
      await visible("#preview-panel") && (await text("#preview-instruction")) === expected);
    async function returned() {
      await until("preview to return to the launcher", async () =>
        !(await visible("#preview-panel")) && await visible("#preview") && await visible("#start"));
      if (guideId) {
        assert.equal(await visible("#guide"), true);
        assert.equal(await evaluate(popup, 'document.querySelector("#guide").value'), guideId);
      }
    }

    try {
      await click(popup, "#preview");
      await instruction(instructions[0]);
      assert.equal(await text("#preview-next"), "Дараах");
      assert.equal(await text("#preview-back"), "Буцах");
      assert.equal(await evaluate(popup, 'document.querySelector("#preview-close").getAttribute("aria-label")'),
        "Урьдчилсан үзэлтийг хаах");
      assert.equal(await visible("#start"), false);
      await evaluate(popup, 'document.getElementById("start").click()');
      assert.equal(await evaluate(popup, 'document.querySelector("#preview-back").disabled'), true);
      await click(popup, "#preview-close");
      await returned();
      await click(popup, "#preview");
      await instruction(instructions[0]);
      await click(popup, "#preview-next");
      await instruction(instructions[1]);
      await click(popup, "#preview-back");
      await instruction(instructions[0]);
      for (const step of instructions.slice(1)) {
        await click(popup, "#preview-next");
        await instruction(step);
      }
      assert.equal(await evaluate(popup, 'document.querySelector(".preview-target").tagName'), "SPAN");
      await click(popup, ".preview-target");
      await instruction(instructions.at(-1));
      await click(popup, "#preview-next");
      await until("preview completion", async () => (await text("#preview-finish")) === "Урьдчилан үзэж дууслаа");
      assert.equal(await text("#preview-panel .preview-result"), "Хүсэлт илгээгдлээ.");
      assert.equal(await text("#preview-done"), "Дуусгах");
      await click(popup, "#preview-done");
      await returned();
      assert.deepEqual(await snapshot(), initial, "Preview changed the fixture URL, DOM, or form values");
      assert.equal(await evaluate(page, "window.__simpleFlowPreviewSmoke.records"), 0, "Preview mutated the fixture DOM");
      assert.deepEqual(await evaluate(page, "window.__simpleFlowPreviewSmoke.actions"), [], "Preview triggered live app actions");
      assert.deepEqual(await evaluate(popup, "window.__simpleFlowPreviewApis.calls"), [], "Preview called a live-player API");
      assert.deepEqual(requests.slice(beforeRequests).filter(url => /^https?:|^wss?:/u.test(url)), [], "Preview made a network request");
      await noOverlay();
    } finally {
      await evaluate(popup, "window.__simpleFlowPreviewApis.restore.forEach(restore => restore()); delete window.__simpleFlowPreviewApis;");
      await evaluate(page, "window.__simpleFlowPreviewSmoke.observer.disconnect(); window.__simpleFlowPreviewSmoke.events.abort(); delete window.__simpleFlowPreviewSmoke;");
    }
    return popup;
  }

  async function assertHighlight(selector, label) {
    assert.equal(await count(tooltip), 1);
    assert.equal(await evaluate(page, `(() => {
      const button = ${matchingElement(selector, label)};
      const ring = document.querySelector('[data-ai-overlay="ring"]')?.getBoundingClientRect();
      if (!button || !ring) return false;
      const bounds = button.getBoundingClientRect();
      return ring.left <= bounds.left && ring.right >= bounds.right &&
        ring.top <= bounds.top && ring.bottom >= bounds.bottom;
    })()`), true, `Expected the highlight to enclose ${selector}${label ? ` (${label})` : ""}`);
  }

  await until("fixture controls", () => count("#new-request"));
  await noOverlay();
  await startLive(await preview(demoUrl, [first, second]));
  await waitForText(first);
  await assertHighlight("#new-request");
  assert.equal(await textOf(page, '[data-ai-overlay="cancel"]'), "Цуцлах");
  await start();
  await waitForText(first);
  await assertHighlight("#new-request");
  await click(page, "h1");
  await evaluate(page, 'document.querySelector("#new-request").click()');
  assert.equal(await message(), first);
  await click(page, "#new-request");
  await waitForText(second);
  await assertHighlight('button[type="submit"]');
  await click(page, 'button[type="submit"]');
  await waitForText("Заавар дууслаа.");
  assert.equal(await evaluate(page, 'document.querySelector("#result").textContent'), "Хүсэлт илгээгдлээ.");
  assert.equal(await count('[data-ai-overlay="ring"]'), 0);
  assert.equal(await textOf(page, '[data-ai-overlay="cancel"]'), "Хаах");
  await click(page, '[data-ai-overlay="cancel"]');
  await noOverlay();

  await start();
  await waitForText(first);
  await page("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await page("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await noOverlay();
  await evaluate(page, 'document.querySelector("main").append(document.querySelector("#new-request").cloneNode(true))');
  await start();
  await waitForText(unavailable);
  assert.equal(await count('[data-ai-overlay="ring"]'), 0);
  await page("Page.reload");
  await until("fresh fixture after reload", async () => (await count("#new-request")) === 1);
  await noOverlay();

  await start();
  await waitForText(first);
  await page("Page.navigate", { url: deniedUrl });
  await until("fixture on a denied port", () => evaluate(page, `location.href === ${JSON.stringify(deniedUrl)} && Boolean(document.querySelector("#new-request"))`));
  const deniedPopup = await openPopup(deniedUrl);
  await until("denied popup status", () => evaluate(deniedPopup,
    'document.getElementById("status").textContent === "Энэ туршилтын хувилбар зөвхөн SimpleFlow-ийн жишээ хуудсанд ажиллана."'));
  assert.equal(await evaluate(deniedPopup, 'document.getElementById("start").hidden'), true);
  assert.equal(await evaluate(deniedPopup,
    'Array.from(document.querySelectorAll("#preview, #preview-panel")).some(element => element.getClientRects().length)'), false);
  await noOverlay();

  await evaluate(deniedPopup, "setTimeout(() => window.close(), 0); true");
  await until("the denied popup to close", async () => !(await findPopup()));
  await page("Page.navigate", { url: workbenchUrl });
  await until("three workbench sections", async () => (await count("section[aria-label]")) === 3);
  await noOverlay();

  const scopes = [
    ["Худалдан авалт", "workbench-purchasing"],
    ["МТ-ийн хандалт", "workbench-it-access"],
    ["Томилолт", "workbench-travel"],
  ];
  const controls = section => `section[aria-label="${section}"] button`;
  const fixtureStatus = section => evaluate(page,
    `document.querySelector(${JSON.stringify(`section[aria-label="${section}"] [role="status"]`)}).textContent`);
  const instruction = (section, label) => `«${section}» хэсэгт «${label}» дээр дарна уу.`;
  for (const [section, guideId] of scopes) {
    if (section === "Томилолт") {
      const previewSteps = ["Шинэ хүсэлт", "Хүсэлт шалгах", "Хүсэлт илгээх"].map(label => instruction(section, label));
      await startLive(await preview(workbenchUrl, previewSteps, guideId));
    } else {
      await start(workbenchUrl, guideId);
    }
    await waitForText(instruction(section, "Шинэ хүсэлт"));
    await assertHighlight(controls(section), "Шинэ хүсэлт");
    if (section !== "Томилолт") {
      await click(page, '[data-ai-overlay="cancel"]');
      await noOverlay();
    }
  }

  async function assertNoTravelProgress(section, label) {
    await click(page, controls(section), label);
    // Playback handles trusted clicks after the fixture's handlers finish.
    await delay(100);
    assert.equal(await message(), instruction("Томилолт", label), `${section} advanced the Travel guide`);
    await assertHighlight(controls("Томилолт"), label);
  }

  await assertNoTravelProgress("Худалдан авалт", "Шинэ хүсэлт");
  await assertNoTravelProgress("МТ-ийн хандалт", "Шинэ хүсэлт");
  assert.equal(await count('section[aria-label="Худалдан авалт"] form:not([hidden]), section[aria-label="МТ-ийн хандалт"] form:not([hidden])'), 2);
  await click(page, controls("Томилолт"), "Шинэ хүсэлт");
  await waitForText(instruction("Томилолт", "Хүсэлт шалгах"));
  await assertHighlight(controls("Томилолт"), "Хүсэлт шалгах");
  await assertNoTravelProgress("Худалдан авалт", "Хүсэлт шалгах");
  assert.equal(await fixtureStatus("Худалдан авалт"), "Илгээхэд бэлэн.");
  await click(page, controls("Томилолт"), "Хүсэлт шалгах");
  await waitForText(instruction("Томилолт", "Хүсэлт илгээх"));
  await assertHighlight(controls("Томилолт"), "Хүсэлт илгээх");
  await assertNoTravelProgress("Худалдан авалт", "Хүсэлт илгээх");
  assert.equal(await fixtureStatus("Худалдан авалт"), "Хүсэлт илгээгдлээ.");
  assert.equal(await fixtureStatus("Томилолт"), "Илгээхэд бэлэн.");
  await click(page, controls("Томилолт"), "Хүсэлт илгээх");
  await waitForText("Заавар дууслаа.");
  assert.equal(await fixtureStatus("Томилолт"), "Хүсэлт илгээгдлээ.");
  assert.equal(await count('[data-ai-overlay="ring"]'), 0);
  await click(page, '[data-ai-overlay="cancel"]');
  await noOverlay();

  const previousDocument = await evaluate(page, "performance.timeOrigin");
  await page("Page.reload");
  const travelControls = controls("Томилолт");
  await until("fresh workbench", () => evaluate(page,
    `performance.timeOrigin !== ${previousDocument} && Boolean(${matchingElement(travelControls, "Шинэ хүсэлт")})`));
  await evaluate(page, `(() => {
    const button = ${matchingElement(travelControls, "Шинэ хүсэлт")};
    button.after(button.cloneNode(true));
  })()`);
  await start(workbenchUrl, "workbench-travel");
  await waitForText(unavailable);
  assert.equal(await count('[data-ai-overlay="ring"]'), 0);

  const fixtureRequests = new Set([demoUrl, deniedUrl].flatMap(url => [
    url, new URL("/requests.js", url).href, new URL("/favicon.ico", url).href,
  ]));
  fixtureRequests.add(workbenchUrl);
  fixtureRequests.add(new URL("/workbench.css", workbenchUrl).href);
  fixtureRequests.add(new URL("/workbench.js", workbenchUrl).href);
  const unexpectedRequests = requests.filter(raw => {
    const url = new URL(raw);
    return ["http:", "https:", "ws:", "wss:"].includes(url.protocol) && !fixtureRequests.has(raw);
  });
  assert.deepEqual(unexpectedRequests, [], "Page or popup made unexpected network requests.");
} finally {
  for (const socket of sockets) socket.close();
  deniedServer.closeAllConnections();
  deniedServer.close();
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) continue;
    const exit = new Promise(resolve => child.once("exit", resolve));
    child.kill();
    await exit;
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

console.log("Extension browser smoke passed (popup previews, unchanged fixtures, scoped live playback, and denied origin).");
