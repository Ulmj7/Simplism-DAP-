/// <reference lib="dom" />

import type { UiTarget } from "@dap/browser-runtime";
import type { DiscoveryField } from "./discovery-policy.js";

export type DiscoveryAction = {
  target: UiTarget;
  kind: "link" | "menu" | "tab" | "dialog" | "reveal" | "fill" | "select";
  href: string | null;
};

type Reader = {
  scan(): Array<{ node: HTMLElement; target: UiTarget; disabled: boolean }>;
  resolve(target: UiTarget): { status: "found"; node: HTMLElement } | { status: "ambiguous" | "not-found" };
  currentPage(): string | null;
  incomplete?(): boolean;
};

// This function runs in the browser together with the versioned widget reader.
export function discoveryDom(reader: Reader, origin: string, action: DiscoveryAction | null,
  limits: { targets: number; targetBytes: number; stateControls: number; actions?: number }, point?: { x: number; y: number },
  fields: readonly DiscoveryField[] = []) {
  if (window !== top || location.origin !== origin) return null;
  const mutating = /(?:\b(?:logout|log[- ]?out|sign[- ]?out|delete|remove|destroy|pay|purchase|checkout|submit|export|download)\b|устга|төлөх|илгээх|гарах|татах)/iu;
  const save = /(?:\b(?:save|confirm|publish|apply|commit)\b|хадгал|баталгаажуул|нийтэл)/iu;
  const pagePattern = /^\/[A-Za-z0-9._~/%-]*(?:#!?\/[A-Za-z0-9._~/%-]*)?$/u;
  const status = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.responseStatus ?? 0;
  const form = document.querySelector('form input[type="password"]:not([autocomplete="new-password"])')?.closest("form");
  const signIn = Boolean(form && (
    /(?:^|\/)(?:login|signin|sign-in|log-in)(?:\/|$)/iu.test(location.pathname + location.hash.replace(/^#/u, "")) ||
    /(?:sign\s*in|log\s*in|нэвтрэх)/iu.test(form.textContent ?? "")
  ));
  const access = status === 401 || status === 403 || signIn ? "access-required"
    : status >= 400 ? "unreadable" : null;
  const page = reader.currentPage();
  if (access || !page) return action ? false : { access: access || "unreadable" };

  function fieldFor(node: HTMLElement, target: UiTarget) {
    if (!target.marker || node.closest('[data-ai-private],[data-ai-redact],[data-ai-ignore],[contenteditable="true"]')) return undefined;
    const rule = fields.find(item => item.page === page && item.marker === target.marker);
    if (!rule) return undefined;
    if (/(?:password|passcode|credential|secret|token|нууц)/iu.test(`${target.name} ${target.marker}`)) return undefined;
    if (rule.kind === "fill" && target.role === "textbox" &&
        (node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && ["text", "search"].includes(node.type))) &&
        !node.readOnly && (node.maxLength < 0 || rule.value.length <= node.maxLength) && node.value !== rule.value) return rule;
    if (rule.kind === "select" && node instanceof HTMLSelectElement && !node.multiple && target.role === "select" &&
        node.value !== rule.value && Array.from(node.options).some(option => option.value === rule.value &&
          !option.disabled && !option.closest("optgroup[disabled]"))) return rule;
    return undefined;
  }

  function classify(node: HTMLElement, target: UiTarget): DiscoveryAction | null {
    if (!target.name || mutating.test(target.name) || node.closest("[contenteditable=true]")) return null;
    const controls = node.getAttribute("aria-controls") || node.getAttribute("commandfor");
    const panel = controls ? document.getElementById(controls) : null;
    const explicit = node.getAttribute("data-ai-discover");
    const button = target.role === "button" && !node.matches("input[type=submit],input[type=image],button[type=submit]") &&
      (!(node instanceof HTMLButtonElement) || !node.form || node.type === "button") &&
      (!node.closest("form") || node.matches("button[type=button]"));
    const dialog = panel?.matches("dialog,[role=dialog],[role=alertdialog]");
    const dialogOpen = panel && (panel.matches("dialog[open]") || (dialog && !panel.matches("dialog") &&
      !panel.closest("[hidden],[aria-hidden=true],[inert]") && panel.getClientRects().length && getComputedStyle(panel).visibility === "visible"));
    const opensDialog = explicit === "dialog" || (controls && (node.matches('[aria-haspopup="dialog"],[command="show-modal"]') || dialog));
    if (opensDialog) return button && !save.test(target.name) && !dialogOpen ? { target, kind: "dialog", href: null } : null;
    if (button && explicit === "reveal" && !save.test(target.name)) return { target, kind: "reveal", href: null };
    if (node.closest("form")) return null;
    if (node instanceof HTMLAnchorElement) {
      if (node.hasAttribute("download") || (node.target && node.target !== "_self")) return null;
      if (!URL.canParse(node.href, location.href)) return null;
      const url = new URL(node.href, location.href);
      const href = url.pathname + url.hash;
      if (url.origin !== origin || url.username || url.password || url.search || href.length > 200 ||
          !pagePattern.test(href) || href === page || mutating.test(href) ||
          /\.(?:pdf|zip|csv|xlsx?|docx?|png|jpe?g)(?:#|$)/iu.test(href)) return null;
      return { target, kind: "link", href };
    }
    if (node.matches("details:not([open]) > summary:first-of-type")) return { target, kind: "menu", href: null };
    if (target.role === "tab" && node.matches('[role="tab"][aria-selected="false"]') &&
        node.closest('[role="tablist"]') && panel?.matches('[role="tabpanel"]')) {
      return { target, kind: "tab", href: null };
    }
    if (target.role === "button" && node.matches('[aria-expanded="false"]') &&
        (node.closest('nav,[role="navigation"]') || node.matches('[aria-haspopup="menu"],[aria-haspopup="true"]') ||
          panel?.matches('nav,[role="menu"],[role="navigation"]'))) {
      return { target, kind: "menu", href: null };
    }
    return null;
  }

  if (point) {
    const hit = document.elementFromPoint(innerWidth * point.x, innerHeight * point.y);
    const found = reader.scan().find(({ node, target, disabled }) => !disabled && !target.inspectOnly && target.role === "button" &&
      target.name && !mutating.test(target.name) && !save.test(target.name) && node.contains(hit) &&
      !node.closest("[contenteditable=true]") && (!node.closest("form") || node.matches("button[type=button]")) &&
      (!(node instanceof HTMLButtonElement) || !node.form || node.type === "button") &&
      !node.matches("input[type=submit],input[type=image],button[type=submit]"));
    if (!found) return null;
    const resolved = reader.resolve(found.target);
    if (resolved.status !== "found" || resolved.node !== found.node) return null;
    return found.target;
  }

  if (action) {
    if (action.target.inspectOnly) return false;
    const resolved = reader.resolve(action.target);
    if (resolved.status !== "found") return false;
    const rule = action.kind === "fill" || action.kind === "select" ? fieldFor(resolved.node, action.target) : undefined;
    if (action.kind === "fill" || action.kind === "select") {
      if (rule?.kind !== action.kind || action.href !== null) return false;
    } else {
      const current = classify(resolved.node, action.target);
      if (!current || current.kind !== action.kind || current.href !== action.href) return false;
    }
    const { x, y, width, height } = resolved.node.getBoundingClientRect();
    const view = { width: innerWidth, height: innerHeight, x: scrollX, y: scrollY };
    if (rule) {
      const prototype = rule.kind === "select" ? HTMLSelectElement.prototype
        : resolved.node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(resolved.node, rule.value);
      resolved.node.dispatchEvent(new Event("input", { bubbles: true }));
      if (rule.kind === "select") resolved.node.dispatchEvent(new Event("change", { bubbles: true }));
    } else resolved.node.click();
    return { bounds: { x, y, width, height }, view };
  }

  const candidates = reader.scan().filter(({ target }) => target.name || target.marker);
  function priority({ node, target, disabled }: (typeof candidates)[number]) {
    const navigation = node.closest('nav,[role="navigation"],[role="tablist"]') ||
      node.matches('[data-ai-discover],[aria-haspopup],[aria-controls]');
    return Number(Boolean(target.inDialog)) * 8 + Number(Boolean(target.guideLabel || target.marker)) * 4 +
      Number(Boolean(navigation)) * 2 + Number(!disabled);
  }
  const ranked = candidates.map(candidate => ({ candidate, rank: priority(candidate) }))
    .sort((a, b) => b.rank - a.rank).map(({ candidate }) => candidate);
  // Keep the control set that identifies an existing screen and bounds automatic traversal.
  const stateSet = new Set(ranked.filter(({ target }) => !target.inspectOnly).slice(0, limits.stateControls));
  const stateControls = candidates.filter(candidate => stateSet.has(candidate));
  const actionLimit = limits.actions ?? limits.stateControls;
  const actionCandidates = new Map<(typeof candidates)[number], DiscoveryAction>();
  for (const candidate of ranked) {
    const { node, target, disabled } = candidate;
    if (disabled || target.inspectOnly) continue;
    const rule = fieldFor(node, target);
    const entry = rule && reader.resolve(target).status === "found"
      ? { target, kind: rule.kind, href: null } : classify(node, target);
    if (entry) actionCandidates.set(candidate, entry);
    if (actionCandidates.size > actionLimit) break;
  }
  const traversalSet = new Set(Array.from(actionCandidates.keys()).slice(0, actionLimit));
  const actions = candidates.flatMap(candidate => traversalSet.has(candidate) ? [actionCandidates.get(candidate)!] : []);
  const stateActions = stateControls.flatMap(candidate => {
    const entry = actionCandidates.get(candidate);
    return entry ? [entry] : [];
  });
  const expanded = stateControls.map(({ node }) => {
    if (node.matches("details > summary:first-of-type")) return node.parentElement?.hasAttribute("open") ? "open" : "closed";
    return [
      node.getAttribute("aria-expanded") === "true",
      node.getAttribute("aria-selected") === "true",
    ].map(Number).join("");
  });
  const orderedTargets = (entries: typeof candidates) => entries.map(({ target }) => target)
    .sort((a, b) => Number(Boolean(b.inDialog)) - Number(Boolean(a.inDialog)));
  const stateTargets = orderedTargets(stateControls);
  const encoder = new TextEncoder();
  let bytes = 2;
  const included = new Set<(typeof candidates)[number]>();
  for (const candidate of ranked) {
    if (included.size >= limits.targets) break;
    const size = encoder.encode(JSON.stringify(candidate.target)).byteLength + 1;
    if (bytes + size > limits.targetBytes) continue;
    included.add(candidate);
    bytes += size;
  }
  const targets = orderedTargets(candidates.filter(candidate => included.has(candidate)));
  const chrome = 'nav,aside,footer,[role="navigation"],[role="banner"],[role="contentinfo"]';
  const excludedContent = '[data-ai-private],[data-ai-ignore],[data-ai-redact],[hidden],[inert],[aria-hidden="true"]';
  const visibleContent = (node: Element) => !node.closest(`${chrome},${excludedContent}`) &&
    (!node.closest("header") || Boolean(node.closest('main,[role="main"],article'))) &&
    node.getClientRects().length > 0 && getComputedStyle(node).visibility === "visible";
  const headings = Array.from(document.querySelectorAll('[data-ai-page-label],h1,h2,[role="heading"]'))
    .filter(visibleContent).slice(0, 16);
  const pageText = headings.length ? headings : Array.from(document.querySelectorAll("p")).filter(visibleContent).slice(0, 4);
  // This signature stays local to Studio and is independent of location.pathname.
  let contentHash = 2166136261;
  for (const element of pageText) {
    const text = element.getAttribute("data-ai-page-label") ?? element.textContent ?? "";
    for (const char of text.slice(0, 160).trim()) contentHash = Math.imul(contentHash ^ char.charCodeAt(0), 16777619);
  }
  const hasContent = pageText.length > 0 || candidates.some(({ node }) => visibleContent(node));
  const ready = document.readyState !== "loading" &&
    !Array.from(document.querySelectorAll('main[aria-busy="true"],[role="main"][aria-busy="true"]')).some(visibleContent);
  return { page, targets, stateTargets, stateActions,
    truncated: Boolean(reader.incomplete?.()) || candidates.length > targets.length || actionCandidates.size > actionLimit, actions, expanded,
    contentKey: (contentHash >>> 0).toString(16), hasContent, ready };
}
