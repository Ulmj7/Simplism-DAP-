import {
  ATTR_IGNORE,
  ATTR_PRIVATE,
  ATTR_REDACT,
  createSemanticRegistry,
  createWalkthroughCatalog,
  createWalkthroughRuntime,
} from "@dap/walkthrough";
import type { WalkthroughDef } from "@dap/walkthrough";
import { createOverlay } from "@dap/walkthrough/dom";
import type { TargetHandle } from "@dap/walkthrough/dom";
import { DEMO_READY_STATUS, DEMO_STEP_LABELS, DEMO_SUBMITTED_STATUS, getDemoGuides, isDemoPage } from "./demo-page.mjs";
import type { DemoGuide } from "./demo-page.mjs";
import walkthroughStyles from "./walkthrough.css?inline";

const completion = { id: "complete", kind: "complete", text: "Заавар дууслаа." } as const;
const escapeHint = "Хаахын тулд Esc товчийг дарна уу.";

function toWalkthrough(guide: DemoGuide): WalkthroughDef {
  return {
    id: guide.id,
    title: guide.title,
    description: "Хүсэлт үүсгэж, илгээхийн тулд алхмуудыг дагаарай.",
    start: "new",
    steps: [
      ...guide.steps.map((step, index) => ({
        id: step.id,
        kind: "guide" as const,
        target: `request.${step.id}`,
        text: step.text,
        wait: "click" as const,
        next: guide.steps[index + 1]?.id ?? completion.id,
      })),
      completion,
    ],
  };
}

const route = "requests";
const registry = createSemanticRegistry({
  routes: [route],
  elements: Object.entries(DEMO_STEP_LABELS).map(([step, label]) => ({
    id: `request.${step}`, label, route, description: label, role: "button", operations: ["highlight", "click"], privacy: "public",
  })),
});

type StartListener = (message: unknown, sender: unknown, sendResponse: (started: boolean) => void) => void;
type Extension = { runtime?: { onMessage?: { addListener(listener: StartListener): void } } };
const runKey = Symbol.for("simplism.local-player.stop");
const listenerKey = Symbol.for("simplism.local-player.listener");
const player = globalThis as typeof globalThis & {
  [runKey]?: () => void;
  [listenerKey]?: boolean;
  browser?: Extension;
  chrome?: Extension;
};
const excluded = `[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],[${ATTR_IGNORE}],[${ATTR_PRIVATE}],[${ATTR_REDACT}]`;
const sectionSelector = "section[aria-label]";

function isSupportedPage(): boolean {
  return window.top === window && isDemoPage(window.location.href);
}

function visible(element: Element): boolean {
  return !element.closest(excluded) && element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
}

function eligible(button: HTMLButtonElement, label: string): boolean {
  if (button.matches(":disabled") || !visible(button)) return false;
  const ariaLabel = button.getAttribute("aria-label");
  const role = button.getAttribute("role");
  return button.innerText.replace(/\s+/gu, " ").trim() === label &&
    (ariaLabel === null || ariaLabel === label) && !button.hasAttribute("aria-labelledby") &&
    (role === null || role === "button") &&
    getComputedStyle(button).pointerEvents !== "none" &&
    button.offsetWidth > 0 && button.offsetHeight > 0;
}

function resolveSection(label: string): Element | null {
  let match: Element | null = null;
  for (const section of document.querySelectorAll(sectionSelector)) {
    if (section.getAttribute("aria-label") !== label || !visible(section)) continue;
    if (match) return null;
    match = section;
  }
  return match;
}

function resolveTarget(id: string, scope: ParentNode, section: Element | null): TargetHandle | null {
  const entry = registry.get(id);
  if (!entry) return null;
  let match: HTMLButtonElement | undefined;
  for (const button of scope.querySelectorAll("button")) {
    if (section && button.closest(sectionSelector) !== section) continue;
    if (!(button instanceof HTMLButtonElement) || !eligible(button, entry.label)) continue;
    if (match) return null;
    match = button;
  }
  if (!match) return null;
  const element = match;
  const rect = () => element.getBoundingClientRect();
  return {
    id, element, rect,
    reveal() {
      const bounds = rect();
      if (bounds.top < 0 || bounds.bottom > innerHeight || bounds.left < 0 || bounds.right > innerWidth) {
        element.scrollIntoView({ block: "center", inline: "nearest" });
      }
    },
  };
}

