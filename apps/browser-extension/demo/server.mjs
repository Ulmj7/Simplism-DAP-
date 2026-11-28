import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { DEMO_ORIGIN } from "../src/demo-page.mjs";

const pages = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/workbench", ["workbench.html", "text/html; charset=utf-8"]],
  ["/workbench.css", ["workbench.css", "text/css; charset=utf-8"]],
  ["/workbench.js", ["workbench.js", "text/javascript; charset=utf-8"]],
  ["/requests.js", ["requests.js", "text/javascript; charset=utf-8"]],
]);
const { hostname, port, host } = new URL(DEMO_ORIGIN);

createServer(async (request, response) => {
  const page = request.headers.host === host && request.method === "GET"
    ? pages.get(request.url?.split("?", 1)[0])
    : undefined;
  if (!page) {
    response.writeHead(404).end();
    return;
  }

  try {
    const [file, contentType] = page;
    const body = await readFile(new URL(file, import.meta.url));
    response.writeHead(200, { "content-type": contentType, "cache-control": "no-store" }).end(body);
  } catch {
    response.writeHead(500).end();
  }
}).listen(Number(port), hostname, () => console.log(`SimpleFlow-ийн жишээ хуудас ажиллаж байна. ${DEMO_ORIGIN}/`));
