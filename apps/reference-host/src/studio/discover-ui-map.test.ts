import { expect, it, vi } from "vitest";
import type { DiscoveryObservation } from "./discovery-browser.js";
import { discoverUiMap } from "./discover-ui-map.js";
import type { UiMapCheckpoint } from "./discover-ui-map.js";

vi.mock("node:timers/promises", () => ({ setTimeout: async () => undefined }));

function fixture(end: number, truncated = false) {
  const home = "/dashboard";
  let page = home;
  const links = Array.from({ length: end }, (_, index) => ({
    target: { page: home, section: [], role: "link" as const, name: `Open panel ${index}`, marker: null },
    kind: "link" as const, href: `${home}/panel-${index}`,
  }));
  const browser = {
    currentPath: () => page,
    back: async () => { page = home; },
    navigate: async () => { throw new Error("A full reload is not required for this fixture"); },
    perform: async (action: (typeof links)[number] | { href: string | null }) => { if (!action.href) return false; page = action.href; return true; },
    async observe(): Promise<DiscoveryObservation> {
      const actions = page === home ? links : [];
      const targets = page === home ? actions.map(action => action.target) :
        [{ page, section: [], role: "button" as const, name: page, marker: null }];
      return { page, targets, stateTargets: targets, actions, stateActions: actions, expanded: [],
        ready: true, hasContent: true, contentKey: "1", truncated };
    },
  };
  return browser;
}

it("checkpoints and continues past 30 states in the same job", async () => {
  const checkpoints: UiMapCheckpoint[] = [];
  const result = await discoverUiMap(fixture(34), "/dashboard", new AbortController().signal, () => true, {
    focus: true,
    onCheckpoint: async checkpoint => { checkpoints.push(structuredClone(checkpoint)); return true; },
  });
  expect(checkpoints).toHaveLength(1);
  expect(checkpoints[0]?.map.states).toHaveLength(31);
  expect(result).toHaveProperty("map.states");
  if (!("map" in result)) return;
  expect(result.map.states).toHaveLength(35);
  expect(result.checkpoint).toBeUndefined();
}, 15_000);

it("keeps a limited DOM as a draft instead of reporting completion", async () => {
  const result = await discoverUiMap(fixture(0, true), "/dashboard", new AbortController().signal, () => true);
  expect(result).toMatchObject({ map: { limited: true }, checkpoint: { blocked: "coverage" } });
});

it("records the DOM once per state through more than 16 sequential pages", async () => {
  let index = 0;
  const end = 20;
  const path = () => `/step-${index}`;
  const structure = vi.fn(async () => ({ nodes: [[-1, "html"], [0, "body"]] as Array<[number, string]>, truncated: false }));
  const browser = {
    currentPath: path, structure,
    back: async () => { throw new Error("Unexpected back"); },
    navigate: async () => { throw new Error("Unexpected reload"); },
    perform: async () => { index++; return true; },
    async observe(): Promise<DiscoveryObservation> {
      const target = { page: path(), section: [], role: "link" as const, name: `Step ${index}`, marker: null };
      const actions = index < end ? [{ kind: "link" as const, href: `/step-${index + 1}`, target }] : [];
      return { page: path(), targets: [target], stateTargets: [target], actions, stateActions: actions, expanded: [],
        ready: true, hasContent: true, contentKey: "1", truncated: false };
    },
  };
  const result = await discoverUiMap(browser, path(), new AbortController().signal, () => true);
  if (!("map" in result)) throw new Error(result.access);
  expect(result.checkpoint).toBeUndefined();
  expect(result.map.states).toHaveLength(end + 1);
  expect(structure).toHaveBeenCalledTimes(end + 1);
  expect(result.map.states.at(-1)?.structure?.nodes).toEqual([[-1, "html"], [0, "body"]]);
});
