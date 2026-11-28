# Feature Specification — SimpleFlow Browser Extension

**Feature Branch** — Current checkout (main)

**Created** — 2026-11-29

**Status** — Draft

**Input** — Make SimpleFlow available as a browser extension so teams can use it as a digital adoption platform inside their web applications.

## User Scenarios & Testing

### User Story 1 — Follow a guide in the current tab (P1)

As a signed-in user, I can open SimpleFlow from my browser toolbar, find a published guide for the application in my current tab, and follow its prompts inside that application.

**Why this priority** — This is the core extension experience and lets a team deliver guidance without changes to the target site's code or markup.

**Independent test** — Install the extension in a clean browser profile, sign into SimpleFlow, then complete a three-step guide on a registered test site that contains no SimpleFlow scripts or custom target markers.

**Acceptance scenarios**

1. **Given** the current tab is on an approved site with published guides available to my workspace, **when** I open SimpleFlow, **then** it shows the available guide titles for that site and lets me choose one.
2. **Given** the first target is present, **when** I start the guide, **then** SimpleFlow highlights the target and shows its instruction in the current tab. I perform each required action myself.
3. **Given** the next step targets another registered page on the same site, **when** I navigate there as instructed, **then** the guide resumes at the appropriate step in the same tab.
4. **Given** a guide is running, **when** I cancel it or finish the final step, **then** SimpleFlow removes the overlay and clears the run. Other tabs never advance that run.

### User Story 2 — Deliver a Studio guide to extension users (P2)

As a maintainer, I can use SimpleFlow Studio to register targets on an unmodified site and publish a guide for a site so workspace members can see it in the extension.

**Why this priority** — Maintainers can deliver and withdraw a guide through the publishing workflow they already use.

**Independent test** — Register an ordinary page control on an unmodified test site, then publish and unpublish a guide through the Studio workflow. Check discovery and launch from a workspace member's browser, and repeat with an account from a different workspace.

**Acceptance scenarios**

1. **Given** an approved site with no SimpleFlow integration, **when** a maintainer registers an ordinary page control and publishes a guide in Studio, **then** a workspace member sees the guide the next time they open SimpleFlow on that site and can highlight the registered control.
2. **Given** a guide is unpublished, a required target is disabled, or the application is disabled or no longer approved, **when** a member next opens the guide list or attempts to start that guide, **then** SimpleFlow does not offer or launch it.
3. **Given** a guide is outside my workspace, or I have no playback access to the workspace that published it, **when** I open SimpleFlow or try to launch that guide directly, **then** SimpleFlow denies access.

### User Story 3 — Recover when a guide cannot run (P3)

As a user, I can see why a guide cannot start or continue and can safely return to the page or retry when the issue is resolved.

**Why this priority** — Site changes and lost access should leave users in control of the page.

**Independent test** — Attempt to start a guide from an unsupported site, remove a target mid-guide, and retry after it returns.

**Acceptance scenarios**

1. **Given** the current page is unsupported, the site is unapproved, access is denied, or I am signed out, **when** I open SimpleFlow, **then** it shows the applicable status and does not display an overlay on the page.
2. **Given** a step target is missing, hidden, disabled, private, or matches several elements, **when** that step is reached, **then** SimpleFlow does not highlight an arbitrary element or advance. It tells me the step is unavailable and lets me retry or close the guide.
3. **Given** a guide is running, **when** I navigate to a different origin or sign out of SimpleFlow, **then** the guide ends and the overlay is removed.
4. **Given** I have not started a guide, **when** I open the toolbar guide list, **then** SimpleFlow can check the site's eligibility without inspecting its page contents.

### User Story 4 — Preview a guide without performing the task (P4)

As a user, I can review an entire guide before deciding whether to perform the task. I can see the later steps even when those controls are hidden in the application.

**Independent test** — Open the Travel guide preview from a fresh Workbench tab. Move forward and backward through the preview and finish it. Verify the live form stays closed and its request status stays empty.

**Acceptance scenarios**

1. **Given** an eligible guide with preview content, **when** I choose **Preview guide**, **then** SimpleFlow shows a labelled simulation with the guide's first instruction and a way to advance.
2. **Given** I am previewing, **when** I move between steps or finish the preview, **then** the simulated view follows the guide sequence without acting on the application.
3. **Given** I finish or close the preview, **when** the guide choices return, **then** I can launch the live walkthrough separately.

### Edge Cases

