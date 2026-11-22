// SPDX-License-Identifier: SUL-1.0
// Guard module "backlog-state-support-1" (layer 0), split out of backlog-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";

export const ITEM_SCHEMA = "pipeline.backlog-item.v1";

export const TRANSITION_SCHEMA = "pipeline.backlog-transition.v1";

export const TRANSITION_V2_SCHEMA = "pipeline.backlog-transition.v2";

export const EVIDENCE_AMENDMENT_SCHEMA = "pipeline.backlog-evidence-amendment.v1";

export const ITEM_HASH_RESCOPE_AMENDMENT_SCHEMA = "pipeline.backlog-item-hash-rescope-amendment.v1";

export const INDEX_SCHEMA = "pipeline.backlog-index.v1";

export const SENTINEL_RECOVERY_CATALOG_SCHEMA = "pipeline.sentinel-backlog-recovery.v1";

export const PROJECT_CLOSURE_READBACK_SCHEMA = "pipeline.project-closure-readback.v1";

export const BACKLOG_STATUSES = Object.freeze(["open", "in_progress", "closed", "rejected", "deferred"]);

export const BACKLOG_TYPES = Object.freeze(["workflow-improvement", "tooling-radar", "defect", "idea", "requirement"]);

// The closed set of planning-window slugs formally reserved by
// docs/adr/0043-post-go-live-sprint-model.md, read as data: `nightwing`,
// `phoenix`, `nova` (Decision, lines 23-26) plus `alfred`, `nightwing`
// (confirmed, not new), `batman` (Amendment 2026-08-17, lines 89-91). "Cyborg"
// appears once in that ADR's Amendment status prose ("Cyborg is complete",
// line 109) but is never given a parenthetical slug/label pair there the way
// every other window is -- it is a pre-ADR-0043 Sprint mentioned in passing,
// not one this ADR reserves a machine value for, so it is deliberately absent
// here.
export const BACKLOG_SPRINTS = Object.freeze(["alfred", "batman", "nightwing", "nova-a", "nova-b", "nova", "phoenix"]);

// `none` is an admissible `sprint` DECLARATION, deliberately NOT a sixth entry
// in BACKLOG_SPRINTS above: that constant is the closed slug set ADR-0043
// reserves, and the absence of a planning window is not one of the windows it
// reserves. An item carrying `none` states, explicitly, that it belongs to no
// sprint (PO decision, 2026-08-27).
//
// Why the two must stay apart rather than merge into one six-value set: if
// `none` and a MISSING field meant the same thing, the mandatory-declaration
// rule for `open` items (NVA-SPRINTGATE-1) would have nothing left to enforce —
// it could no longer tell a deliberate "no window" from a forgotten field, and
// that distinction is its only purpose. Consumers that mean "which planning
// window" read BACKLOG_SPRINTS; consumers that mean "is this field's value
// admissible" read BACKLOG_SPRINT_DECLARATIONS.
export const BACKLOG_SPRINT_NONE = "none";

export const BACKLOG_SPRINT_DECLARATIONS = Object.freeze([...BACKLOG_SPRINTS, BACKLOG_SPRINT_NONE]);

// `open` branches three ways (backlog/README.md Triage rules: accept moves work
// into `in_progress`; reject/defer are the two other triage outcomes, applied
// only to `open` items "at a natural session/phase boundary, not mid-execution" —
// never to an item already `in_progress`). `in_progress`, `closed`, `rejected`,
// and `deferred` are otherwise terminal: this module records no path back out
// of a triage disposition, matching what backlog/README.md documents today.
export const FORWARD_TRANSITIONS = Object.freeze({
  open: Object.freeze(["in_progress", "rejected", "deferred"]),
  in_progress: Object.freeze(["closed"]),
});

const STATUS_ENUM_TEXT = `${BACKLOG_STATUSES.slice(0, -1).join(", ")}, or ${BACKLOG_STATUSES.at(-1)}`;

const ITEM_REQUIRED = Object.freeze(["schema", "id", "type", "owner", "status", "created", "source"]);

// `done_when` (NVA-DONEWHEN-2), like `sprint`, is a declaration checked against
// something OUTSIDE the item's own bytes -- a predicate evaluated against the
// working tree -- so deliberately has no inline value check here. Its grammar
// is owned solely by check-backlog-done-predicate.mjs, which reports
// MALFORMED itself; `sprint` is the precedent for this split (see
// check-backlog-sprint-assignment.mjs).
// `priority` (P0..P3) and `release` (a version number) are the sprint planning pair every sprint item has carried since
// 2026-10-25; they are checked for shape here and are not projected into the index.
const ITEM_OPTIONAL = Object.freeze(["tracking", "due", "expires", "sprint", "priority", "release", "done_when", "closed_at", "closure_repository", "closure_commit", "closure_evidence", "closure_readback"]);

const ITEM_KEYS = new Set([...ITEM_REQUIRED, ...ITEM_OPTIONAL]);

export const ITEM_ID = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/u;

