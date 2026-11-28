# Implementation Plan — SimpleFlow Browser Extension

Start with an unpacked Chrome extension that launches a bundled two-step walkthrough on an unmodified local test application. This tests the delivery and playback experience before connecting it to workspace identity and Studio. Continue against the approved release scope in [spec.md](spec.md).

## Technical context

Use Manifest V3 with a toolbar popup and temporary active-tab access. A bundled content script runs only after the user chooses the locally configured guide. The first increment is restricted to the test application's exact origin and path. It reuses the walkthrough engine and overlay, with a local adapter that finds a unique eligible control on an unmarked page. No backend connection or data egress is needed for this increment.

## Subsequent integration

Add member-only access to the published catalog and bundles, scoped to the exact enrolled site and checked on launch and navigation. Extend Studio registration so maintainers can publish portable, validated targets for pages without markers. Maintain tab-scoped runs across supported navigation. Verify withdrawal, cross-workspace isolation and private-target handling before pilot release.
