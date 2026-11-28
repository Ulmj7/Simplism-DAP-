# Research — SimpleFlow Browser Extension

- Use a manual toolbar launch and temporary Chrome tab access for the first increment. The [Chrome documentation](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) describes the temporary grant and origin boundary.
- Reuse the TypeScript walkthrough runtime and overlay in `packages/walkthrough/src`. Its existing target and event adapters rely on `data-ai-id`. The local fixture increment needs a marker-free adapter.
- The published guide routes in `apps/reference-host/src/authoring/routes.ts` are principal-scoped, and production supplies an operator principal. The widget endpoints in `apps/reference-host/src/platform/public-api.ts` serve public widget installations. Member-authenticated extension delivery needs its own authorization contract.
