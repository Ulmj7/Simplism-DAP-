import { fastify } from "fastify";
import type { FastifyInstance } from "fastify";
import { Counter, Histogram, Registry } from "prom-client";

type Service = "guidance" | "admin-dashboard" | "widget" | "platform-studio";

export function createHttpMetrics(
  rawPort: string | undefined,
  host: "127.0.0.1" | "0.0.0.0",
) {
  if (!rawPort) return undefined;
  const port = Number(rawPort);
  if (!/^\d{1,5}$/u.test(rawPort) || port < 1 || port > 65535) {
    throw new Error("DAP_METRICS_PORT must be a port number from 1 to 65535");
  }

  const registry = new Registry();
  const labelNames = ["service", "method", "route", "status_class"] as const;
  const requests = new Counter({
    name: "dap_http_requests_total",
    help: "Completed DAP HTTP requests.",
    labelNames,
    registers: [registry],
  });
  const duration = new Histogram({
    name: "dap_http_request_duration_seconds",
    help: "DAP HTTP response time in seconds.",
    labelNames,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60],
    registers: [registry],
  });

  const exporter = fastify({ logger: false, exposeHeadRoutes: false });
  exporter.get("/metrics", async (_request, reply) => reply.type(registry.contentType).send(await registry.metrics()));

  return {
    instrument(app: FastifyInstance, service: Service | ((route: string) => Service)) {
      app.addHook("onResponse", async (request, reply) => {
        const route = request.routeOptions.url ?? "unmatched";
        if (route === "/readyz" || route === "/healthz" || route === "/metrics") return;

        const labels = {
          service: typeof service === "string" ? service : service(route),
          method: request.method,
          route,
          status_class: `${Math.floor(reply.statusCode / 100)}xx`,
        };
        requests.inc(labels);
        duration.observe(labels, reply.elapsedTime / 1000);
      });
    },
    async start() {
      await exporter.listen({ host, port });
    },
    close: () => exporter.close(),
  };
}
