import type { CDPSession } from "playwright-core";

interface TreeNode {
  backendNodeId: number;
  nodeType: number;
  localName: string;
  documentURL?: string;
  shadowRootType?: string;
  children?: TreeNode[];
  shadowRoots?: TreeNode[];
  contentDocument?: TreeNode;
}

interface FrameTree {
  frame: { id: string; url: string };
  childFrames?: FrameTree[];
}

export async function readDomRoles(protocol: CDPSession, origin: string) {
  const controller = await protocol.send("Page.getFrameTree");
  const { root } = await protocol.send("DOM.getDocument", { depth: -1, pierce: true });
  const sameOrigin = (url: string | undefined) => Boolean(url && URL.canParse(url) && new URL(url).origin === origin);
  const roles = new Map<number, string>();
  const frames: FrameTree[] = [controller.frameTree];
  while (frames.length) {
    const { frame, childFrames } = frames.pop()!;
    if (!sameOrigin(frame.url)) continue;
    if (childFrames) frames.push(...childFrames);
    const tree = await protocol.send("Accessibility.getFullAXTree", { frameId: frame.id }).catch(() => undefined);
    for (const node of tree?.nodes ?? []) {
      const role: unknown = node.role?.value;
      if (!node.ignored && node.backendDOMNodeId !== undefined && typeof role === "string" && /^[a-z][a-z0-9-]{0,39}$/u.test(role)) {
        roles.set(node.backendDOMNodeId, role);
      }
    }
  }

  const byPath = new Map<string, { role: string; tag: string }>();
  const stack: Array<{ nodes: TreeNode[]; path: string }> = [{ nodes: root.children ?? [], path: "" }];
  while (stack.length) {
    const { nodes, path } = stack.pop()!;
    if (path.length > 512) continue;
    let index = 0;
    for (const node of nodes) {
      if (node.nodeType !== 1) continue;
      const key = `${path}/${index++}`;
      const role = roles.get(node.backendNodeId);
      if (role) byPath.set(key, { role, tag: node.localName.toLowerCase() });
      if (node.children) stack.push({ nodes: node.children, path: key });
      const shadow = node.shadowRoots?.find(child => child.shadowRootType === "open");
      if (shadow?.children) stack.push({ nodes: shadow.children, path: `${key}/s` });
      if (sameOrigin(node.contentDocument?.documentURL) && node.contentDocument?.children) {
        stack.push({ nodes: node.contentDocument.children, path: `${key}/f` });
      }
    }
  }
  return byPath;
}