- An approved site has no published guides. SimpleFlow displays an empty state for that site.
- A guide is listed for the current site but starts on a different page. SimpleFlow tells the user where to start and waits to display the first instruction until that page is reached.
- A site's access is revoked in the browser. SimpleFlow requires a new grant before the next launch on that site.
- The SimpleFlow service is unreachable or the session expires during discovery or launch. SimpleFlow shows the corresponding status, with retry or sign-in available, and does not launch from stale guide data.
- A site's navigations include normal page loads and in-place route changes. The run continues only in the starting tab on an eligible page.
- Workspace access or site approval changes. SimpleFlow rechecks before launch and on navigation, then ends any run found ineligible.
- An application updates its page while a step is visible. If the highlighted target disappears or becomes ambiguous, SimpleFlow withdraws the highlight and treats the step as unavailable.

## Requirements

### Functional Requirements

- **FR-001** — Users MUST be able to install the desktop browser extension, sign into their SimpleFlow workspace, and open its guide list from the browser toolbar.
- **FR-002** — SimpleFlow MUST limit page access to the approved site after the required browser permission is granted and the user starts a guide. Approval MUST match an enabled, registered application and the site's exact scheme, hostname, and port.
- **FR-003** — The guide list MUST show only published, currently eligible guides for the signed-in user's workspace and the current site's registered application. Opening the guide list, starting a guide by any entry point, and navigating during a run MUST recheck the applicable workspace, application, site, and guide eligibility.
- **FR-004** — The extension MUST load and run published Studio guides on a supported application without requiring changes to the application's scripts or markup. The extension MUST resolve registered controls on both unmarked pages and pages with existing SimpleFlow markers.
- **FR-005** — Playback MUST display the instruction and highlight at most one registered target. It MUST leave all site actions to the user and advance according to the published guide. The user MUST be able to dismiss playback with a keyboard or pointer.
- **FR-006** — A run MUST belong to its starting tab and support steps across registered pages on the approved origin in that tab. Completion, cancellation, tab closure, sign-out, and navigation to a different origin MUST end the run.
- **FR-007** — The extension MUST provide actionable states for sign-in, denied permissions, unsupported or unapproved pages, no eligible guides, a missing or ambiguous target, and service failure. An unresolved target MUST pause the run until retry succeeds or the user closes it.
- **FR-008** — The extension MUST keep SimpleFlow session credentials out of the target site. Matching targets and observing step completion MUST occur locally. The extension MUST exclude form values, typed text, screenshots, page contents, and complete URLs from data it sends or records in diagnostics.
- **FR-009** — Maintainers MUST be able to use Studio registration, authoring, and publication to deliver extension guides, including registration of ordinary controls on an unmodified site. Studio MUST show when a guide is incompatible with extension playback before it is published for that audience. A withdrawn guide, disabled application, or guide with a disabled required target MUST be unavailable on the next list refresh or launch attempt.
- **FR-010** — Extension playback MUST require verified workspace membership and playback access. Playback access MUST confer only permission to read eligible guides for that workspace. Publication for an embedded public widget follows its own audience rules.

- **FR-011** — The popup MUST provide a preview for bundled guides with simulated views. The user MUST be able to view every step, go back, and exit. Preview MUST run wholly inside the extension without injecting a script, taking a page capture, or changing application state.

### Key Entities

- **Registered application** — A workspace's approved web application, with an origin, supported pages, and registered guide targets.
- **Published guide** — A maintainer-approved sequence of instructions tied to one registered application.
- **Guide run** — An instance of a published guide in a single tab, with a current step and an end state.

## Success Criteria

### Measurable Outcomes

- **SC-001** — At least four of five first-time pilot users can open SimpleFlow, find the published guide, and complete a three-step workflow across two registered pages on a site with no SimpleFlow scripts or custom target markers, within five minutes of signing in.
- **SC-002** — In each release acceptance check, the guide list reflects publication or withdrawal the next time a workspace member opens it. A withdrawn guide cannot start from a previously opened list.
- **SC-003** — In every acceptance check for origin mismatch (scheme, hostname, or port), cross-workspace access, missing permission, or an ineligible or ambiguous target, no overlay appears on an unauthorized page and no incorrect target receives a highlight.
- **SC-004** — In release acceptance tests, seeding dummy sensitive data in site fields and URLs produces zero disclosures of those values, screenshots, or page contents in SimpleFlow traffic or diagnostics.

## Assumptions

- The first pilot targets desktop Chrome and uses toolbar activation. Its guides use explicitly registered, top-level pages on a single approved site origin.
- Maintainers already have access to Studio. The pilot delivers published playback using Studio. Authors can use the existing guide authoring interface where available. The extension shows instructions for navigation steps and waits for the user to navigate. In-browser recording, cross-origin guides, embedded frames, automatic guide launches, and browser-store distribution fall outside this pilot.
- The pilot uses the existing SimpleFlow workspace and publication rules. The implementation must provide a sign-in path suitable for the extension and preserve workspace boundaries.
