// SPDX-License-Identifier: SUL-1.0

/**
 * C75 X (R-14 rest, PO tile 2026-12-03): the driver's first round is ONE form. Its consent values, intake answers, approval choice, Git author and
 * Pipeline actor label come in one question and are recorded in one apply. This module adds what the one form still lacked:
 *
 *  - the actor label is part of the form whenever the form is the first round, also when `git config` already resolves the author (the
 *    author is then not asked again, but the actor label used to be missing and would have needed a later question of its own);
 *  - `git config` (repository-local first, then global) is shown as a PROPOSAL for the author and the actor label: `reviewedDefaults` entries
 *    with `requiresConfirmation: true`, mirrored as `proposed` on the matching `fieldsAtOnce` entry. A proposal is never put into the
 *    command and never recorded unless the human confirms or corrects it (EL-36); `default` stays what it was (null, or "none" for the actor).
 *
 * Pure apart from the read-only `git config --get` calls of `proposedGitAuthor`; nothing is written.
 */
import { spawnSync } from "node:child_process";
import { heldIdentityChoice } from "./pipeline-actor-assignment.mjs";
import { authorIdentityPreflight, proposedGitAuthor, withAuthorPrefill } from "./project-onboarding-v3-author-identity.mjs";
export { authorIdentityPreflight };

const ACTOR_INPUT = Object.freeze({ name: "pipelineActorLabel", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 320, singleLine: true, rejectNul: true });
const PROPOSED_FIELDS = new Set(["gitAuthorName", "gitAuthorEmail", "pipelineActorLabel"]);
const ACTOR_GUIDANCE_WITH_AUTHOR = "Ask once, together with the Git author, for the Pipeline actor label (or none) that names who performs submit, present, close and push; it is attribution only and never an approval.";
const ACTOR_GUIDANCE_ALONE = "The Git author is already resolved from git config and is not asked again; ask once, in this same question, for the Pipeline actor label (or none) that names who performs submit, present, close and push; it is attribution only and never an approval.";

/** The first-round form: it asks the approval choice and its command carries `--human-approval`. */
function approvalArgvIndex(action) {
  const inputs = action?.inputs;
  const argv = action?.applyAction?.argv;
  if (!Array.isArray(inputs) || !Array.isArray(argv)) return -1;
  return inputs.some((input) => input?.name === "humanApprovalMode") || inputs.some((input) => input?.name === "gitAuthorName") ? argv.indexOf("--human-approval") : -1;
}

/** Adds the optional actor label (and its `--pipeline-actor <PO_PIPELINE_ACTOR>` operand) to the first-round form once; an author input, where there is one, is its template. */
export function withPipelineActorAsk(action) {
  const approvalAt = approvalArgvIndex(action);
  if (approvalAt < 0 || action.inputs.some((input) => input?.name === "pipelineActorLabel")) return action;
  const gitInput = action.inputs.find((input) => input?.name === "gitAuthorName");
  let actorInput = { ...ACTOR_INPUT };
  if (gitInput) {
    actorInput = { ...gitInput, name: "pipelineActorLabel" };
    for (const key of Object.keys(actorInput)) {
      if (key !== "name" && typeof actorInput[key] === "string") {
        actorInput[key] = actorInput[key].replaceAll("gitAuthorName", "pipelineActorLabel").replaceAll("--git-author-name", "--pipeline-actor");
      }
    }
    if ("maxBytes" in actorInput) actorInput.maxBytes = 320;
  }
  const argv = action.applyAction.argv;
  return {
    ...action,
    inputs: [...action.inputs, actorInput],
    guidance: `${action.guidance ?? ""} ${gitInput ? ACTOR_GUIDANCE_WITH_AUTHOR : ACTOR_GUIDANCE_ALONE}`,
    applyAction: { ...action.applyAction, argv: [...argv.slice(0, approvalAt), "--pipeline-actor", "<PO_PIPELINE_ACTOR>", ...argv.slice(approvalAt)] },
  };
}

function readHeldGitAuthor(root, fs) {
  if (typeof root !== "string" || root === "") return null;
  const heldFs = typeof fs?.existsSync === "function" && typeof fs?.lstatSync === "function" && typeof fs?.readFileSync === "function" ? fs : undefined;
  for (const capability of ["local", "host-managed"]) {
    try {
      const held = heldIdentityChoice(root, capability, heldFs);
      if (typeof held?.gitAuthor?.name === "string" && typeof held?.gitAuthor?.email === "string") return held.gitAuthor;
    } catch { /* an unreadable or uninitialized root holds nothing */ }
  }
  return null;
}

/** Shows what `git config` or a prior persisted choice holds: a held Git author is marked confirmed (`requiresConfirmation: false`), otherwise `git config` values are shown as proposals to confirm. Idempotent; any other action is returned as it is. */
export function withProposedAuthorAndActor(action, root, fs = { spawnSync }) {
  if (approvalArgvIndex(action) < 0) return action;
  const defaults = action.reviewedDefaults ?? {};
  let next = action;
  if (defaults.gitAuthorName === undefined && defaults.gitAuthorEmail === undefined) {
    const heldAuthor = readHeldGitAuthor(root, fs);
    if (heldAuthor !== null) {
      next = {
        ...next,
        reviewedDefaults: {
          ...(next.reviewedDefaults ?? {}),
          gitAuthorName: { value: heldAuthor.name, source: "held-identity-receipt", requiresConfirmation: false },
          gitAuthorEmail: { value: heldAuthor.email, source: "held-identity-receipt", requiresConfirmation: false },
        },
        guidance: `${next.guidance === undefined ? "" : `${next.guidance} `}The Git author is already confirmed from before restart (see reviewedDefaults) and need not be asked again.`,
      };
    } else {
      next = withAuthorPrefill(next, root, fs);
    }
  }
  if (!next.inputs.some((input) => input?.name === "pipelineActorLabel") || next.reviewedDefaults?.pipelineActorLabel !== undefined) return next;
  const name = proposedGitAuthor(root, fs).name;
  if (name === null) return next;
  return {
    ...next,
    reviewedDefaults: { ...(next.reviewedDefaults ?? {}), pipelineActorLabel: { ...name, requiresConfirmation: true } },
    guidance: `${next.guidance ?? ""} git config holds a name (see reviewedDefaults.pipelineActorLabel): show it as the proposed actor label and use it only after the human confirms or corrects it; without an answer the label stays none.`,
  };
}

/** Mirrors each proposal that needs confirmation onto its `fieldsAtOnce` entry as `proposed` (the field's `default` is not changed). Run after `withFieldsAtOnce`. */
export function withProposalsInFields(action) {
  if (!Array.isArray(action?.fieldsAtOnce) || action.reviewedDefaults === undefined || action.reviewedDefaults === null) return action;
  return {
    ...action,
    fieldsAtOnce: action.fieldsAtOnce.map((field) => {
      const proposal = PROPOSED_FIELDS.has(field.name) ? action.reviewedDefaults[field.name] : undefined;
      return proposal?.requiresConfirmation === true && typeof proposal.value === "string"
        ? { ...field, proposed: { value: proposal.value, source: proposal.source }, requiresConfirmation: true }
        : field;
    }),
  };
}
