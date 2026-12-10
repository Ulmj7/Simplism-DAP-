import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fastify } from "fastify";
import { createAuthoringPool } from "../authoring/pool.js";
import { createPostgresWalkthroughStore } from "../authoring/postgres-store.js";
import { composeReferenceHost } from "../compose.js";
import type { Environment } from "../config.js";
import { createGuidanceModels } from "../guidance/models.js";
import { createHttpMetrics } from "../http/metrics.js";
import { createPostgresApplicationStore } from "../studio/postgres-application-store.js";
import { createPostgresTargetStore } from "../studio/postgres-target-store.js";
import { createRegistryCatalog } from "../studio/registries.js";
import { createRegistryResolver } from "../studio/registry-resolver.js";
import { createUiMapStore } from "../studio/ui-map-store.js";
import { createUiGuideOperations } from "../studio/ui-guide-operations.js";
import { discoveryPolicies } from "../studio/discovery-policy.js";
import { platformExtension } from "./capabilities.js";
import { createPlatformIdentity, PLATFORM_SCOPE } from "./identity.js";
import { registerWidget } from "./public-api.js";
import { registerPlatformRoutes } from "./routes.js";
import { platformStore } from "./store.js";

const sdkVersion = "v1.12.0";
const robotVersions = ["v1.7.0", "v1.8.1"];
const root = new URL("../../../../", import.meta.url);
const dashboardDir = new URL("apps/admin-dashboard/", root);
const widgetDir = new URL("deploy/widget/", root);
const robotDir = new URL("assets/assistant-robot/", root);
const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/u;

export async function readWidgetAsset(version = sdkVersion): Promise<Buffer> {
  const agentFile = new URL(`${version}/agent.js`, widgetDir);
  const hasRobot = robotVersions.includes(version);
  const semantic = ["v1.8.0", "v1.9.0", "v1.10.0", "v1.11.0", sdkVersion].includes(version);
  if (!hasRobot && !semantic && !["v1.3.0", "v1.4.0", "v1.5.0", "v1.6.0"].includes(version)) return readFile(agentFile);
  const runtimeVersion = ["v1.10.0", "v1.11.0", sdkVersion].includes(version) ? "v1.9.0" : version;
  const files = [new URL(semantic ? `${runtimeVersion}/ui-reader.js` : "v1.3.0/ui-reader.js", widgetDir)];
  const mapVersion = hasRobot ? "v1.6.0" : [sdkVersion, "v1.11.0"].includes(version) ? version : runtimeVersion;
  if (version !== "v1.3.0") files.push(new URL(`${mapVersion}/mapped-guide.js`, widgetDir));
  if (semantic) files.push(new URL(`${runtimeVersion}/workflow.js`, widgetDir));
  files.push(agentFile);
  const sources = await Promise.all(files.map(file => readFile(file, "utf8")));
  if (hasRobot) {
    const { frameWidth, frameHeight, imageWidth, imageHeight, animations } =
      JSON.parse(await readFile(new URL("robot-animations.json", robotDir), "utf8"));
    sources.unshift(`const robotSprites = ${JSON.stringify({ frameWidth, frameHeight, imageWidth, imageHeight, animations })};`);
  }
  return Buffer.from(`(() => {\n${sources.join("\n")}\n})();\n`);
}

