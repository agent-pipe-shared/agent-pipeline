#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * guard-maintenance-window-kernel-closure.test.mjs -- static invariant proving
 * `NEVER_LIFTABLE_KERNEL_PATHS` (lib/guard-maintenance-window.mjs) is transitively
 * CLOSED under first-party relative imports: for every kernel path, every module it
 * imports (recursively) via a relative specifier is ALSO a kernel path.
 *
 * WHY THIS TEST EXISTS (NVA-A7FIX-2, fixing Critic F-2 against NVA-A7FIX-1): a hand-
 * maintained enumeration keeps reproducing this exact bug shape -- a fix closes the
 * specific hole a reviewer happened to find (F-2: `critical-human-proof-policy.mjs`
 * itself imports `yaml-lite.mjs`/`runner-profiles-v3.mjs`/
 * `critical-action-approval-request.mjs`, none of which were listed) and leaves the
 * NEXT import hop open. This test makes the closure self-enforcing: it fails on ANY
 * future edit that adds an import to a kernel file without also adding the imported
 * module to the kernel list, closing the class of bug rather than one instance of it.
 *
 * SCANNER: a plain regex over `import ... from "(...)"` / `export ... from "(...)"`
 * clauses -- no AST dependency, matching this codebase's existing comfort with pure
 * string/regex logic (see git-cmd.mjs's own header). The character class between the
 * keyword and `from` is restricted to what a real import/export clause can contain
 * (identifiers, `,`, `{`, `}`, `*`, whitespace), so a non-greedy match can never skip
 * over unrelated code to a distant, unconnected `from "..."` elsewhere in the file.
 * This also makes the regex NOT anchored to one line, so a multi-line
 * `import {\n  a,\n  b,\n} from "./x.mjs";` is matched exactly like its single-line
 * form. Side-effect-only `import "./x.mjs";` (no binding, no `from`) is matched
 * separately. `node:*` builtins and bare/package specifiers are ignored (never
 * first-party, never resolvable to a repo-relative path). Only `.mjs`/`.js` kernel
 * entries are parsed for imports -- `hooks.json` and `project/critical-human-proof.json`
 * have none.
 *
 * SPAWN EDGES (pipeline.gmw-kernel-closure-test-does-not-model-spawn-edges): a kernel
 * file can also reach a first-party script through the PROCESS boundary rather than an
 * import -- `spawnSync(process.execPath, [path, ...])`. The scanner follows this shape
 * too, the same way it follows `import`/`export ... from`: it extracts the array's first
 * element and classifies it --
 *   - an IDENTIFIER is traced back through the file's own source: either a direct
 *     `const NAME = fileURLToPath(new URL("../relative/spec.mjs", import.meta.url))`
 *     script-path constant, or a simple `name = OTHER_NAME;` reassignment chased (up to
 *     8 hops) to one. The resolved relative specifier is then resolved and checked for
 *     kernel-set membership exactly like a relative import specifier.
 *   - a STRING LITERAL is checked the same way a literal import specifier already is:
 *     relative (`./`/`../`) literals become an edge, everything else (a flag like
 *     `"-e"`, a bare subcommand) is ignored -- it is not a first-party script reference.
 *   - anything else (a member expression, a call, a template literal, spread, ...) is a
 *     shape the scanner cannot classify.
 *
 * DYNAMIC IMPORT EDGES (NVA-KERNELDYN-1): a kernel file's `import("...")` whose specifier
 * is built at runtime (e.g. `import(pathToFileURL(join(PLUGIN_LIB_DIR, "manifest.mjs")).
 * href)`) cannot be traced back to a literal string the way a static `from "..."` clause
 * or a spawn-edge string-literal argument can -- there is no specifier to read. Rather than
 * fail closed on every such call forever, `DYNAMIC_IMPORT_EDGES` below is a hand-declared,
 * per-kernel-file table naming exactly which first-party modules that file's dynamic
 * imports resolve to; a declared target is folded into the walked closure exactly like a
 * static import specifier -- it still has to be a kernel path, or GMWKC01 fails on it same
 * as anything else. A kernel file with NO table entry still throws on its first `import(`
 * exactly as before (unclassified shape, resolved by hand). A file WITH an entry is also
 * checked for staleness: the number of dynamic-import call sites the source actually
 * contains must equal the table's declared count, or the check throws -- an edge added or
 * removed in the source without updating the table would otherwise silently stop being
 * covered. The call-site count deliberately requires a non-empty argument
 * (`\bimport\s*\(\s*[^)\s]`) so a *prose* mention of the `import()` operator in a comment
 * (no argument between the parens) is not miscounted as a real call site.
 *
 * COMPUTED SITES (CLOSURE-REPAIR, Ruling 86a): ONE call site whose argument is a runtime lookup,
 * such as `import(HOOK_INSTALLERS[id])` in toolchain-preflight.mjs, can resolve to several
 * modules. It is declared as ONE element of the file's entry, an object
 * `{ computed: "<argument expression>", alternatives: ["<specifier>", ...] }`: it counts as ONE
 * call site toward the staleness check above, and the walk follows EVERY alternative exactly like
 * a static specifier. Naming one alternative as a stand-in would leave the others unwalked, and
 * listing the alternatives as separate plain elements is counted as that many sites, so the count
 * check rejects it. A computed element is also checked against the source: its `computed`
 * expression must be the argument of a real `import(...)` call, and `alternatives` must be a
 * non-empty array of non-empty strings, or the declaration is reported. Every alternative still
 * has to be a kernel path, or GMWKC01 fails on it (GMWKC09 pins all of this).
 *
 * COMMENT-BLANKED SCAN (NVA-V19-VERIFYHONEST, 2026-08-28): every regex above (dynamic-import
 * count, `import ... from`, side-effect `import "..."`, the spawn-edge family) runs against
 * `stripCodeComments(source)`, not the raw file text. A line comment or a block comment can
 * contain ordinary prose that happens to LOOK like code -- e.g. a docstring explaining a past
 * bug via the exact phrase `` `await import(...)` `` inside a block comment, with no code
 * behind it at all -- and a scanner reading raw source cannot tell that apart from a real
 * unclassifiable call site. `stripCodeComments` is a small state machine (code / line-comment /
 * block-comment / string), not a second independent regex pass over the same text: it walks
 * the source once, tracking which of those four states each character falls in, and blanks
 * comment characters (to spaces, preserving newlines so line-anchored regexes like
 * `SIDE_EFFECT_IMPORT_RE`'s `^...$m` still line up) while leaving code and STRING CONTENTS
 * untouched -- a literal import specifier between quotes must survive, or every downstream
 * regex loses its own input. Tracking state explicitly (rather than, say, stripping strings
 * first and comments second as two independent regex passes) is what keeps a comment
 * containing a quote and a string containing a comment-start sequence from desynchronizing
 * each other: while inside a block/line comment, a quote character is just a character (never
 * opens a string); while inside a string, a comment-start sequence is just characters (never
 * opens a comment). Only an ACTUAL dynamic import in real code -- never routed through this
 * blanking because it was never inside a comment or string span to begin with -- still throws.
 *
 * FAILS CLOSED on a shape it cannot classify: an UNDECLARED dynamic `import(` call in a
 * kernel file's source, a stale `DYNAMIC_IMPORT_EDGES` entry, an identifier passed to
 * `spawnSync(process.execPath, [...])` that cannot be statically traced to a script-path
 * constant, or any other unclassifiable first array element in that same call shape, is
 * reported with a named-file diagnostic instead of silently proceeding (GMWKC08: the scanner
 * COLLECTS every such violation and GMWKC01 lists them all in ONE failure, so the first one
 * never masks the rest; a caller that passes no collector still throws at the first) -- a
 * silently-skipped file would defeat the entire point of this test (a missed dynamic
 * import, or a missed spawn edge, is exactly the kind of hole a hand-maintained
 * enumeration already produced once).
 *
 * GMWKC03 (pipeline.gwm-kernel-doc-enumeration-diverges-from-the-code-array, 2026-08-25):
 * GMWKC01 only proves the CODE array is closed under import -- it says nothing about
 * whether `docs/guard-maintenance-window-threat-model.md`'s "Protected assets" prose
 * transcription of that array is complete. A prior dispatch found 13 code entries with
 * no mention in the doc at all, invisible to GMWKC01 because the doc isn't code. This
 * check parses the doc's own backtick-quoted `lib/`/`scripts/`/`hooks/`/`project/...`
 * path tokens out of that one section and asserts they are a SUPERSET of
 * `NEVER_LIFTABLE_KERNEL_PATHS` -- it fails on any future array addition that isn't also
 * reflected in the doc's prose, closing the class of drift rather than this one instance.
 *
 * Run: node plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { NEVER_LIFTABLE_KERNEL_PATHS, isNeverLiftableKernelPath } from "./guard-maintenance-window.mjs";
import { CONSUMER_VERIFY_ADAPTER, CONSUMER_VERIFY_DISPATCHER } from "./consumer-verify.mjs";

// plugins/pipeline-core/lib/ -> plugins/pipeline-core/ -> plugins/ -> <repo root>
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
// True only when this file is the process entry point. An importer (the AC-206 pin) gets the REAL
// collector below without running the suite or exiting the importing process.
const IS_MAIN = typeof process.argv[1] === "string" && pathToFileURL(process.argv[1]).href === import.meta.url;

const IMPORT_FROM_RE = /\b(?:import|export)\s+[A-Za-z0-9_$,{}*\s]*?\bfrom\s+["']([^"']+)["']/g;
const SIDE_EFFECT_IMPORT_RE = /^\s*import\s+["']([^"']+)["']\s*;?\s*$/gm;
// Requires a non-empty argument between the parens so a prose mention of the `import()`
// operator in a comment (no argument) is never counted as a real dynamic-import call site
// -- see the "DYNAMIC IMPORT EDGES" section of the file header.
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*[^)\s]/g;

/**
 * Blanks `//` line comments and `/* ... *\/` block comments out of `source`, replacing their
 * characters with spaces (newlines preserved, so line-anchored regexes keep matching real
 * code lines at the same positions) -- see the "COMMENT-BLANKED SCAN" section of the file
 * header for why this exists and why it is a single character-by-character state machine
 * rather than two independent regex passes. String and template-literal CONTENTS (single,
 * double, and backtick-quoted, including `\`-escaped characters) are left completely
 * untouched, because the specifier every downstream regex actually wants sits between a pair
 * of quotes. The four states are mutually exclusive by construction: while scanning a
 * comment, a quote character never opens a string; while scanning a string, `//`/`/*` never
 * open a comment -- so neither an apostrophe/quote inside a comment nor a comment-start
 * sequence inside a string can desynchronize the other.
 */
function stripCodeComments(source) {
  let out = "";
  let state = "code"; // "code" | "line-comment" | "block-comment" | "string"
  let stringQuote = null;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === "code") {
      if (ch === "/" && next === "/") { state = "line-comment"; i += 1; continue; }
      if (ch === "/" && next === "*") { state = "block-comment"; i += 1; continue; }
      if (ch === '"' || ch === "'" || ch === "`") { state = "string"; stringQuote = ch; out += ch; continue; }
      out += ch;
      continue;
    }
    if (state === "line-comment") {
      if (ch === "\n") { state = "code"; out += "\n"; } else { out += " "; }
      continue;
    }
    if (state === "block-comment") {
      if (ch === "*" && next === "/") { state = "code"; out += "  "; i += 1; continue; }
      out += ch === "\n" ? "\n" : " ";
      continue;
    }
    // state === "string"
    out += ch;
    if (ch === "\\" && next !== undefined) { out += next; i += 1; continue; }
    if (ch === stringQuote) { state = "code"; stringQuote = null; }
  }
  return out;
}

