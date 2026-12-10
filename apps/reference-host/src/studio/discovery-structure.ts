/// <reference lib="dom" />

import { z } from "zod";

const maxNodes = 100_000;
export const discoveryStructure = z.strictObject({
  nodes: z.array(z.tuple([z.number().int().min(-1).max(maxNodes - 1), z.string().min(1).max(64)])).max(maxNodes),
  truncated: z.boolean(),
});
export type DiscoveryStructure = z.infer<typeof discoveryStructure>;

// Runs inside the checked page. Capture structure without copying text, attributes or field values.
export function readDiscoveryStructure(expectedPage: string, origin: string, limit: number): DiscoveryStructure | null {
  const page = location.pathname + (/^#!?\//u.test(location.hash) ? location.hash : "");
  if (location.origin !== origin || page !== expectedPage) return null;
  const nodes: DiscoveryStructure["nodes"] = [];
  const work: { node: Node; parent: number; siblings?: true }[] = [{ node: document.documentElement, parent: -1 }];
  const excluded = "[data-ai-private],[data-ai-ignore],[data-ai-redact],input,textarea,[contenteditable]:not([contenteditable=false]),script,style,template,noscript";
  while (work.length && nodes.length < limit) {
    const { node, parent, siblings } = work.pop()!;
    if (siblings && node.nextSibling) work.push({ node: node.nextSibling, parent, siblings });
    if (node.nodeType === Node.TEXT_NODE && !node.nodeValue?.trim()) continue;
    const index = nodes.length;
    if (node.nodeType === Node.TEXT_NODE) nodes.push([parent, "#text"]);
    else if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) nodes.push([parent, "#shadow-root"]);
    else if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      const tag = element.localName.slice(0, 64);
      if (element.matches("[data-ai-private],[data-ai-ignore],[data-ai-redact]")) {
        nodes.push([parent, "#private"]);
        continue;
      }
      nodes.push([parent, tag]);
      if (element.matches(excluded)) continue;
      if (tag === "iframe" || tag === "frame") {
        const frame = element as HTMLIFrameElement;
        const nested = frame.hasAttribute("srcdoc") ? null : frame.contentDocument;
        if (nested?.documentElement && /^https?:/u.test(nested.URL) && new URL(nested.URL).origin === origin) {
          work.push({ node: nested.documentElement, parent: index });
        }
      }
      if (element.shadowRoot) work.push({ node: element.shadowRoot, parent: index });
    } else continue;
    if (node.firstChild) work.push({ node: node.firstChild, parent: index, siblings: true });
  }
  return { nodes, truncated: work.length > 0 };
}

export const structureNodeLimit = maxNodes;
