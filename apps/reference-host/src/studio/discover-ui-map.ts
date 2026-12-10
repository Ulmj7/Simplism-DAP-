import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { UiTarget } from "@dap/browser-runtime";
import type { DiscoveryBrowser, DiscoveryObservation } from "./discovery-browser.js";
import type { DiscoveryAction } from "./discovery-dom.js";
import type { DiscoveryStructure } from "./discovery-structure.js";
import { secretNameHit } from "./element-privacy.js";
import { uiTargetDigest } from "./ui-map-guide.js";

export interface UiMapState {
  id: string;
  page: string;
  targets: UiTarget[];
  truncated: boolean;
  structure?: DiscoveryStructure;
}
type ReadFailure = "access-required" | "unreadable" | "action-failed" | "page-not-ready" | "unexpected-page" | "restore-failed";
type TransitionStatus = "observed" | ReadFailure | "no-change" | "limited";
interface Transition {
  from: string;
  action: DiscoveryAction;
  status: TransitionStatus;
  to?: string;
  witnesses?: string[];
  manual?: true;
}
export interface DiscoveredUiMap {
  start: string;
  states: UiMapState[];
  transitions: Transition[];
  limited: boolean;
}
type Observed = { state: UiMapState; actions: DiscoveryAction[]; coverage: string; screen: string; ready: boolean; hasContent: boolean };
type Observation = Observed | { access: "access-required" | "unreadable" };
type Sample = Observation | { access: ReadFailure };
type Hop = { action: DiscoveryAction; to: string };
type PendingScreen = { from: string; actions: DiscoveryAction[]; path: Hop[]; next: number };
export interface UiMapCheckpoint {
  startPath: string;
  focus: boolean;
  map: DiscoveredUiMap;
  pending: PendingScreen[];
  retry?: PendingScreen[];
  blocked?: "coverage" | "storage";
}

const maxStates = 30;
const maxTransitions = 80;
export const maxGraphBytes = 48_000_000;
const batchTimeout = 120_000;
const sampleInterval = 90;
const pageReadyTimeout = 6_000;

function toSample(observation: DiscoveryObservation, allowText: (text: string) => boolean): Observation {
  if ("access" in observation) return observation;
  const { page, truncated, expanded } = observation;
  const safe = (text: string) => allowText(text) && !secretNameHit(text);
  const safeTarget = (target: UiTarget) =>
    [target.page, target.name, ...target.section, target.marker ?? "", target.guideLabel ?? "", target.guideSection ?? ""].every(safe);
  const targets = observation.targets.filter(safeTarget);
  const safeAction = (action: DiscoveryAction) => safeTarget(action.target) && (!action.href || safe(action.href));
  const actions = observation.actions.filter(safeAction);
  const stateTargets = observation.stateTargets.filter(safeTarget);
  const id = createHash("sha256").update(JSON.stringify([page, stateTargets, expanded, observation.stateActions.filter(safeAction)])).digest("hex").slice(0, 24);
  const { contentKey, ready, hasContent } = observation;
  const coverage = createHash("sha256").update(JSON.stringify([id, targets, truncated, contentKey])).digest("hex");
  const screenTargets = stateTargets.map(target => [
    target.section, target.role, target.name, target.marker, target.guideLabel, target.guideSection, target.inDialog,
  ]);
  const screen = createHash("sha256").update(JSON.stringify([contentKey, screenTargets])).digest("hex");
  return { state: { id, page, targets, truncated }, actions, coverage, screen, ready, hasContent };
}

async function stable(observe: () => Promise<Observation>, previous?: string, signal?: AbortSignal): Promise<Observation> {
  let last: string | undefined;
  let lastState: string | undefined;
  let unchanged: Observed | undefined;
  for (let attempt = 0; attempt < 24 && !signal?.aborted; attempt++) {
    const observation = await observe().catch(() => undefined);
    if (observation && "access" in observation) return observation;
    if (observation?.ready) {
      if (last === observation.coverage && observation.state.id !== previous &&
          ((observation.state.targets.length && (previous || observation.hasContent)) || attempt >= 12)) return observation;
      if (lastState === observation.state.id) unchanged = observation;
    }
    last = observation?.ready ? observation.coverage : undefined;
    lastState = observation?.ready ? observation.state.id : undefined;
    await sleep(sampleInterval);
  }
  return unchanged ?? { access: "unreadable" };
}