// Declared dynamic-import edges (see "DYNAMIC IMPORT EDGES" in the file header): one entry
// per kernel file whose dynamic `import()` specifiers are built at runtime rather than
// written as a literal string, naming every first-party module those calls resolve to,
// relative to the declaring file's own directory -- resolved and kernel-membership-checked
// exactly like a static import specifier. The declared count is cross-checked against the
// actual number of dynamic-import call sites in that file's source (relativeImportSpecifiers
// below), so an edge added or removed in the source without updating this table fails
// rather than silently stops being covered.
const DYNAMIC_IMPORT_EDGES = {
  // The opt-in authority trace (PIPELINE_AUTHORITY_TRACE=1): three kernel hooks load the trace writer with one literal
  // dynamic import each (the worktree-isolation hook does too, but is not a kernel file), and the writer loads its three counter modules through ONE computed site.
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs": ["../lib/authority-trace-hook.mjs"],
  // C75 P: the second literal dynamic import of guard-dispatch.mjs (line ~342) loads the public-core observation to read the installed plugin view; a kernel path already (restated QG-04: 1 -> 2 call sites).
  "plugins/pipeline-core/hooks/guard-dispatch.mjs": ["../lib/authority-trace-hook.mjs", "../lib/public-core-observation.mjs"],
  "plugins/pipeline-core/hooks/guard-dispatch-budget.mjs": ["../lib/authority-trace-hook.mjs"],
  "plugins/pipeline-core/lib/authority-trace-hook.mjs": [{
    computed: "new URL(relative, base).href",
    alternatives: ["./worktree-lifecycle.mjs", "./windows-private-state.mjs", "./windows-owned-authority-backend.mjs"],
  }],
  // C71 W-S2a (ADR-0127 Decision 2): the PreToolUse dispatcher imports the in-process evaluator of a guard row that names a `module` only
  // when that row runs, through ONE computed site; it resolves to one of the guard files the table names (C71 W: the four write-family guards; C71 R3a: gate-strength,
  // worktree-isolation, git, push and dispatch).
  "plugins/pipeline-core/hooks/pretool-dispatch.mjs": [{
    computed: "pathToFileURL(join(hooksDir, moduleFile)).href",
    alternatives: [
      "./guard-testpath.mjs", "./guard-devplan.mjs", "./guard-onboarding-consent-lock.mjs", "./guard-el01-tripwire.mjs",
      "./guard-gate-strength.mjs", "./guard-worktree-isolation.mjs", "./guard-git.mjs", "./guard-push.mjs", "./guard-dispatch.mjs",
    ],
  }, "../lib/governance-scope.mjs", "../lib/authority-trace-hook.mjs"],
  // C73 G9b (GMWKC01): the onboarding consent marker loads the governance scope lazily (one literal dynamic import, line ~106), so the module is no longer a static edge of this kernel file.
  "plugins/pipeline-core/scripts/onboarding-consent-mark.mjs": ["../lib/governance-scope.mjs"],
  // C72 W6-RC2: the host-observed model store, the worktree lifecycle and the Windows worktree hardening are loaded on demand by the Antigravity native Goldfish
  // helper (static imports would put write-capable modules into the closure of the guard); each literal dynamic import is one site.
  "plugins/pipeline-core/lib/agy-native-goldfish.mjs": ["./agy-host-observed-store.mjs", "./worktree-lifecycle.mjs", "./windows-worktree-hardening.mjs"],
  // C71 R3a: three guards the dispatcher now loads have one literal dynamic import each: the opt-in authority trace (worktree-isolation), the held-author step of the
  // git guard, and the signed-push authorization its support module loads on demand.
  "plugins/pipeline-core/hooks/guard-worktree-isolation.mjs": ["../lib/authority-trace-hook.mjs"],
  "plugins/pipeline-core/hooks/guard-git.mjs": ["../lib/held-git-author.mjs"],
  "plugins/pipeline-core/hooks/guard-git-support.mjs": ["../lib/critical-action-authorization.mjs"],
  // The generated Git hook admission contains four dynamic calls. Builtins count
  // toward call-site parity but only the snapshot observer is a first-party edge.
  "plugins/pipeline-core/lib/git-hook-snapshot-admission.mjs": [
    "node:fs",
    "node:crypto",
    "node:path",
    "./governance-scope.mjs",
  ],
  // The Critic's model-role selector loads the host bootstrap only for the
  // Antigravity hook-session observation path. Both sides are protected so a
  // maintenance window cannot change which runner/model is admitted.
  "plugins/pipeline-core/scripts/model-role-dispatch-select.mjs": [
    "./model-role-bootstrap.mjs",
  ],
  "plugins/pipeline-core/lib/portable-agy-authorship-export.mjs": [
    "../scripts/dispatch-authorship-verify.mjs",
  ],
  // The generated consumer adapter imports the dispatcher supplied by the
  // evidence producer. Its URL is bound to the executing plugin, not the
  // consumer's tree; generated executable text is deliberately scanned too.
  "plugins/pipeline-core/lib/consumer-verify.mjs": [
    "../scripts/consumer-verify-check.mjs",
  ],
  // pre-push-hook-install.mjs's evaluateOneCommit() dynamically imports these ten via
  // `pathToFileURL(join(PLUGIN_LIB_DIR, "<name>")).href` -- PLUGIN_LIB_DIR is an
  // install-time-bound absolute path, not a literal specifier the static scanner can read.
  // CLOSURE-REPAIR (Ruling 86a): the declaration had drifted from the source (six declared, eight
  // real); the seventh and eighth are the checkpoint-push approval and the critical human-proof policy.
  // Candidate 33 (L3-pub group 2): the code of pre-push-hook-install.mjs moved byte-identically into lib/pre-push-hook-install-core.mjs, so the 12 call sites
  // (and this entry, restated QG-04 with the specifiers relative to lib/) belong to the core; the script itself keeps no dynamic import.
  "plugins/pipeline-core/lib/pre-push-hook-install-core.mjs": [
    "./manifest.mjs",
    "./verify-evidence-path.mjs",
    "./security-completeness-gate.mjs",
    "./push-destination-policy.mjs",
    "./checkpoint-push-audit.mjs",
    "./project-authority.mjs",
    "./checkpoint-push-approval.mjs",
    "./critical-human-proof-policy.mjs",
    "./critical-action-authorization.mjs",
    "./published-tag-push.mjs",
    // Candidate 19c (D4b/E3, w171): the freshness verdict and the carry-forward reader are loaded the same way; the declaration is restated to the 12 real call sites (QG-04).
    "./evidence-freshness-codes.mjs",
    "./evidence-carry-forward-reader.mjs",
  ],
  // CLOSURE-REPAIR (Ruling 86a): the start preflight loads the toolchain/readiness coordinator and
  // the model-role bootstrap lazily, so both are edges of the kernel closure.
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs": [
    "./toolchain-preflight.mjs",
    "./model-role-bootstrap.mjs",
  ],
  // CLOSURE-REPAIR (Ruling 86a): toolchain-preflight.mjs has FOUR call sites. The first three load a
  // literal sibling (the PO-approval script twice, then the clone-provisioning check). The fourth is
  // the COMPUTED SITE `import(HOOK_INSTALLERS[id])`: ONE site that resolves to one of three hook
  // installers at runtime, so its entry lists ALL three and the walk follows each of them -- never one
  // installer as a stand-in (see "COMPUTED SITES" in the file header; GMWKC09 pins the form).
  "plugins/pipeline-core/scripts/toolchain-preflight.mjs": [
    "./po-human-approval.mjs",
    "./po-human-approval.mjs",
    "./check-clone-provisioning.mjs",
    {
      computed: "HOOK_INSTALLERS[id]",
      alternatives: [
        "./pre-push-hook-install.mjs",
        "./pre-commit-hook-install.mjs",
        "./commit-msg-hook-install.mjs",
      ],
    },
  ],
  // CLOSURE-REPAIR (Ruling 86a): the human-override script loads the toolchain coordinator lazily.
  // It has a second call site that loads the PO key-directory resolver from po-human-approval.mjs.
  "plugins/pipeline-core/scripts/guard-human-override.mjs": [
    "./po-human-approval.mjs",
    "./toolchain-preflight.mjs",
  ],
  // NVA-CF-GMWKC-RETRY: pre-commit-hook-install.mjs's renderImpl() template-string
  // generator dynamically imports these via `pathToFileURL(resolve(<dir>, "<name>")).href`
  // -- PLUGIN_HOOKS_DIR/PLUGIN_LIB_DIR/PLUGIN_SCRIPTS_DIR are install-time-bound absolute
  // paths, not literal specifiers the static scanner can read. NVA-B-KERNELEDGE (2026-09-01):
  // commit 54fb5006 added a fourth call site, `../lib/handover-rotation.mjs`, to read the
  // handover-file configuration ahead of the commit-size check. The fifth edge loads the
  // maintenance-window evaluator so the generated hook can honor non-kernel windows.
  // The sixth through eighth edges bind the signed quality package, then derive
  // the current plan lifecycle and its typed late-verify recovery eligibility.
  // The ninth edge is the precommit privacy scanner; it is a separate import.
  // The generated hook also makes two builtin loads and three human-override loads
  // (override library, override CLI, hardened private directory); builtins count
  // toward call-site parity only.
  // Candidate 33 (L3-rest edge 2): the code of pre-commit-hook-install.mjs (renderImpl and its closure) moved byte-identically into
  // lib/pre-commit-hook-install-core.mjs; the script re-exports it and holds no dynamic import. The 20 call sites below are unchanged, with
  // their specifiers restated relative to lib/.
  "plugins/pipeline-core/lib/pre-commit-hook-install-core.mjs": [
    "node:fs",
    "node:crypto",
    "./human-guard-override.mjs",
    "../scripts/guard-human-override.mjs",
    "./hardened-private-directory.mjs",
    "../scripts/check-private-identifiers.mjs",
    "../hooks/guard-gate-strength.mjs",
    "./protected-test-paths.mjs",
    "../scripts/check-protected-path-integrity.mjs",
    "./signed-quality-package.mjs",
    "./handover-rotation.mjs",
    "./guard-maintenance-window.mjs",
    "./plan-spec-state-v2.mjs",
    "./pipeline-state-plan-approval-core.mjs",
    "./staged-observation-doc-classification.mjs",
    "./calibration-verify-commit-transition.mjs",
    // C20b G20-46: the mixed-staged-set repair reads the calibration (one builtin load) and asks the already-declared
    // calibration-verify-commit-transition library whether the transition is ready (a second call site of that edge).
    "node:fs",
    "./calibration-verify-commit-transition.mjs",
    // Candidate 22 (CGR-19): the staged repositoryMode promotion is compared with the writer's own byte rule (one edge) and reads the tree (one builtin load).
    "../scripts/repository-mode-promote.mjs",
    "node:fs",
  ],
  // Candidate 33 (L3-pub group 2): the code of commit-msg-hook-install.mjs moved byte-identically into lib/commit-msg-hook-install-core.mjs (6 call sites, specifiers relative to lib/).
  // C68 D16: C68 D2/D11 added a seventh call site, the stage-0 commit footprint, loaded the same way as the others (7 call sites).
  "plugins/pipeline-core/lib/commit-msg-hook-install-core.mjs": [
    "./commit-message-policy.mjs",
    "./stage0-commit-footprint.mjs",
    "./signed-quality-package.mjs",
    "./project-authority.mjs",
    "./guard-devplan-policy.mjs",
    "./administrative-commit-policy.mjs",
    "./feature-package-registration.mjs",
  ],
  // C68 D16: the stage-0 footprint loads the dev-plan gate verdict lazily when the caller injects none (one literal call site).
  "plugins/pipeline-core/lib/stage0-commit-footprint.mjs": [
    "./guard-devplan-policy.mjs",
  ],
  // closure repair ALF-C-P3-01D: lazily loaded modules of newly reached kernel files.
  "plugins/pipeline-core/scripts/po-human-approval.mjs": [
    "../lib/portable-critic-export.mjs",
    "../lib/historical-fresh-review-admission.mjs",
  ],
  "plugins/pipeline-core/lib/guard/dispatch-record-lane.mjs": [
    "./evaluate.mjs",
  ],
  "plugins/pipeline-core/scripts/owning-verification-controller.mjs": [
    "./owning-verification-controller-controls.mjs",
  ],
  // The generated hook-currentness probe template: three builtins plus a self-import.
  "plugins/pipeline-core/lib/hook-currentness.mjs": [
    "node:fs",
    "node:path",
    "node:url",
    "./hook-currentness.mjs",
  ],
  // Two string-embedded sites: the modules are resolved from a runtime map.
  "plugins/pipeline-core/lib/onboarding-continuity-c34-12.mjs": [
    { computed: "s.modules.recorder.url", alternatives: ["./test-case-completion.mjs"] },
    { computed: "s.modules.lifecycle.url", alternatives: ["./critic-verify-lifecycle.mjs"] },
  ],
};

