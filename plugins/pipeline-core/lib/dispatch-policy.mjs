// SPDX-License-Identifier: SUL-1.0
/**
 * Is this subagent dispatch built from its template, or freehand?
 *
 * WHY THIS EXISTS. On 2026-08-06 a Critic dispatch was written by hand. It carried a
 * "WHAT THE CHANGE CLAIMS" section listing five claims to verify, an "ADVERSARIAL FOCUS"
 * section listing eight places to look, and a list of test commands to re-run.
 * `templates/prompts/critic-review.md` §2 forbids all of it, and not vaguely — it rules out
 * "even a phrase like 'claims to verify independently'" in those exact words, its
 * EVIDENCE_PATHS field asks for paths rather than commands, and its skip rules already tell
 * the Critic to drop anything CI or verify enforces.
 *
 * So the instruction was not missing. It had no reader at the moment it mattered:
 * `roles/critic.md` is read by the Critic, and the template is read by whoever chooses to
 * open it. Nothing required opening it.
 *
 * What it cost: the hunt list did not add to the Critic's contractual search surface
 * (`roles/critic.md` §103), it replaced it. The report came back organised along the
 * dispatcher's claim list, and its one major finding was one of the dispatcher's own eight
 * bullets verbatim. A review that only looks where it was told to look is not a second pair
 * of eyes, and its silence about everything else carries no information.
 *
 * WHAT THIS CAN AND CANNOT DO, stated up front so nobody reads a structural check as a
 * semantic one. It matches phrases and required fields. It would have refused that briefing,
 * because the contamination was literal — the section was called "WHAT THE CHANGE CLAIMS".
 * A dispatcher who frames the same steer in fresh prose walks straight past it. This raises
 * the cost of the accident, which is the failure mode that actually happened; it does not
 * detect a determined one, and it is not a substitute for reading the template.
 */

import { bindDispatchBudget, readAgentMaxTurns } from "./dispatch-budget-binding.mjs";
import { claimsDeltaDesignReview, verifyDesignReviewBriefing } from "./design-review-briefing-verify.mjs";

const CRITIC_ROLES = /critic|readiness-reviewer|plan-verifier/i;
const GOLDFISH_ROLES = /goldfish/i;
const PIPELINE_AGENT_TYPES = new Set([
  "afk-claude-worker",
  "browser-verifier",
  "consult-advisor",
  "critic",
  "critic-high-risk",
  "goldfish-deep",
  "goldfish-implementor",
  "goldfish-mechanic",
  "plan-verifier",
  "readiness-reviewer",
]);
// Roles that carry a first-class budget contract. Names only: a role's maxTurns is never
// restated here -- it is read from the agent definition (readAgentMaxTurns), the one source.
const BUDGETED_ROLES = Object.freeze([
  "critic",
  "critic-high-risk",
  "goldfish-deep",
  "goldfish-implementor",
  "goldfish-mechanic",
]);
const DEFAULT_DISPATCH_BASE_CALL_CAP = Object.freeze({
  critic: 30,
  "critic-high-risk": 30,
  "goldfish-deep": 160,
  "goldfish-implementor": 80,
  "goldfish-mechanic": 40,
});

/** True only for an agent type shipped by this plugin, with or without its namespace. */
export function isShippedPipelineAgentType(subagentType) {
  if (typeof subagentType !== "string") return false;
  const bareType = subagentType.startsWith("pipeline-core:")
    ? subagentType.slice("pipeline-core:".length)
    : subagentType;
  return PIPELINE_AGENT_TYPES.has(bareType);
}

/**
 * The budget contract of a role. `maxTurns` is derived from the agent definition through
 * `readAgentMaxTurns`; `options` carries the same `{ pluginRoot, existsSyncFn, readFileSyncFn }`
 * the caller resolves agent definitions with, so two call sites in one process cannot read two
 * sources. `options.readMaxTurnsFn(bareRole)` lets a caller that already owns a resolver
 * (the budget guard's injectable seam) hand it in instead. An unreadable definition yields
 * `maxTurns: null`, which every consumer already refuses (DBB-TIER-INCOMPATIBLE at binding,
 * a blocked call at the guard) -- the contract never invents a fallback number.
 */
export function dispatchBudgetContractForRole(subagentType, options = {}) {
  const type = typeof subagentType === "string" ? subagentType : "";
  const bareType = type.startsWith("pipeline-core:") ? type.slice("pipeline-core:".length) : type;
  if (!BUDGETED_ROLES.includes(bareType)) {
    return Object.freeze({ applicable: false, role: bareType });
  }
  const { pluginRoot, existsSyncFn, readFileSyncFn, readMaxTurnsFn } = options ?? {};
  const maxTurns = typeof readMaxTurnsFn === "function"
    ? readMaxTurnsFn(bareType)
    : readAgentMaxTurns(bareType, pluginRoot, { existsSyncFn, readFileSyncFn });
  return Object.freeze({ applicable: true, role: bareType, maxTurns: Number.isSafeInteger(maxTurns) ? maxTurns : null });
}

