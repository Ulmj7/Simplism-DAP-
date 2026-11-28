# Tasks — SimpleFlow Browser Extension

## First development increment

- [x] T001 [US1] Add the Chrome manifest, toolbar popup, local fixture and build command in `apps/browser-extension/` and `package.json`.
- [x] T002 [P] [US1] Add the bundled content player and marker-free two-step guide in `apps/browser-extension/src/player.ts`.
- [x] T003 [US3] Verify allowed-site launch, wrong-site isolation, click progression, target failure, cancellation, and completion in `scripts/extension-browser-smoke.mjs`.

## Connected pilot

- [ ] T004 [US1] Add member-authenticated, app-scoped catalog and bundle delivery in `apps/reference-host/` and connect it to the popup in `apps/browser-extension/`.
- [ ] T005 [US2] Register marker-free targets and flag incompatible guides before publication in `apps/reference-host/src/studio/` and `apps/reference-host/src/authoring/`.
- [ ] T006 [US1] Continue tab-scoped playback across eligible same-origin navigation in `apps/browser-extension/`.
- [ ] T007 [US3] Verify the signed-in pilot, revocation, private-target handling, and absence of page-content egress using `specs/002-browser-extension/spec.md`.

## Read-only preview

- [x] T008 [US4] Show the packaged walkthrough and simulated states inside the extension popup in `apps/browser-extension/src/preview.mjs`.
- [x] T009 [US4] Verify that previews work through completion and leave the live page untouched in `scripts/extension-browser-smoke.mjs`.
