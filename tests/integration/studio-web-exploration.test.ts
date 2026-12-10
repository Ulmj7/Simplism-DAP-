import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { fastify } from "fastify";
import { describe, expect, it } from "vitest";
import { discoverUiMap } from "../../apps/reference-host/src/studio/discover-ui-map.js";
import { openDiscoveryBrowser } from "../../apps/reference-host/src/studio/discovery-browser.js";
import { discoveryPolicies } from "../../apps/reference-host/src/studio/discovery-policy.js";
import { createMonitoring } from "../../apps/reference-host/src/studio/monitoring.js";
import { registerUiMapRoutes } from "../../apps/reference-host/src/studio/ui-map-routes.js";
import { startFixtureApp } from "../fixtures/studio-app/server.mjs";

describe("Studio web exploration", () => {
  it("reads the authenticated fixture's routes and nested DOM, explores a form, and blocks its write", async () => {
    const app = await startFixtureApp();
    const config = JSON.stringify([{
      origin: app.origin, sessionRefreshPath: "/exploration/refresh",
      fields: [
        { page: "/exploration/series", marker: "series.type", kind: "select", value: "sample" },
        { page: "/exploration/series", marker: "series.name", kind: "fill", value: "Fixture title" },
      ],
    }]);
    expect(discoveryPolicies({ NODE_ENV: "production", DAP_STUDIO_DEV_EXPLORATION: config }).size).toBe(0);
    const policy = discoveryPolicies({ NODE_ENV: "development", DAP_STUDIO_DEV_EXPLORATION: config }).get(app.origin);
    let browser: Awaited<ReturnType<typeof openDiscoveryBrowser>> | undefined;
    try {
      browser = await openDiscoveryBrowser(app.origin, false, false, policy);
      browser.begin();
      await browser.navigate("/exploration");
      const runtime = browser;
      await expect.poll(async () => {
        const page = await runtime.observe();
        return "targets" in page && page.targets.some(target => target.name === "Frame control");
      }, { timeout: 5_000 }).toBe(true);
      const dom = await runtime.observation.dom();
      expect(dom.nodes).toHaveLength(500);
      expect(dom.nextCursor).not.toBeNull();
      expect(dom.nodes.some(node => node.kind === "shadow-root")).toBe(true);
      expect(dom.nodes.find(node => node.tag === "hr")?.role).toBe("separator");
      const more = await runtime.observation.dom(dom.nextCursor!);
      expect(more.nodes[0]!.id).toBeGreaterThan(dom.nodes.at(-1)!.id);
      const result = await discoverUiMap(runtime, "/exploration", new AbortController().signal, () => true);
      expect(result).toHaveProperty("map");
      if (!("map" in result)) throw new Error(result.access);
      expect(result.checkpoint).toBeUndefined();
      const structure = result.map.states.find(state => state.id === result.map.start)?.structure;
      expect(structure?.nodes).toEqual(expect.arrayContaining([
        expect.arrayContaining(["#shadow-root"]), expect.arrayContaining(["#private"]), expect.arrayContaining(["hr"]),
      ]));
      expect(structure?.nodes.every(([parent], index) => parent < index)).toBe(true);
      const targets = result.map.states.flatMap(state => state.targets);
      expect(targets).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "Control 90" }),
        expect.objectContaining({ name: "Shadow control", inspectOnly: true }),
        expect.objectContaining({ name: "Frame control", inspectOnly: true }),
        expect.objectContaining({ name: "Preview card" }),
        expect.objectContaining({ name: "Filter episodes", page: "/exploration/episodes" }),
      ]));
      expect(targets.map(target => target.name)).not.toContain("Private shadow control");
      expect(result.map.transitions).toEqual(expect.arrayContaining([
        expect.objectContaining({ action: expect.objectContaining({ kind: "dialog" }), status: "observed" }),
        expect.objectContaining({ action: expect.objectContaining({ kind: "select" }), status: "observed" }),
        expect.objectContaining({ action: expect.objectContaining({ kind: "fill" }), status: "observed" }),
      ]));
      expect(JSON.stringify(result.map)).not.toContain("Fixture title");
      await delay(50);
      const requests = await (await fetch(app.origin + "/exploration/status")).json();
      expect(requests.explorationRefreshes).toBeGreaterThan(0);
      expect(requests.explorationWrites).toBe(0);
    } finally {
      await Promise.allSettled([browser?.close(), app.close()]);
    }
  }, 60_000);

  it("keeps active browser jobs separate across organizations", async () => {
    const fixture = await startFixtureApp();
    const server = fastify();
    const tenantIds = [randomUUID(), randomUUID()];
    type RouteDeps = Parameters<typeof registerUiMapRoutes>;
    const directory = { lookup: async (tenantId: string) => tenantIds.includes(tenantId) ? {
      tenantId, applicationId: "fixture", allowedOrigins: [fixture.origin], enabled: true,
    } : undefined } as unknown as RouteDeps[1];
    const maps = { get: async () => undefined, checkpoint: async () => undefined, audiences: async () => [] } as unknown as RouteDeps[2];
    const operations = { roleConfig: async () => undefined, report: async () => ({ failures: [] }) } as unknown as RouteDeps[3];
    const now = Date.now();
    registerUiMapRoutes(server, directory, maps, operations, () => true, createMonitoring(), () => ({
      userId: "operator-fixture", tenantId: randomUUID(), sessionId: "fixture-session",
      authenticatedAt: new Date(now).toISOString(), validUntil: new Date(now + 60_000).toISOString(),
    }));
    const url = (id: string) => `/api/platform/tenants/${id}/ui-map`;
    try {
      const responses = await Promise.all(tenantIds.map(id => server.inject({ method: "POST", url: url(id),
        payload: { action: "prepare", origin: fixture.origin } })));
      expect(responses.map(response => response.statusCode)).toEqual([202, 202]);
      const ids = responses.map(response => response.json().jobId);
      expect(new Set(ids).size).toBe(2);
      const read = async (id: string) => (await server.inject(url(id) + `?origin=${encodeURIComponent(fixture.origin)}`)).json();
      await expect.poll(async () => (await Promise.all(tenantIds.map(read))).map(job => job.status), { timeout: 15_000 })
        .toEqual(["ready", "ready"]);
      await server.inject({ method: "POST", url: url(tenantIds[0]!), payload: { action: "close", origin: fixture.origin, jobId: ids[0] } });
      expect((await read(tenantIds[0]!)).status).toBe("idle");
      expect((await read(tenantIds[1]!)).jobId).toBe(ids[1]);
    } finally {
      await server.close();
      await fixture.close();
    }
  }, 35_000);
});
