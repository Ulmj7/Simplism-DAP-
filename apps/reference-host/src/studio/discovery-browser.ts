import { readFile } from "node:fs/promises";
import { openChromiumSession } from "@dap/browser-runtime";
import type { ChromiumSession } from "@dap/browser-runtime";
import { z } from "zod";
import { discoveryDom } from "./discovery-dom.js";
import type { DiscoveryAction } from "./discovery-dom.js";
import type { DiscoveryPolicy } from "./discovery-policy.js";
import { studioReaderSource } from "./scoped-ui-reader.js";
import { discoveryStructure, readDiscoveryStructure, structureNodeLimit } from "./discovery-structure.js";
import type { DiscoveryStructure } from "./discovery-structure.js";

const readerFile = new URL("../../../../deploy/widget/v1.9.0/ui-reader.js", import.meta.url);
const discoveryLimits = { targets: 25_000, targetBytes: 3_000_000, stateControls: 64, actions: 512 };
export const discoveryPath = z.string().max(200).regex(/^\/[A-Za-z0-9._~/%-]*(?:#!?\/[A-Za-z0-9._~/%-]*)?$/u);
const label = z.string().max(120).regex(/^[^\p{Cc}\p{Cf}]*$/u);
const targetSchema = z.strictObject({
  page: discoveryPath,
  section: z.array(label.min(1)).max(5),
  role: z.enum(["button", "link", "textbox", "select", "checkbox", "radio", "tab", "menuitem"]),
  name: label,
  marker: z.string().regex(/^[A-Za-z][A-Za-z0-9.]{0,79}$/u).nullable(),
  guideLabel: label.optional(),
  guideSection: label.optional(),
  inDialog: z.boolean().optional(),
  inspectOnly: z.literal(true).optional(),
});
const points = z.object({ x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() });
const actionFocus = z.strictObject({ bounds: points, view: points });
const discoveryAction = z.strictObject({
  kind: z.enum(["link", "menu", "tab", "dialog", "reveal", "fill", "select"]), target: targetSchema, href: discoveryPath.nullable(),
});
const observationSchema = z.union([
  z.strictObject({ access: z.enum(["access-required", "unreadable"]) }),
  z.strictObject({
    page: discoveryPath, targets: z.array(targetSchema).max(discoveryLimits.targets),
    stateTargets: z.array(targetSchema).max(discoveryLimits.stateControls), truncated: z.boolean(),
    contentKey: z.string().regex(/^[0-9a-f]{1,8}$/u), hasContent: z.boolean(), ready: z.boolean(),
    actions: z.array(discoveryAction).max(discoveryLimits.actions),
    stateActions: z.array(discoveryAction).max(discoveryLimits.stateControls),
    expanded: z.array(z.string().regex(/^(?:[01]{2}|open|closed)$/u)).max(discoveryLimits.stateControls),
  }),
]);
export type DiscoveryObservation = z.infer<typeof observationSchema>;

export type StudioInput = { revision: number } & (
  { kind: "click"; x: number; y: number } |
  { kind: "wheel"; x: number; y: number; deltaX: number; deltaY: number } |
  { kind: "key"; key: string } |
  { kind: "text"; text: string }
);
export type StudioFrame = { data: Buffer; width: number; height: number; revision: number };
type ClickRecorder = (before: DiscoveryObservation, target: z.infer<typeof targetSchema>) => Promise<void>;
export type RecordedGuideInput = { target: z.infer<typeof targetSchema>; wait: "click" | "input" | "ack"; after?: string };
type GuideRecorder = (input: RecordedGuideInput) => void;
const recordedInput = z.strictObject({ target: targetSchema, wait: z.enum(["click", "input", "ack"]) });

export interface DiscoveryBrowser {
  observation: ChromiumSession["observation"];
  startLiveView(send: (frame: StudioFrame) => void): Promise<() => Promise<void>>;
  input(event: StudioInput): Promise<void>;
  finishPreparation(): Promise<void>;
  restoreControl(path: string): Promise<void>;
  begin(): void;
  roleToken(path: string): Promise<string | null>;
  currentPath(): string;
  navigate(path: string): Promise<void>;
  back(): Promise<void>;
  observe(): Promise<DiscoveryObservation>;
  structure(path: string): Promise<DiscoveryStructure>;
  perform(action: DiscoveryAction): Promise<boolean>;
  recordClicks(recorder: ClickRecorder | undefined): Promise<void>;
  recordGuide?(recorder: GuideRecorder | undefined): Promise<void>;
  close(): Promise<void>;
}

export async function openDiscoveryBrowser(origin: string, headed: boolean, interactive = false,
  policy?: DiscoveryPolicy): Promise<DiscoveryBrowser> {
  const source = studioReaderSource(await readFile(readerFile, "utf8"));
  const authorized = policy?.origin === origin ? policy : undefined;
  const browser = await openChromiumSession({ headed, allowOrigin: url => url.origin === origin,
    readOnly: !headed && !interactive, diagnostics: !interactive, domReaderSource: source,
    ...(authorized?.sessionRefreshPath ? { sessionRefreshUrl: origin + authorized.sessionRefreshPath } : {}) });
  try {
    return await createSession(browser, origin, source, headed, interactive, authorized);
  } catch (error) {
    await browser.close();
    throw error;
  }
}

async function createSession(browser: ChromiumSession, origin: string, source: string, headed: boolean, interactive: boolean,
  policy?: DiscoveryPolicy): Promise<DiscoveryBrowser> {
  const { page, context } = browser;
  let manual = interactive;
  let inputTask: Promise<void> | undefined;
  let clickRecorder: ClickRecorder | undefined;
  let guideRecorder: GuideRecorder | undefined;

  function applyInput(event: StudioInput): Promise<void> {
    browser.checkedUrl();
    if (!manual || event.revision !== browser.revision()) return Promise.resolve();
    switch (event.kind) {
      case "click": {
        const size = page.viewportSize();
        return size ? page.mouse.click(event.x * size.width, event.y * size.height) : Promise.resolve();
      }
      case "wheel": {
        const size = page.viewportSize();
        return size ? page.mouse.move(event.x * size.width, event.y * size.height)
          .then(() => {
            if (manual && event.revision === browser.revision()) {
              browser.checkedUrl();
              return page.mouse.wheel(event.deltaX, event.deltaY);
            }
            return undefined;
          }) : Promise.resolve();
      }
      case "key": return page.keyboard.press(event.key);
      case "text": return page.keyboard.insertText(event.text);
    }
  }
  function currentPath() {
    const url = new URL(browser.checkedUrl());
    return discoveryPath.parse(url.pathname + (/^#!?\//u.test(url.hash) ? url.hash : ""));
  }
  async function navigate(path: string) {
    const url = new URL(discoveryPath.parse(path), origin);
    if (url.origin !== origin) throw new Error("Invalid discovery path");
    const finish = browser.observation.track("Хуудас нээх", path, "Studio");
    try {
      await browser.navigate(url.href, true);
      currentPath();
      finish(true);
    } catch (error) { finish(false); throw error; }
  }
  async function onPage(action: DiscoveryAction | null, point?: { x: number; y: number }): Promise<unknown> {
    currentPath();
    return page.evaluate(`(() => {
      ${source}
      return (${discoveryDom.toString()})(createStudioReader(), ${JSON.stringify(origin)}, ${JSON.stringify(action)},
        ${JSON.stringify(discoveryLimits)}, ${JSON.stringify(point)}, ${JSON.stringify(manual ? [] : policy?.fields ?? [])});
    })()`);
  }
  async function captureInput(event: StudioInput) {
    const click = clickRecorder;
    const guide = guideRecorder;
    if (!click && !guide) return applyInput(event);
    currentPath();
    const hit = click && event.kind === "click"
      ? await onPage(null, event).then(result => targetSchema.safeParse(result)).catch(() => undefined) : undefined;
    const before = hit?.success ? await onPage(null).then(result => observationSchema.safeParse(result)).catch(() => undefined) : undefined;
    const action = guide && event.kind !== "wheel"
      ? await page.evaluate(`(() => {
          ${source}
          const event = ${JSON.stringify(event.kind === "click" ? { x: event.x, y: event.y } : null)};
          const subject = event ? document.elementFromPoint(event.x * innerWidth, event.y * innerHeight) : document.activeElement;
          const reader = createStudioReader();
          const entry = reader.scan().find(({ node, target, disabled }) =>
            !disabled && !target.inspectOnly && (target.marker || target.name) && node.contains(subject));
          if (!entry || reader.resolve(entry.target).status !== "found") return null;
          const { target } = entry;
          const wait = entry.node.getAttribute("data-ai-guide-wait") === "ack" ? "ack" : target.role === "textbox" ? "input" :
            ["select", "checkbox", "radio"].includes(target.role) ? "ack" :
            event && ["button", "link"].includes(target.role) ? "click" : null;
          return wait && { target, wait };
        })()`).then(value => recordedInput.safeParse(value)).catch(() => undefined) : undefined;
    await applyInput(event);
    if (guide && action?.success) {
      let after: string | undefined;
      try { after = currentPath(); } catch { /* Approval of a new origin is handled by the browser. */ }
      guide({ ...action.data, ...(after ? { after } : {}) });
    }
    if (click && hit?.success && before?.success) await click(before.data, hit.data);
  }
  if (headed) await navigate("/");
  return {
    observation: browser.observation,
    async startLiveView(send) {
      if (!manual) throw new Error("Studio control is unavailable");
      const cast = await page.screencast.start({
        fps: 10, quality: 66,
        onFrame: frame => {
          if (!manual) return;
          try { browser.checkedUrl(); } catch { return; }
          send({ data: frame.data, width: frame.viewportWidth, height: frame.viewportHeight, revision: browser.revision() });
        },
      });
      return () => cast.dispose();
    },
    async input(event) {
      if (!manual || inputTask) return;
      inputTask = captureInput(event);
      try { await inputTask; } finally { inputTask = undefined; }
    },
    async recordClicks(recorder) {
      clickRecorder = recorder;
      if (!recorder) await inputTask?.catch(() => {});
    },
    async recordGuide(recorder) {
      guideRecorder = recorder;
      if (!recorder) await inputTask?.catch(() => {});
    },
    async finishPreparation() {
      manual = false;
      await inputTask?.catch(() => {});
      browser.restrictWrites();
    },
    async restoreControl(path) {
      if (!interactive) throw new Error("Studio control is unavailable");
      browser.observation.setDiagnostics(false);
      browser.restoreInitialWriteMode();
      const current = new URL(page.url());
      if (current.pathname + current.hash !== path) await navigate(path);
      else browser.checkedUrl();
      manual = true;
    },
    begin() { browser.restrictWrites(); browser.observation.setDiagnostics(true); },
    async roleToken(path) {
      const url = new URL(path, origin);
      if (url.origin !== origin) return null;
      const response = await context.request.get(url.href, { maxRedirects: 0, timeout: 6_000 });
      try {
        const value = response.ok() ? await response.json() as { token?: unknown } : null;
        return typeof value?.token === "string" && value.token.length <= 1500 ? value.token : null;
      } finally { await response.dispose(); }
    },
    currentPath,
    navigate,
    async back() {
      browser.checkedUrl();
      const finish = browser.observation.track("Өмнөх хуудас руу буцах", undefined, "Studio");
      try {
        await page.goBack({ waitUntil: "domcontentloaded", timeout: 3_000 });
        currentPath();
        finish(true);
      } catch (error) { finish(false); throw error; }
    },
    async observe() {
      const finish = browser.observation.track("UI таних");
      try {
        const result = observationSchema.parse(await onPage(null));
        finish(!("access" in result));
        return result;
      } catch (error) { finish(false); throw error; }
    },
    async structure(path) {
      if (currentPath() !== path) throw new Error("Discovery page changed");
      return discoveryStructure.parse(await page.evaluate(`(${readDiscoveryStructure.toString()})(
        ${JSON.stringify(path)}, ${JSON.stringify(origin)}, ${structureNodeLimit})`));
    },
    async perform(action) {
      const before = page.url();
      const revision = browser.revision();
      const finish = browser.observation.track("Дарах", action.target.name, "Studio");
      try {
        const focus = actionFocus.safeParse(await onPage(action));
        if (focus.success) browser.observation.highlight(focus.data.bounds, focus.data.view, revision);
        finish(focus.success);
        return focus.success;
      } catch (error) {
        const navigated = page.url() !== before && new URL(page.url()).origin === origin;
        finish(navigated);
        if (navigated) return true;
        throw error;
      }
    },
    close() { manual = false; return browser.close(); },
  };
}
