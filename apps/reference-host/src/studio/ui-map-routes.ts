import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Installation, PlatformStore } from "../platform/store.js";
import { uuid } from "../platform/store.js";
import { discoveryPath, openDiscoveryBrowser } from "./discovery-browser.js";
import type { DiscoveryBrowser, RecordedGuideInput } from "./discovery-browser.js";
import type { DiscoveryPolicy } from "./discovery-policy.js";
import { appendUiMap, discoverUiMap, recordUiReveal } from "./discover-ui-map.js";
import type { DiscoveredUiMap, UiMapCheckpoint } from "./discover-ui-map.js";
import type { createUiMapStore } from "./ui-map-store.js";
import { audienceName, normalizeRoleKey, roleEndpoint, verifySaasRole } from "./ui-guide-operations.js";
import type { createUiGuideOperations } from "./ui-guide-operations.js";
import type { Monitoring } from "./monitoring.js";
import type { Operator } from "../platform/identity.js";
import { uiTargetDigest } from "./ui-map-guide.js";

import type { createRecordedGuides } from "./recorded-guides.js";

type JobStatus = "preparing" | "ready" | "scanning" | "complete" | "paused" | "access-required" | "resume-state-changed" | "failed";
interface Job {
  id: string;
  owner: string;
  detachMonitor?: () => void;
  tenantId: string;
  applicationId: string;
  origin: string;
  audience: string;
  status: JobStatus;
  scanResult?: "complete" | "paused";
  scanBatches?: number;
  browser?: DiscoveryBrowser;
  timer?: ReturnType<typeof setTimeout>;
  task?: Promise<void>;
  abort: AbortController;
  control: AbortController;
  observing?: boolean;
  recording?: { map?: DiscoveredUiMap | undefined; busy: boolean; steps: RecordedGuideInput[] };
}

const originField = z.string().min(1).max(190);
const readQuery = z.strictObject({ origin: originField, audience: audienceName.default("public") });
const requestBody = z.discriminatedUnion("action", [
  readQuery.extend({ action: z.enum(["prepare", "start", "resume"]), startPath: discoveryPath.optional() }),
  readQuery.extend({ action: z.enum(["record", "save-recording", "discard-recording", "draft-recording"]), jobId: uuid }),
  readQuery.extend({ action: z.literal("close"), jobId: uuid.optional(), startPath: discoveryPath.optional() }),
  z.strictObject({ origin: originField, action: z.literal("key"), publicKey: z.string().max(512).nullable(), endpoint: roleEndpoint.default("/api/dap/role") }),
]);
const active = (job: Job | undefined) => job && ["preparing", "ready", "scanning"].includes(job.status);