// The ONE narrow exemption to the import scan: a kernel file whose runtime fixture embeds an
// import statement inside a string. The scanner skips exactly this file+specifier pair; the
// exempted target must NOT exist on disk (asserted in GMWKC10), so a real module of that
// name can never hide behind the exemption.
const FIXTURE_STRING_IMPORTS = [
  { from: "plugins/pipeline-core/scripts/owning-verification-controller-controls.mjs", specifier: "./actual-support.mjs" },
];

// Spawn-edge scanner (pipeline.gmw-kernel-closure-test-does-not-model-spawn-edges): see
// the "SPAWN EDGES" section of the file header for the shapes this classifies.
const SPAWN_EXEC_PATH_RE = /\bspawnSync\(\s*process\.execPath\s*,\s*\[\s*([^,\]]+?)\s*[,\]]/g;
const SCRIPT_PATH_CONST_RE = /\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*fileURLToPath\(\s*new\s+URL\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url\s*\)\s*\)/g;
const IDENTIFIER_REASSIGN_RE = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*;/g;
const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const STRING_LITERAL_RE = /^["']([^"']*)["']$/;
const MAX_IDENTIFIER_CHASE_HOPS = 8;

/**
 * Map every identifier this ONE kernel file's source assigns from a
 * `fileURLToPath(new URL("../relative/spec.mjs", import.meta.url))` script-path
 * constant, or reassigns (`name = OTHER_NAME;`) from one, to its ultimate specifier.
 */