async function waitForPage(observe: () => Promise<Observation>, expectedPage: string, signal: AbortSignal,
  requirement: { previous: Observed } | { stateId: string }): Promise<Sample> {
  const until = Date.now() + pageReadyTimeout;
  let last: Observed | undefined;
  let matches = 0;
  let reached = false;
  let readPage = false;
  while (!signal.aborted && Date.now() < until) {
    const view = await observe().catch(() => undefined);
    if (view && "access" in view) {
      if (view.access === "access-required") return view;
    } else if (view) {
      readPage = true;
      if (view.state.page === expectedPage) {
        reached = true;
        // A client-side route can change the URL before replacing the previous DOM.
        const matchesScreen = "stateId" in requirement ? view.state.id === requirement.stateId
          : view.hasContent && view.screen !== requirement.previous.screen;
        if (view.ready && matchesScreen) {
          matches = last?.coverage === view.coverage ? matches + 1 : 1;
          if (matches >= ("stateId" in requirement ? 1 : 3)) return view;
          last = view;
          await sleep(sampleInterval);
          continue;
        }
      }
    }
    last = undefined;
    matches = 0;
    await sleep(sampleInterval);
  }
  return { access: reached ? "page-not-ready" : readPage ? "unexpected-page" : "unreadable" };
}

function newTargets(before: UiMapState, after: UiMapState, inDialog = false) {
  const existing = new Set(before.targets.map(uiTargetDigest));
  const observed = after.targets.map(uiTargetDigest);
  const counts = new Map<string, number>();
  for (const id of observed) counts.set(id, (counts.get(id) ?? 0) + 1);
  return observed.filter((id, index) => (!inDialog || after.targets[index]?.inDialog) &&
    !existing.has(id) && counts.get(id) === 1).slice(0, 8);
}

/** Capture an operator's same-page UI reveal without replaying their click. */
export async function recordUiReveal(
  browser: Pick<DiscoveryBrowser, "observe">, before: DiscoveryObservation, target: UiTarget, allowText: (text: string) => boolean,
): Promise<DiscoveredUiMap | undefined> {
  const initial = toSample(before, allowText);
  if ("access" in initial) return;
  const id = uiTargetDigest(target);
  if (initial.state.targets.filter(item => uiTargetDigest(item) === id).length !== 1) return;
  const next = await stable(async () => toSample(await browser.observe(), allowText), initial.state.id);
  if ("access" in next || initial.state.page !== next.state.page) return;
  const witnesses = newTargets(initial.state, next.state);
  if (!witnesses.length) return;
  return {
    start: initial.state.id, states: [initial.state, next.state],
    transitions: [{ from: initial.state.id, to: next.state.id, action: { kind: "reveal", target, href: null }, status: "observed", witnesses, manual: true }],
    limited: initial.state.truncated || next.state.truncated,
  };
}

export function appendUiMap(prior: DiscoveredUiMap, additions: DiscoveredUiMap): DiscoveredUiMap {
  const states = new Map(prior.states.map(state => [state.id, state]));
  for (const state of additions.states) states.set(state.id, { ...states.get(state.id), ...state });
  const transitions = new Map([...prior.transitions, ...additions.transitions]
    .map(edge => [JSON.stringify([edge.from, edge.to, edge.action.kind, uiTargetDigest(edge.action.target)]), edge]));
  return { start: prior.start, states: [...states.values()], transitions: [...transitions.values()], limited: prior.limited || additions.limited };
}

export function retainRecordedReveals(snapshot: DiscoveredUiMap, previous: DiscoveredUiMap): DiscoveredUiMap {
  const states = new Map(snapshot.states.map(state => [state.id, state]));
  const previousStates = new Map(previous.states.map(state => [state.id, state]));
  const transitions: Transition[] = [];
  const remaining = previous.transitions.filter(edge => edge.manual);
  while (remaining.length) {
    const reachable = remaining.findIndex(edge => states.has(edge.from));
    if (reachable === -1) break;
    const edge = remaining.splice(reachable, 1)[0]!;
    const destination = edge.to && previousStates.get(edge.to);
    if (!destination) continue;
    if (!states.has(destination.id)) states.set(destination.id, destination);
    transitions.push(edge);
  }
  return appendUiMap(snapshot, { ...snapshot, states: [...states.values()], transitions });
}

