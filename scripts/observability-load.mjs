import { setTimeout as delay } from "node:timers/promises";

function localOrigin(portVariable, defaultPort) {
  const port = Number(process.env[portVariable] || defaultPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid ${portVariable}`);
  return `http://localhost:${port}`;
}

async function request(url, options) {
  const response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${options?.method ?? "GET"} ${new URL(url).pathname.split("/").at(-1) || "/"} returned ${response.status}`);
  }
  return response;
}

const guidance = localOrigin("DAP_HTTP_PORT", 8787);
const dashboard = localOrigin("DAP_WEB_PORT", 5173);
const widget = localOrigin("DAP_WIDGET_PORT", 8797);
const installation = process.env.DAP_LOAD_WIDGET_INSTALLATION;
const origin = process.env.DAP_LOAD_WIDGET_ORIGIN;
if (Boolean(installation) !== Boolean(origin) || (installation && !/^[0-9a-f-]{36}$/iu.test(installation))) {
  throw new Error("Set both DAP_LOAD_WIDGET_INSTALLATION (UUID) and DAP_LOAD_WIDGET_ORIGIN for a local fixture");
}

const widgetApi = `${widget}/api/widget/v1/${installation}`;
let widgetHeaders;
if (installation && origin) {
  const bootstrap = await request(`${widgetApi}/bootstrap`, { headers: { origin } });
  const { session } = await bootstrap.json();
  if (typeof session !== "string") throw new Error("Widget bootstrap did not return a session");
  widgetHeaders = { origin, authorization: `Bearer ${session}` };
}

const guidanceOptions = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ query: "How do I update my profile name?", semanticContext: { route: "profile", elements: [] } }),
};

for (const phase of [{ name: "baseline", rounds: 12, interval: 2000 }, { name: "load", rounds: 90, interval: 500 }, { name: "cooldown", rounds: 12, interval: 2000 }]) {
  console.log(`${new Date().toISOString()} ${phase.name}`);
  for (let round = 0; round < phase.rounds; round++) {
    const started = Date.now();
    const requests = [
      request(`${guidance}/api/guidance`, guidanceOptions),
      request(`${dashboard}/`),
      request(`${dashboard}/api/platform/tenants`),
      widgetHeaders ? request(`${widgetApi}/guides`, { headers: widgetHeaders }) : request(`${widget}/agent/v1.9.0/agent.js`),
    ];
    await Promise.all(requests.map(async result => { await (await result).arrayBuffer(); }));
    await delay(Math.max(0, phase.interval - (Date.now() - started)));
  }
}
console.log("Completed the three load phases");