function scriptPathIdentifierMap(source) {
  const map = new Map();
  let match;
  SCRIPT_PATH_CONST_RE.lastIndex = 0;
  while ((match = SCRIPT_PATH_CONST_RE.exec(source)) !== null) {
    map.set(match[1], { kind: "path", specifier: match[2] });
  }
  IDENTIFIER_REASSIGN_RE.lastIndex = 0;
  while ((match = IDENTIFIER_REASSIGN_RE.exec(source)) !== null) {
    const [, target, ref] = match;
    if (!map.has(target)) map.set(target, { kind: "ref", ref });
  }
  return map;
}

function resolveScriptPathIdentifier(map, name, depth = 0) {
  if (depth > MAX_IDENTIFIER_CHASE_HOPS) return null;
  const entry = map.get(name);
  if (!entry) return null;
  if (entry.kind === "path") return entry.specifier;
  return resolveScriptPathIdentifier(map, entry.ref, depth + 1);
}

/**
 * Report ONE scanner violation (an undeclared or stale dynamic import(), an unclassifiable
 * spawn edge). With a `violations` array the message is COLLECTED and the scan carries on, so
 * a single run can list every violation (GMWKC08) instead of stopping at the first and
 * masking the rest; with no array it throws at the first one, exactly as the original
 * fail-closed helper did -- GMWKC04/05/06 call the helpers that way and stay unchanged.
 */
function reportViolation(violations, message) {
  if (Array.isArray(violations)) {
    violations.push(message);
    return;
  }
  throw new Error(message);
}

/** Every `spawnSync(process.execPath, [<script>, ...])` edge ONE kernel file's source declares. */
function spawnEdgeSpecifiers(source, repoRelativePath, violations = null) {
  const identifierMap = scriptPathIdentifierMap(source);
  const specs = [];
  SPAWN_EXEC_PATH_RE.lastIndex = 0;
  let match;
  while ((match = SPAWN_EXEC_PATH_RE.exec(source)) !== null) {
    const token = match[1].trim();
    if (IDENTIFIER_RE.test(token)) {
      const resolved = resolveScriptPathIdentifier(identifierMap, token);
      if (resolved === null) {
        reportViolation(
          violations,
          `${repoRelativePath} calls spawnSync(process.execPath, [${token}, ...]) but "${token}" cannot be ` +
          "statically traced to a fileURLToPath(new URL(...)) script-path constant -- this spawn-edge shape " +
          "must be resolved by hand (name the spawned script and add it to NEVER_LIFTABLE_KERNEL_PATHS if " +
          "first-party), not silently skipped.",
        );
        continue;
      }
      specs.push(resolved);
      continue;
    }
    const literal = STRING_LITERAL_RE.exec(token);
    if (literal !== null) {
      // A non-relative string literal (a flag like "-e", a bare subcommand) is not a
      // first-party script reference -- ignored, mirroring how a non-relative import
      // specifier is already ignored below.
      if (literal[1].startsWith("./") || literal[1].startsWith("../")) specs.push(literal[1]);
      continue;
    }
    reportViolation(
      violations,
      `${repoRelativePath} calls spawnSync(process.execPath, [${token}, ...]) with a first array element the ` +
      "static scanner cannot classify (neither a traceable identifier nor a string literal) -- this spawn-edge " +
      "shape must be resolved by hand (name the spawned script and add it to NEVER_LIFTABLE_KERNEL_PATHS if " +
      "first-party), not silently skipped.",
    );
  }
  return specs;
}

/** Number of real dynamic-import call sites (non-empty argument) in ONE file's source. */
function countDynamicImports(source) {
  DYNAMIC_IMPORT_RE.lastIndex = 0;
  let count = 0;
  while (DYNAMIC_IMPORT_RE.exec(source) !== null) count += 1;
  return count;
}

/** Every first-party (relative-specifier) import/spawn-edge/declared-dynamic-import-edge
 * ONE kernel file declares: reads the file and delegates to
 * `relativeImportSpecifiersFromSource` (see it for the `violations` collector contract). */
function relativeImportSpecifiers(absPath, repoRelativePath, violations = null) {
  return relativeImportSpecifiersFromSource(readFileSync(absPath, "utf8"), repoRelativePath, violations);
}