export async function startInstallationServers(env: Environment, listen: {
  host: "127.0.0.1" | "0.0.0.0";
  adminPort: number;
  widgetPort: number;
}): Promise<() => Promise<void>> {
  const databaseUrl = env.DAP_DATABASE_URL;
  if (!databaseUrl) throw new Error("DAP_DATABASE_URL is required");
  const guidance = createGuidanceModels(env);
  const publicOrigin = env.DAP_WIDGET_PUBLIC_ORIGIN;
  if (publicOrigin) {
    const url = new URL(publicOrigin);
    if (url.protocol !== "https:" || url.origin !== publicOrigin) throw new Error("DAP_WIDGET_PUBLIC_ORIGIN must be an HTTPS origin");
    if (!guidance.semanticUiModel) throw new Error("Configure a Widget guidance model and its provider API key");
  }
  const sessionKey = env.DAP_WIDGET_SESSION_KEY || (publicOrigin ? "" : randomBytes(32).toString("base64url"));
  if (sessionKey.length < 32) throw new Error("Set DAP_WIDGET_SESSION_KEY to at least 32 characters for the public widget");
  const apiOrigin = publicOrigin || `http://localhost:${env.DAP_WIDGET_PORT || listen.widgetPort}`;
  const sdk = await readWidgetAsset(sdkVersion);
  const robotImage = await readFile(new URL("robot-sprites.png", robotDir));
  const sdkDigest = createHash("sha384").update(sdk).digest();
  const revision = publicOrigin ? "" : `?rev=${sdkDigest.toString("hex").slice(0, 16)}`;
  const assets = {
    src: `${apiOrigin}/agent/${sdkVersion}/agent.js${revision}`,
    apiOrigin,
    integrity: `sha384-${sdkDigest.toString("base64")}`,
  };

  const admin = fastify({ logger: false, bodyLimit: 64 * 1024 });
  const widget = fastify({ logger: false, bodyLimit: 64 * 1024 });
  const pool = createAuthoringPool(databaseUrl);
  const close = async () => {
    await Promise.allSettled([admin.close(), widget.close()]);
    await pool.end();
  };

  try {
    const metrics = createHttpMetrics(env.DAP_METRICS_PORT, listen.host);
    if (metrics) {
      metrics.instrument(admin, route => route.startsWith("/api/") ? "platform-studio" : "admin-dashboard");
      metrics.instrument(widget, "widget");
      admin.addHook("onClose", metrics.close);
    }
    const store = platformStore(pool);
    const auth = createPlatformIdentity();
    const extension = platformExtension(store);
    const { host } = await composeReferenceHost({
      ...env, DAP_ENABLED_ACTIONS: extension.definitions.map(({ id }) => id).join(","),
    }, { identity: auth.identity, extensions: [extension] });
    admin.addHook("onClose", () => host.close());
    admin.addHook("onRequest", async (request, reply) => {
      reply.header("cache-control", "no-store");
      const host = request.headers.host ?? "";
      if (!loopbackHost.test(host)) return reply.code(403).send({ error: "forbidden" });
      reply.header("content-security-policy", `default-src 'self'; connect-src 'self' ws://${host}; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`);
    });
    admin.setErrorHandler((_error, _request, reply) => reply.code(503).send({ error: "unavailable" }));
    widget.setErrorHandler((_error, _request, reply) => reply.code(503).send({ error: "unavailable" }));
    registerPlatformRoutes(admin, {
      store, host, assets, pool, uiMaps: createUiMapStore(pool), uiGuideOperations: createUiGuideOperations(pool),
      discoveryPolicies: discoveryPolicies(env),
      resolve: () => {
        const now = Date.now();
        return auth.trust({
          userId: "operator-local-dashboard", sessionId: "local-dashboard", tenantId: PLATFORM_SCOPE,
          authenticatedAt: new Date(now).toISOString(), validUntil: new Date(now + 60_000).toISOString(),
        });
      },
      allowWrite: request => request.headers.origin === `http://${request.headers.host}`,
    });
    for (const [url, file, type] of [
      ["/", "index.html", "text/html; charset=utf-8"],
      ["/dashboard.js", "dashboard.js", "text/javascript; charset=utf-8"],
      ["/monitor.js", "monitor.js", "text/javascript; charset=utf-8"],
      ["/studio-map.js", "studio-map.js", "text/javascript; charset=utf-8"],
      ["/recorded-guides.js", "recorded-guides.js", "text/javascript; charset=utf-8"],
      ["/studio-live-view.js", "studio-live-view.js", "text/javascript; charset=utf-8"],
      ["/dashboard.css", "dashboard.css", "text/css; charset=utf-8"],
    ] as const) {
      const content = await readFile(new URL(file, dashboardDir));
      admin.get(url, async (_request, reply) => reply.type(type).send(content));
    }

    const applications = createPostgresApplicationStore(pool);
    const targets = createPostgresTargetStore(pool);
    registerWidget(widget, {
      pool, platform: store, applications, walkthroughs: createPostgresWalkthroughStore(pool),
      resolver: createRegistryResolver({ catalog: createRegistryCatalog(), targets }), sessionKey, guidance,
    });
    widget.get<{ Params: { version: string } }>("/agent/:version/agent.js", async (req, reply) => {
      const { version } = req.params;
      if (!/^v\d+\.\d+\.\d+$/u.test(version)) return reply.code(404).send();
      const content = version === sdkVersion ? sdk : await readWidgetAsset(version).catch(() => null);
      if (!content) return reply.code(404).send();
      return reply.type("text/javascript; charset=utf-8")
        .header("access-control-allow-origin", "*")
        .header("cache-control", "public, max-age=31536000, immutable")
        .header("x-content-type-options", "nosniff").send(content);
    });
    for (const version of robotVersions) {
      widget.get(`/agent/${version}/robot-sprites.png`, async (_request, reply) =>
        reply.type("image/png")
          .header("cross-origin-resource-policy", "cross-origin")
          .header("cache-control", "public, max-age=31536000, immutable")
          .header("x-content-type-options", "nosniff").send(robotImage));
    }
    await admin.listen({ host: listen.host, port: listen.adminPort });
    await widget.listen({ host: listen.host, port: listen.widgetPort });
    await metrics?.start();
    return close;
  } catch (error) {
    await close();
    throw error;
  }
}
