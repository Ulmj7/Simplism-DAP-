# Data Model — SimpleFlow Browser Extension

A local guide maps one exact origin and path to a bundled definition and target descriptors. A run holds the definition and current step in the top-level document of the starting tab. It ends on completion, cancellation, or departure from the fixture document.

For connected playback, a guide belongs to an enrolled application and workspace. Eligible members receive only published definitions with currently active targets. The member session is independent of the site session. Tab-local state carries the minimum guide and step information required to continue a run on an eligible same-origin page.