function mountPlayer(guide: WalkthroughDef, sectionLabel?: string): void {
  player[runKey]?.();
  const launchPath = window.location.pathname;
  const isActivePage = () => isSupportedPage() && window.location.pathname === launchPath;
  const stepCount = guide.steps.length - 1;

  function findTarget(id: string): TargetHandle | null {
    if (!isActivePage()) return null;
    if (sectionLabel === undefined) return resolveTarget(id, document, null);
    const section = resolveSection(sectionLabel);
    return section && resolveTarget(id, section, section);
  }

  function reachedStatus(expected: string): boolean {
    if (sectionLabel === undefined) return document.getElementById("result")?.textContent === expected;
    const section = resolveSection(sectionLabel);
    if (!section) return false;
    let status: Element | null = null;
    for (const entry of section.querySelectorAll('[role="status"]')) {
      if (entry.closest(sectionSelector) !== section || entry.closest(excluded)) continue;
      if (status) return false;
      status = entry;
    }
    return status?.textContent === expected;
  }

  const cancellation = new AbortController();
  const { signal } = cancellation;
  const overlay = createOverlay(document);
  const style = document.createElement("style");
  style.textContent = walkthroughStyles;
  document.head.append(style);

  let shown: TargetHandle | null = null;
  let pendingClick: number | undefined;
  const observer = new MutationObserver(refresh);
  const runtime = createWalkthroughRuntime({
    registry,
    catalog: createWalkthroughCatalog(registry, [], [guide]),
    router: { current: () => isActivePage() ? route : "", navigate() {} },
    targets: { resolve: (id) => findTarget(id) ? "available" : "unavailable" },
    timers: {
      set(callback, delay) {
        const timer = window.setTimeout(callback, delay);
        return () => window.clearTimeout(timer);
      },
    },
    postconditions: {},
    presenter: {
      apply(effect) {
        if (effect.type === "clear") {
          shown = null;
          overlay.hide();
          return;
        }
        if (!effect.target) {
          showEnd(effect.text);
          return;
        }
        shown = findTarget(effect.target);
        if (!shown) throw new Error("Энэ алхмын товчийг олох боломжгүй байна.");
        overlay.show(shown, {
          title: guide.title,
          text: effect.text,
          progress: `Алхам ${guide.steps.findIndex(({ id }) => id === effect.stepId) + 1} / ${stepCount}`,
          ackLabel: "Ойлголоо",
          cancelLabel: "Цуцлах",
          escapeHint,
        }, { onCancel: stop });
      },
    },
  });
  const unsubscribe = runtime.subscribe(({ status }) => {
    if (status === "FAILED") {
      // The engine clears its presentation after notifying subscribers.
      queueMicrotask(() => { if (!signal.aborted) showUnavailable(); });
    }
  });

  function stop(): void {
    cancellation.abort();
    observer.disconnect();
    window.clearTimeout(pendingClick);
    unsubscribe();
    runtime.cancel();
    overlay.hide();
    style.remove();
    if (player[runKey] === stop) delete player[runKey];
  }

  function showEnd(text: string): void {
    if (!isActivePage()) {
      stop();
      return;
    }
    observer.disconnect();
    overlay.show(null, {
      title: guide.title,
      text,
      ackLabel: "Ойлголоо",
      cancelLabel: "Хаах",
      escapeHint,
    }, { onCancel: stop });
  }

  function showUnavailable(): void {
    showEnd("Энэ алхмыг хийх боломжгүй байна. Хуудсаа шалгаад SimpleFlow-ийг дахин нээнэ үү.");
  }

  function checkPage(): void {
    if (!isActivePage()) stop();
  }

  function refresh(): void {
    checkPage();
    if (signal.aborted || pendingClick !== undefined) return;
    if (shown && findTarget(shown.id)?.element !== shown.element) {
      runtime.cancel();
      showUnavailable();
      return;
    }
    const { status, stepId } = runtime.getState();
    const step = guide.steps.find(({ id }) => id === stepId);
    if (status === "RESOLVING" && step?.kind === "guide" && findTarget(step.target)) {
      runtime.dispatch({ type: "targetAvailable", id: step.target });
    }
  }

  player[runKey] = stop;
  window.addEventListener("click", (event) => {
    checkPage();
    if (signal.aborted || !event.isTrusted || !shown || pendingClick !== undefined) return;
    const { id, element } = shown;
    if (!event.composedPath().includes(element) || findTarget(id)?.element !== element) return;

    // Let the application finish handling the native click before resolving the next step.
    pendingClick = window.setTimeout(() => {
      pendingClick = undefined;
      checkPage();
      if (signal.aborted) return;
      if ((id === "request.review" && !reachedStatus(DEMO_READY_STATUS)) ||
        (id === "request.submit" && !reachedStatus(DEMO_SUBMITTED_STATUS))) {
        refresh();
        return;
      }
      runtime.dispatch({ type: "click", id });
    }, 0);
  }, { capture: true, signal });
  window.addEventListener("keydown", (event) => {
    if (event.isTrusted && event.key === "Escape") stop();
  }, { capture: true, signal });
  window.addEventListener("pagehide", stop, { signal });
  window.addEventListener("popstate", checkPage, { signal });
  window.addEventListener("hashchange", checkPage, { signal });
  window.addEventListener("resize", refresh, { signal });
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  navigation?.addEventListener("currententrychange", checkPage, { signal });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
  runtime.startWalkthrough(guide.id);
}

function receiveStart(message: unknown, _sender: unknown, sendResponse: (started: boolean) => void): void {
  if (typeof message !== "object" || message === null ||
    !("type" in message) || message.type !== "simpleflow:start" ||
    !("guideId" in message) || !isSupportedPage()) return;

  const eligibleGuide = getDemoGuides(window.location.href).find(({ id }) => id === message.guideId);
  if (!eligibleGuide || !document.body) return;
  mountPlayer(toWalkthrough(eligibleGuide), eligibleGuide.section);
  sendResponse(true);
}

if (isSupportedPage() && !player[listenerKey]) {
  const onMessage = (player.browser ?? player.chrome)?.runtime?.onMessage;
  if (onMessage) {
    onMessage.addListener(receiveStart);
    player[listenerKey] = true;
  }
}
