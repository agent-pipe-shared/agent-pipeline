// C69-R3B check (AC-175 binding): the held patch exists, touches only the named ADR files,
// and adds the dated addendum heading to each of them. The patch is a delta on top of the
// c69b held patch, so it is NOT applied to the repository here (see the notes for the order).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c69-r3b-adr-amendments-0046-0082.patch");

const ALLOWED = [
  "docs/adr/0050-candidate-bound-verify-run-journal.md",
  "docs/adr/0051-dual-runner-tri-platform-development-contract.md",
  "docs/adr/0056-push-approval-mode.md",
  "docs/adr/0057-runner-platform-support-is-an-implementation-obligation.md",
  "docs/adr/0061-uniform-human-approval-ceremony.md",
  "docs/adr/0063-repository-directory-contract.md",
  "docs/adr/0064-release-preflight-consent-reuses-the-uniform-approval-ceremony.md",
  "docs/adr/0065-a-voided-gate-is-re-earned-from-declared-inputs.md",
  "docs/adr/0066-handover-rotation-extraction-archive-hard-size-gate.md",
  "docs/adr/0067-tri-runner-antigravity-integration.md",
  "docs/adr/0072-fork-disposition-approval-proof.md",
  "docs/adr/0073-handover-rotation-extraction-archive-hard-size-gate.md",
  "docs/adr/0074-port-authorize-critical-ceremony.md",
  "docs/adr/0077-push-approvals-per-destination.md",
  "docs/adr/0078-distribution-channels-on-main.md",
  "docs/adr/0079-hook-bypass-is-never-agent-overridable.md",
  "docs/adr/0081-boundary-aware-impacted-verify.md",
];
// Rows with verdict amend or superseded that must carry the addendum.
const MUST_AMEND = [
  "0050", "0051", "0056", "0061", "0063", "0064", "0065", "0066", "0067", "0072", "0073", "0074", "0077", "0078", "0079",
];

function patchText() {
  assert.ok(existsSync(patchPath), "the held patch exists");
  assert.ok(statSync(patchPath).size > 0, "the held patch is non-empty");
  return readFileSync(patchPath, "utf8");
}

function perFile(text) {
  const parts = text.split(/^diff --git /m).slice(1);
  const out = new Map();
  for (const part of parts) {
    const m = /^a\/(\S+) b\/(\S+)/.exec(part);
    assert.ok(m, "diff header parses");
    out.set(m[2], part);
  }
  return out;
}

test("the patch exists and is non-empty", () => {
  patchText();
});

test("the patch touches only the named ADR files", () => {
  const files = [...perFile(patchText()).keys()];
  assert.ok(files.length > 0);
  for (const f of files) assert.ok(ALLOWED.includes(f), `unexpected file in patch: ${f}`);
});

test("every amend/superseded ADR gets the dated addendum heading, added only", () => {
  const files = perFile(patchText());
  for (const num of MUST_AMEND) {
    const name = ALLOWED.find((f) => f.startsWith(`docs/adr/${num}-`));
    const part = files.get(name);
    assert.ok(part, `${name} is in the patch`);
    assert.match(part, /^\+## Addendum 2026-11-28 \(0\.7\.0 reconciliation\)$/m, `${name} has the addendum heading`);
  }
});

test("original text is never deleted or rewritten: the patch only adds lines", () => {
  const files = perFile(patchText());
  for (const [name, part] of files) {
    const removed = part.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---"));
    assert.deepEqual(removed, [], `${name}: the patch removes lines`);
  }
});

test("no German reference part is touched and no absolute host path is added", () => {
  const text = patchText();
  assert.doesNotMatch(text, /^\+.*DE-REFERENCE-BELOW/m);
  assert.doesNotMatch(text, /^\+.*(\/home\/|\/Users\/|[A-Z]:\\Users)/m);
});
