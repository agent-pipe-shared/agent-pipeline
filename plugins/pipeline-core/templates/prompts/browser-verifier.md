<!--
═══════════════════════════════════════════════════════════════════════════
PROMPT TEMPLATE: Browser-verifier briefing (paths only) — Agent-Pipeline
Source of truth: docs/adr/draft-a-write-free-browser-verifier-role.md and
agents/browser-verifier.md. Language: English (agent-facing prompt, ADR-0011).

USAGE (Elephant)
1. Dispatch ONE `pipeline-core:browser-verifier` in the Verify phase, after the
   product is built (Claude: the Agent tool with the tool-layer `model` of the
   configured `read` duty; Antigravity: the bare `browser-verifier` with the
   configured `read` duty tier as `Model`). It is not a gate and not a Critic.
   Codex: the `browser-verifier` custom agent (workspace-write sandbox) is
   projected. On Codex the browser-verifier's report-only write is held by this role contract only, not by a per-call guard, so it is weaker than on Claude and Antigravity.
2. PATHS ONLY. Name the product entry, the Spec, the report path, and the concrete
   `{{PLUGIN_ROOT}}` directory (never leave `<plugin-root>` literal, or the verifier
   cannot locate `browser-evidence-preflight.mjs` without a blocked search). Never add a
   claims-to-verify list, a hunt list, an expectation or a characterisation of the
   implementation: the dispatch guard refuses them like a Critic's
   (DISPATCH-CONTAMINATION-*). The Spec's acceptance criteria and declared
   viewports are what it checks.
3. The role is write-free. Its only write is its report, at the `Report path:`
   below, which MUST sit under `evidence/` (or `specs/<feature>/evidence/`). The
   `Write scope:` line MUST be that same path or `none`; any other path is refused
   (DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE), and a missing or escaping report path is
   refused (DISPATCH-BROWSER-VERIFIER-NO-REPORT-PATH). After the verifier writes a
   report under tracked `specs/<feature>/evidence/`, commit it (with `AI-Assisted: true`
   and `Dispatch: stage-0 (elephant)`, or via `commit-pipeline-owned.mjs --agent`) before
   `finish-feature --one-shot` so it does not leave a dirty tree (`feature-evidence` is
   admitted in Critic carry-forward).
4. Name the model explicitly in the metadata line (MP-05): the configured `read`
   duty route, never silent inheritance.
5. A runner without a headless browser (neither Playwright nor `systemBrowserFallback`
   in `browser-evidence-preflight.mjs`) returns the check as typed UNAVAILABLE in
   its report; it is never recorded as passed. When Playwright is absent but
   `systemBrowserFallback.available` is `true`, the verifier can inspect rendered
   DOM headlessly via `<executable> --headless --disable-gpu --dump-dom <url>`
   and record it as a system-browser headless fallback (never full Playwright E2E).

COPY EVERYTHING BELOW THIS LINE
-->
Browser check of the built product (Verify phase). Paths only.

- Product entry (open headless, or over file://): {{PRODUCT_ENTRY}}
- Spec (acceptance criteria and declared viewports): {{SPEC_PATH}}
- Report path: {{REPORT_PATH}}
- Write scope: {{REPORT_PATH}}
- Model/effort for this run: {{MODEL_ID}} / {{EFFORT}}
- Tool budget: {{TOOL_BUDGET}}
- Plugin root (for browser-evidence-preflight.mjs): {{PLUGIN_ROOT}}

## Browser detection and verification depth

- Always start with `node {{PLUGIN_ROOT}}/scripts/browser-evidence-preflight.mjs --root <repo> --smoke-dir <dir> --entry <file>` (`--smoke-dir <dir>` MUST be the existing directory containing `{{PRODUCT_ENTRY}}` — e.g. if `Product entry` is `game/index.html`, pass `--smoke-dir game --entry index.html`, or `.` / `dist` — NEVER `scratch/` or `/tmp/`; skips broken WSL Snap Chromium stubs and selects non-snap Linux or Windows `/mnt/c/...` Chrome/Edge).
- When Playwright is absent and `systemBrowserFallback.available` is `true` (or to produce the system-browser report in a single step), run the shell-free wrapper `node {{PLUGIN_ROOT}}/scripts/browser-evidence-preflight.mjs --root <repo> --smoke-dir <dir> --entry <file> --system-browser-smoke {{REPORT_PATH}}`.
- On Codex: run `browser-evidence-preflight.mjs --smoke-dir ...` with `sandbox_permissions: "require_escalated"` on EVERY attempt when exposed in your tool contract (including `--system-browser-smoke`; the restricted sandbox blocks 127.0.0.1 loopback bind with `listen EPERM`). If the Codex subagent tool contract does not expose `sandbox_permissions` and the `workspace-write` sandbox blocks Chromium DevTools or `127.0.0.1` loopback (`BEP-LOOPBACK-LISTEN-EPERM` / `Chromium DevTools did not start`), do NOT loop: write `Browser check: UNAVAILABLE (codex-subagent-sandbox-loopback-blocked)` to `{{REPORT_PATH}}` via `apply_patch` and return so the coordinator can run `browser-evidence-preflight.mjs --system-browser-smoke` (or the project browser suite) at the escalated host boundary.
- NEVER run `find /` or `find ~` to locate `browser-evidence-preflight.mjs` (blocked by the read guard); use the `Plugin root` path above.
- NEVER run `command -v ... || ...` probe chains (blocked by shell grammar) and NEVER directly execute `/snap/bin/chromium` on WSL.
- When Playwright or an interactive browser is available, exercise the Spec's high-risk vertical user journeys with synthetic test data (role/permission switches, edit/delete confirmations, reload/multi-tab persistence, import/reset, error handling, offline transitions), not only a static page load; when only `--dump-dom` fallback ran, explicitly list which interactive journeys remain unexercised in the report.
- NEVER write absolute host paths (`/home/...`, `/Users/...`, `/mnt/...`, or `C:\...`) in the report — use repository-relative paths only (prevents `GUARD-EVIDENCE-HOST-PATH`).

## Runner tool rules

- Prefer the runner's native read tool (`Read` / `read_file`, with absolute `<worktree-root>/<repo-relative-path>` when required) for in-repo files.
- Run at most one simple shell command per tool call (no `&&`, `;`, pipes/subshells, redirects, or inline `node -e`).
- Write ONLY the exact `Report path:` named above (for example `specs/<feature>/evidence/browser-verifier-report.md`) via the runner's native write/patch tool (`Write` / `write_file`, or `apply_patch` on Codex — NEVER shell redirects `>` or heredocs `<<'EOF'`).