const OWNER = /^(?:pipeline|project:[a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/u;

const PROJECT_REPOSITORY = /^project:[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;

const DATE = /^\d{4}-\d{2}-\d{2}$/u;

export const OID = /^[a-f0-9]{40}$/u;

export const SAFE_REPOSITORY_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/u;

const CANONICAL_REPOSITORY_FILE_PATH = /^(?!\/)(?!.*\\)(?!.*\/\/)(?!.*\/$)(?!\.{1,2}$)(?!\.{1,2}\/)(?!.*\/\.{1,2}(?:\/|$))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;

export const HASH = /^[a-f0-9]{64}$/u;

export const EVIDENCE_AMENDMENT_KEYS = new Set(["kind", "commit", "reference", "previousClosureCommit", "resultSha256", "privateLicenseGateSha256", "neutralPublicLicenseGateSha256"]);

export const REACHABILITY_AMENDMENT_KEYS = new Set(["kind", "commit", "reference", "supersedesSequence", "supersedesEntryHash", "referenceBlobOid", "referenceSha256"]);

export const ITEM_HASH_AMENDMENT_KEYS = new Set(["kind", "commit", "reference", "supersedesSequence", "supersedesEntryHash", "itemSha256"]);

const V2_EVIDENCE_AMENDMENT_KEYS = new Set(["schema", "kind", "targetSequence", "targetEntryHash", "targetCommit", "replacementCommit", "reference", "dispositionSha256", "idempotencyKey"]);

const V2_ORDINARY_EVIDENCE_KEYS = new Set(["kind", "commit", "reference", "legacyStatus"]);

export const AFK_REPAIR_ID = "pipeline.elephant-direct-implementation-under-afk-authorization";

export const MANAGED_ONBOARDING_REPAIR_ID = "pipeline.managed-onboarding-success-contract";

// ADR-0068 D6: amendsEntryHash is additive alongside amendsSequence -- optional
// so a legacy event recorded before this field existed (the shape every event
// in the live ledger has today) still validates via the amendsSequence-only
// fallback in validateTransitionLedger.
export const ITEM_HASH_RESCOPE_AMENDMENT_KEYS = new Set(["kind", "amendsSequence", "amendsEntryHash", "itemId", "scope", "itemSha256", "rationale"]);

export const ITEM_HASH_RESCOPE_SCOPES = Object.freeze(["pre-triage"]);

export const REACHABILITY_REPAIR_ACTOR = "hotfix-047-reachability-repair";

export const REACHABILITY_REPAIR_TARGETS = Object.freeze({
  "pipeline.elephant-direct-implementation-under-afk-authorization": Object.freeze({
    sequence: 39,
    entryHash: "84d2128467224ca61aa980c088e92473b9dda27959ecd29600cf8d4a72b83d3b",
    status: "open",
  }),
  "pipeline.source-available-commercial-licensing": Object.freeze({
    sequence: 40,
    entryHash: "2849de19fb7f0d0f34d6f2cbe6ed6d5171445abb09fa02132bc9a1d0d707e2b1",
    status: "closed",
  }),
});

// Sibling to REACHABILITY_REPAIR_TARGETS/REACHABILITY_REPAIR_ACTOR above; it
// never touches them. It repairs a separate, later-discovered episode: the 38
// pre-public-core-foundation ledger events (sequences 1..38) whose
// evidence.commit no longer exists after the 2026-07-20 anonymized history
// re-anchor (e32f34c). Keyed by physical sequence, not id, because several
// ids (e.g. the licensing item) have more than one affected historical event.
export const PRE_PUBLIC_CORE_REACHABILITY_ACTOR = "hotfix-phx-ledger-reach-repair";

export const PRE_PUBLIC_CORE_REACHABILITY_KIND = "pre-public-core-reachability-amendment";

// Sibling to the two reachability registries above; a distinct amendment
// kind for a distinct problem. Reachability amendments prove a historical
// evidence.commit is still reachable without changing what it asserts. An
// item-hash amendment instead supersedes a genesis event's own stale
// itemSha256 binding after a LATER, legitimate content edit changed the
// item's real bytes -- the genesis event's bytes and the hash chain are
// never touched; only a new, appended event carries the corrected binding.
// Frozen and keyed by physical sequence, exactly like
// PRE_PUBLIC_CORE_REACHABILITY_TARGETS, so no caller-supplied sequence
// outside this registry can ever be repaired (PHX-WP-LEDGER-AMENDMENT-KIND).
export const ITEM_HASH_AMENDMENT_ACTOR = "hotfix-phx-ledger-itemsha256-repair";

export const ITEM_HASH_AMENDMENT_KIND = "item-hash-amendment";

export const ITEM_HASH_AMENDMENT_TARGETS = Object.freeze({
  41: Object.freeze({
    id: MANAGED_ONBOARDING_REPAIR_ID,
    entryHash: "48d371f383d42919d565cdb3caab6e4f51ba9803d1fbbfd29c0e44339fe32a5e",
    reference: "backlog/items/2026-07-25-managed-onboarding-success-contract.md",
  }),
});

export const PRE_PUBLIC_CORE_REACHABILITY_TARGETS = Object.freeze({
  1: Object.freeze({ id: "pipeline.closed-input-channel-review-economics", entryHash: "b1ccddfe9258d12d225776a6a19ce74439c46bfd996c64e3d4d3fe652d3017f6", status: "in_progress" }),
  2: Object.freeze({ id: "pipeline.critic-context-isolation", entryHash: "bef951e5f3ce086c33f9a52750e2fc454eb37563ae754cdfe1cf04a5a5915beb", status: "in_progress" }),
  3: Object.freeze({ id: "pipeline.cross-repository-override-ledger-binding", entryHash: "c4167bd937cee10623476bdfd56cc4f648b8290b677d46d7052bd0366b490cae", status: "in_progress" }),
  4: Object.freeze({ id: "pipeline.dispatch-provenance", entryHash: "0dc1a797814efdfaf2392420da9d5cdd7a457a49dbb37a98e6e92b10b2a30ed3", status: "in_progress" }),
  5: Object.freeze({ id: "pipeline.evidence-bound-review-retry-economics", entryHash: "0891c5c1fdc76b42a888fdbd9b64aab4487794d455ace8c0413497154f07d99d", status: "in_progress" }),
  6: Object.freeze({ id: "pipeline.multi-cli-efficiency-pilots", entryHash: "d653a625f1575ebfe3494d4ce432aa04c31f9ce094ef74b0a701872a097f28b0", status: "in_progress" }),
  7: Object.freeze({ id: "pipeline.observation-intake-document-governance", entryHash: "5ac04be464bb4d56228e282ad631266538ff687147c7808f143bbbf1f62e523b", status: "closed" }),
  8: Object.freeze({ id: "pipeline.private-overlay-activation-bridge", entryHash: "5d235238033fabdc78c4959f3c2e1338001d498c65f6030768832db8ed954913", status: "closed" }),
  9: Object.freeze({ id: "pipeline.project-scoped-github-issue-operations", entryHash: "7aeb8bc8bf785f55807058d67bffeeb278460441b1d5d5dcbae6db5bf20bb935", status: "in_progress" }),
  10: Object.freeze({ id: "pipeline.recovery-preview-callback-attestation", entryHash: "e40efe6c7aa975e3fd09767fe486e0ddea9fd110708b406ad78c934370a36da1", status: "in_progress" }),
  11: Object.freeze({ id: "pipeline.sentinel-go-live-completion", entryHash: "db3857dba599c743c5ccbd7e93e1db251c0288de90930ded5e7b0d00a8065358", status: "closed" }),
  12: Object.freeze({ id: "pipeline.spec-retention-on-close", entryHash: "6e9075a5b7f188a54ffdcd5de2ae897f664a01e32c6da64b16d6cf8336b64f18", status: "open" }),
  13: Object.freeze({ id: "pipeline.source-available-commercial-licensing", entryHash: "72021f06d96cda06fa5a6027a78c217c193ef781d03d181ba8768bd74e8c9f83", status: "closed" }),
  14: Object.freeze({ id: "pipeline.source-available-commercial-licensing", entryHash: "212d7f444e8de3ddad65c965a74922205b594360df7d3116befbaf248fcd15de", status: "closed" }),
  15: Object.freeze({ id: "pipeline.source-available-commercial-licensing", entryHash: "48cf4e306cfb8192c1af05b85dce70d42bb844f61f4494e83bd522af6a0614b3", status: "closed" }),
  16: Object.freeze({ id: "pipeline.close-spec-retention-and-consent", entryHash: "08624bcb18ed9e82f730df0db456578cabfd17984fe8793bca85a3eb0f91b91c", status: "closed" }),
  17: Object.freeze({ id: "pipeline.afk-assumption-mode", entryHash: "34fe465e1a76823f63e68e455570493b28aef87fdcfbb71a770dca21baacd553", status: "in_progress" }),
  18: Object.freeze({ id: "pipeline.canonical-worktree-lifecycle", entryHash: "23623c98bd6b6cad2edd4e041449ed4b6f5ec95e5f85d0709edd8f83f3330f1b", status: "in_progress" }),
  19: Object.freeze({ id: "pipeline.codex-plugin-validator-host-parity", entryHash: "2f549f7cb00a47d32340af073ce55cfb8312aec57e3101ec4690180af20d55f5", status: "in_progress" }),
  20: Object.freeze({ id: "pipeline.codex-sandbox-critic-longterm", entryHash: "90cc402b1f58bb374f42a274d2db0ca7d69cfad3747f4ca3d2d8496f7ce8a5b3", status: "in_progress" }),
  21: Object.freeze({ id: "pipeline.documentation-information-architecture", entryHash: "eefd7cfc5e8d24589773aae1196799307aee7b944edb312a7503fe113edb4f20", status: "open" }),
  22: Object.freeze({ id: "pipeline.dual-channel-publication", entryHash: "cc519e50a3f4766c3c0b22f9ac65478d7da565ca3b6812c89351785326e86ce7", status: "open" }),
  23: Object.freeze({ id: "pipeline.execution-model-switchback", entryHash: "08c21e340f40c7d40ddcc26534d4ce4ab3f2ef62f2a99e328224bb30a343ecb8", status: "in_progress" }),
  24: Object.freeze({ id: "pipeline.nonblocking-interaction-continuity", entryHash: "a788d00547ff7bbe7faa4eb69f6738c1b86c57e4310e2626e7b2e0441de6cdab", status: "in_progress" }),
  25: Object.freeze({ id: "pipeline.po-gate-worktree-authority", entryHash: "0fe732acb7f1fdd5d33f1cdbf5baa80ba767e71d84467893cd38166f6d6d53a2", status: "in_progress" }),
  26: Object.freeze({ id: "pipeline.push-guard-worktree-target", entryHash: "19605ae7f9e6b8b71f0266ddfdd9cadcbd4a10daee6d3d2a5028496a05e1f66d", status: "closed" }),
  27: Object.freeze({ id: "pipeline.regulated-document-hooks", entryHash: "759539b128da1aea504af343f37e1ba040f37641be5217d08b145ee164f87242", status: "open" }),
  28: Object.freeze({ id: "pipeline.session-keep-awake", entryHash: "c2cf01813dad769c5653a73608ddfc96f5d2b4f7e8501fde770a52a5e60e66b5", status: "in_progress" }),
  29: Object.freeze({ id: "pipeline.stateful-design-contract-template", entryHash: "90a587c8cc0164e9588ab25f1b7acc949751e5a1177e3d8332e886f8aa38558e", status: "open" }),
  30: Object.freeze({ id: "pipeline.t1-governance-path-preflight", entryHash: "65da0a566b43cc9c812231ae074388540a1e2ddc84684079bd4514f3ddb67c3d", status: "in_progress" }),
  31: Object.freeze({ id: "pipeline.verify-gate-scoped-registration", entryHash: "fdb7baa3832fc84300e8da293070b30469ba7186dd3814cf6954c01391624f64", status: "in_progress" }),
  32: Object.freeze({ id: "pipeline.windows-runtime-baseline-containment", entryHash: "c5328053a8255b54a6dfb4c7d9b3b9f0a4e596108eabd3475529dc96397d9b28", status: "closed" }),
  33: Object.freeze({ id: "pipeline.windows-directory-durability", entryHash: "2935227a1e98815f533c48f22b933a2f4ea0d3357397ad5abe308c0b51e5c16e", status: "closed" }),
  34: Object.freeze({ id: "pipeline.windows-private-state-assurance", entryHash: "f8cd66a35974a109d63ebdbc2baeac213adb3473e81ac7b42953a90d479ca88f", status: "closed" }),
  35: Object.freeze({ id: "pipeline.windows-verify-reproducibility", entryHash: "7a8b10d66080d3dccc08f71949ebe7ab114e712bc6ea6aa31b805858e9303e6e", status: "closed" }),
  36: Object.freeze({ id: "pipeline.windows-trusted-tool-resolution", entryHash: "c3e371eb7e48afa1bc790f8d547a76d95361ee93094df8ffa0de4a44b98fbc67", status: "closed" }),
  37: Object.freeze({ id: "pipeline.windows-runtime-baseline-containment", entryHash: "f5483d02c1f24f00b9bb108b0a31c69172bc6c437a793d96ee519488bdfb2021", status: "closed" }),
  38: Object.freeze({ id: "pipeline.windows-runtime-baseline-containment", entryHash: "92e42ed2e83f2820f6aac609bb96996f5e9fdd6e12a2878d9340ebc359c9002f", status: "closed" }),
});

export const AFK_REPAIR_EVIDENCE_KEYS = new Set(["kind", "commit", "reference", "sourceSha256"]);

export const AFK_REPAIR_DATE = "2026-07-23";

export const AFK_REPAIR_ACTOR = "sentinel-recovery";

export const AFK_REPAIR_REASON = "Repair the single missing initial ledger event for the existing open AFK-authorization process item; no status change or completion is claimed.";

const PROJECT_CLOSURE_READBACK_KEYS = new Set(["schema", "repository", "commit", "readbackCommit"]);

const SENTINEL_RECOVERY_CATALOG_KEYS = new Set(["schema", "source", "recoveredAt", "items"]);

const SENTINEL_RECOVERY_ITEM_KEYS = new Set(["id", "status", "type"]);

const SENTINEL_RECOVERY_IDS = Object.freeze([
  "pipeline.afk-assumption-mode",
  "pipeline.canonical-worktree-lifecycle",
  "pipeline.codex-plugin-validator-host-parity",
  "pipeline.codex-sandbox-critic-longterm",
  "pipeline.documentation-information-architecture",
  "pipeline.dual-channel-publication",
  "pipeline.execution-model-switchback",
  "pipeline.nonblocking-interaction-continuity",
  "pipeline.po-gate-worktree-authority",
  "pipeline.push-guard-worktree-target",
  "pipeline.regulated-document-hooks",
  "pipeline.session-keep-awake",
  "pipeline.stateful-design-contract-template",
  "pipeline.t1-governance-path-preflight",
  "pipeline.verify-gate-scoped-registration",
]);

export function own(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function asString(value) {
  return typeof value === "string" ? value : "";
}

export function v2Finding(domain, message) {
  return `${domain}: ${message}`;
}

export function typedAuthority(result) {
  return isPlainObject(result)
    && Object.keys(result).length === 2
    && result.ok === true
    && result.code === "AUTHORITY:VALID";
}

export function validDate(value) {
  if (!DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseScalar(raw) {
  const value = raw.trim();
  if (value.length === 0) return { ok: false, error: "frontmatter values must not be empty" };
  if (value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      return typeof parsed === "string"
        ? { ok: true, value: parsed }
        : { ok: false, error: "quoted frontmatter value must be a JSON string" };
    } catch {
      return { ok: false, error: "quoted frontmatter value is not a valid JSON string" };
    }
  }
  if (/['\[\]{},]/u.test(value)) return { ok: false, error: "frontmatter values must be plain text or JSON strings" };
  return { ok: true, value };
}

/** Parse the intentionally small, one-level YAML frontmatter dialect. */
export function parseBacklogItem(text, { path = "item" } = {}) {
  const errors = [];
  if (typeof text !== "string" || !text.startsWith("---\n")) {
    return { ok: false, errors: [`${path}: item must begin with YAML frontmatter`], item: null };
  }
  const end = text.indexOf("\n---\n", 4);
  if (end === -1) return { ok: false, errors: [`${path}: frontmatter closing delimiter is missing`], item: null };
  const metadata = {};
  for (const [index, line] of text.slice(4, end).split("\n").entries()) {
    if (line.length === 0) continue;
    const match = line.match(/^([a-z_]+):\s*(.*?)\s*$/u);
    if (!match) {
      errors.push(`${path}: frontmatter line ${index + 1} is not a scalar key/value`);
      continue;
    }
    const [, key, raw] = match;
    if (own(metadata, key)) {
      errors.push(`${path}: frontmatter key ${key} is duplicated`);
      continue;
    }
    const scalar = parseScalar(raw);
    if (!scalar.ok) {
      errors.push(`${path}: ${key} ${scalar.error}`);
      continue;
    }
    metadata[key] = scalar.value;
  }
  const item = { path, metadata, body: text.slice(end + 5) };
  errors.push(...validateBacklogItem(item));
  return { ok: errors.length === 0, errors, item };
}

/** Render canonical frontmatter while preserving the supplied Markdown body exactly. */
export function renderBacklogItem({ metadata, body }) {
  const ordered = [...ITEM_REQUIRED, ...ITEM_OPTIONAL].filter((key) => own(metadata, key));
  const frontmatter = ordered.map((key) => `${key}: ${JSON.stringify(metadata[key])}`).join("\n");
  return `---\n${frontmatter}\n---\n${body.startsWith("\n") ? "" : "\n"}${body}`;
}

/** Validate only data, never the filesystem or Git object store. */
export function validateBacklogItem(item) {
  const errors = [];
  const { path = "item", metadata } = item ?? {};
  if (!isPlainObject(metadata)) return [`${path}: metadata must be an object`];
  for (const key of ITEM_REQUIRED) {
    if (!own(metadata, key)) errors.push(`${path}: missing required field ${key}`);
  }
  for (const key of Object.keys(metadata)) {
    if (!ITEM_KEYS.has(key)) errors.push(`${path}: unsupported field ${key}`);
    else if (typeof metadata[key] !== "string") errors.push(`${path}: ${key} must be a string`);
  }
  if (metadata.schema !== ITEM_SCHEMA) errors.push(`${path}: schema must equal ${ITEM_SCHEMA}`);
  if (!ITEM_ID.test(asString(metadata.id))) errors.push(`${path}: id must be a lowercase stable identifier`);
  if (!BACKLOG_TYPES.includes(metadata.type)) errors.push(`${path}: type is not in the canonical item taxonomy`);
  if (!OWNER.test(asString(metadata.owner))) errors.push(`${path}: owner must be pipeline or project:<slug>`);
  if (!BACKLOG_STATUSES.includes(metadata.status)) errors.push(`${path}: status must be ${STATUS_ENUM_TEXT}`);
  if (!validDate(asString(metadata.created))) errors.push(`${path}: created must be an ISO calendar date`);
  if (asString(metadata.source).trim().length === 0) errors.push(`${path}: source must be non-empty`);
  if (own(metadata, "tracking") && asString(metadata.tracking).trim().length === 0) errors.push(`${path}: tracking must be non-empty when present`);
  for (const key of ["due", "expires"]) if (own(metadata, key) && !validDate(asString(metadata[key]))) errors.push(`${path}: ${key} must be an ISO calendar date`);
  if (own(metadata, "priority") && !/^P[0-3]$/u.test(asString(metadata.priority))) errors.push(`${path}: priority must be P0, P1, P2 or P3`);
  if (own(metadata, "release") && !/^\d+\.\d+\.\d+$/u.test(asString(metadata.release))) errors.push(`${path}: release must be a version number`);

  const closureKeys = ["closed_at", "closure_repository", "closure_commit", "closure_evidence", "closure_readback"];
  if (metadata.status === "closed") {
    for (const key of ["closed_at", "closure_repository", "closure_commit", "closure_evidence"]) if (!own(metadata, key)) errors.push(`${path}: closed item requires ${key}`);
    if (own(metadata, "closed_at") && !validDate(asString(metadata.closed_at))) errors.push(`${path}: closed_at must be an ISO calendar date`);
    if (own(metadata, "closure_repository") && !(metadata.closure_repository === "self" || PROJECT_REPOSITORY.test(asString(metadata.closure_repository)))) errors.push(`${path}: closure_repository must be self or project:<slug>`);
    if (own(metadata, "closure_commit") && !OID.test(asString(metadata.closure_commit))) errors.push(`${path}: closure_commit must be a full lowercase Git commit OID`);
    if (own(metadata, "closure_evidence") && !SAFE_REPOSITORY_PATH.test(asString(metadata.closure_evidence))) errors.push(`${path}: closure_evidence must be a safe repository-relative path`);
    if (PROJECT_REPOSITORY.test(asString(metadata.owner))) {
      if (metadata.owner !== metadata.closure_repository) errors.push(`${path}: project closure_repository must match the configured item project binding`);
      if (!own(metadata, "closure_readback")) errors.push(`${path}: project closure requires closure_readback`);
    } else if (metadata.closure_repository?.startsWith("project:")) {
      if (!own(metadata, "closure_readback")) errors.push(`${path}: project closure requires closure_readback`);
      errors.push(`${path}: project closure_repository must match the configured item project binding`);
    }
    if (metadata.closure_repository === "self" && own(metadata, "closure_readback")) errors.push(`${path}: self closure must not carry a project read-back receipt`);
    if (own(metadata, "closure_readback") && !SAFE_REPOSITORY_PATH.test(asString(metadata.closure_readback))) errors.push(`${path}: closure_readback must be a safe repository-relative path`);
  } else if (closureKeys.some((key) => own(metadata, key))) {
    errors.push(`${path}: only closed items may carry closure evidence`);
  }
  return errors;
}

/**
 * Validate the small, self-describing receipt required to close a shared
 * project item from this control repository. It records both the commit the
 * project reports closed and the commit observed by the independent read-back;
 * the two must agree and bind the item's project repository and closure commit.
 */
export function validateProjectClosureReadback(receipt, { repository, configuredRepository, commit } = {}) {
  const errors = [];
  if (!isPlainObject(receipt)) return ["must be a JSON object"];
  for (const key of ["schema", "repository", "commit", "readbackCommit"]) {
    if (!own(receipt, key)) errors.push(`is missing ${key}`);
  }
  for (const key of Object.keys(receipt)) if (!PROJECT_CLOSURE_READBACK_KEYS.has(key)) errors.push(`has unsupported field ${key}`);
  if (receipt.schema !== PROJECT_CLOSURE_READBACK_SCHEMA) errors.push(`schema must equal ${PROJECT_CLOSURE_READBACK_SCHEMA}`);
  if (!PROJECT_REPOSITORY.test(asString(receipt.repository))) errors.push("repository must be project:<slug>");
  if (!OID.test(asString(receipt.commit))) errors.push("commit must be a full lowercase Git commit OID");
  if (!OID.test(asString(receipt.readbackCommit))) errors.push("readbackCommit must be a full lowercase Git commit OID");
  if (typeof receipt.commit === "string" && typeof receipt.readbackCommit === "string" && receipt.readbackCommit !== receipt.commit) {
    errors.push("readbackCommit must equal commit");
  }
  if (typeof repository === "string" && receipt.repository !== repository) errors.push("repository does not match closure_repository");
  if (typeof configuredRepository === "string" && receipt.repository !== configuredRepository) errors.push("repository does not match configured item project binding");
  if (typeof commit === "string" && receipt.commit !== commit) errors.push("commit does not match closure_commit");
  return errors;
}

/**
 * Validate the deliberately small public Sentinel recovery catalog.  It is an
 * inventory of historical baseline states, never a source of completion or
 * closure evidence.
 */
export function validateSentinelRecoveryCatalog(catalog) {
  const errors = [];
  if (!isPlainObject(catalog)) return ["recovery catalog must be a JSON object"];
  for (const key of ["schema", "source", "recoveredAt", "items"]) {
    if (!own(catalog, key)) errors.push(`recovery catalog is missing ${key}`);
  }
  for (const key of Object.keys(catalog)) if (!SENTINEL_RECOVERY_CATALOG_KEYS.has(key)) errors.push(`recovery catalog has unsupported field ${key}`);
  if (catalog.schema !== SENTINEL_RECOVERY_CATALOG_SCHEMA) errors.push(`recovery catalog schema must equal ${SENTINEL_RECOVERY_CATALOG_SCHEMA}`);
  if (typeof catalog.source !== "string" || !SAFE_REPOSITORY_PATH.test(catalog.source)) errors.push("recovery catalog source must be a safe repository-relative path");
  if (!validDate(asString(catalog.recoveredAt))) errors.push("recovery catalog recoveredAt must be an ISO calendar date");
  if (!Array.isArray(catalog.items) || catalog.items.length === 0) errors.push("recovery catalog items must be a non-empty array");
  if (!Array.isArray(catalog.items)) return errors;
  const ids = new Set();
  for (const [index, entry] of catalog.items.entries()) {
    const label = `recovery catalog item ${index + 1}`;
    if (!isPlainObject(entry)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    for (const key of ["id", "status", "type"]) if (!own(entry, key)) errors.push(`${label} is missing ${key}`);
    for (const key of Object.keys(entry)) if (!SENTINEL_RECOVERY_ITEM_KEYS.has(key)) errors.push(`${label} has unsupported field ${key}`);
    if (!ITEM_ID.test(asString(entry.id))) errors.push(`${label} id must be a lowercase stable identifier`);
    else if (ids.has(entry.id)) errors.push(`${label} duplicates id ${entry.id}`);
    else ids.add(entry.id);
    if (!BACKLOG_STATUSES.includes(entry.status)) errors.push(`${label} status must be ${STATUS_ENUM_TEXT}`);
    else if (entry.status === "closed") errors.push(`${label} must not claim closed status during recovery`);
    else if (entry.status === "rejected" || entry.status === "deferred") errors.push(`${label} must not claim ${entry.status} status during recovery`);
    if (!BACKLOG_TYPES.includes(entry.type)) errors.push(`${label} type is not in the canonical item taxonomy`);
  }
  const expected = new Set(SENTINEL_RECOVERY_IDS);
  for (const id of expected) if (!ids.has(id)) errors.push(`recovery catalog is missing required Sentinel id ${id}`);
  for (const id of ids) if (!expected.has(id)) errors.push(`recovery catalog contains unsupported Sentinel id ${id}`);
  return errors;
}

/** Stable JSON is the ledger's hash input and the generated JSON projection format. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function transitionHash(event) {
  const copy = { ...event };
  delete copy.entryHash;
  return createHash("sha256").update(canonicalJson(copy)).digest("hex");
}

const TRIAGE_HEADING_PATTERN = /^## Triage\b/mu;

/**
 * Everything in a backlog item's file bytes strictly before its `## Triage`
 * heading line (frontmatter + body up to that point). Used to narrow a
 * missing-initial-ledger-repair byte pin so routine Triage edits do not
 * invalidate it once an `item-hash-rescope-amendment` event exists.
 */
export function itemPreTriageContent(text) {
  if (typeof text !== "string") return text;
  const match = TRIAGE_HEADING_PATTERN.exec(text);
  return match ? text.slice(0, match.index) : text;
}

// Matches "Decision:" (optionally markdown-bolded) immediately followed by
// "deferred", case-insensitively — the exact worked-example phrasing
// convention documented in backlog/README.md's Triage rules
// ("**Decision:** deferred — ...", see e.g.
// backlog/items/2026-08-07-adr-0047-numbering-collision.md).
const TRIAGE_DECISION_DEFERRED_PATTERN = /Decision:\**\s*deferred/iu;

/**
 * Derive the `deferred` projection field from an item's own `## Triage`
 * section: true only when that section (and no other part of the file) has
 * a `Decision:` line whose value contains "deferred". An item with no
 * `## Triage` section, or a Triage section whose Decision does not read
 * "deferred", is not deferred.
 */
export function isTriageDeferred(text) {
  if (typeof text !== "string") return false;
  const match = TRIAGE_HEADING_PATTERN.exec(text);
  if (!match) return false;
  const rest = text.slice(match.index);
  const nextHeading = rest.slice(match[0].length).search(/^## /mu);
  const section = nextHeading === -1 ? rest : rest.slice(0, match[0].length + nextHeading);
  return TRIAGE_DECISION_DEFERRED_PATTERN.test(section);
}

/** Validate the closed, authority-bound evidence repair carried by v2 events. */
export function validateBacklogEvidenceAmendment(evidence, { label = "evidence amendment", readDispositionBytes = null, authorizeAmendment = null } = {}) {
  const errors = [];
  if (!isPlainObject(evidence)) return [v2Finding("SHAPE", `${label}: evidence must be an object`)];
  for (const key of V2_EVIDENCE_AMENDMENT_KEYS) {
    if (!own(evidence, key)) errors.push(v2Finding("SHAPE", `${label}: missing ${key}`));
  }
  for (const key of Object.keys(evidence)) {
    if (!V2_EVIDENCE_AMENDMENT_KEYS.has(key)) errors.push(v2Finding("SHAPE", `${label}: unsupported field ${key}`));
  }
  if (evidence.schema !== EVIDENCE_AMENDMENT_SCHEMA) errors.push(v2Finding("SCHEMA", `${label}: schema must equal ${EVIDENCE_AMENDMENT_SCHEMA}`));
  if (evidence.kind !== "evidence-amendment") errors.push(v2Finding("SHAPE", `${label}: kind must equal evidence-amendment`));
  if (!Number.isSafeInteger(evidence.targetSequence) || evidence.targetSequence < 1) errors.push(v2Finding("BOUND", `${label}: targetSequence must be a positive integer`));
  if (!HASH.test(asString(evidence.targetEntryHash))) errors.push(v2Finding("SHAPE", `${label}: targetEntryHash must be a SHA-256 hex digest`));
  if (!OID.test(asString(evidence.targetCommit))) errors.push(v2Finding("SHAPE", `${label}: targetCommit must be a full lowercase Git commit OID`));
  if (!OID.test(asString(evidence.replacementCommit))) errors.push(v2Finding("SHAPE", `${label}: replacementCommit must be a full lowercase Git commit OID`));
  if (!CANONICAL_REPOSITORY_FILE_PATH.test(asString(evidence.reference)) || evidence.reference.length > 512) errors.push(v2Finding("BOUND", `${label}: reference must be a safe repository-relative path of at most 512 characters`));
  if (!HASH.test(asString(evidence.dispositionSha256))) errors.push(v2Finding("SHAPE", `${label}: dispositionSha256 must be a SHA-256 hex digest`));
  if (!HASH.test(asString(evidence.idempotencyKey))) errors.push(v2Finding("SHAPE", `${label}: idempotencyKey must be a SHA-256 hex digest`));
  if (errors.length > 0) return errors;
  if (typeof readDispositionBytes !== "function") {
    errors.push(v2Finding("UNAVAILABLE", `${label}: disposition bytes reader is required`));
    return errors;
  }
  let dispositionBytes;
  try {
    dispositionBytes = readDispositionBytes(evidence.reference);
  } catch {
    errors.push(v2Finding("UNAVAILABLE", `${label}: referenced disposition bytes are unavailable`));
    return errors;
  }
  if (typeof dispositionBytes === "string") dispositionBytes = Buffer.from(dispositionBytes, "utf8");
  if (!(dispositionBytes instanceof Uint8Array)) {
    errors.push(v2Finding("UNAVAILABLE", `${label}: referenced disposition bytes must be a string, Buffer, or Uint8Array`));
    return errors;
  }
  const dispositionSha256 = createHash("sha256").update(dispositionBytes).digest("hex");
  if (dispositionSha256 !== evidence.dispositionSha256) errors.push(v2Finding("BOUND", `${label}: dispositionSha256 does not bind the referenced disposition bytes`));
  if (errors.length > 0) return errors;
  if (typeof authorizeAmendment !== "function") return [v2Finding("AUTHORITY", `${label}: amendment authority is required`)];
  let authority;
  try {
    authority = authorizeAmendment({ evidence, dispositionBytes, dispositionSha256 });
  } catch {
    return [v2Finding("UNAVAILABLE", `${label}: amendment authority is unavailable`)];
  }
  if (!typedAuthority(authority)) return [v2Finding("AUTHORITY", `${label}: amendment authority is not the exact typed approval`)];
  return errors;
}

function parseJsonWithDuplicateKeys(source) {
  let offset = 0;
  const duplicates = [];
  const duplicate = (key) => duplicates.push(key);
  const invalid = () => {
    throw new SyntaxError("invalid JSON");
  };
  const whitespace = () => {
    while (offset < source.length && /[\t\n\r ]/u.test(source[offset])) offset += 1;
  };
  const string = () => {
    if (source[offset] !== '"') invalid();
    const start = offset;
    offset += 1;
    while (offset < source.length) {
      if (source[offset] === '"') {
        offset += 1;
        return JSON.parse(source.slice(start, offset));
      }
      if (source[offset] === "\\") {
        offset += 2;
      } else {
        offset += 1;
      }
    }
    invalid();
  };
  const value = () => {
    whitespace();
    const token = source[offset];
    if (token === "{") {
      offset += 1;
      whitespace();
      const keys = new Set();
      if (source[offset] === "}") {
        offset += 1;
        return;
      }
      while (offset < source.length) {
        const key = string();
        if (keys.has(key)) duplicate(key);
        keys.add(key);
        whitespace();
        if (source[offset] !== ":") invalid();
        offset += 1;
        value();
        whitespace();
        if (source[offset] === "}") {
          offset += 1;
          return;
        }
        if (source[offset] !== ",") invalid();
        offset += 1;
        whitespace();
      }
      invalid();
    }
    if (token === "[") {
      offset += 1;
      whitespace();
      if (source[offset] === "]") {
        offset += 1;
        return;
      }
      while (offset < source.length) {
        value();
        whitespace();
        if (source[offset] === "]") {
          offset += 1;
          return;
        }
        if (source[offset] !== ",") invalid();
        offset += 1;
      }
      invalid();
    }
    if (token === '"') {
      string();
      return;
    }
    const remainder = source.slice(offset);
    const primitive = remainder.match(/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/u);
    if (!primitive) invalid();
    offset += primitive[0].length;
  };
  value();
  whitespace();
  if (offset !== source.length) invalid();
  return { value: JSON.parse(source), duplicates };
}

/** Parse newline-delimited transition records without accepting blank or malformed rows. */
export function parseTransitionLedger(text, { path = "backlog/transitions.ndjson" } = {}) {
  const errors = [];
  if (typeof text !== "string" || !text.endsWith("\n")) errors.push(`${path}: ledger must end with one newline`);
  const source = typeof text === "string" ? text : "";
  const lines = source.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const events = [];
  for (const [index, line] of lines.entries()) {
    if (line.trim().length === 0) {
      errors.push(`${path}: blank ledger line ${index + 1} is not allowed`);
      continue;
    }
    try {
      const parsed = parseJsonWithDuplicateKeys(line);
      if (parsed.value?.schema === TRANSITION_V2_SCHEMA && parsed.duplicates.length > 0) {
        errors.push(v2Finding("SCHEMA", `${path}: line ${index + 1} has duplicate JSON key ${JSON.stringify(parsed.duplicates[0])}`));
        continue;
      }
      events.push(parsed.value);
    } catch (error) {
      errors.push(`${path}: line ${index + 1} is not valid JSON`);
    }
  }
  return { ok: errors.length === 0, errors, events };
}

export function validateV2OrdinaryEvidence(evidence, label) {
  const errors = [];
  if (!isPlainObject(evidence)) return [v2Finding("SHAPE", `${label}: evidence must be an object`)];
  for (const key of ["kind", "commit", "reference"]) {
    if (!own(evidence, key)) errors.push(v2Finding("SHAPE", `${label}: missing ${key}`));
  }
  for (const key of Object.keys(evidence)) {
    if (!V2_ORDINARY_EVIDENCE_KEYS.has(key)) errors.push(v2Finding("SHAPE", `${label}: unsupported field ${key}`));
  }
  if (typeof evidence.kind !== "string" || evidence.kind.length === 0 || evidence.kind === "evidence-amendment") errors.push(v2Finding("SHAPE", `${label}: kind must be a non-amendment string`));
  if (!OID.test(asString(evidence.commit))) errors.push(v2Finding("SHAPE", `${label}: commit must be a full lowercase Git commit OID`));
  if (!CANONICAL_REPOSITORY_FILE_PATH.test(asString(evidence.reference)) || asString(evidence.reference).length > 512) errors.push(v2Finding("BOUND", `${label}: reference must be a safe repository-relative path of at most 512 characters`));
  if (own(evidence, "legacyStatus") && typeof evidence.legacyStatus !== "string") errors.push(v2Finding("SHAPE", `${label}: legacyStatus must be a string`));
  return errors;
}

export function isV2EvidenceAmendment(event) {
  return event?.schema === TRANSITION_V2_SCHEMA && event?.evidence?.kind === "evidence-amendment";
}

export function projectedClosureCommit(event) {
  if (isV2EvidenceAmendment(event)) return event.evidence.replacementCommit;
  return event?.evidence?.commit;
}