/** Render the canonical first-class budget metadata consumed by PREPARE. */
export function dispatchBudgetLineForRole(subagentType) {
  const type = typeof subagentType === "string" ? subagentType : "";
  const bareType = type.startsWith("pipeline-core:") ? type.slice("pipeline-core:".length) : type;
  const cap = DEFAULT_DISPATCH_BASE_CALL_CAP[bareType];
  return Number.isSafeInteger(cap)
    ? `- **Tool budget (hard cap, first-class field):** ≤${cap} tool uses.`
    : null;
}

export function dispatchBudgetBinding({ subagentType, prompt, pluginRoot, existsSyncFn, readFileSyncFn, readMaxTurnsFn } = {}) {
  const contract = dispatchBudgetContractForRole(subagentType, { pluginRoot, existsSyncFn, readFileSyncFn, readMaxTurnsFn });
  return bindDispatchBudget({ prompt, maxTurns: contract.maxTurns, applicable: contract.applicable });
}

/**
 * Phrases the Critic template names as contamination. Each carries the reason, because a
 * refusal that only says "contaminated" teaches nobody what to write instead.
 */
const CONTAMINATION = Object.freeze([
  Object.freeze({
    id: "CLAIMS-LIST",
    test: /\b(?:what the (?:change|diff|implementation) claims|claims? to verify|verify (?:each|these) claims?)\b/i,
    why: "a claims-to-verify list replaces the Critic's own search surface with yours (critic-review.md §2)",
  }),
  Object.freeze({
    id: "HUNT-LIST",
    test: /\b(?:adversarial focus|focus (?:areas?|on these)|hunt (?:for|list)|pay (?:special )?attention to)\b/i,
    why: "a hunt list steers the review to where you already suspect a problem, and its silence elsewhere then means nothing",
  }),
  Object.freeze({
    id: "EXPECTATION",
    test: /\b(?:none expected|no (?:findings|issues) expected|expected (?:conclusion|outcome|verdict)|judge on the merits|should pass)\b/i,
    why: "an expectation-conclusion tells the reviewer what answer you want (critic-review.md §2)",
  }),
  Object.freeze({
    id: "IMPLEMENTOR-CHARACTERIZATION",
    test: /\b(?:flagged by the implement(?:or|er)|the implement(?:or|er) (?:believes|thinks|notes|disclosed)|already (?:reviewed|checked) by)\b/i,
    why: "an implementor characterization smuggles in a source-credibility frame the Critic did not build itself",
  }),
  Object.freeze({
    id: "RERUN-COMMANDS",
    test: /^\s*(?:EVIDENCE|VERIFY)[^\n]*\(\s*(?:reproduce|re-?run|execute)/im,
    why: "evidence reaches a Critic as artifact PATHS; re-running suites you already ran spends its budget on being a second CI (critic-review.md EVIDENCE_PATHS)",
  }),
]);

/** The six fields a Goldfish briefing is not dispatchable without. */
const GOLDFISH_FIELDS = Object.freeze([
  Object.freeze({ id: "GOAL", test: /^\s*#{0,4}\s*(?:1[.)]\s*)?goal\b/im }),
  Object.freeze({ id: "CONTEXT-FILES", test: /^\s*#{0,4}\s*(?:2[.)]\s*)?context files\b/im }),
  Object.freeze({ id: "DOD-CHECKS", test: /^\s*#{0,4}\s*(?:3[.)]\s*)?dod checks\b/im }),
  Object.freeze({ id: "FORBIDDEN", test: /^\s*#{0,4}\s*(?:4[.)]\s*)?(?:forbidden|prohibitions)\b/im }),
  Object.freeze({ id: "STOP-CONDITIONS", test: /^\s*#{0,4}\s*(?:5[.)]\s*)?stop conditions\b/im }),
  Object.freeze({ id: "DISPATCH-METADATA", test: /^\s*#{0,4}\s*(?:6[.)]\s*)?dispatch[- ]metadat/im }),
]);

/**
 * Every dispatch names its model explicitly; silent inheritance is the MP-05 failure.
 *
 * Keyed on an actual model-family token appearing anywhere in the text, not on it sitting
 * immediately after the word "model". A second version required that adjacency and refused
 * every dispatch built from either canonical template: `critic-review.md`'s field reads
 * "Criticality → model (MP-07): guardrail diff → higher-capability review model at max ..."
 * and `goldfish-task.md`'s reads "Model/effort for this run: {{MODEL_EFFORT}}" — in both, the
 * real token sits sentences away from the label, never glued to it. A Critic dispatch built
 * from the template this way was itself refused by this rule (F1, 2026-08-06 Critic round on
 * the block that introduced it). A gate that cries wolf on a compliant field is worse than
 * none: it trains the dispatcher to ignore it.
 */
const NAMES_MODEL = /\b(?:claude|gpt|o[0-9]|gemini|sonnet|opus|haiku|fable|codex)[-a-z0-9.[\]]*/i;
const OPUS_TIER = /\bopus\b/i;
// Only the lines that SELECT the run's model count; explanatory prose ("A Design-tier (Opus)
// Critic is used only for ...", filled into every template-built Batch scope) must never fire.
const MODEL_SELECTION_LINE = /^\s*(?:[-*]\s*)?\**\s*(?:Model\/effort for this run|Requested route|Criticality\s*(?:→|->)\s*model(?:\s*\(MP-07\))?|model)\s*\**\s*:/i;
// Judge only the SELECTED value: the text after the label's colon up to the first "(", " e.g.",
// ";" or end of line. A parenthetical or "e.g." tail is an example and never selects a model.
const selectedValue = (line) => {
  const m = MODEL_SELECTION_LINE.exec(line);
  return m ? line.slice(m[0].length).split(/\(|\se\.g\.|;/i)[0] : null;
};
const selectsOpus = (text) => text.split(/\r?\n/).some((l) => { const v = selectedValue(l); return v !== null && OPUS_TIER.test(v); });
const NAMES_RULESET =/\bruleset[- ]?sha\s*[:=]\s*\S/i;

// MP-07 batch rule, mechanically (AC-222): ONE full Critic per batch plus at most three
// correction-diff re-critics, each restricted to the delta since the previous reviewed
// candidate. A dispatch DECLARES itself a re-critic with a leading
// `Re-critic (MP-07): <delta range>` line; only a declared re-critic is judged here, so an
// ordinary full-Critic prompt (and every existing fixture) is unaffected.
const RECRITIC_LINE = /^\s*(?:[-*]\s*)?\**\s*re-critic\b[^:\n]*:\**\s*(.*)$/i;
// The DELTA is exactly what the template's re-critic line defines: `<previous-reviewed-sha>..<new-candidate-sha>`.
const RANGE = /\b[0-9a-f]{7,40}\.{2,3}[0-9a-f]{7,40}\b/gi;
const DELTA_PARTS = /^([0-9a-f]+)(\.{2,3})([0-9a-f]+)$/i;
// A SEARCH-SURFACE range additionally reads the caret spelling the real template's own example uses
// (`git diff {{FIRST_SHA}}^..{{LAST_SHA}}`). Groups: start, optional caret, dots, tip.
const SURFACE_RANGE = /\b([0-9a-f]{7,40})(\^?)(\.{2,3})([0-9a-f]{7,40})\b/gi;
// The search-surface labels, including the one the real critic template uses
// (templates/prompts/critic-review.md: `- Diff (the object under review): ...`). Each WORD alternative
// keeps its own `\b`; the parenthesised label ends in `)`, where a `\b` would never match, so it carries none.
// A search-surface FIELD is its label line plus its continuation lines: the lines indented deeper than the
// label, up to the next field (a line at the label's own indent or shallower) or a blank line. The real template
// spreads the Diff field over ~12 such lines, with its example range on a continuation line.
// Known limits (each: owner Coordinator, due 2026-10-31):
//  (1) a flush-left wrapped continuation, or a range after a blank line, is not part of the field and is not scanned;
//  (2) only hex-SHA ranges (`<sha>..<sha>`, `<sha>...<sha>`, `<sha>^..<sha>`) are read, never ref-name ranges
//      such as `main..topic` or `HEAD~2..HEAD`;
//  (3) SHAs compare as text, so an abbreviated and a full spelling of one commit differ (a false BEYOND-DELTA),
//      and `X^..Y` includes X whose parent cannot be resolved without git: only its tip and a start AT the
//      previous candidate (which would re-include an already reviewed commit) are judged, so a caret range
//      starting further back than the previous candidate passes.
const SEARCH_SURFACE_LINE = /^\s*(?:[-*]\s*)?\**\s*(?:(?:diff range|candidate diff|search surface)\b|diff\s*\(the object under review\))[^:\n]*:/i;
const indentOf = (line) => /^[ \t]*/.exec(line)[0].length;
function searchSurfaceFields(lines) {
  const fields = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!SEARCH_SURFACE_LINE.test(lines[i])) continue;
    const indent = indentOf(lines[i]);
    let end = i + 1;
    while (end < lines.length && lines[end].trim() !== "" && indentOf(lines[end]) > indent) end += 1;
    fields.push(lines.slice(i, end).join("\n"));
  }
  return fields;
}
function recriticFindings(text) {
  const lines = text.split(/\r?\n/);
  const declared = lines.map((l) => RECRITIC_LINE.exec(l)).find((m) => m !== null);
  if (!declared) return [];
  const out = [];
  if (!lines.some((l) => /Batch scope \(MP-07\)\s*\**\s*:\s*\S/i.test(l))) {
    out.push({ code: "DISPATCH-RECRITIC-NO-BATCH-SCOPE", why: "a re-critic belongs to one batch (MP-07): the prompt needs a non-empty `Batch scope (MP-07)` field" });
  }
  const delta = declared[1].match(RANGE) ?? [];
  if (delta.length !== 1) {
    out.push({ code: "DISPATCH-RECRITIC-NO-DELTA-RANGE", why: "a re-critic names exactly one delta range (previous reviewed candidate..new candidate) as its only search surface (MP-07)" });
  } else {
    const [dStart, dDots, dTip] = DELTA_PARTS.exec(delta[0]).slice(1).map((s) => s.toLowerCase());
    const wider = searchSurfaceFields(lines)
      .flatMap((field) => [...field.matchAll(SURFACE_RANGE)])
      .filter((m) => {
        const start = m[1].toLowerCase();
        if (m[3] !== dDots || m[4].toLowerCase() !== dTip) return true;
        // `X^..Y` includes X: the only knowable widening at its start is X being the previous candidate itself.
        return m[2] === "^" ? start === dStart : start !== dStart;
      })
      .map((m) => m[0]);
    if (wider.length > 0) {
      out.push({ code: "DISPATCH-RECRITIC-BEYOND-DELTA", why: `a re-critic is restricted to the delta ${delta[0]}; it also names ${wider.join(", ")} as a search surface (MP-07)` });
    }
  }
  // D190: no review ordinal refuses a correction-diff round; the batch runs one full review, then diff reviews until PASS.
  return out;
}

/**
 * C30-6 (PO 2026-11-16): the design review is one full round and at most two delta rounds, and each round gets its receipt BEFORE the
 * correction (a receipt binds the bytes the review read; a delta chains to it). A greenfield run dispatched twelve full reviews and
 * never made a receipt, so the cap in the receipt and the presentation gate never fired. This is the dispatch-side rule: a
 * `readiness-reviewer` dispatch is refused while an earlier observed round has no receipt. Pure: the guard supplies the unreceipted rounds
 * (`listUnreceiptedDesignReviewRounds`, Claude's observation store; other runners have none, so they are never refused here).
 * @returns {{code: string, why: string} | null}
 */
export function designReviewRoundFinding({ subagentType, unreceiptedRounds } = {}) {
  const type = typeof subagentType === "string" ? subagentType : "";
  const bareType = type.startsWith("pipeline-core:") ? type.slice("pipeline-core:".length) : type;
  if (bareType !== "readiness-reviewer" || !Array.isArray(unreceiptedRounds) || unreceiptedRounds.length === 0) return null;
  const count = unreceiptedRounds.length;
  return {
    code: "DISPATCH-DESIGN-REVIEW-NO-RECEIPT",
    why: `${count === 1 ? "an earlier readiness review round has" : `${count} earlier readiness review rounds have`} no receipt yet; the design review is one full round and at most two delta rounds (C30-6), so a next round is a delta of a receipted one. `
      + "Repair, before correcting anything: write the report with `node <plugin-root>/scripts/design-review-receipt.mjs export-report --repo <root> --out <report path>`, create the receipt over the unchanged sources with `design-review-receipt.mjs create` (one `--open-finding` per id under the report's \"Blocking findings:\"; a question is no finding), commit it, then correct the sources and dispatch the delta round (`create --previous <that receipt>`). If the sources were already corrected and committed after the review read them, do not restore them in the tree: pass `--sources-at <the commit the reviewer read>` to `create`, which reads the PRD, Spec and companion bytes of that commit from git (it must be an ancestor of HEAD). A round older than 48 hours is treated as abandoned.",
  };
}

// C68 D9 (A5; draft ADR "a write-free browser-verifier role checks the built product in Verify", Decision 3): the role is write-free and its one write
// is its report, at the `Report path:` its briefing names under evidence/. This is the DISPATCH-TIME half: the briefing's declared write target must be
// that one path (or `none`). The tools field cannot scope a path; the per-call half (C68 D13) is hooks/guard-dispatch-budget.mjs with lib/guard-dispatch-budget-part-1.mjs
// (isBrowserVerifierAgentType, browserVerifierWriteConfined, writesOutsideBrowserVerifierReport) on Claude and nativeBrowserVerifierWriteRefusal in lib/agy-native-goldfish.mjs
// on Antigravity; it covers Write and Edit calls, not a Bash redirect. The two report-path patterns below are restated in guard-dispatch-budget-part-1.mjs and change together.
// This check makes a declared product, test, state or plan write a refused dispatch.
const BROWSER_VERIFIER_REPORT_LINE = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?Report path:(?:\*\*)?[ \t]*(.*?)[ \t]*\r?$/gmu;
const BROWSER_VERIFIER_REPORT_PATH = /^(?:specs\/[A-Za-z0-9._-]+\/)?evidence\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;
const browserVerifierReportPath = (prompt) => {
  const named = [...prompt.matchAll(BROWSER_VERIFIER_REPORT_LINE)].map((match) => stripQuotes(match[1]));
  const [path] = named;
  return named.length === 1 && BROWSER_VERIFIER_REPORT_PATH.test(path) && !path.split("/").some((segment) => segment === "." || segment === "..") ? path : null;
};
function browserVerifierFindings(text) {
  const findings = [];
  for (const rule of CONTAMINATION) {
    if (rule.test.test(text)) findings.push({ code: `DISPATCH-CONTAMINATION-${rule.id}`, why: rule.why });
  }
  if (!NAMES_MODEL.test(text)) findings.push({ code: "DISPATCH-NO-MODEL", why: "every dispatch names its model explicitly (MP-05); subagents otherwise inherit the session's silently" });
  const report = browserVerifierReportPath(text);
  if (report === null) {
    findings.push({ code: "DISPATCH-BROWSER-VERIFIER-NO-REPORT-PATH", why: "a browser-verifier briefing names exactly one `Report path:` under evidence/ (or specs/<feature>/evidence/), a plain repository-relative path without `.` or `..` segments: it is the only file the role may write (templates/prompts/browser-verifier.md)" });
    return findings;
  }
  const { writeScope } = parseDispatchSlice(text);
  // parseDispatchSlice reads the FIRST `Write scope:` line only; a second line could declare the write the first one hides.
  if (text.split(/\r?\n/u).filter((line) => /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?Write scope:/u.test(line)).length > 1) {
    findings.push({ code: "DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE", why: "a browser-verifier briefing carries at most one `Write scope:` line, and it names the report path or `none`" });
  } else if (writeScope !== null && writeScope !== "none" && !(writeScope.length === 1 && writeScope[0] === report)) {
    findings.push({ code: "DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE", why: `the browser-verifier is write-free: its declared \`Write scope:\` must be its report path ${report} or \`none\`, not ${writeScope.join(", ")}; a product, test, state or plan write belongs to a Goldfish` });
  }
  return findings;
}

/**
 * @param {{subagentType: string, prompt: string, transport?: "direct"|"workflow"|"antigravity"|"codex"}} dispatch
 * @returns {{role: "critic"|"goldfish"|"other", findings: {code: string, why: string}[]}}
 */
export function dispatchFindings({ subagentType, prompt, transport = "direct" } = {}) {
  const text = typeof prompt === "string" ? prompt : "";
  const type = typeof subagentType === "string" ? subagentType : "";
  const findings = [];
  const namespaced = type.startsWith("pipeline-core:");
  const bareType = namespaced ? type.slice("pipeline-core:".length) : type;
  const supported = PIPELINE_AGENT_TYPES.has(bareType);

  if (["direct", "antigravity"].includes(transport) && type.trim() === "") {
    findings.push({ code: "DISPATCH-ROLE-REQUIRED", why: "a dispatch packet needs a non-empty role before any runner or model starts" });
    return { role: "other", findings };
  }
  if (namespaced && !supported) {
    findings.push({ code: "DISPATCH-ROLE-UNKNOWN", why: `the pipeline role \`${type}\` has no shipped agent definition` });
    return { role: "other", findings };
  }
  if (transport === "workflow" && supported && !namespaced) {
    findings.push({ code: "DISPATCH-AGENT-TYPE-PREFIX", why: `Workflow resolves shipped roles through the plugin registry; use \`pipeline-core:${bareType}\`` });
  }
  if ((supported || namespaced || transport === "codex") && text.trim() === "") {
    findings.push({ code: "DISPATCH-PROMPT-REQUIRED", why: "a shipped role needs a non-empty prompt before any runner or model starts" });
  }

  const budget = dispatchBudgetBinding({ subagentType: bareType, prompt: text });
  if (text.trim() !== "" && budget.status === "rejected") {
    findings.push({
      code: budget.code,
      why: "the dispatch metadata must carry exactly one positive numeric base tool cap that can be bound to the selected role before launch",
    });
  }

  if (bareType === "browser-verifier") {
    if (text.trim() !== "") findings.push(...browserVerifierFindings(text));
    return { role: "other", findings };
  }

  if (CRITIC_ROLES.test(bareType)) {
    for (const rule of CONTAMINATION) {
      if (rule.test.test(text)) findings.push({ code: `DISPATCH-CONTAMINATION-${rule.id}`, why: rule.why });
    }
    if (!NAMES_RULESET.test(text)) {
      findings.push({
        code: "DISPATCH-NO-RULESET-SHA",
        why: bareType === "readiness-reviewer"
          ? "the task frame requires a ruleset SHA; for a design review in draft, run `node <plugin-root>/scripts/prepare-dispatch.mjs design-review --root <repo> --feature <id> --prd <prd> --spec <spec>` (admitted in draft without a PO override; auto-fills `Ruleset-SHA`) or write `Ruleset-SHA: <7-char preflight version suffix>` — never run `dispatch-briefing.mjs binding` in draft"
          : "the task frame requires a ruleset SHA; without one the Critic cannot state which ruleset it measured against and will emit NOT-PROVIDED-BY-DISPATCH",
      });
    }
    if (!NAMES_MODEL.test(text)) {
      // C30d (Antigravity greenfield): the Critic there inherits the session's model and its call passes no Model, but the briefing still names the concrete id; the word `inherit` is not an id and sent the dispatcher round in circles.
      findings.push({ code: "DISPATCH-NO-MODEL", why: "every dispatch names its model explicitly (MP-05); subagents otherwise inherit the session's silently. Name the concrete model id (for a Critic that inherits the session's model on Antigravity, the id this session runs on, in the briefing's `model:` row); the word `inherit` names none, and the call itself still passes no Model there" });
    }
    if (selectsOpus(text)) {
      const lines = text.split(/\r?\n/);
      const hasBatchScope = lines.some((l) => /Batch scope \(MP-07\)\s*\**\s*:\s*\S/i.test(l));
      const hasJustification = lines.some((l) =>
        /\b(?:rationale|justification)\b/i.test(l)
        && /\bcritical\b/i.test(l)
        && /\b(?:architecture|security)\b/i.test(l));
      if (!hasBatchScope || !hasJustification) {
        findings.push({
          code: "DISPATCH-OPUS-NO-BATCH-RATIONALE",
          why: "a Design-tier (Opus) Critic is admitted only for genuinely critical architecture or security and one batch (MP-07): the prompt needs a non-empty `Batch scope (MP-07)` field and a rationale/justification line naming critical architecture or security",
        });
      }
    }
    findings.push(...recriticFindings(text));
    if (bareType === "readiness-reviewer" && (text.includes("pipeline-design-review-briefing:") || claimsDeltaDesignReview(text))) {
      const checked = verifyDesignReviewBriefing(text);
      if (!checked.ok) {
        findings.push({
          code: "DBG-DESIGN-REVIEW-NOT-GENERATED",
          why: `a delta or stamped readiness-reviewer briefing must be generated intact by \`node <plugin-root>/scripts/prepare-dispatch.mjs design-review --root <repo> --feature <id> --prd <prd> --spec <spec> [--previous <receipt>]\` (${checked.reason})`,
        });
      }
    }
    // C72 C2: a readiness-reviewer shares the critic checks but is not a Critic dispatch; the guard's refusal names it as what it is.
    return { role: "critic", ...(bareType === "readiness-reviewer" ? { family: "readiness-reviewer" } : {}), findings };
  }

  if (GOLDFISH_ROLES.test(bareType)) {
    const missing = GOLDFISH_FIELDS.filter((field) => !field.test.test(text)).map((field) => field.id);
    if (missing.length > 0) {
      findings.push({
        code: "DISPATCH-INCOMPLETE-BRIEFING",
        why: `an incomplete briefing is not dispatchable (goldfish-task.md §1); missing: ${missing.join(", ")}`,
      });
    }
    if (!NAMES_MODEL.test(text)) {
      findings.push({ code: "DISPATCH-NO-MODEL", why: "every dispatch names its model explicitly (MP-05); subagents otherwise inherit the session's silently" });
    }
    return { role: "goldfish", findings };
  }

  // Roles with no template contract carry no requirement. Inventing one here would refuse
  // ordinary work in the name of a rule nobody wrote.
  return { role: "other", findings };
}

// ---------------------------------------------------------------------------------------------
// FANOUT slice S7 (design: specs/sprint-alfred-epic/design/fanout-enforcement-design.md 3.4).
//
// Pure helpers for the dispatch-time slice check. `dispatchFindings()` above is deliberately NOT
// extended: its codes, messages and verdicts stay byte-identical, and these findings travel in
// their own channel so that "shadow mode never blocks" is a property of the caller's mode switch,
// not of a filter someone has to remember. No I/O here: the queue, the live set and the overlap
// predicate are injected (guard-dispatch.mjs owns the I/O and passes `scopesOverlap`).
//
// MARKER. Design 3.4 puts two lines into briefing field 6: `Slice: <id>` and
// `Write scope: <repo-relative paths, or "none" for read-only>`. The template edit is not part of
// this slice, so the markers are parsed wherever they stand on a line of their own (an optional
// list bullet and optional bold markers are tolerated).
const SLICE_MARKER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const SLICE_LINE = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?Slice:(?:\*\*)?[ \t]*`?([^\s`*]+)`?[ \t]*\r?$/gmu;
const WRITE_SCOPE_LINE = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?Write scope:(?:\*\*)?[ \t]*(.+?)[ \t]*\r?$/mu;
const stripQuotes = (text) => text.trim().replace(/^[`"']+|[`"']+$/gu, "").trim();

/**
 * @returns {{sliceId: string|null, writeScope: "none"|string[]|null}} `sliceId` is null when no
 * safe id is named, or when two different ids are named (ambiguous names no slice).
 */
export function parseDispatchSlice(prompt) {
  const text = typeof prompt === "string" ? prompt : "";
  const ids = new Set();
  for (const match of text.matchAll(SLICE_LINE)) {
    if (SLICE_MARKER_ID.test(match[1])) ids.add(match[1]);
  }
  let writeScope = null;
  const scopeMatch = WRITE_SCOPE_LINE.exec(text);
  if (scopeMatch !== null) {
    if (/^none$/iu.test(stripQuotes(scopeMatch[1]))) writeScope = "none";
    else {
      const list = scopeMatch[1].split(",").map(stripQuotes).filter((part) => part !== "");
      if (list.length > 0) writeScope = list;
    }
  }
  return { sliceId: ids.size === 1 ? [...ids][0] : null, writeScope };
}

// Derived slice statuses (`readyAndLive`) under which a dispatch for the slice is refused outright.
const NOT_READY_CAUSES = {
  done: "it is already done",
  cancelled: "it is cancelled",
  held: "it is held (deferred, hold-po, blocked-external or out of attempts)",
  live: "it is already live",
};

/**
 * The fan-out findings of ONE dispatch against a validated slice queue, emitted in this order
 * (design 3.4 bullet 2, 3.10 bullet 3):
 *   FANOUT-NO-SLICE             an implementation (goldfish) dispatch names no queue slice
 *   FANOUT-SLICE-NOT-READY      the slice is live, done, cancelled, held, or blocked by the
 *                               protected-slice / single-committer rule
 *   FANOUT-DEP-BLOCKED          the slice waits on a dependency that is not done
 *   FANOUT-SCOPE-NOT-CONTAINED  a declared `Write scope:` leaves the queue entry's writeScope
 *   FANOUT-SCOPE-UNDECLARED     `enforce` only: no `Write scope:` while another slice is live
 *   FANOUT-SCOPE-OVERLAP        the write scope overlaps a live slice's write scope
 * `queue` is the normalized queue (`loadSliceQueue(...).queue`), `liveSliceIds` the slices that
 * hold a slot, `overlaps(a, b)` the scope-intersection predicate, `contains(declared, queued)` the
 * containment predicate (absent: no opinion), `sliceStatus` the derived `{ [id]: { status, reasons } }`
 * taken from `readyAndLive` (absent: only the declared state and the live set are consulted), `mode`
 * the fan-out mode (default `shadow`). The state and dependency checks apply to read-only
 * dispatches too; ONLY the overlap check is exempt for `Write scope: none`. Returns `{ findings,
 * sliceId, readOnly, writeScope }`; messages are built only from queue-validated ids.
 */
export function fanoutDispatchFindings({ role, prompt, queue, liveSliceIds = [], overlaps, contains, sliceStatus, mode = "shadow" } = {}) {
  const none = { findings: [], sliceId: null, readOnly: false, writeScope: [] };
  const slices = Array.isArray(queue?.slices) ? queue.slices : null;
  if (slices === null || typeof overlaps !== "function") return none;
  const named = parseDispatchSlice(prompt);
  const entry = named.sliceId === null ? null : slices.find((candidate) => candidate?.id === named.sliceId) ?? null;
  if (entry === null) {
    return role === "goldfish"
      ? {
          ...none,
          findings: [{
            code: "FANOUT-NO-SLICE",
            why: "an implementation dispatch names no slice of the slice queue; add a `Slice: <id>` line to the dispatch metadata so work cannot bypass the queue",
          }],
        }
      : none;
  }
  const readOnly = named.writeScope === "none";
  const declared = Array.isArray(named.writeScope) ? named.writeScope : null;
  const queued = Array.isArray(entry.writeScope) ? entry.writeScope : [];
  const writeScope = readOnly ? [] : declared ?? queued;
  const result = { findings: [], sliceId: entry.id, readOnly, writeScope };

  // 1. FANOUT-SLICE-NOT-READY: one finding, naming every cause that applies.
  const derived = sliceStatus !== null && typeof sliceStatus === "object" && Object.hasOwn(sliceStatus, entry.id) ? sliceStatus[entry.id] : null;
  const status = typeof derived?.status === "string" ? derived.status : null;
  const reasons = Array.isArray(derived?.reasons) ? derived.reasons.filter((reason) => reason !== null && typeof reason === "object") : [];
  const notReady = [];
  if (liveSliceIds.includes(entry.id)) notReady.push(NOT_READY_CAUSES.live);
  if ((entry.state ?? "ready") !== "ready") notReady.push("its queue state is not `ready`");
  if (status !== null && Object.hasOwn(NOT_READY_CAUSES, status) && !notReady.includes(NOT_READY_CAUSES[status])) notReady.push(NOT_READY_CAUSES[status]);
  if (status === "blocked" && reasons.some((reason) => reason.code === "protected-live" || reason.code === "commit-live")) {
    notReady.push("the protected-slice / single-committer rule blocks it while a conflicting slice is live");
  }
  if (notReady.length > 0) {
    result.findings.push({
      code: "FANOUT-SLICE-NOT-READY",
      why: `slice ${entry.id} is not ready: ${notReady.join("; ")}; dispatch only a ready slice of the slice queue`,
    });
  }

  // 2. FANOUT-DEP-BLOCKED: waiting on a dependency (or on a cancelled one) that is not done.
  if (status === "blocked" && reasons.some((reason) => reason.code === "dependency" || reason.code === "dependency-cancelled")) {
    const waitsOn = [];
    for (const reason of reasons) {
      if (reason.code !== "dependency" && reason.code !== "dependency-cancelled") continue;
      for (const id of Array.isArray(reason.waitsOn) ? reason.waitsOn : []) {
        if (typeof id === "string" && !waitsOn.includes(id) && slices.some((candidate) => candidate?.id === id)) waitsOn.push(id);
      }
    }
    result.findings.push({
      code: "FANOUT-DEP-BLOCKED",
      why: `slice ${entry.id} waits on dependency slice(s) ${waitsOn.join(", ")} that are not done; wait for them to finish`,
      waitsOn,
    });
  }

  // 3. FANOUT-SCOPE-NOT-CONTAINED: only a declared path list is judged; no predicate, no opinion.
  if (declared !== null && typeof contains === "function" && !contains(declared, queued)) {
    result.findings.push({
      code: "FANOUT-SCOPE-NOT-CONTAINED",
      why: `slice ${entry.id} declares a \`Write scope:\` that is not contained in the writeScope of its queue entry; declare only paths inside the slice's own scope`,
    });
  }

  // 4. FANOUT-SCOPE-UNDECLARED: enforce only; shadow and advisory keep the queue-scope fallback.
  if (mode === "enforce" && !readOnly && declared === null && liveSliceIds.some((id) => id !== entry.id)) {
    result.findings.push({
      code: "FANOUT-SCOPE-UNDECLARED",
      why: `slice ${entry.id} declares no \`Write scope:\` while another slice is live; add a \`Write scope: <paths>\` line (or \`none\` for read-only) so the overlap check has a declared scope to judge`,
    });
  }

  // 5. FANOUT-SCOPE-OVERLAP: the only check a read-only dispatch is exempt from.
  if (readOnly) return result;
  const clashing = [];
  for (const id of liveSliceIds) {
    if (id === entry.id || clashing.includes(id)) continue;
    const live = slices.find((candidate) => candidate?.id === id);
    if (live === undefined) continue;
    if (overlaps(writeScope, Array.isArray(live.writeScope) ? live.writeScope : [])) clashing.push(id);
  }
  if (clashing.length > 0) {
    result.findings.push({
      code: "FANOUT-SCOPE-OVERLAP",
      why: `slice ${entry.id} declares a write scope that overlaps live slice(s) ${clashing.join(", ")}; wait for them to finish or order the slices with dependsOn`,
      overlapsWith: clashing,
    });
  }
  return result;
}