/** The same scan over an already-loaded source string, so GMWKC08 can drive it with in-memory
 * fixtures. Scans `stripCodeComments(rawSource)`, never the raw text, so prose inside a
 * `//`/`/* *\/` comment can never be misread as a real import, export, dynamic-import, or
 * spawn-edge call site -- see the "COMMENT-BLANKED SCAN" section of the file header.
 *
 * `violations`: when an array is passed, every violation this scan finds (an undeclared
 * dynamic import(), a stale DYNAMIC_IMPORT_EDGES count, an unclassifiable spawn edge) is
 * PUSHED to it and the scan carries on -- the declared dynamic edges are still folded into the
 * result, so one violation never hides the next. With no array the first violation throws.
 * `dynamicEdges` defaults to the real table; an in-memory pin passes its own. */
function relativeImportSpecifiersFromSource(rawSource, repoRelativePath, violations = null, dynamicEdges = DYNAMIC_IMPORT_EDGES) {
  const source = stripCodeComments(rawSource);
  const dynamicImportCount = countDynamicImports(source);
  const declaredDynamicTargets = dynamicEdges[repoRelativePath];
  if (dynamicImportCount > 0 && !declaredDynamicTargets) {
    reportViolation(
      violations,
      `${repoRelativePath} contains a dynamic import() the static scanner cannot classify -- ` +
      "this shape must be resolved by hand (name the target module and add it to " +
      "DYNAMIC_IMPORT_EDGES, and to NEVER_LIFTABLE_KERNEL_PATHS if first-party), not silently skipped.",
    );
  }
  if (declaredDynamicTargets && declaredDynamicTargets.length !== dynamicImportCount) {
    reportViolation(
      violations,
      `${repoRelativePath} declares ${declaredDynamicTargets.length} dynamic-import edge(s) in ` +
      `DYNAMIC_IMPORT_EDGES but its source actually contains ${dynamicImportCount} dynamic-import ` +
      "call site(s) -- a stale declaration (an edge added, removed, or changed in the source " +
      "without updating the table) would otherwise silently stop covering a real edge; fix the " +
      "table to match the source exactly.",
    );
  }
  const specs = new Set();
  let match;
  IMPORT_FROM_RE.lastIndex = 0;
  while ((match = IMPORT_FROM_RE.exec(source)) !== null) specs.add(match[1]);
  SIDE_EFFECT_IMPORT_RE.lastIndex = 0;
  while ((match = SIDE_EFFECT_IMPORT_RE.exec(source)) !== null) specs.add(match[1]);
  for (const spec of spawnEdgeSpecifiers(source, repoRelativePath, violations)) specs.add(spec);
  if (declaredDynamicTargets) {
    for (const entry of declaredDynamicTargets) {
      // A string is ONE call site with ONE target. An object is ONE COMPUTED call site with EVERY
      // alternative it can resolve to (see "COMPUTED SITES" in the file header): all are folded in.
      if (typeof entry === "string") { specs.add(entry); continue; }
      const alternatives = entry?.alternatives;
      const wellFormed = typeof entry?.computed === "string" && entry.computed !== "" && Array.isArray(alternatives) &&
        alternatives.length > 0 && alternatives.every((alternative) => typeof alternative === "string" && alternative !== "");
      if (!wellFormed) {
        reportViolation(
          violations,
          `${repoRelativePath} declares a malformed dynamic-import edge ${JSON.stringify(entry)}: an element must be a ` +
          "specifier string, or { computed: \"<argument expression>\", alternatives: [<specifier>, ...] } with a " +
          "non-empty alternatives array of non-empty strings.",
        );
        continue;
      }
      const escaped = entry.computed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (!new RegExp(`\\bimport\\s*\\(\\s*${escaped}\\s*[,)]`).test(source)) {
        reportViolation(
          violations,
          `${repoRelativePath} declares a computed dynamic-import site "${entry.computed}" but its source contains no ` +
          `import(${entry.computed}) call -- a stale or misspelled declaration would otherwise silently stop covering ` +
          "the real site; fix the table to match the source exactly.",
        );
      }
      for (const alternative of alternatives) specs.add(alternative);
    }
  }
  const relativeSpecs = [];
  for (const spec of specs) {
    if (FIXTURE_STRING_IMPORTS.some((e) => e.from === repoRelativePath && e.specifier === spec)) continue;
    if (spec.startsWith("./") || spec.startsWith("../")) relativeSpecs.push(spec);
  }
  return relativeSpecs;
}

/** Resolve a relative import specifier against the importing file's OWN repo-relative path. */
function resolveRepoRelative(fromRepoRelativePath, specifier) {
  const dir = dirname(fromRepoRelativePath);
  return normalize(join(dir, specifier)).split(sep).join("/");
}

let passed = 0;
let failed = 0;
function check(name, callback) {
  if (!IS_MAIN) return;
  try {
    callback();
    console.log(`PASS ${name}`);
    passed += 1;
  } catch (error) {
    console.error(`FAIL ${name}: ${error.stack ?? error.message}`);
    failed += 1;
  }
}

/**
 * Walk the closure from `roots` and return EVERY violation it finds, never stopping at the
 * first (pipeline.kernel-closure-check-masks-violations-after-the-first: a red GMWKC01 once
 * hid 12 further kernel-to-liftable edges behind the one that failed). Violations: an edge to
 * a module that is not in `kernelSet`; a listed or imported file `loadSource` cannot load
 * (returns null); and every scanner violation `relativeImportSpecifiersFromSource` collects
 * (an undeclared or stale dynamic import(), an unclassifiable spawn edge). `loadSource` is
 * injected so GMWKC08 walks in-memory fixtures with the very code GMWKC01 walks the real
 * repository with.
 */
function kernelClosureViolations({ roots, kernelSet, loadSource, dynamicEdges = DYNAMIC_IMPORT_EDGES }) {
  const violations = [];
  const visited = new Set();
  const queue = [...roots];
  while (queue.length > 0) {
    const relPath = queue.shift();
    if (visited.has(relPath)) continue;
    visited.add(relPath);
    // hooks.json / project/critical-human-proof.json: not JS, no imports to walk.
    if (!relPath.endsWith(".mjs") && !relPath.endsWith(".js")) continue;
    const rawSource = loadSource(relPath);
    if (rawSource === null) {
      violations.push(`${relPath} is listed in NEVER_LIFTABLE_KERNEL_PATHS but does not exist on disk.`);
      continue;
    }
    for (const spec of relativeImportSpecifiersFromSource(rawSource, relPath, violations, dynamicEdges)) {
      const resolved = resolveRepoRelative(relPath, spec);
      if (!kernelSet.has(resolved)) {
        violations.push(`${relPath} imports "${spec}" -> ${resolved}, which is NOT in NEVER_LIFTABLE_KERNEL_PATHS`);
      }
      // Recurse regardless of membership: a missing transitive dependency of a missing
      // transitive dependency must ALSO surface as its own failure line, not just the
      // first hop -- otherwise fixing hop 1 could still leave hop 2 undiscovered.
      if (!visited.has(resolved)) queue.push(resolved);
    }
  }
  return violations;
}

/** The ONE report of a closure run: every violation, listed together in a single failure. */
function assertKernelClosed(violations) {
  assert.equal(
    violations.length,
    0,
    `NEVER_LIFTABLE_KERNEL_PATHS is not transitively closed (${violations.length} violation(s)):\n${violations.join("\n")}`,
  );
}

check("GMWKC01 NEVER_LIFTABLE_KERNEL_PATHS is transitively closed under first-party relative imports", () => {
  assertKernelClosed(kernelClosureViolations({
    roots: NEVER_LIFTABLE_KERNEL_PATHS,
    kernelSet: new Set(NEVER_LIFTABLE_KERNEL_PATHS),
    loadSource: (relPath) => {
      const absPath = join(REPO_ROOT, relPath);
      return existsSync(absPath) ? readFileSync(absPath, "utf8") : null;
    },
  }));
});

