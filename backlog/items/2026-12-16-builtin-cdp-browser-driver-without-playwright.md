---
schema: pipeline.backlog-item.v1
id: pipeline.builtin-cdp-browser-driver-without-playwright
type: workflow-improvement
owner: pipeline
status: open
created: 2026-12-16
source: "Candidate 112/113 Claude WSL and Antigravity Windows greenfield analyses (Block B deferred post-0.7 backlog, PO decision 2026-12-16)"
sprint: none
done_when: manual
---

# Built-in CDP browser driver for `browser-verifier` without requiring Playwright

## Description

When Playwright is absent in a consumer repository, `browser-evidence-preflight.mjs` degrades to `--dump-dom` static rendered DOM inspection (`system-browser-fallback`). While honest about its depth, static DOM dumps cannot execute interactive clicks, keyboard navigation, reload/multi-tab state persistence, or responsive viewport assertions across declared viewports.

## Triggering situation

Observed in both `Rune_claude_070_112` (WSL) and `Rune_agy_070_112` (Windows), where the built-in system Chromium/Chrome/Edge was available on the host, yet `browser-verifier` could not perform interactive UI journeys without installing Playwright or resorting to static DOM dumps.

## Affected artifact

- `plugins/pipeline-core/scripts/browser-evidence-preflight.mjs`
- `plugins/pipeline-core/agents/browser-verifier.md`
- `templates/prompts/browser-verifier.md`

## Proposal

Add a zero-dependency Node.js Chrome DevTools Protocol (CDP) client (using Node's built-in `WebSocket` and loopback HTTP) inside `browser-evidence-preflight.mjs` that launches the detected system Chromium/Chrome/Edge with `--remote-debugging-port=0`, sets declared viewports via `Emulation.setDeviceMetricsOverride`, captures `Runtime.exceptionThrown` / `Console.messageAdded`, executes bounded declarative journey checks (click, type, reload, storage readback), and writes a structured evidence report.

## Triage

- **Decision:** deferred — post-0.7.0 (PO decision, 2026-12-16).
- **Rationale:** Significant new runtime surface; 0.7.0 focuses on honest depth disclosure and eliminating false positives while keeping the core delivery path stable.
- **Date:** 2026-12-16
