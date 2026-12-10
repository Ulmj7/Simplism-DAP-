/// <reference lib="dom" />

import type { UiTarget } from "@dap/browser-runtime";

type Entry = { node: HTMLElement; target: UiTarget; disabled: boolean };
type Reader = {
  scan(): Entry[];
  resolve(target: UiTarget): { status: "found"; node: HTMLElement } | { status: "ambiguous" | "not-found" };
  currentPage(): string | null;
};

// Serialized into the approved browser page. Nested controls are inventoried but are
// never resolved by the top-document action reader or by the published Widget.
function addNestedReaders(top: Reader, openRoot: (root: Document | ShadowRoot, owner: Document) => Reader) {
  const excluded = '[data-ai-private],[data-ai-ignore],[data-ai-redact],[hidden],[inert],[aria-hidden="true"]';
  let incomplete = false;
  return { ...top, incomplete: () => incomplete, scan() {
    incomplete = false;
    const entries = top.scan();
    const work: Array<{ root: Document | ShadowRoot; owner: Document; labels: string[] }> = [
      { root: document, owner: document, labels: [] },
    ];
    let scopeCount = 0;
    for (const { root, owner, labels } of work) {
      for (const element of root.querySelectorAll("*")) {
        const shadow = element.shadowRoot;
        const frame = element.localName === "iframe" || element.localName === "frame" ? element as HTMLIFrameElement : undefined;
        if (!shadow && !frame) continue;
        if (element.closest(excluded) || !element.getClientRects().length ||
            owner.defaultView?.getComputedStyle(element).visibility !== "visible") continue;
        let opaque = false;
        for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
          if (owner.defaultView?.getComputedStyle(ancestor).opacity === "0") { opaque = true; break; }
        }
        if (opaque) continue;
        const nested = shadow ?? (frame?.hasAttribute("srcdoc") ? null : frame?.contentDocument);
        if (!nested) continue;
        const doc = shadow ? owner : nested as Document;
        if (!doc.defaultView || !URL.canParse(doc.URL) || new URL(doc.URL).origin !== location.origin) continue;
        if (scopeCount >= 128 || labels.length >= 4) { incomplete = true; continue; }
        const label = `${shadow ? "Shadow DOM" : "Iframe"} ${++scopeCount}`;
        const path = [...labels, label];
        const reader = openRoot(nested, doc);
        for (const entry of reader.scan()) {
          entries.push({ ...entry, target: { ...entry.target, section: [...path, ...entry.target.section].slice(0, 5), inspectOnly: true } });
        }
        work.push({ root: nested, owner: doc, labels: path });
      }
    }
    return entries;
  } };
}

export function studioReaderSource(widgetReader: string) {
  return `${widgetReader}
function createStudioReader() {
  return (${addNestedReaders.toString()})(createUiReader(), (root, owner) => {
    const document = {
      querySelectorAll: root.querySelectorAll.bind(root),
      querySelector: root.querySelector.bind(root),
      getElementById: root.getElementById.bind(root),
      createTreeWalker: owner.createTreeWalker.bind(owner),
    };
    const getComputedStyle = owner.defaultView.getComputedStyle.bind(owner.defaultView);
    ${widgetReader}
    return createUiReader();
  });
}`;
}