check("GMWKC08 the closure check reports EVERY violation in one run, not only the first (in-memory fixtures, one per violation kind)", () => {
  const sources = new Map([
    // (1) an edge to a module outside the kernel set; ./helper.mjs is kernel and must stay quiet.
    ["kernel/entry.mjs", ["import { a } from \"./helper.mjs\";", "import { b } from \"./stray.mjs\";"].join("\n")],
    // (2) a runtime-computed dynamic import with NO DYNAMIC_IMPORT_EDGES entry.
    ["kernel/helper.mjs", ["export async function load(name) {", "  return import(name);", "}"].join("\n")],
    // (3) a stale declaration: the table below declares 2 edges, the source has 1 call site.
    ["kernel/stale.mjs", "export const lazy = () => import(\"./helper.mjs\");"],
    // (4) a spawn edge whose first array element the scanner cannot classify.
    ["kernel/spawner.mjs", ["import { spawnSync } from \"node:child_process\";", "spawnSync(process.execPath, [computeScript(), \"--run\"]);"].join("\n")],
    // ./stray.mjs is reachable but clean; (5) kernel/ghost.mjs is listed but has no source at all.
    ["kernel/stray.mjs", "export const b = 1;"],
  ]);
  const roots = ["kernel/entry.mjs", "kernel/helper.mjs", "kernel/stale.mjs", "kernel/spawner.mjs", "kernel/ghost.mjs"];
  const violations = kernelClosureViolations({
    roots,
    kernelSet: new Set(roots),
    loadSource: (relPath) => sources.get(relPath) ?? null,
    dynamicEdges: { "kernel/stale.mjs": ["./helper.mjs", "./spawner.mjs"] },
  });
  const expected = [
    ["kernel/entry.mjs", /imports "\.\/stray\.mjs" -> kernel\/stray\.mjs, which is NOT in NEVER_LIFTABLE_KERNEL_PATHS/],
    ["kernel/helper.mjs", /contains a dynamic import\(\) the static scanner cannot classify/],
    ["kernel/stale.mjs", /declares 2 dynamic-import edge\(s\).*actually contains 1 dynamic-import/],
    ["kernel/spawner.mjs", /with a first array element the static scanner cannot classify/],
    ["kernel/ghost.mjs", /is listed in NEVER_LIFTABLE_KERNEL_PATHS but does not exist on disk/],
  ];
  assert.equal(violations.length, expected.length, `every bad fixture is listed, none twice:\n${violations.join("\n")}`);
  for (const [file, pattern] of expected) {
    const hits = violations.filter((violation) => violation.startsWith(`${file} `));
    assert.equal(hits.length, 1, `${file} appears exactly once in the violation list`);
    assert.match(hits[0], pattern, `${file} is reported for its own reason`);
  }
  // The shared reporter lists all of them together in ONE failure message.
  assert.throws(
    () => assertKernelClosed(violations),
    (error) => {
      assert.match(error.message, /\(5 violation\(s\)\)/);
      for (const [file] of expected) assert.ok(error.message.includes(file), `the single report names ${file}`);
      return true;
    },
  );
  // Fail-closed preserved: with no collector the helper still throws at the first violation.
  assert.throws(
    () => relativeImportSpecifiersFromSource(sources.get("kernel/helper.mjs"), "kernel/helper.mjs", null, {}),
    /contains a dynamic import\(\) the static scanner cannot classify/,
  );
  // Control: a clean in-memory closure reports nothing, so the list above is not vacuous.
  const clean = new Map([["kernel/a.mjs", "import \"./b.mjs\";"], ["kernel/b.mjs", "export const b = 1;"]]);
  assert.deepEqual(
    kernelClosureViolations({
      roots: ["kernel/a.mjs", "kernel/b.mjs"],
      kernelSet: new Set(["kernel/a.mjs", "kernel/b.mjs"]),
      loadSource: (relPath) => clean.get(relPath) ?? null,
      dynamicEdges: {},
    }),
    [],
  );
});

check("GMWKC09 a computed dynamic-import site is ONE site whose every alternative is walked (in-memory fixtures + the live toolchain-preflight entry)", () => {
  const entry = "kernel/entry.mjs";
  const alternatives = ["./a.mjs", "./b.mjs", "./c.mjs"];
  const computedEdges = { [entry]: [{ computed: "INSTALLERS[id]", alternatives }] };
  const sources = (extra = {}) => new Map(Object.entries({
    [entry]: ["export async function install(id) {", "  const { run } = await import(INSTALLERS[id]);", "  return run();", "}"].join("\n"),
    "kernel/a.mjs": "export const run = () => 1;",
    "kernel/b.mjs": "export const run = () => 2;",
    // The stray import sits on the LAST alternative: a walk that followed only the first one (or a
    // single stand-in) would never see it.
    "kernel/c.mjs": "import \"./stray.mjs\";\nexport const run = () => 3;",
    "kernel/stray.mjs": "export const stray = 1;",
    ...extra,
  }));
  const walk = ({ kernel, edges = computedEdges, files = sources() }) => {
    const loaded = [];
    const violations = kernelClosureViolations({
      roots: [entry],
      kernelSet: new Set(kernel),
      loadSource: (relPath) => { loaded.push(relPath); return files.get(relPath) ?? null; },
      dynamicEdges: edges,
    });
    return { violations, loaded };
  };
  const everyone = [entry, "kernel/a.mjs", "kernel/b.mjs", "kernel/c.mjs", "kernel/stray.mjs"];

  // (1) A declared computed site with every alternative kernel: one site, all three walked, nothing reported.
  const clean = walk({ kernel: everyone });
  assert.deepEqual(clean.violations, []);
  assert.deepEqual([...new Set(clean.loaded)].sort(), [...everyone].sort(), "all three alternatives, and the last one's own import, were loaded by the walk");

  // (2) The walk really descends into the LAST alternative: its stray import is reported once the stray is not kernel.
  assert.deepEqual(
    walk({ kernel: everyone.filter((path) => path !== "kernel/stray.mjs") }).violations,
    ["kernel/c.mjs imports \"./stray.mjs\" -> kernel/stray.mjs, which is NOT in NEVER_LIFTABLE_KERNEL_PATHS"],
  );

  // (3) An alternative that is not a kernel path is reported against the file holding the computed site.
  assert.deepEqual(
    walk({ kernel: everyone.filter((path) => path !== "kernel/c.mjs") }).violations,
    ["kernel/entry.mjs imports \"./c.mjs\" -> kernel/c.mjs, which is NOT in NEVER_LIFTABLE_KERNEL_PATHS"],
  );

  // (4) A count mismatch is reported in every direction.
  //   (a) The anti-pattern: the three alternatives listed as three PLAIN elements declare three sites for one real site.
  const asPlain = walk({ kernel: everyone, edges: { [entry]: alternatives } });
  assert.equal(asPlain.violations.length, 1, asPlain.violations.join("\n"));
  assert.match(asPlain.violations[0], /^kernel\/entry\.mjs declares 3 dynamic-import edge\(s\).*actually contains 1 dynamic-import/);
  //   (b) The source gained a second call site that the one-element declaration does not cover.
  const twoSites = walk({
    kernel: everyone,
    files: sources({ [entry]: "export const a = (id) => import(INSTALLERS[id]);\nexport const b = (id) => import(OTHERS[id]);" }),
  });
  assert.equal(twoSites.violations.length, 1, twoSites.violations.join("\n"));
  assert.match(twoSites.violations[0], /^kernel\/entry\.mjs declares 1 dynamic-import edge\(s\).*actually contains 2 dynamic-import/);
  //   (c) The declaration claims a second site that the source does not have.
  const extraDeclared = walk({ kernel: everyone, edges: { [entry]: [{ computed: "INSTALLERS[id]", alternatives }, "./a.mjs"] } });
  assert.equal(extraDeclared.violations.length, 1, extraDeclared.violations.join("\n"));
  assert.match(extraDeclared.violations[0], /^kernel\/entry\.mjs declares 2 dynamic-import edge\(s\).*actually contains 1 dynamic-import/);

  // (5) A computed element that does not match the source, or is malformed, is reported (and throws with no collector).
  const misnamed = walk({ kernel: everyone, edges: { [entry]: [{ computed: "OTHER[id]", alternatives }] } });
  assert.equal(misnamed.violations.length, 1, misnamed.violations.join("\n"));
  assert.match(misnamed.violations[0], /declares a computed dynamic-import site "OTHER\[id\]" but its source contains no import\(OTHER\[id\]\) call/);
  const malformed = walk({ kernel: everyone, edges: { [entry]: [{ computed: "INSTALLERS[id]", alternatives: [] }] } });
  assert.equal(malformed.violations.length, 1, malformed.violations.join("\n"));
  assert.match(malformed.violations[0], /declares a malformed dynamic-import edge/);
  assert.throws(
    () => relativeImportSpecifiersFromSource(sources().get(entry), entry, null, { [entry]: [{ computed: "INSTALLERS[id]", alternatives: [] }] }),
    /declares a malformed dynamic-import edge/,
  );

  // (6) The LIVE table: toolchain-preflight.mjs declares its HOOK_INSTALLERS lookup as ONE computed element whose
  // alternatives are exactly the installer map's values (never a stand-in subset), each of them a kernel path.
  const toolchain = "plugins/pipeline-core/scripts/toolchain-preflight.mjs";
  const live = DYNAMIC_IMPORT_EDGES[toolchain];
  assert.equal(live.length, 4, "toolchain-preflight.mjs has four dynamic-import call sites");
  const computed = live.filter((element) => typeof element !== "string");
  assert.equal(computed.length, 1, "the HOOK_INSTALLERS lookup is declared as ONE computed element");
  assert.equal(computed[0].computed, "HOOK_INSTALLERS[id]");
  const mapBody = /const HOOK_INSTALLERS\s*=\s*Object\.freeze\(\{([^}]*)\}\)/.exec(readFileSync(join(REPO_ROOT, toolchain), "utf8"));
  assert.ok(mapBody, "the HOOK_INSTALLERS map is still found in toolchain-preflight.mjs");
  const mapped = [...mapBody[1].matchAll(/["'](\.\/[^"']+\.mjs)["']/g)].map((match) => match[1]).sort();
  assert.equal(mapped.length, 3, "the installer map holds the three mandatory hook installers");
  assert.deepEqual([...computed[0].alternatives].sort(), mapped, "the declared alternatives ARE the installer map's values");
  for (const alternative of computed[0].alternatives) {
    const resolved = resolveRepoRelative(toolchain, alternative);
    assert.ok(NEVER_LIFTABLE_KERNEL_PATHS.includes(resolved), `${resolved} is a kernel path`);
  }
});