export async function discoverUiMap(
  browser: Pick<DiscoveryBrowser, "observe" | "perform" | "navigate" | "back" | "currentPath"> & Partial<Pick<DiscoveryBrowser, "structure">>,
  startPath: string,
  cancelled: AbortSignal,
  allowText: (text: string) => boolean,
  options?: { focus: boolean; resume?: UiMapCheckpoint; onCheckpoint?: (checkpoint: UiMapCheckpoint) => Promise<boolean> },
): Promise<{ map: DiscoveredUiMap; checkpoint?: UiMapCheckpoint } | { access: "access-required" | "unreadable" | "resume-state-changed" }> {
  const shouldStop = () => cancelled.aborted;
  const observe = async () => toSample(await browser.observe(), allowText);
  const resume = options?.resume;
  const resumeRoot = resume?.map.states.find(state => state.id === resume.map.start);
  if (resume && !resumeRoot) return { access: "resume-state-changed" };
  const initial = resumeRoot
    ? await waitForPage(observe, resumeRoot.page, cancelled, { stateId: resumeRoot.id })
    : await stable(observe, undefined, cancelled);
  if ("access" in initial) {
    return { access: initial.access === "access-required" ? "access-required"
      : resume && initial.access !== "unreadable" ? "resume-state-changed" : "unreadable" };
  }
  const initialId = initial.state.id;
  const initialPage = initial.state.page;
  async function captureStructure(state: UiMapState) {
    if (!browser.structure || shouldStop()) return;
    const structure = await browser.structure(state.page).catch(() => undefined);
    if (structure) state.structure = structure;
    state.truncated ||= !structure || structure.truncated;
  }
  if (!resume) await captureStructure(initial.state);
  const map: DiscoveredUiMap = resume?.map ??
    { start: initialId, states: [initial.state], transitions: [], limited: initial.state.truncated };
  const known = new Map(map.states.map(state => [state.id, state]));
  const queue: PendingScreen[] = resume?.pending.map(item => ({ ...item })) ?? [{ from: initialId, actions: initial.actions, path: [], next: 0 }];
  const retries = [...resume?.retry ?? []];
  let batchStates = 0;
  let batchTransitions = 0;
  let batchDeadline = Date.now() + batchTimeout;
  let retried = false;
  let graphBytes = Buffer.byteLength(JSON.stringify(map));
  let current: Observed | undefined = initial;
  const history: Observed[] = [];
  const actionKey = (from: string, action: DiscoveryAction) => JSON.stringify([from, action.kind, action.href, uiTargetDigest(action.target)]);
  const transitionIndexes = new Map(map.transitions.map((edge, index) => [actionKey(edge.from, edge.action), index]));

  function checkpoint(pending = queue, blocked?: UiMapCheckpoint["blocked"]): UiMapCheckpoint {
    return { startPath, focus: options?.focus ?? false, map, pending,
      ...(pending === queue && retries.length ? { retry: retries } : {}), ...(blocked ? { blocked } : {}) };
  }

  async function follow(action: DiscoveryAction, from: Observed): Promise<Sample> {
    if (!await browser.perform(action).catch(() => false)) return { access: "action-failed" };
    if (action.kind === "link" && action.href) {
      const next = await waitForPage(observe, action.href, cancelled, { previous: from });
      try {
        if (browser.currentPath() !== from.state.page) history.push(from);
      } catch { history.length = 0; }
      return next;
    }
    return stable(observe, from.state.id, cancelled);
  }

  async function restore(path: Hop[], destination: string): Promise<Sample> {
    while (!shouldStop() && history.length && current?.state.id !== initialId) {
      const prior = history.pop()!;
      current = undefined;
      if (!await browser.back().then(() => true, () => false)) break;
      const restored = await waitForPage(observe, prior.state.page, cancelled, { stateId: prior.state.id });
      if ("access" in restored) {
        if (restored.access === "access-required") return restored;
        break;
      }
      current = restored;
      if (current.state.id === destination) return current;
    }
    const lastHop = path.at(-1);
    const destinationPage = known.get(destination)?.page;
    // A previously observed link can be restored directly when the live page matches the recorded state.
    if (lastHop?.action.kind === "link" && destinationPage && !shouldStop() && lastHop.action.href === destinationPage) {
      history.length = 0;
      current = undefined;
      if (await browser.navigate(destinationPage).then(() => true, () => false)) {
        const restored = await waitForPage(observe, destinationPage, cancelled, { stateId: destination });
        if ("state" in restored) return current = restored;
        if (restored.access === "access-required") return restored;
      }
    }
    let replayFrom = current;
    if (replayFrom?.state.id !== initialId) {
      history.length = 0;
      current = undefined;
      if (shouldStop() || !await browser.navigate(initialPage).then(() => true, () => false)) return { access: "restore-failed" };
      const root = await waitForPage(observe, initialPage, cancelled, { stateId: initialId });
      if ("access" in root) return { access: root.access === "access-required" ? root.access : "restore-failed" };
      current = replayFrom = root;
    }
    for (const hop of path) {
      if (shouldStop()) return { access: "restore-failed" };
      const next = await follow(hop.action, replayFrom);
      current = "state" in next ? next : undefined;
      if ("access" in next) return { access: next.access === "access-required" ? next.access : "restore-failed" };
      if (next.state.id !== hop.to) return { access: "restore-failed" };
      replayFrom = next;
    }
    return current?.state.id === destination ? current : { access: "restore-failed" };
  }

  function record(transition: Transition) {
    const key = actionKey(transition.from, transition.action);
    const index = transitionIndexes.get(key);
    if (index === undefined) {
      transitionIndexes.set(key, map.transitions.length);
      map.transitions.push(transition);
    } else {
      graphBytes -= Buffer.byteLength(JSON.stringify(map.transitions[index])) + 1;
      map.transitions[index] = transition;
    }
    graphBytes += Buffer.byteLength(JSON.stringify(transition)) + 1;
    batchTransitions++;
  }

  scan: while (queue.length || (!retried && retries.length)) {
    if (!queue.length) {
      queue.push(...retries.splice(0));
      retried = true;
    }
    const item = queue[0]!;
    const { path, from } = item;
    while (item.next < item.actions.length) {
      if (graphBytes >= maxGraphBytes) {
        map.limited = true;
        return { map, checkpoint: checkpoint(queue, "storage") };
      }
      if (shouldStop()) return { map, checkpoint: checkpoint() };
      if (Date.now() >= batchDeadline || batchTransitions >= maxTransitions || batchStates >= maxStates) {
        const progress = checkpoint();
        if (!await options?.onCheckpoint?.(progress)) return { map, checkpoint: progress };
        batchStates = batchTransitions = 0;
        batchDeadline = Date.now() + batchTimeout;
      }
      const action = item.actions[item.next++]!;
      const sourceView = current?.state.id === from ? current : await restore(path, from);
      if ("access" in sourceView) {
        record({ from, action, status: sourceView.access });
        retries.push({ from, path, actions: [action], next: 0 });
        continue;
      }
      const next = await follow(action, sourceView);
      if ("access" in next) {
        record({ from, action, status: next.access });
        retries.push({ from, path, actions: [action], next: 0 });
        current = undefined;
        continue;
      }
      const to = next.state.id;
      current = next;
      if (to === from) {
        record({ from, action, status: "no-change" });
        continue;
      }
      const requiresWitness = ["dialog", "reveal", "fill", "select"].includes(action.kind);
      const source = known.get(from);
      const witnesses = requiresWitness && source && source.page === next.state.page
        ? newTargets(source, next.state, action.kind === "dialog") : [];
      if (requiresWitness && !witnesses.length) {
        record({ from, action, status: "no-change" });
        continue;
      }
      const transition: Transition = { from, action, status: "observed", to, ...(witnesses.length ? { witnesses } : {}) };
      const isNew = !known.has(to);
      if (isNew) await captureStructure(next.state);
      const stateBytes = isNew ? Buffer.byteLength(JSON.stringify(next.state)) + 1 : 0;
      if (graphBytes + Buffer.byteLength(JSON.stringify(transition)) + 1 + stateBytes > maxGraphBytes) {
        item.next--;
        map.limited = true;
        return { map, checkpoint: checkpoint(queue, "storage") };
      }
      record(transition);
      if (!isNew) continue;
      known.set(to, next.state);
      map.states.push(next.state);
      batchStates++;
      graphBytes += stateBytes;
      map.limited ||= next.state.truncated;
      const pending = { from: to, actions: next.actions, path: [...path, { action, to }], next: 0 };
      if (action.kind !== "link" && pending.actions.length) {
        queue.unshift(pending);
        continue scan;
      }
      if (pending.actions.length) queue.push(pending);
    }
    queue.shift();
  }
  if (map.limited) return { map, checkpoint: checkpoint(retries, "coverage") };
  if (retries.length) return { map, checkpoint: checkpoint(retries) };
  return { map };
}