export function registerUiMapRoutes(
  app: FastifyInstance,
  directory: PlatformStore,
  maps: ReturnType<typeof createUiMapStore>,
  operations: ReturnType<typeof createUiGuideOperations>,
  allowText: (text: string) => boolean,
  monitoring: Monitoring,
  operator: (request: FastifyRequest) => Operator | undefined,
  policies: ReadonlyMap<string, DiscoveryPolicy> = new Map(),
  recordedGuides?: ReturnType<typeof createRecordedGuides>,
) {
  const jobs = new Map<string, Job>();
  const scopeKey = (scope: Pick<Job, "tenantId" | "applicationId">, origin: string, audience: string) =>
    JSON.stringify([scope.tenantId, scope.applicationId, origin, audience]);

  async function release(job: Job) {
    clearTimeout(job.timer);
    job.control.abort();
    job.detachMonitor?.();
    delete job.detachMonitor;
    const browser = job.browser;
    delete job.browser;
    await browser?.close().catch(() => {});
  }

  async function close(job: Job) {
    job.abort.abort();
    await release(job);
    await job.task;
    const key = scopeKey(job, job.origin, job.audience);
    if (jobs.get(key) === job) jobs.delete(key);
  }

  async function verifyBrowserRole(browser: DiscoveryBrowser, installation: Installation, job: Job) {
    const config = await operations.roleConfig(installation, job.origin);
    const token = config && await browser.roleToken(config.endpoint).catch(() => null);
    const role = config && token && verifySaasRole(token, config.key, { ...installation, origin: job.origin });
    return (role || "public") === job.audience;
  }

  function attach(job: Job, installation: Installation, browser: DiscoveryBrowser, interactive = false) {
    if (job.detachMonitor) return;
    job.detachMonitor = monitoring.attach({ tenantId: installation.tenantId, applicationId: installation.applicationId,
      owner: job.owner, origin: job.origin, audience: job.audience, kind: "UI зураглал", observe: () => browser.observation,
      canObserve: () => Boolean(job.observing),
      canInspectDom: () => verifyBrowserRole(browser, installation, job),
      ...(interactive ? { control: { browser, signal: job.control.signal, ready: () => job.status === "ready" && !job.recording?.busy } } : {}),
    });
  }

  async function scan(job: Job, installation: Installation, prepared: boolean, continueScan: boolean, startPath?: string) {
    let status: JobStatus = "failed";
    let returnPath = "/";
    const renewInactivityTimer = () => {
      clearTimeout(job.timer);
      job.timer = setTimeout(() => {
        job.abort.abort();
        void release(job);
      }, 4 * 60_000);
      job.timer.unref();
    };
    renewInactivityTimer();
    try {
      const saved = await maps.get(installation, job.origin, job.audience);
      const progress = continueScan ? await maps.checkpoint(installation, job.origin, job.audience) : undefined;
      if (continueScan && (!progress || progress.blocked)) return;
      if (!job.browser) job.browser = await openDiscoveryBrowser(job.origin, false, true, policies.get(job.origin));
      if (job.abort.signal.aborted) return;
      const browser = job.browser;
      await browser.finishPreparation();
      if (job.abort.signal.aborted) return;
      if (!await verifyBrowserRole(browser, installation, job)) {
        status = "access-required";
        return;
      }
      if (job.abort.signal.aborted) return;
      browser.begin();
      job.observing = true;
      attach(job, installation, browser);
      const seed = progress?.startPath ?? startPath ?? (prepared ? browser.currentPath() : "/");
      returnPath = prepared ? browser.currentPath() : seed;
      if (!prepared || seed !== returnPath) await browser.navigate(seed);
      const focus = progress?.focus ?? (seed !== "/");
      const expected = saved?.revision ?? 0;
      const trialText = (policies.get(job.origin)?.fields ?? []).filter(field => field.kind === "fill")
        .map(field => field.value.normalize("NFKC").trim()).filter(Boolean);
      const allowsScanText = (text: string) => allowText(text) && !trialText.some(value =>
        value.length < 4 ? text === value : text.includes(value));
      const saveProgress = async (checkpoint: UiMapCheckpoint) => {
        renewInactivityTimer();
        if (job.abort.signal.aborted || !await verifyBrowserRole(browser, installation, job)) return false;
        const saved = await maps.save(installation, job.origin, job.audience, expected, { map: checkpoint.map, checkpoint, focus });
        if (saved) job.scanBatches = (job.scanBatches ?? 0) + 1;
        return saved;
      };
      const result = await discoverUiMap(browser, seed, job.abort.signal, allowsScanText,
        { focus, onCheckpoint: saveProgress, ...(progress ? { resume: progress } : {}) });
      if (job.abort.signal.aborted) return;
      if ("access" in result) {
        if (result.access === "access-required" || result.access === "resume-state-changed") status = result.access;
        return;
      }
      if (!await verifyBrowserRole(browser, installation, job)) {
        status = "access-required";
        return;
      }
      if (await maps.save(installation, job.origin, job.audience, expected, { ...result, focus })) {
        status = result.checkpoint ? "paused" : "complete";
      } else if (!result.checkpoint && await maps.save(installation, job.origin, job.audience, expected, {
        map: result.map, focus, checkpoint: { map: result.map, focus, startPath: seed, pending: [], blocked: "storage" },
      })) {
        status = "paused";
      }
    } catch {
      status = "failed";
    } finally {
      clearTimeout(job.timer);
      const browser = job.browser;
      const saved = status === "complete" || status === "paused" ? status : undefined;
      const restored = saved && browser && !job.abort.signal.aborted &&
        await browser.restoreControl(returnPath).then(() => true, () => false);
      if (saved && restored && browser && !job.abort.signal.aborted) {
        job.detachMonitor?.();
        delete job.detachMonitor;
        job.observing = false;
        job.control = new AbortController();
        job.status = "ready";
        job.scanResult = saved;
        attach(job, installation, browser, true);
        scheduleBrowserExpiry(job);
      } else {
        await release(job);
        job.status = status;
        if (!job.abort.signal.aborted) scheduleBrowserExpiry(job);
      }
    }
  }

  function scheduleBrowserExpiry(job: Job) {
    job.timer = setTimeout(() => { void close(job); }, 5 * 60_000);
    job.timer.unref();
  }

  async function prepare(job: Job, installation: Installation, startPath?: string) {
    try {
      job.browser = await openDiscoveryBrowser(job.origin, false, true, policies.get(job.origin));
      if (job.abort.signal.aborted) { await release(job); return; }
      await job.browser.navigate(startPath ?? "/");
      if (job.abort.signal.aborted) { await release(job); return; }
      job.status = "ready";
      attach(job, installation, job.browser, true);
      scheduleBrowserExpiry(job);
    } catch {
      job.status = "failed";
      await release(job);
      if (!job.abort.signal.aborted) scheduleBrowserExpiry(job);
    }
  }

  async function changeRecording(job: Job, installation: Installation, action: "record" | "save-recording" | "discard-recording"): Promise<string | undefined> {
    const browser = job.browser!;
    if (job.recording?.busy) return "discovery_busy";
    if (action === "record") {
      if (job.recording) return "discovery_busy";
      const recording = { busy: true, map: undefined as DiscoveredUiMap | undefined, steps: [] as RecordedGuideInput[] };
      job.recording = recording;
      try {
        if (!await verifyBrowserRole(browser, installation, job) || job.abort.signal.aborted) {
          delete job.recording;
          return "studio_login_required";
        }
        await browser.recordGuide?.(input => {
          const previous = recording.steps.at(-1);
          if (recording.steps.length < 32 && (previous?.target.marker !== input.target.marker || previous?.wait !== input.wait)) {
            recording.steps.push(input);
          }
        });
        await browser.recordClicks(async (before, target) => {
          if (job.abort.signal.aborted || (recording.map?.transitions.length ?? 0) >= 16) return;
          const observed = await recordUiReveal(browser, before, target, allowText);
          if (observed && await verifyBrowserRole(browser, installation, job) && !job.abort.signal.aborted) {
            recording.map = recording.map ? appendUiMap(recording.map, observed) : observed;
          }
        });
      } catch (error) {
        delete job.recording;
        throw error;
      } finally { recording.busy = false; }
      return;
    }
    const recording = job.recording;
    if (!recording) return "recording_required";
    recording.busy = true;
    let keep = false;
    try {
      await browser.recordGuide?.(undefined);
      await browser.recordClicks(undefined);
      if (action === "discard-recording") return;
      if (!recording.map) return "recording_empty";
      if (!await verifyBrowserRole(browser, installation, job) || job.abort.signal.aborted) return "studio_login_required";
      const saved = await maps.get(installation, job.origin, job.audience);
      if (!await maps.save(installation, job.origin, job.audience, saved?.revision ?? 0,
        { map: recording.map, focus: true, recorded: true })) {
        keep = true;
        return "recording_conflict";
      }
      return undefined;
    } finally {
      if (keep) recording.busy = false;
      else delete job.recording;
    }
  }

  app.addHook("onClose", async () => { await Promise.allSettled([...jobs.values()].map(close)); });
  const path = "/api/platform/tenants/:id/ui-map";
  app.get<{ Params: { id: string } }>(path, async (req, reply) => {
    const id = uuid.safeParse(req.params.id);
    const query = readQuery.extend({ domState: z.string().regex(/^[a-f0-9]{24}$/u).optional(), draft: z.literal("1").optional() }).safeParse(req.query);
    const installation = id.success && query.success ? await directory.lookup(id.data) : undefined;
    if (!query.success || !installation?.allowedOrigins.includes(query.data.origin)) {
      return reply.code(404).send({ error: "not_found" });
    }
    const { origin, audience, domState } = query.data;
    if (domState) {
      const result = query.data.draft ? await maps.checkpoint(installation, origin, audience) : await maps.get(installation, origin, audience);
      const state = result?.map.states.find(item => item.id === domState);
      if (!state?.structure) return reply.code(404).send({ error: "not_found" });
      return { page: state.page, ...state.structure };
    }
    const [saved, draft, audiences, key, usage] = await Promise.all([
      maps.get(installation, origin, audience, true), maps.checkpoint(installation, origin, audience),
      maps.audiences(installation, origin), operations.roleConfig(installation, origin), operations.report(installation, origin, audience),
    ]);
    const currentTargets = new Map(saved?.map.states.flatMap(state =>
      state.targets.map(target => [uiTargetDigest(target), target] as const)));
    const previousTargets = new Map(saved?.previousMap?.states.flatMap(state =>
      state.targets.map(target => [uiTargetDigest(target), target] as const)));
    const failures = usage.failures.map(failure => {
      const targets = failure.revision === saved?.revision ? currentTargets
        : failure.revision === (saved?.revision ?? 0) - 1 ? previousTargets : undefined;
      const target = targets?.get(String(failure.target));
      const seed = targets?.get(String(failure.firstTarget))?.page ?? target?.page;
      return { ...failure, page: target?.page, label: target?.name || target?.marker, seed };
    });
    const job = jobs.get(scopeKey(installation, origin, audience));
    const ownedJob = job?.owner === operator(req)?.userId ? job : undefined;
    const summarize = (map: DiscoveredUiMap) => ({ ...map, states: map.states.map(({ structure, ...state }) => ({
      ...state, ...(structure ? { domNodes: structure.nodes.length } : {}),
    })) });
    return { status: ownedJob?.status ?? (draft ? "paused" : "idle"),
      jobId: ownedJob?.id,
      scanResult: ownedJob?.scanResult,
      scanBatches: ownedJob?.scanBatches,
      capturedSteps: ownedJob?.recording?.steps.length ?? 0,
      recording: Boolean(ownedJob?.recording), recordedCount: ownedJob?.recording?.map?.transitions.length ?? 0,
      saved: saved ? { ...saved, map: summarize(saved.map), previousMap: saved.previousMap && summarize(saved.previousMap) } : null,
      audiences, roleEndpoint: key?.endpoint ?? null, usage: { ...usage, failures },
      draft: draft ? { map: summarize(draft.map), blocked: draft.blocked,
        pending: [...draft.pending, ...draft.retry ?? []].flatMap(item => item.actions.slice(item.next)) } : null };
  });

  app.post<{ Params: { id: string } }>(path, async (req, reply) => {
    const id = uuid.safeParse(req.params.id);
    const body = requestBody.safeParse(req.body);
    if (!id.success || !body.success) return reply.code(422).send({ error: "invalid_discovery" });
    const installation = await directory.lookup(id.data);
    const { origin, action } = body.data;
    if (!installation?.allowedOrigins.includes(origin)) return reply.code(404).send({ error: "not_found" });
    if (action === "key") {
      const key = body.data.publicKey === null ? null : normalizeRoleKey(body.data.publicKey);
      if (!key && body.data.publicKey !== null) return reply.code(422).send({ error: "invalid_role_key" });
      await operations.setRoleKey(installation, origin, key ? { key, endpoint: body.data.endpoint } : null);
      return { keyConfigured: Boolean(key) };
    }
    const { audience } = body.data;
    const owner = operator(req)?.userId;
    if (!owner) return reply.code(403).send({ error: "forbidden" });
    const scope = scopeKey(installation, origin, audience);
    const existing = jobs.get(scope);
    if (action === "close") {
      const { jobId } = body.data;
      if (existing?.owner === owner &&
          (!jobId || existing.id === jobId)) await close(existing);
      return { status: "idle" };
    }
    if (!installation.enabled) return reply.code(409).send({ error: "discovery_disabled" });
    if (audience === "legacy") return reply.code(422).send({ error: "invalid_audience" });
    if (action === "record" || action === "save-recording" || action === "discard-recording" || action === "draft-recording") {
      if (!existing || existing.owner !== owner ||
          existing.id !== body.data.jobId || existing.status !== "ready" || !existing.browser) {
        return reply.code(409).send({ error: "recording_requires_browser" });
      }
      if (action === "draft-recording") {
        const recording = existing.recording;
        if (!recordedGuides || !recording?.steps.length || recording.busy) return reply.code(409).send({ error: "recording_empty" });
        recording.busy = true;
        try {
          await existing.browser.recordGuide?.(undefined);
          await existing.browser.recordClicks(undefined);
          if (!await verifyBrowserRole(existing.browser, installation, existing)) {
            return reply.code(409).send({ error: "studio_login_required" });
          }
          const draft = await recordedGuides.fromRecording(installation, owner, recording.steps);
          return "error" in draft ? reply.code(422).send(draft) : { status: existing.status, jobId: existing.id, ...draft };
        } finally {
          recording.busy = false;
        }
      }
      const error = await changeRecording(existing, installation, action);
      return error ? reply.code(409).send({ error }) : { status: existing.status, jobId: existing.id };
    }
    const startPath = "startPath" in body.data ? body.data.startPath : undefined;
    if (audience !== "public" && !await operations.roleConfig(installation, origin)) return reply.code(409).send({ error: "role_key_required" });
    if (startPath && (!allowText(startPath) || new URL(startPath, origin).origin !== origin)) return reply.code(422).send({ error: "invalid_discovery" });
    if (action === "resume") {
      const draft = await maps.checkpoint(installation, origin, audience);
      if (!draft || draft.blocked) return reply.code(409).send({ error: "discovery_restart_required" });
    }
    const current = jobs.get(scope);
    const prepared = current?.owner === owner &&
      current.status === "ready" && !current.abort.signal.aborted && action !== "prepare" ? current : undefined;
    if (prepared?.recording) return reply.code(409).send({ error: "discovery_busy" });
    if (active(current) && !prepared) return reply.code(409).send({ error: "discovery_busy" });
    if (!prepared && [...jobs.values()].filter(active).length >= 4) return reply.code(409).send({ error: "discovery_busy" });
    if (audience !== "public" && action !== "prepare" && !prepared) return reply.code(409).send({ error: "studio_login_required" });
    if (current && !prepared) clearTimeout(current.timer);
    const job: Job = prepared ?? { id: randomUUID(), owner, tenantId: installation.tenantId, applicationId: installation.applicationId, origin, audience,
      status: "preparing", abort: new AbortController(), control: new AbortController() };
    jobs.set(scope, job);
    clearTimeout(job.timer);
    if (action === "prepare") job.task = prepare(job, installation, startPath);
    else {
      job.status = "scanning";
      delete job.scanResult;
      delete job.scanBatches;
      job.control.abort();
      job.task = scan(job, installation, Boolean(prepared), action === "resume", startPath);
    }
    return reply.code(202).send({ status: job.status, jobId: job.id });
  });
}