check("GMWKC02 PLUGIN_KERNEL_SUFFIXES/PROJECT_KERNEL_PATHS derive correctly from the extended array (both anchors)", () => {
  // Project-root anchor: this real, self-hosted checkout (ADR-0015 self-application) --
  // `plugins/pipeline-core/lib/entrypoint.mjs` is one of the paths this dispatch adds.
  assert.equal(
    isNeverLiftableKernelPath(join(REPO_ROOT, "plugins", "pipeline-core", "lib", "entrypoint.mjs"), { rootDir: REPO_ROOT }),
    true,
    "a newly added plugins/pipeline-core/... entry must be reachable via the project-root anchor (PROJECT_KERNEL_PATHS/PLUGIN_KERNEL_SUFFIXES re-derived from the extended array)",
  );
  assert.equal(
    isNeverLiftableKernelPath(join(REPO_ROOT, "plugins", "pipeline-core", "lib", "critic-skip-decision.mjs"), { rootDir: REPO_ROOT }),
    true,
    "the dispatch-record Critic disposition dependency must be unreachable through a GS-6 window at the project-root anchor",
  );
  assert.equal(
    isNeverLiftableKernelPath(join(REPO_ROOT, "plugins", "pipeline-core", "lib", "guard-git.mjs"), { rootDir: REPO_ROOT }),
    false,
    "an ordinary, non-kernel plugin file must still not be claimed as kernel",
  );
  // Plugin-root anchor: a globally-installed copy whose live plugin root is NOT inside
  // rootDir at all -- only reachable via the livePluginRoot parameter's grandparent
  // (mirrors guard-maintenance-window.test.mjs's own GMW08 pattern).
  const globalRoot = mkdtempSync(join(tmpdir(), "gmwkc-global-"));
  const globalPluginRoot = join(globalRoot, "marketplace", "plugins", "pipeline-core");
  mkdirSync(join(globalPluginRoot, "lib"), { recursive: true });
  for (const suffix of ["lib/passive-read-policy.mjs", "lib/intake-material-reference.mjs", "scripts/check-private-identifiers.mjs", "lib/model-family-authority.mjs", "lib/model-family-execution.mjs", "lib/model-family-invocation.mjs", "lib/model-family-runtime-host.mjs", "lib/model-family-route-source.mjs", "lib/model-family-host-store.mjs", "lib/model-family-latest-selection.mjs"]) {
    assert.equal(isNeverLiftableKernelPath(join(REPO_ROOT, "plugins", "pipeline-core", suffix), { rootDir: REPO_ROOT }), true, suffix);
    assert.equal(isNeverLiftableKernelPath(join(globalPluginRoot, suffix), { rootDir: REPO_ROOT, livePluginRoot: globalPluginRoot }), true, suffix);
  }
  assert.equal(
    isNeverLiftableKernelPath(join(globalPluginRoot, "lib", "entrypoint.mjs"), { rootDir: REPO_ROOT }),
    false,
    "unreachable via rootDir alone",
  );
  assert.equal(
    isNeverLiftableKernelPath(join(globalPluginRoot, "lib", "entrypoint.mjs"), { rootDir: REPO_ROOT, livePluginRoot: globalPluginRoot }),
    true,
    "must be caught via the livePluginRoot anchor once entrypoint.mjs is a kernel path",
  );
  assert.equal(
    isNeverLiftableKernelPath(join(globalPluginRoot, "lib", "critic-skip-decision.mjs"), { rootDir: REPO_ROOT, livePluginRoot: globalPluginRoot }),
    true,
    "the dispatch-record Critic disposition dependency must also be protected in an installed plugin root",
  );
});

// A backtick-quoted path token in the threat-model prose. The directory part admits zero or more
// nested segments (`lib/guard/verdict.mjs`, S2-70); a segment is a plain name, so `..`/`.` never match.
const DOC_PATH_TOKEN_RE = /`((?:plugins\/pipeline-core\/)?(?:lib|scripts|hooks|schemas|config)\/(?:[A-Za-z0-9_\-]+\/)*[A-Za-z0-9_.\-]+\.(?:mjs|js|json)|\.\/schemas\/[A-Za-z0-9_.\-]+\.json|harness\/(?:scripts|config)\/[A-Za-z0-9_.\-]+\.(?:mjs|json)|project\/critical-human-proof\.json)`/g;

