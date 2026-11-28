import { copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));
await build({
  root,
  configFile: false,
  publicDir: false,
  resolve: { conditions: ["@dap/source", "module", "browser", "development|production"] },
  build: {
    emptyOutDir: true,
    lib: {
      entry: "src/player.ts",
      formats: ["iife"],
      name: "SimpleFlowPlayer",
      fileName: () => "player.js",
    },
  },
});

await Promise.all(["manifest.json", "popup.html", "popup.css", "popup.mjs", "demo-page.mjs", "preview.mjs", "preview.css"].map(name =>
  copyFile(new URL(`src/${name}`, import.meta.url), new URL(`dist/${name}`, import.meta.url)),
));