check("GMWKC03 docs/guard-maintenance-window-threat-model.md's Protected-assets prose lists every NEVER_LIFTABLE_KERNEL_PATHS entry", () => {
  const docPath = join(REPO_ROOT, "docs", "guard-maintenance-window-threat-model.md");
  const doc = readFileSync(docPath, "utf8");
  const sectionStart = doc.indexOf("## Protected assets");
  const sectionEnd = doc.indexOf("## Threats and controls");
  if (sectionStart === -1 || sectionEnd === -1 || sectionEnd <= sectionStart) {
    throw new Error(`Could not locate the "## Protected assets" ... "## Threats and controls" span in ${docPath}.`);
  }
  const section = doc.slice(sectionStart, sectionEnd);
  DOC_PATH_TOKEN_RE.lastIndex = 0;
  const docPaths = new Set();
  let match;
  while ((match = DOC_PATH_TOKEN_RE.exec(section)) !== null) {
    const token = match[1];
    docPaths.add(token.startsWith("./schemas/") ? token.slice(2) : token.startsWith("plugins/pipeline-core/") || token.startsWith("project/") || token.startsWith("harness/") ? token : `plugins/pipeline-core/${token}`);
  }
  const missing = NEVER_LIFTABLE_KERNEL_PATHS.filter((p) => !docPaths.has(p));
  assert.equal(
    missing.length,
    0,
    `${missing.length} NEVER_LIFTABLE_KERNEL_PATHS entr${missing.length === 1 ? "y is" : "ies are"} not mentioned in ` +
    `docs/guard-maintenance-window-threat-model.md's "Protected assets" section:\n${missing.join("\n")}`,
  );
});

check("GMWKC03a DOC_PATH_TOKEN_RE matches nested kernel paths and stays strict otherwise", () => {
  const tokens = (text) => [...text.matchAll(DOC_PATH_TOKEN_RE)].map((m) => m[1]);
  // Positive: a nested lane path, with and without the plugin prefix, plus a flat path as before.
  assert.deepEqual(tokens("`lib/guard/verdict.mjs`"), ["lib/guard/verdict.mjs"]);
  assert.deepEqual(tokens("`plugins/pipeline-core/lib/guard/verdict.mjs`"), ["plugins/pipeline-core/lib/guard/verdict.mjs"]);
  assert.deepEqual(tokens("`lib/entrypoint.mjs`"), ["lib/entrypoint.mjs"]);
  // A config/ data file (the interruption registry) is recognized too.
  assert.deepEqual(tokens("`config/interruption-registry.v1.json`"), ["config/interruption-registry.v1.json"]);
  // Negative: an unlisted top directory, a traversal segment, a wrong extension, and a token
  // without its backticks never count as a protected-asset mention.
  assert.deepEqual(tokens("`docs/guard/verdict.mjs`"), []);
  assert.deepEqual(tokens("`lib/../guard/verdict.mjs`"), []);
  assert.deepEqual(tokens("`lib/guard/verdict.ts`"), []);
  assert.deepEqual(tokens("lib/guard/verdict.mjs"), []);
});

check("GMWKC04 relativeImportSpecifiers still fails closed on a genuine unclassifiable dynamic import() in real code (positive control for GMWKC05's comment fix)", () => {
  const dir = mkdtempSync(join(tmpdir(), "gmwkc-dynimport-real-"));
  const fixturePath = join(dir, "fixture.mjs");
  writeFileSync(
    fixturePath,
    [
      "// a genuinely runtime-computed dynamic import -- real code, not a comment, no",
      "// DYNAMIC_IMPORT_EDGES entry declared for it below",
      "const moduleName = computeModuleName();",
      "export async function load() {",
      "  return import(moduleName);",
      "}",
    ].join("\n"),
  );
  assert.throws(
    () => relativeImportSpecifiers(fixturePath, "plugins/pipeline-core/lib/__gmwkc-fixture-not-a-real-kernel-path.mjs"),
    /contains a dynamic import\(\) the static scanner cannot classify/,
    "a real, undeclared dynamic import() must still throw -- this scanner guards which paths " +
    "are never liftable by a maintenance window, so silently passing it would be a blind spot, " +
    "not a fix",
  );
});

check("GMWKC06 generated consumer adapter's declared edge names its actual plugin dispatcher", () => {
  const generator = "plugins/pipeline-core/lib/consumer-verify.mjs";
  const declared = DYNAMIC_IMPORT_EDGES[generator];
  assert.equal(countDynamicImports(CONSUMER_VERIFY_ADAPTER), 1);
  assert.deepEqual(declared, ["../scripts/consumer-verify-check.mjs"]);
  assert.equal(resolveRepoRelative(generator, declared[0]),
    normalize(fileURLToPath(CONSUMER_VERIFY_DISPATCHER)).slice(normalize(REPO_ROOT).length + 1).split(sep).join("/"));
  assert.ok(relativeImportSpecifiers(join(REPO_ROOT, generator), generator).includes(declared[0]));
  for (const path of [generator, resolveRepoRelative(generator, declared[0])]) {
    assert.ok(NEVER_LIFTABLE_KERNEL_PATHS.includes(path), path);
    assert.equal(isNeverLiftableKernelPath(join(REPO_ROOT, path), { rootDir: REPO_ROOT }), true);
  }
});

check("GMWKC05 stripCodeComments blanks // and /* */ prose without ever corrupting or being corrupted by string contents", () => {
  const dir = mkdtempSync(join(tmpdir(), "gmwkc-stripcomments-"));
  const fixturePath = join(dir, "fixture.mjs");
  writeFileSync(
    fixturePath,
    [
      "// prose mentioning \"await import(...)\" and a lone ' apostrophe -- must not be read as code",
      "/**",
      " * a block comment containing a real-looking specifier: import { x } from \"./nonexistent.mjs\";",
      " * and the exact phrase that broke this scanner once: `await import(...)` below -- a",
      " * backtick-quoted phrase inside a block comment must not desynchronize string tracking.",
      " */",
      "import { firstReal } from \"./first-real-target.mjs\"; // trailing comment must not hide this import",
      "const s = \"a string containing /* not a real comment */ and // not a real comment either\";",
      "import { secondReal } from \"./second-real-target.mjs\";",
    ].join("\n"),
  );
  const specs = relativeImportSpecifiers(fixturePath, "plugins/pipeline-core/lib/__gmwkc-fixture-not-a-real-kernel-path.mjs");
  assert.deepEqual(
    specs,
    ["./first-real-target.mjs", "./second-real-target.mjs"],
    "both real imports survive: comment prose contributes nothing, and the string literal's " +
    "fake comment markers between them must not have desynchronized the scan of the second " +
    "real import that follows it",
  );
});

check("GMWKC07 supplementary completion policy and consumer are never liftable project kernel roots", () => {
  for (const path of [
    "harness/scripts/verify-case-completion-augmentation.mjs",
    "harness/scripts/verify-case-completion-augmentation.test.mjs",
    "harness/config/verify-case-completion-augmentations.v1.json",
  ]) {
    assert.ok(NEVER_LIFTABLE_KERNEL_PATHS.includes(path), path);
    assert.equal(isNeverLiftableKernelPath(join(REPO_ROOT, path), { rootDir: REPO_ROOT }), true);
  }
});

check("GMWKC10 every FIXTURE_STRING_IMPORTS exemption names a target that does NOT exist on disk", () => {
  assert.ok(FIXTURE_STRING_IMPORTS.length > 0);
  for (const { from, specifier } of FIXTURE_STRING_IMPORTS) {
    const target = resolveRepoRelative(from, specifier);
    assert.equal(existsSync(join(REPO_ROOT, target)), false, `${target} exists, so ${from} -> ${specifier} is a real import, not a fixture string`);
    assert.ok(readFileSync(join(REPO_ROOT, from), "utf8").includes(specifier), `${from} still embeds ${specifier}; drop the stale exemption`);
  }
});

export { kernelClosureViolations, assertKernelClosed, DYNAMIC_IMPORT_EDGES };

if (IS_MAIN) {
  console.log(`\nguard-maintenance-window-kernel-closure: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}
