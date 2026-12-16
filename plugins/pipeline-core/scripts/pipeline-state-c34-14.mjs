// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-14" (layer 13), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSyncClosed } from "../lib/sync-process.mjs";
import { createAcceptedDeliveryContractEnvelope, prepareAcceptedContractCapture } from "../lib/critic-accepted-contract.mjs";
import { runbookLine } from "../lib/runbook-link.mjs";
import { dirname, join, posix as posixPath } from "node:path";
import { inspectApprovedDesignDecisionBindings, inspectDesignDecisionBindingsDraft, readApprovedDesignDecisionBindingsHandle, retainApprovedDesignModelPolicyReference } from "../lib/design-decision-bindings.mjs";
import { entryGateRepair } from "../lib/implementation-entry-gate.mjs";
import { pushThreatModelRefusalText, pushThreatModelVerdict } from "../lib/push-threat-model-gate.mjs";
import { fileURLToPath } from "node:url";
import { validatePoGateProfileForRepository } from "../lib/po-gate-authority.mjs";
import { inspectPlanDeliveryHandoff, planHandoffRefusal } from "../lib/plan-handoff-readiness.mjs";
import { readAuthoritySeal } from "../lib/authority-seal-reader.mjs";
import { checkSealPlanForApply, sealPlanNotPresentedRefusal, sealedAuthorityFromPlan } from "../lib/authority-seal-plan.mjs";
import { inspectArchitectureEntryReadiness } from "../lib/architecture-entry-readiness.mjs";
import { adrDraftHintText, inspectAdrDraftBindings, inspectArchitectureDecisionAuthoringSources } from "../lib/architecture-effective-decisions.mjs";
import { adrDraftReferenceSlug } from "./module-inventory.mjs";
import { designApprovalPolicyTarget } from "../lib/architecture-boundary-module-pairs.mjs";
import { inspectArchitectureDesign, inspectArchitectureDesignDraft, publishArchitectureDesignTargets } from "../lib/architecture-design.mjs";
import { initialGreenfieldMapTargets } from "../lib/architecture-map-scaffold.mjs";
import { derivePlanLifecycle, reopenPlanDesign, sealCurrentPlanApproval, sha256CanonicalJson, submitPlan } from "../lib/plan-spec-state-v2.mjs";
import { prepareGateEstimateMutation } from "../lib/gate-estimate.mjs";
import { collectRigorJournalEntry } from "../lib/rigor-lifecycle.mjs";
import { readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { chatAttributionRecord } from "../lib/chat-gate-ceremony.mjs";
import { exitContinuityCompanionScope, observeOnboardingBootstrapPlanApproval } from "../lib/onboarding-continuity.mjs";
import { refusePlanAuthorityStagingPath } from "../lib/plan-authority-staging-guard.mjs";
import { isBlank, parseExactFlags, readState, statePath } from "../lib/pipeline-state-core.mjs";
import { physicalRebindFile } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { PLAN_PRESENTATION_DWP_SCHEMA, SHA256_RE, buildMiniPlanApprovalRecord, miniSubmitPlanAdrBindingRefusal, observeDesignApprovalRequest, observeMiniPlanApproval, parseApprovePlanEnterFlags, readPhysicalScratchJson, reopenDesignManifestHint, sealLanguageMarkerIntoPrd, sealSpecDigestIntoPrd, validPlanPresentation, validateApprovePlanEnterPolicy } from "../lib/pipeline-state-plan-approval-core.mjs";
import { SUBMIT_PLAN_BROWNFIELD_ARCHITECTURE_CODES, designReviewSubmitRefusal, psFacadeOps, shouldSubmitPlanRefuseArchitecture } from "./pipeline-state-c34-1.mjs";
import { sameJson, stateWriteSucceeded } from "./pipeline-state-c34-2.mjs";
import { observeGateEstimateInputs, parseAllowedOptionalFlags, parseFlags, parseGateEstimateSetFlags, readCalibrationVerifyStatus } from "./pipeline-state-c34-4.mjs";
import { committedGlobalChatHumanApproval, inspectSelectedPlanProfile } from "./pipeline-state-c34-5.mjs";
import { isDraftAuthority } from "./pipeline-state-c34-6.mjs";
import { checkPreparedSealPlan, currentSealDocuments, printSealRefusal, removeSealPlanFile } from "./pipeline-state-c34-9.mjs";
import { acceptedContractPolicyBinding, approveDesignSubmittedPlan, checkPrdFramingPrecondition, derivePlanApprovalBriefing, inspectSubmissionSources, runApproveCriticAcknowledgement, runApproveSpecAddendum, summarizePlanApprovalBriefing, uncommittedSubmissionSources, validPlanApprovalBriefing } from "./pipeline-state-c34-12.mjs";

// C72 W2-P B11: a plain word stays as it is; anything else is quoted for the runner's shell (PowerShell doubles an inner quote, a POSIX shell closes and reopens it).
const PLAIN_WORD = /^[A-Za-z0-9_@%+=:,./<>-]+$/u;
const shellWord = (value, platform = process.platform) => PLAIN_WORD.test(value) ? value : platform === "win32" ? `'${value.replaceAll("'", "''")}'` : `'${value.replaceAll("'", "'\\''")}'`;
function readRepairInspect(dir, script) {
  const ran = spawnSyncClosed(process.execPath, [script, "inspect", "--root", dir], { encoding: "utf8", shell: false, outputThroughFiles: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 });
  try { return JSON.parse(String(ran.stdout ?? "").trim().split("\n").pop()); } catch { return null; }
}
/** The repair commands of a State authority refusal, quoted; `nothingFound` is true only when `inspect` was read and its `next` list is empty (then no heal hint is printed). */
export function authorityRepairCommands(dir, { inspect = readRepairInspect } = {}) {
  const script = fileURLToPath(new URL("./session-authority-repair.mjs", import.meta.url));
  const routine = fileURLToPath(new URL("./routine-repair.mjs", import.meta.url));
  let nothingFound = null; // read lazily and once: only the branch that would print the heal hint pays for the child process
  return { inspect: `node ${shellWord(script)} inspect --root ${shellWord(dir)}`,
    heal: `node ${shellWord(routine)} run heal --no-goldfish-running --root ${shellWord(dir)} --reason "<why>"`,
    get nothingFound() {
      if (nothingFound === null) { let read = null; try { read = inspect(dir, script); } catch { read = null; } nothingFound = Array.isArray(read?.next) && read.next.length === 0; }
      return nothingFound;
    } };
}

/** C72 W2-P B29: the chosen ADR drafts a signed design binds, as the exact create targets (bytes included) of the approval transaction; `sources` is the signed SourceSet. */
export function chosenAdrTargets(dir, sources) {
  const draft = inspectDesignDecisionBindingsDraft({ rootDir: dir, sources });
  if (!draft.ok) return { ok: false, code: draft.code ?? "DDB-SOURCE-UNAVAILABLE" };
  const targets = (draft.prospective?.targets ?? []).filter((target) => !target.present)
    .map(({ path, bytes, preimageSha256 }) => ({ path, bytes, ...(preimageSha256 ? { preimageSha256 } : {}) }));
  return { ok: true, targets };
}
/** Publishes the targets under the State lock the writer holds, seals each one as an effect of the companion write, and answers a rollback for a later failure of the same transaction. */
function publishChosenAdrs({ dir, lock, targets, seal }) {
  const stateBefore = readFileSync(statePath(dir));
  const before = targets.map(({ path }) => ({ path, bytes: existsSync(join(dir, path)) ? readFileSync(join(dir, path)) : null }));
  const published = publishArchitectureDesignTargets({ rootDir: dir, lock, targets, validateAuthority: () => readFileSync(statePath(dir)).equals(stateBefore) });
  if (!published.ok) return { ok: false, code: published.code ?? "ARCHITECTURE-DESIGN-ADR-PUBLISH" };
  const rollback = () => { for (const { path, bytes } of before) { try { if (bytes === null) unlinkSync(join(dir, path)); else writeFileSync(join(dir, path), bytes); } catch { /* an absent file is already restored */ } } };
  try { for (const target of targets) seal(target.path, Buffer.from(target.bytes)); } catch (error) { rollback(); throw error; }
  return { ok: true, rollback };
}
/** The close-side predicate (follow-up for finish-feature.mjs): the chosen ADR drafts of the approved design that are still drafts, with the command that publishes them. */
export function pendingChosenAdrMaterialization(dir) {
  const aggregate = inspectApprovedDesignDecisionBindings({ rootDir: dir, area: "architecture" });
  if (!aggregate.ok) return { ok: false, code: aggregate.code, pending: [] };
  if (!aggregate.required) return { ok: true, pending: [] };
  const current = readApprovedDesignDecisionBindingsHandle(aggregate.handle);
  if (!current.ok) return { ok: false, code: current.code, pending: [] };
  const pending = (current.prospective?.targets ?? []).filter((target) => !target.present).map((target) => target.path);
  return { ok: true, pending, command: pending.length === 0 ? null : `node ${shellWord(fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)))} materialize-architecture` };
}

/** C72 W3-P2 B20: one warning line when the lockfile the project's package manager needs is gitignored (a dependency-declaring package.json; the manager from `packageManager`, else npm), else null. Never blocks. */
export function ignoredLockfileWarning(dir) {
  try {
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    if (Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).length === 0) return null;
    const file = { npm: "package-lock.json", yarn: "yarn.lock", pnpm: "pnpm-lock.yaml", bun: "bun.lock" }[/^(npm|yarn|pnpm|bun)@/u.exec(manifest.packageManager ?? "")?.[1] ?? "npm"];
    const ran = spawnSyncClosed("git", ["-C", dir, "check-ignore", "-v", "--", file], { encoding: "utf8", shell: false, timeout: 8000 });
    const hit = ran.status === 0 ? /^(.+?):(\d+):/u.exec(ran.stdout) : null;
    return hit ? `Warning: ${file} is ignored by ${hit[1]}:${hit[2]}; the dependency install and the SBOM at the close need it tracked, so remove that .gitignore line and commit ${file}.` : null;
  } catch { return null; }
}

export { sealSpecDigestIntoPrd };

export function handleStateVerb_5(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      // C19-G5: the body runs unchanged inside this arrow so every one of its exits can append the typed runbook line below.
      const submitCode = (() => {
      const by = flags.by;
      const profileName = flags.profile;
      if (isBlank(by) || !new Set(["epic", "feature", "mini"]).has(profileName)) {
        console.error("Error: submit-plan requires --by <name> --profile <epic|feature|mini>.");
        return 2;
      }
      const selection = inspectSelectedPlanProfile(dir, base);
      if (!selection.ok) {
        console.error(`Error: submit-plan refused (${selection.code}); persisted profile sources must agree. Zero authority mutation.`);
        return 2;
      }
      if (selection.profile !== null && selection.profile !== profileName) {
        console.error(`Error: submit-plan refused (PROFILE-CHANGE-REQUIRES-PO); the selected profile is ${selection.profile}, requested ${profileName}. Use the existing po-authority-acknowledge-plan/apply with --profile and --reason, and confirm its apply in the PO's external attended terminal. A plan approval/signature or --by label does not establish that change.`);
        return 2;
      }
      let authority = poGateAuthority({ repoRoot: dir });
      // C72 W2-P C5 / C101-A: a stale or missing Spec digest marker of an unapproved draft package is sealed into the PRD here, once;
      // a bound (non-draft feature/epic), submitted, or approved PRD is never rewritten.
      const canAutoSealDraftPrd = base.planApproved !== true && derivePlanLifecycle(base)?.status === "draft"
        && (isDraftAuthority(base.continuity) || !base.continuity || profileName === "mini" || base.continuity?.queueHead?.packageId === "continuity-adoption");
      if (authority?.ok === false && authority.code === "PO-GATE-PRD-LANGUAGE-MISMATCH" && canAutoSealDraftPrd && typeof base.activeFeature?.planPath === "string") {
        const expectedLang = /expected "([A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*)"/u.exec(String(authority.reason ?? authority.message ?? ""))?.[1] ?? null;
        const sealedLang = expectedLang ? sealLanguageMarkerIntoPrd(dir, base.activeFeature.planPath, expectedLang) : { ok: false };
        if (sealedLang.ok) {
          console.error(`Notice: submit-plan inserted <!-- po-language: ${sealedLang.language} --> into ${sealedLang.path}; commit the PRD, then run submit-plan again.`);
          authority = poGateAuthority({ repoRoot: dir });
        }
      }
      if (authority?.ok === false && (authority.code === "PO-GATE-PRD-SPEC-MISMATCH" || authority.code === "PO-GATE-PRD-SPEC-MARKER-MISSING") && canAutoSealDraftPrd && typeof base.activeFeature?.planPath === "string") {
        const sealed = sealSpecDigestIntoPrd(dir, base.activeFeature.planPath, { allowInsert: authority.code === "PO-GATE-PRD-SPEC-MARKER-MISSING" });
        if (sealed.ok) {
          console.error(`Notice: submit-plan sealed the Spec digest ${sealed.specSha256.slice(0, 12)}... into ${sealed.path} (the technical-spec-sha256 line); commit the PRD, then run submit-plan again.`);
          authority = poGateAuthority({ repoRoot: dir });
        }
      }
      const profile = (deps.poGateProfile ?? ((request) => validatePoGateProfileForRepository(request)))({ repoRoot: dir });
      if (!authority?.ok || authority.value?.planPath !== base.activeFeature?.planPath || !profile?.ok) {
        // A code alone cost a Codex run about 30 source reads: the reader already states the fault and its one repair.
        const blocked = authority?.ok === false ? authority : profile?.ok === false ? profile : null;
        const blockedDetail = `${blocked?.reason ? ` ${blocked.reason}` : ""}${blocked?.repair ? ` Repair: ${blocked.repair}` : ""}`;
        console.error(`Error: submit-plan blocked by ${authority?.code ?? profile?.code ?? "PO-GATE-AUTHORITY-INVALID"}.${blockedDetail}`);
        return 2;
      }
      // NVA-STAGINGBOLT-1: a plan or spec path still resolving inside the
      // onboarding staging directory carries its own "not yet bound as
      // project authority" banner -- submit-plan must not bind it as
      // authority regardless of what else checks out.
      const submitStagingRefusal = refusePlanAuthorityStagingPath({
        rootDir: dir,
        planPath: authority.value.planPath,
        specPath: authority.value.specPath,
        readFileFn: deps.readFile ?? ((p, enc) => {
          try {
            return readFileSync(p, enc);
          } catch (err) {
            if (deps.poGateAuthority && err.code === "ENOENT") return "";
            throw err;
          }
        }),
      });
      if (!submitStagingRefusal.ok) {
        console.error(`Error: submit-plan blocked by ${submitStagingRefusal.code}: ${submitStagingRefusal.message}`);
        return 2;
      }
      // pipeline.prd-framing-precondition-check: refuse while the PRD document
      // itself still contains its own unmodified framing placeholder text.
      const framingRefusal = checkPrdFramingPrecondition({
        dir, planPath: authority.value.planPath, readFileFn: deps.readFile ?? readFileSync,
      });
      if (!framingRefusal.ok) {
        console.error(`Error: submit-plan blocked by ${framingRefusal.code}: the PRD at ${framingRefusal.planPath} still contains its own unmodified framing placeholder text ("${framingRefusal.marker}"). Author the framing section before submitting.`);
        return 2;
      }
      // D4a (candidate 19): with an active push approval the push threat model has to be usable before the plan is submitted for approval,
      // so it is in the same draft commit as the feature package; created later it moves the candidate after the Critic and Verify ran.
      const threatModelVerdict = pushThreatModelVerdict(dir);
      const threatModelRefusal = pushThreatModelRefusalText(threatModelVerdict, "submit-plan");
      if (threatModelRefusal !== null) {
        console.error(`Error: ${threatModelRefusal} No submission or signature request was recorded.`);
        return 2;
      }
      // Candidate 22 (CGF-19): an unchanged template is named here too, as a notice outside the critical profile (the verdict refuses in it).
      if (typeof threatModelVerdict.notice === "string") console.error(threatModelVerdict.notice);
      const miniGreenfield = profileName === "mini" && (typeof deps.architectureDesignDraft === "function"
        || initialGreenfieldMapTargets("fresh").every((t) => existsSync(join(dir, t.path)) && readFileSync(join(dir, t.path), "utf8") === t.bytes)
        || existsSync(join(dir, "architecture", "design-materialization.json"))
        || /^```pipeline-architecture-design\r?\n/mu.test((() => { try { return (deps.readFile ?? readFileSync)(join(dir, authority.value.planPath), "utf8"); } catch { return ""; } })()));
      let submitDesignDraft = null;
      if (["epic", "feature"].includes(profileName) || miniGreenfield) {
        const designDraft = (deps.architectureDesignDraft ?? inspectArchitectureDesignDraft)({ rootDir: dir, planPath: authority.value.planPath, expectedPlanSha256: authority.value.planSha256, profile: profileName, requireBlockOnReceipt: false });
        if (!designDraft.ok) {
          // Candidate 19 (Q7): the inspection already carries the invalid field and what it expects; the message dropped them.
          const designDraftDetail = typeof designDraft.field === "string"
            ? ` (field ${designDraft.field}: ${designDraft.expected}${typeof designDraft.rejectedValue === "string" ? `; rejected value ${designDraft.rejectedValue}` : ""})` : "";
          console.error(`Error: submit-plan blocked by ${designDraft.code}${designDraftDetail}; complete the exact draft architecture design before submission. No submission or signature request was recorded.`);
          return 2;
        }
        submitDesignDraft = designDraft;
        // G20-15 (AGY greenfield): an invalid ADR sidecar (for example a missing `date`, or `null` for an optional field) was first
        // found by `set-phase implementation`, after the PO had signed, and forced reopen-design plus a second signature. The same
        // structural check runs here, before anything is recorded or signed.
        if (["epic", "feature"].includes(profileName) || submitDesignDraft.required === true) {
        const submitDecisions = (deps.architectureDecisionAuthoringSources ?? inspectArchitectureDecisionAuthoringSources)({
          rootDir: dir, area: "project", now: new Date(now()).toISOString() });
        if (submitDecisions.status === "blocked") {
          const listed = (submitDecisions.findings ?? []).map((item) => `${item.code}${item.path ? ` ${item.path}` : ""}`).join("; ");
          console.error(`Error: submit-plan blocked by ${submitDecisions.code} (${listed || "no detail"}); fix each named ADR sidecar now (node <plugin-root>/scripts/architecture-baseline.mjs --validate docs/adr/<name>.json validates one), so the signed approval never has to be reopened for it. No submission or signature request was recorded.`);
          return 2;
        }
        }
        // C28-PLAN-GATES (AC-108; WSL Claude greenfield 2026-11): the ADR proposals were written, never bound, and the design approval still passed
        // because only an accepted record is read as a decision. Where a design package applies, an unbound proposal is refused here, before the PO
        // signs. A proposal already materialized (accepted record exists), bound in this feature's folder or discarded with a reason does not count,
        // so a consumer project's earlier approvals and bound ADRs stay valid. Codex greenfield: a module cited the draft path as an accepted ADR.
        if (["epic", "feature"].includes(profileName) && submitDesignDraft.required === true) {
          const featureDirs = [...new Set([authority.value.planPath, authority.value.specPath].filter((value) => typeof value === "string")
            .map((value) => posixPath.dirname(value.replace(/\\/gu, "/"))))];
          const adrDrafts = (deps.adrDraftBindings ?? inspectAdrDraftBindings)({ rootDir: dir, featureDirs });
          const unbound = adrDrafts.filter((entry) => entry.state === "unbound");
          const scripts = (name) => fileURLToPath(new URL(`./${name}`, import.meta.url));
          if (unbound.length > 0) {
            const featureFolder = featureDirs[0] ?? "specs";
            console.error(`Error: submit-plan blocked by ADR-DRAFT-UNBOUND (${unbound.map((entry) => entry.path).join(", ")}); ${unbound.length === 1 ? "this ADR proposal was" : "these ADR proposals were"} written but never bound into the design package, `
              + `so the design approval would pass and no decision would ever become an accepted ADR. Bind ${unbound.length === 1 ? "it" : "them"}: node ${scripts("bind-adr-proposals.mjs")} --root ${dir} --feature ${base.activeFeature.id} `
              + `--carrier ${featureFolder}/design.md ${unbound.map((entry) => `--draft ${entry.slug}`).join(" ")} (optional --selection ${featureFolder}/po-selection.json if the PO already recorded pre-design selections; skills/architecture-decision/SKILL.md; `
              // C32 (Claude greenfield 2026-11-19, F15): the bind refused "design.md does not exist" and the agent created the carrier by hand; the refusal here now says what it is.
              + `the carrier is a Markdown file of this design package that must already exist: write ${featureFolder}/design.md with a title line first, the bind adds the decision block to it), `
              + `commit the written files, then run submit-plan again. A proposal that is deliberately not wanted is discarded with a reason instead, one command per draft (an audit record, no signature): `
              + `${unbound.map((entry) => `node ${scripts("create-adr.mjs")} --root ${dir} --slug ${entry.slug} --discard --reason "<why it is not wanted>"`).join(" ; ")}. No submission or signature request was recorded.`);
            return 2;
          }
          const cited = [];
          for (const module of Array.isArray(submitDesignDraft.design?.modules) ? submitDesignDraft.design.modules : []) {
            for (const reference of Array.isArray(module?.adrReferences) ? module.adrReferences : []) {
              const slug = adrDraftReferenceSlug(reference);
              if (slug === null) continue;
              const accepted = adrDrafts.find((entry) => entry.slug === slug)?.acceptedId ?? null;
              cited.push(`module ${module.id}: ${reference} -> ${accepted === null ? "remove it, no accepted record exists for this proposal" : `docs/adr/${accepted}.md`}`);
            }
          }
          if (cited.length > 0) {
            console.error(`Error: submit-plan blocked by ADR-DRAFT-CITED-AS-ACCEPTED (${cited.join("; ")}); a draft is a proposal, not an accepted decision, so the module's adrReferences must cite the accepted record that binding publishes. `
              + `Correct the architecture design block in the PRD, commit it, and run submit-plan again. No submission or signature request was recorded.`);
            return 2;
          }
          // AC-112 (candidate 31, L4 stage 2): a declared ADR path with neither a draft nor an accepted record gets a NON-BLOCKING notice; exit code and every refusal stay as they are.
          try { const adrHint = adrDraftHintText({ rootDir: dir, modules: submitDesignDraft.design?.modules, createAdrScript: scripts("create-adr.mjs") }); if (adrHint !== null) console.error(adrHint); } catch { /* a notice never changes the outcome */ }
          if (submitDesignDraft.design?.repositoryKind === "greenfield") {
            const hasAcceptedAdr = (() => { try { return readdirSync(join(dir, "docs", "adr")).some((n) => /^\d{4}-.+\.json$/u.test(n) && JSON.parse(readFileSync(join(dir, "docs", "adr", n), "utf8"))?.status === "accepted"); } catch { return false; } })();
            const hasBoundAdr = adrDrafts.some((entry) => entry.state === "bound") || featureDirs.some((fDir) => { try { const m = JSON.parse(readFileSync(join(dir, fDir, "prospective-architecture.json"), "utf8")); return Array.isArray(m?.decisions) && m.decisions.length > 0; } catch { return false; } });
            if (!hasAcceptedAdr && !hasBoundAdr) {
              const featureFolder = featureDirs[0] ?? `specs/${base.activeFeature.id}`;
              console.error(`Warning: submit-plan: ADR-GREENFIELD-UNRECORDED — greenfield design has no accepted ADR in docs/adr/ and no bound ADR proposals in ${featureFolder}/prospective-architecture.json. `
                + `Create & bind ADRs before design approval: node ${scripts("create-adr.mjs")} --root ${dir} --slug <slug> --title "<title>" (fill & --refresh), `
                + `then node ${scripts("bind-adr-proposals.mjs")} --root ${dir} --feature ${base.activeFeature.id} --carrier ${featureFolder}/design.md --draft <slug>.`);
            }
          }
        }
      }
      if (profileName === "mini") { const miniAdrRefusal = miniSubmitPlanAdrBindingRefusal({ dir, planPath: authority.value.planPath, specPath: authority.value.specPath, design: submitDesignDraft?.design, readFile: deps.readFile }); if (miniAdrRefusal !== null) { console.error(`Error: ${miniAdrRefusal}`); return 2; } }
      // D165 D4: when no design package applies, a brownfield architecture hurdle
      // (missing map, open debt, adoption, ...) would only surface at set-phase
      // implementation, after the PO signed. Refuse it here, before any State write.
      if (!(submitDesignDraft?.ok && submitDesignDraft.required === true)) {
        const submitArchitecture = (deps.architectureEntryReadiness ?? inspectArchitectureEntryReadiness)({
          rootDir: dir,
          taskScope: authority.value.planPath,
          now: new Date(now()),
          preApprovalPreview: true,
          deps: { inspectArchitectureDesign: (root, scope) => inspectArchitectureDesign(root, scope, {
            gitCandidate: deps.gitCandidate,
            trustedAdvisorExecutablePath: deps.trustedAdvisorExecutablePath,
            verifyReadinessExecution: deps.verifyDesignReadinessHostExecution,
          }) },
        });
        if (shouldSubmitPlanRefuseArchitecture(dir, submitArchitecture)) {
          console.error(`Error: submit-plan blocked by ${submitArchitecture.code}; ${submitArchitecture.message}. Next action: ${JSON.stringify(submitArchitecture.nextAction)}. No submission or signature request was recorded.`);
          return 2;
        }
      }
      const submitHandoffVerdict = (deps.inspectPlanDeliveryHandoff ?? inspectPlanDeliveryHandoff)({ rootDir: dir, specPath: authority.value.specPath, expectedSpecSha256: authority.value.specSha256 });
      const submitHandoff = planHandoffRefusal("submit-plan", submitHandoffVerdict); if (submitHandoff) { console.error(submitHandoff); return 2; } // AC-264/D30/D85: refused before any write
      // C71 S advisories of a ready hand-off (e.g. a user-guide criterion the PRD's audience calls for): one line each, never a refusal.
      for (const advisory of Array.isArray(submitHandoffVerdict?.advisories) ? submitHandoffVerdict.advisories : []) console.error(`Advisory (${advisory?.code}): ${String(advisory?.message ?? "").replace(/\s+/gu, " ").trim()}`);
      // After the submission the PRD and Spec are immutable and the commit guard refuses them, so uncommitted bytes here could only leave through a cancel or reopen.
      if (["epic", "feature"].includes(profileName)) {
        // C75 G (GW-12): the design review comes first; refused here with its repair, before any State write.
        const reviewRefusal = designReviewSubmitRefusal(dir, { planPath: authority.value.planPath, specPath: authority.value.specPath, featureId: base.activeFeature?.id });
        if (reviewRefusal !== null) { console.error(reviewRefusal); return 2; }
        const uncommittedSources =uncommittedSubmissionSources(dir, authority.value.planPath, authority.value.specPath);
        if (uncommittedSources.length > 0) {
          console.error(`Error: submit-plan refused (PLAN-SUBMIT-UNCOMMITTED): commit these first, because a submitted PRD and Spec can no longer be committed afterwards: ${uncommittedSources.join(", ")}. Then run this command again. Zero State mutation.`);
          return 2;
        }
      }
      const submitSources = inspectSubmissionSources(dir, authority.value, deps);
      if (!submitSources.ok) {
        console.error(`Error: submit-plan refused (${submitSources.code}); ${submitSources.message ?? "restore and validate the authored source before submission."} Zero State mutation.`);
        return 2;
      }
      // C18-2: a null/placeholder verify command is otherwise found late (VEP-NO-COMMAND at the first Verify); warn while it is cheap, never refuse.
      const submitVerifyStatus = readCalibrationVerifyStatus(dir);
      if (submitVerifyStatus.status !== "configured") {
        // G20-19 (Claude greenfield): this line used to name `configure-verify`, which the lifecycle guard refuses while the plan awaits
        // approval; the agent tried it and was blocked. The admitted route sets it together with the phase change after approval.
        console.error(`Warning: submit-plan: the project verify command is ${submitVerifyStatus.status === "missing" ? "missing" : "still the seeded placeholder"}. Set it when implementation starts, in the same step: node <plugin-root>/scripts/pipeline-state.mjs set-phase --phase implementation --verify-command "<project verify command>" (never edit project/pipeline.json directly; GS-10 refuses it). Nothing to do before approval. The submission continues.`);
      }
      const profileSha256 = sha256CanonicalJson(profile.value);
      const expectedPlanSha256 = authority.value.planSha256;
      const expectedSpecSha256 = authority.value.specSha256;
      let submittedAt;
      let submittedBriefing;
      let submittedRigor;
      // Submission does not request a human content acknowledgement.
      // Submission records agent-authored content; human judgement belongs only to final approval.
      const written = psFacadeOps.writeState(dir, undefined, base, {
        transition: (observed) => {
          submittedAt = now();
          const currentSelection = inspectSelectedPlanProfile(dir, observed);
          if (!currentSelection.ok) return currentSelection;
          if (currentSelection.profile !== null && currentSelection.profile !== profileName) {
            return { ok: false, code: "PROFILE-CHANGE-REQUIRES-PO" };
          }
          const transition = submitPlan({
            state: observed,
            expectedStateSha256: sha256CanonicalJson(observed),
            poGateAuthority: authority.value,
            profile: profileName,
            profileSha256,
            by,
            at: submittedAt,
          });
          if (!transition.ok) return transition;
          // H-AC-11 human-legible briefing (PHX-WP-HUMANLEGIBLE-APPROVAL): derived
          // here from the just-bound submission plus the prior approved binding,
          // never from caller-supplied text -- see the closed vocabulary above.
          submittedBriefing = derivePlanApprovalBriefing({
            state: observed,
            featureId: transition.submission.featureId,
            planPath: transition.submission.planPath,
            planSha256: transition.submission.planSha256,
            specPath: transition.submission.specPath,
            specSha256: transition.submission.specSha256,
            profile: transition.submission.profile,
            profileSha256: transition.submission.profileSha256,
          });
          // AC07: derive from owner ports while the ordinary State lock is held.
          // This is an advisory journal, never profile or implementation authority.
          try {
            submittedRigor = collectRigorJournalEntry({ rootDir: dir, state: observed,
              boundary: "plan-submission", selectedProfile: profileName, observedAt: submittedAt });
          } catch (err) {
            return { ok: false, code: typeof err?.message === "string" && /^[A-Z][A-Z0-9-]{2,64}$/u.test(err.message) ? err.message : "PS-STATE-TRANSITION" };
          }
          return { ...transition, state: { ...transition.state, selectedProfile: profileName, updatedAt: submittedAt,
            planApprovalBriefing: submittedBriefing, rigorHistory: [...(observed.rigorHistory ?? []), submittedRigor] } };
        },
        beforeCommit: () => {
          const sourceReadback = inspectSubmissionSources(dir, authority.value, deps);
          if (!sourceReadback.ok) return sourceReadback;
          if (sha256CanonicalJson(sourceReadback) !== sha256CanonicalJson(submitSources)) return { ok: false, code: "PLAN-SUBMIT-SOURCE-DRIFT" };
          const currentSelection = inspectSelectedPlanProfile(dir, base);
          if (!currentSelection.ok) return currentSelection;
          if (currentSelection.profile !== null && currentSelection.profile !== profileName) {
            return { ok: false, code: "PROFILE-CHANGE-REQUIRES-PO" };
          }
          try {
            const rigorReadback = collectRigorJournalEntry({ rootDir: dir, state: base,
              boundary: "plan-submission", selectedProfile: profileName, observedAt: submittedAt });
            if (rigorReadback.entrySha256 !== submittedRigor.entrySha256) return { ok: false, code: "RIGOR-INPUT-STALE" };
          } catch (err) {
            return { ok: false, code: typeof err?.message === "string" && /^RIGOR-[A-Z0-9-]{1,58}$/u.test(err.message) ? err.message : "RIGOR-INPUT-STALE" };
          }
          const nextAuthority = poGateAuthority({ repoRoot: dir });
          const nextProfile = (deps.poGateProfile ?? ((request) => validatePoGateProfileForRepository(request)))({ repoRoot: dir });
          return nextAuthority?.ok
            && JSON.stringify(nextAuthority.value) === JSON.stringify(authority.value)
            && nextProfile?.ok
            && sha256CanonicalJson(nextProfile.value) === profileSha256
            ? { ok: true }
            : { ok: false, code: nextAuthority?.code ?? nextProfile?.code ?? "PLAN-SUBMIT-AUTHORITY-STALE" };
        },
        allowContinuityAdvance: true,
      });
      if (!stateWriteSucceeded(written)) {
        console.error(`Error: submit-plan failed before commit (${written.code}); no submission was recorded.`);
        return 2;
      }
      psFacadeOps.syncNextActionDocs(dir, written.transition.state);
      console.log(`Plan submitted by "${by}" on ${submittedAt}; lifecycle="awaiting-approval".`);
      console.log(`Briefing: ${summarizePlanApprovalBriefing(submittedBriefing)}`);
      // G20-50 (live Claude greenfield 2026-11-07): a draft package needs its seal plan before present-plan; the agent met
      // PSP-NOT-PREPARED, then passed review receipts to prepare-seal (PSP-STALE-REVIEW twice). Name the order once, here.
      try {
        if (readAuthoritySeal(written.transition.state?.continuity?.authority)?.status === "draft") {
          console.log("Next (agent, no PO step): run `prepare-seal` with no arguments (it binds the current PRD and Spec; pass no review receipt to it), then `present-plan --by <name> --review-receipt <each current receipt>`; after the PO's approval `approve-plan` seals the PRD and the Spec. A document edited after prepare-seal needs prepare-seal again.");
        }
      } catch { /* advice only: an unreadable seal never changes the submission */ }
      return 0;
      })();
      const submitRunbook = runbookLine({ pathId: "plan", step: "submit-plan", refused: submitCode !== 0, rootDir: dir });
      if (submitRunbook !== null) (submitCode === 0 ? console.log : console.error)(submitRunbook);
      return submitCode;
    }


    // NVA-G19: withdrawing a current submission is separate from revoking a
    // granted approval. This only creates a cancellation receipt and cannot
    // create or alter an approval.
}

export function handleStateVerb_9(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      if (rest.includes("--dry-run")) {
        // Preview only: nothing below writes state, an audit entry or an invalidation record.
        const previewFlags = parseFlags(rest.filter((token) => token !== "--dry-run"));
        if (isBlank(previewFlags.by)) {
          console.error("Error: reopen-design requires --by <name>.");
          return 2;
        }
        const submission = base.planSubmission;
        const approval = base.planApproval;
        const previewAt = now();
        const transition = reopenPlanDesign({
          state: base,
          expectedStateSha256: sha256CanonicalJson(base),
          by: previewFlags.by,
          at: previewAt,
        });
        const wouldChange = transition.ok === true && transition.replay !== true;
        console.log(JSON.stringify({
          schema: "pipeline.reopen-design-preview.v1",
          dryRun: true,
          wrote: false,
          ok: transition.ok === true,
          code: transition.ok === true ? null : transition.code ?? null,
          wouldChange,
          phase: { current: base.activeFeature?.phase ?? null, after: wouldChange ? "design" : base.activeFeature?.phase ?? null },
          voids: {
            planSubmissionSha256: submission ? sha256CanonicalJson(submission) : null,
            planApprovalPresent: approval !== undefined && approval !== null,
            planApprovalSha256: approval ? sha256CanonicalJson(approval) : null,
            approvalSignaturePresent: Boolean(approval?.designApproval),
            // Receipts and reviews are files bound to the plan hash, not state fields: name the hash they bind to.
            receiptsBoundToPlanSha256: submission?.planSha256 ?? null,
          },
        }, null, 2));
        return 0;
      }
      const by = flags.by;
      if (isBlank(by)) {
        console.error("Error: reopen-design requires --by <name>.");
        return 2;
      }
      // C28 (AC-108): refused before any write, naming the way back to a correction round.
      if (base.continuity?.authority?.result != null) {
        console.error("Error: reopen-design refused (PLAN-REOPEN-RESULT-BOUND); nothing was written. This feature has a bound Implementation Result, so a reopened design could not be submitted again (submit-plan refuses PLAN-SUBMIT-CONTINUITY-BUSY). "
          + "If the human declined the acceptance, rerun the one-shot close with --human-decline \"<the human's literal answer>\" (finish-feature.mjs --one-shot): it records the answer, retires the Result and returns the correction steps without reopening the design.");
        return 2;
      }
      let reopenedAt;
      const written = psFacadeOps.writeState(dir, undefined, base, {
        transition: (observed) => {
          // Only an already-open exact replay may retain the persisted audit
          // timestamp.  A successor approval reopened after a prior audit must
          // bind this invocation's timestamp and current authority objects.
          // Claude greenfield 2026-11-08: a second reopen of a NEW submission printed the first reopen's time.
          const prior = observed.planInvalidation;
          const digestOf = (value) => (value === undefined ? null : sha256CanonicalJson(value));
          const exactReplay = observed.activeFeature?.phase === "design" && observed.planApproved === false
            && typeof prior?.invalidatedAt === "string"
            && prior.invalidatedSubmissionSha256 === digestOf(observed.planSubmission)
            && prior.invalidatedApprovalSha256 === digestOf(observed.planApproval);
          reopenedAt = exactReplay ? prior.invalidatedAt : now();
          const transition = reopenPlanDesign({
            state: observed,
            expectedStateSha256: sha256CanonicalJson(observed),
            by,
            at: reopenedAt,
          });
          return transition.ok && !transition.replay
            ? { ...transition, state: { ...transition.state, updatedAt: reopenedAt } }
            : transition;
        },
      });
      if (!stateWriteSucceeded(written)) {
        console.error(`Error: reopen-design failed before commit (${written.code}); approval authority was not changed.`);
        return 2;
      }
      psFacadeOps.syncNextActionDocs(dir, written.transition.state);
      console.log(written.replay
        ? "Design is already open; zero-write replay accepted."
        : `Design reopened by "${by}" on ${reopenedAt}; lifecycle="draft".`);
      // Late binding: a prepared seal plan of a draft package is voided with the presentation it belonged to; prepare-seal makes a new one.
      if (isDraftAuthority(written.transition.state.continuity) && removeSealPlanFile(dir)) {
        console.log("The prepared seal plan was voided; run prepare-seal again before the next present-plan.");
      }
      const manifestHint = reopenDesignManifestHint(dir, written.transition.state?.activeFeature?.id); if (manifestHint) console.log(manifestHint);
      return 0;
    }

}

export function handleStateVerb_10(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      if (!parseExactFlags(rest, new Set()).ok) {
        console.error("Error: seal-plan-approval accepts no caller arguments.");
        return 2;
      }
      const authority = poGateAuthority({ repoRoot: dir });
      const submission = base.planSubmission;
      if (!authority?.ok || !submission
        || authority.value.planPath !== submission.planPath
        || authority.value.planSha256 !== submission.planSha256
        || authority.value.specPath !== submission.specPath
        || authority.value.specSha256 !== submission.specSha256) {
        console.error(`Error: seal-plan-approval blocked by ${authority?.code ?? "PLAN-APPROVAL-SEAL-AUTHORITY-STALE"}.`);
        return 2;
      }
      const expectedAuthority = authority.value;
      let sealedAt;
      const written = psFacadeOps.writeState(dir, undefined, base, {
        transition: (observed) => {
          sealedAt = now();
          const transition = sealCurrentPlanApproval({
            state: observed,
            expectedStateSha256: sha256CanonicalJson(observed),
          });
          return transition.ok
            ? { ...transition, state: { ...transition.state, updatedAt: sealedAt } }
            : transition;
        },
        beforeCommit: () => {
          const current = poGateAuthority({ repoRoot: dir });
          return current?.ok && sameJson(current.value, expectedAuthority)
            ? { ok: true }
            : { ok: false, code: current?.code ?? "PLAN-APPROVAL-SEAL-AUTHORITY-STALE" };
        },
      });
      if (!stateWriteSucceeded(written)) {
        console.error(`Error: seal-plan-approval refused (${written.code}); PO approval was not changed.`);
        return 2;
      }
      const persisted = readState(dir);
      if (persisted.status !== "ok" || !sameJson(persisted.state, written.transition?.state)) {
        console.error("Error: seal-plan-approval postimage readback failed; inspect persisted State before retry.");
        return 2;
      }
      console.log(`Plan approval audit seal written on ${sealedAt}; current PO approval retained.`);
      return 0;
    }

}

export function handleStateVerb_11(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const parsed = parseGateEstimateSetFlags(rest);
      if (!parsed.ok) {
        console.error("Error: set-gate-estimate requires exactly --id <safe-id> --expected-current-id <absent|safe-id> --feature-id <id> --gate <gate> --object-format <sha1|sha256> --source-oid <hex> --evidence-path <repo-relative-path> --evidence-sha256 <64-lowercase-hex> --min-minutes <integer> --max-minutes <integer> --by coordinator.");
        return 2;
      }
      const request = parsed.value;
      const written = psFacadeOps.writeState(dir, undefined, base, {
        preserveGateEstimate: true,
        transition: (observed) => {
          const inputs = observeGateEstimateInputs(dir, request, deps);
          if (!inputs.ok) return inputs;
          const prepared = prepareGateEstimateMutation(observed, request, {
            observation: inputs.observation,
            evidence: inputs.evidence,
            now: new Date(now()),
          });
          return prepared.ok
            ? { ok: true, state: prepared.state, replay: prepared.zeroWrite === true, code: prepared.code }
            : prepared;
        },
        beforeCommit: () => {
          const inputs = observeGateEstimateInputs(dir, request, deps);
          if (!inputs.ok) return inputs;
          return inputs.observation.objectFormat === request.objectFormat
            && inputs.observation.sourceOid === request.sourceOid
            && inputs.evidence.path === request.evidencePath
            && inputs.evidence.sha256 === request.evidenceSha256
            ? { ok: true }
            : { ok: false, code: "PS-GATE-ESTIMATE-INPUT-DRIFT" };
        },
      });
      if (!stateWriteSucceeded(written)) {
        console.error(`Error: set-gate-estimate refused (${written.code}); no estimate was recorded.`);
        return 2;
      }
      console.log(written.replay
        ? `Gate estimate "${request.id}" already recorded; zero-write replay accepted.`
        : `Gate estimate "${request.id}" recorded for feature "${request.featureId}".`);
      return 0;
    }

}

export function handleStateVerb_12(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      const approvalArgv = [];
      for (let i = 0; i < rest.length; i += 1) {
        if (rest[i] === "--dir" && typeof rest[i + 1] === "string") i += 1; else approvalArgv.push(rest[i]);
      }
      const enterParsed = parseApprovePlanEnterFlags(approvalArgv);
      const enterErr = validateApprovePlanEnterPolicy(enterParsed, base.planSubmission?.profile);
      if (enterErr !== null) { console.error(`Error: approve-plan refused (${enterErr})`); return 2; }
      const selection = inspectSelectedPlanProfile(dir, base);
      if (!selection.ok) { console.error(`Error: approve-plan refused (${selection.code}); approval of a plan cannot retroactively authorize a different selected profile.`); return 2; }
      if (approvalArgv.includes("--design-workflow-approval-request")) { console.error("DWP-APPROVAL-REQUEST-RETIRED: use present-plan --review-receipt"); return 2; }
      if (base.planPresentation?.schema === PLAN_PRESENTATION_DWP_SCHEMA) { console.error("DWP2-INFLIGHT-PRESENTATION-RETIRED: use present-plan --review-receipt"); return 2; }
      const parsedApproval = parseAllowedOptionalFlags(enterParsed.restArgv, new Set(["by", "bootstrap-acknowledgement-receipt", "design-approval-request", "mini-plan-approval-request"]));
      if (!parsedApproval.ok) {
        console.error("Error: approve-plan accepts --by <name>, --bootstrap-acknowledgement-receipt <path>, --mini-plan-approval-request <path>, and --design-approval-request <path> only in the combinations shown by inspect.");
        return 2;
      }
      const approvalFlags = parsedApproval.value;
      const lifecycle = derivePlanLifecycle(base);
      if (!lifecycle.ok || lifecycle.status !== "awaiting-approval"
        || !SHA256_RE.test(lifecycle.submissionSha256 ?? "")) {
        console.error(`Error: approve-plan requires an exact current submitted plan (${lifecycle.code}); run submit-plan first.`);
        return 2;
      }
      const authority = poGateAuthority({ repoRoot: dir });
      const profile = (deps.poGateProfile ?? ((request) => validatePoGateProfileForRepository(request)))({ repoRoot: dir });
      if (
        !authority?.ok
        || typeof authority.value?.planPath !== "string"
        || authority.value.planPath !== base.activeFeature?.planPath
        || !profile?.ok
      ) {
        console.error(`Error: approve-plan blocked by ${authority?.code ?? "PO-GATE-AUTHORITY-INVALID"}; repair the repository-scoped PO profile and single-PRD authority first.`);
        return 2;
      }
      // NVA-STAGINGBOLT-1: independent of submit-plan's own gate (defense in
      // depth -- a submission bound before this bolt existed, or written by
      // any other path, must not be approvable while its authority still
      // resolves inside the onboarding staging directory).
      const approveStagingRefusal = refusePlanAuthorityStagingPath({
        rootDir: dir,
        planPath: authority.value.planPath,
        specPath: authority.value.specPath,
        readFileFn: deps.readFile ?? ((p, enc) => {
          try {
            return readFileSync(p, enc);
          } catch (err) {
            if (deps.poGateAuthority && err.code === "ENOENT") return "";
            throw err;
          }
        }),
      });
      if (!approveStagingRefusal.ok) {
        console.error(`Error: approve-plan blocked by ${approveStagingRefusal.code}: ${approveStagingRefusal.message}`);
        return 2;
      }
      // NVA-R22-PLANSHOWN: attribution, lifecycle-match and authority (above)
      // answer WHO approved, WHICH plan, and whether it is otherwise a valid
      // candidate for approval; this last precondition answers WHETHER it was
      // actually shown to the human first. Checked last (not alongside
      // attribution/lifecycle) so a request invalid for another reason still
      // reports THAT reason, not this one. No override flag -- the PO's
      // universal escape hatch (edit/delete the state file directly, outside
      // this CLI) already covers the case this check must never itself
      // provide a bypass for.
      if (!validPlanPresentation(base.planPresentation)
        || base.planPresentation.submissionSha256 !== lifecycle.submissionSha256) {
        console.error("Error: approve-plan requires a prior present-plan record bound to this exact submission -- an approval of unseen content is refused; run present-plan --by <name> first.");
        return 2;
      }
      const advisorRequired = ["epic", "feature"].includes(base.planSubmission?.profile);
      // Late binding: the approval of a DRAFT package is the seal. It needs the prepared plan for the current revision, and (when a
      // design approval request is signed) a request whose binding covers that plan digest. A sealed or unmarked package skips all of it.
      const sealGate = checkPreparedSealPlan(dir, base);
      if (sealGate.draft) {
        if (sealGate.refusal) { printSealRefusal("approve-plan", sealGate.refusal); return 2; }
        if (advisorRequired && base.planPresentation.designApprovalBinding?.sealPlanSha256 !== sealGate.plan.planSha256) {
          printSealRefusal("approve-plan", sealPlanNotPresentedRefusal());
          return 2;
        }
      }
      let sealRefusal = null, contractRefusal = null;
      let designRead = null;
      if (advisorRequired) {
        if (approvalFlags["design-approval-request"] !== base.planPresentation.designApprovalRequestPath) { console.error("DAB-REQUEST-PATH: use present-plan --review-receipt"); return 2; }
        designRead = observeDesignApprovalRequest({ dir, presentation: base.planPresentation, submission: base.planSubmission, deps });
        if (!designRead.ok) { console.error(designRead.code); return 2; }
      } else if (approvalFlags["design-approval-request"] !== undefined) { console.error("Error: mini-profile refuses design approval request."); return 2; }
      const expectedPlanSha256 = authority.value.planSha256;
      const expectedSpecSha256 = authority.value.specSha256;
      const profileSha256 = sha256CanonicalJson(profile.value);
      const expectedSubmissionSha256 = lifecycle.submissionSha256;
      const approvalMode = (deps.readHumanApprovalMode ?? readHumanApprovalMode)(dir, { spawn: deps.spawn });
      // The global policy is authoritative even for states created before
      // bootstrapAcknowledgementRequired existed.  Otherwise an old-shaped
      // state in a signature repository could accept `--by` and bypass the
      // signed PRD/Spec acknowledgement entirely.
      // A verified bootstrap receipt activates the default signature route as
      // well. Inspection already selects it; approval must enforce the same
      // choice instead of accepting a legacy --by invocation.
      let defaultBootstrapAcknowledgement = null;
      if (!advisorRequired && approvalMode?.mode === "signature" && approvalMode?.scope === "default") {
        try {
          defaultBootstrapAcknowledgement = (deps.observeOnboardingBootstrapPlanApproval ?? observeOnboardingBootstrapPlanApproval)({
            rootDir: dir,
            authority: { planPath: authority.value.planPath, specPath: authority.value.specPath },
            deps,
          });
        } catch { defaultBootstrapAcknowledgement = { status: "unavailable" }; }
      }
      let by = approvalFlags.by, verifiedMini = null;
      const receiptFlag = approvalFlags["bootstrap-acknowledgement-receipt"];
      const miniRequestFlag = approvalFlags["mini-plan-approval-request"];
      const miniChatStartAllowed = !advisorRequired && approvalMode?.mode !== "signature" && receiptFlag === undefined && miniRequestFlag === undefined && !isBlank(by);
      const usesSharedPolicy = !advisorRequired && !miniChatStartAllowed && (
        (approvalMode?.scope === "global"
          && (approvalMode.mode === "signature" || base.bootstrapAcknowledgementRequired === true))
        || (approvalMode?.scope === "default" && approvalMode.mode === "signature"
          && (defaultBootstrapAcknowledgement?.status === "verified" || base.bootstrapAcknowledgementRequired === true || existsSync(join(dir, "project", "critical-human-proof.json"))))
      );
      if (advisorRequired && receiptFlag !== undefined) {
        console.error("Error: the final complete package is the Epic/Feature PO decision; do not supply a bootstrap acknowledgement receipt.");
        return 2;
      }
      if (advisorRequired && miniRequestFlag !== undefined) {
        console.error("Error: epic/feature profile refuses mini-plan approval request; use --design-approval-request.");
        return 2;
      }
      // A global human-approval policy has exactly one policy-selected human
      // decision. This applies to global chat as well as signature: allowing
      // either posture to fall through to legacy `--by` would let an agent
      // skip the acknowledgement receipt entirely after binding.
      if (usesSharedPolicy) {
        if (approvalMode.mode === "signature" && typeof miniRequestFlag === "string" && base.bootstrapAcknowledgementRequired !== true) {
          if (approvalFlags.by !== undefined || receiptFlag !== undefined) {
            console.error("Error: approve-plan --mini-plan-approval-request forbids --by and --bootstrap-acknowledgement-receipt.");
            return 2;
          }
          const mini = observeMiniPlanApproval({ dir, submission: base.planSubmission, authority: authority.value, requestPath: miniRequestFlag, deps, signature: true });
          if (mini.status !== "verified") {
            console.error(`Error: approve-plan requires a verified Ed25519 signature for the exact mini-plan approval request (MINI-PLAN-APPROVAL-${String(mini.status ?? "unavailable").toUpperCase()}).`);
            return 2;
          }
          verifiedMini = mini; by = `verified:${mini.signer.keyReference}`;
        } else {
          let acknowledgement = defaultBootstrapAcknowledgement;
          if (!acknowledgement) try { acknowledgement = (deps.observeOnboardingBootstrapPlanApproval ?? observeOnboardingBootstrapPlanApproval)({ rootDir: dir, authority: { planPath: authority.value.planPath, specPath: authority.value.specPath }, deps }); } catch { acknowledgement = { status: "unavailable" }; }
          const expectedStatus = approvalMode.mode === "signature" ? "verified" : "chat";
          const miniChatReceipt = !advisorRequired && approvalMode.mode === "signature" && acknowledgement?.status === "chat";
          if (typeof receiptFlag !== "string"
            || miniRequestFlag !== undefined
            || ((approvalMode.mode === "signature" && !miniChatReceipt) && approvalFlags.by !== undefined)
            || ((approvalMode.mode === "chat" || miniChatReceipt) && isBlank(approvalFlags.by))) {
            console.error("Error: approve-plan under the shared human-approval policy requires the exact bootstrap receipt or signed mini-plan approval request; signature mode forbids --by, while chat mode requires the PO's explicit actor name.");
            return 2;
          }
          if ((!miniChatReceipt && acknowledgement?.status !== expectedStatus)
            || acknowledgement.receiptPath !== receiptFlag) {
            console.error(`Error: approve-plan requires a current ${approvalMode.mode} bootstrap acknowledgement receipt (${acknowledgement?.status ?? "unavailable"}); a stale, foreign, or chat/signature-mismatched receipt is refused.`);
            return 2;
          }
          if (approvalMode.mode === "signature" && !miniChatReceipt) by = `verified:${acknowledgement.signer.keyReference}`;
        }
      } else if (!(advisorRequired && approvalMode?.mode === "signature")
        && (isBlank(by) || receiptFlag !== undefined || miniRequestFlag !== undefined)) {
        if (isBlank(by)) {
          console.error('Error: approve-plan requires --by <name> (non-empty) -- an unattributed approval is refused.');
          return 2;
        }
        if (receiptFlag !== undefined || miniRequestFlag !== undefined) {
          console.error("Error: this repository has no active shared-policy bootstrap or mini-plan signature route; do not supply an unrelated receipt or request.");
          return 2;
        }
      }
      let designApproval = null;
      if (advisorRequired) {
        if (approvalMode?.mode === "signature") {
          designRead = observeDesignApprovalRequest({ dir, presentation: base.planPresentation, submission: base.planSubmission, deps, signature: true });
          if (!designRead.ok) { console.error(designRead.code); return 2; }
          by = `verified:${designRead.signer.keyReference}`;
        } else if (approvalMode?.mode === "chat") {
          const challenge = `approve-${designRead.bindingSha256.slice(0, 12)}`;
          const confirmed = approvalMode.scope === "global" && approvalMode.source === "pipeline.user.yaml"
            ? { ok: true } // ADR0076: --by attributes the already selected explicit chat decision; no second TTY ceremony.
            : psFacadeOps.confirmStateCompanionApproval({ summaryLines: ["FINAL DESIGN APPROVAL", JSON.stringify(designRead.request.binding, null, 2), `actor: ${by}`, `confirmation value: ${challenge}`], expected: challenge, dependencies: deps });
          if (!confirmed.ok) { console.error(confirmed.code); return 2; }
        } else { console.error("DAB-APPROVAL-MODE-UNAVAILABLE"); return 2; }
        designApproval = { schema: "pipeline.design-approval.v1", mode: approvalMode.mode, approvedBy: by, approvedAt: now(), bindingSha256: designRead.bindingSha256,
          intentSha256: designRead.intentSha256, proofSha256: designRead.proofSha256 ?? null, proof: designRead.proof ?? null };
      }
      // `approveSubmittedPlan` deliberately validates its approval envelope with
      // an exact key set.  Keep that strong historical schema intact and carry
      // the weaker global-chat basis in an adjacent, explicit record instead.
      const globalChat = committedGlobalChatHumanApproval(dir, deps);
      const recordMiniChatAttribution = !advisorRequired && !by.startsWith("verified:") && (globalChat || miniChatStartAllowed);
      let approvedAt;
      let acceptedCapture = null;
      let adrPlan = null, adrPublished = null; // C72 W2-P B29: the chosen ADR drafts the signed design binds are published inside this one transaction
      const written = psFacadeOps.writeState(dir, undefined, base, {
        transition: (observed) => {
          approvedAt = now();
          if (advisorRequired) {
            adrPlan = chosenAdrTargets(dir, designRead.request.binding.sources);
            if (!adrPlan.ok) return { ok: false, code: adrPlan.code };
            // C72 W3-P2 (B7): the dependencies the approved design declares enter the boundary policy as module-pair entries, one more target of the same bound transaction.
            const pairs = designApprovalPolicyTarget(dir, authority.value.planPath);
            if (!pairs.ok) return { ok: false, code: pairs.code };
            if (pairs.target) adrPlan = { ...adrPlan, targets: [...adrPlan.targets, pairs.target] };
          }
          // The apply step: under the State writer lock, re-read the PRD, Spec and design input and refuse on any byte that differs from the plan.
          let sealedContinuity = null;
          if (sealGate.draft) {
            const seal = readAuthoritySeal(observed.continuity?.authority);
            const docs = seal.status === "draft" ? currentSealDocuments(dir, seal) : null;
            const recheck = docs === null
              ? { ok: false, code: "PSP-PLAN-STALE", reason: "the package is no longer a draft", exits: ["prepare-seal"], repair: "run prepare-seal again" }
              : docs.ok
                ? checkSealPlanForApply({ plan: sealGate.plan, authority: observed.continuity.authority, featureId: observed.continuity.featureId, revision: observed.continuity.revision, documents: docs.documents })
                : docs;
            if (!recheck.ok) { sealRefusal = recheck; return { ok: false, code: recheck.code }; }
            sealedContinuity = { ...observed.continuity, revision: observed.continuity.revision + 1, authority: sealedAuthorityFromPlan(sealGate.plan) };
          }
          const transition = approveDesignSubmittedPlan({
            state: observed,
            expectedStateSha256: sha256CanonicalJson(observed),
            expectedSubmissionSha256,
            authority: authority.value,
            profileSha256,
            by,
            at: approvedAt,
            binding: designRead?.request.binding ?? null,
            approval: designApproval,
          });
          if (transition.ok && advisorRequired) {
            try {
              const made = createAcceptedDeliveryContractEnvelope({repositoryFingerprint:authority.value.repositoryFingerprint,featureId:base.planSubmission.featureId,manifestPath:`specs/${base.planSubmission.featureId}/lifecycle.json`,submission:base.planSubmission,approval:transition.approval,request:designRead.request,policyBinding:acceptedContractPolicyBinding(dir,designRead.request,approvalMode.mode)});
              if (!made.ok) return made;
              acceptedCapture = prepareAcceptedContractCapture({state:observed,expectedStateSha256:sha256CanonicalJson(observed),approval:transition.approval,envelope:made.envelope});
              if (!acceptedCapture.ok) return acceptedCapture;
              transition.state = acceptedCapture.state; transition.approval = acceptedCapture.state.planApproval;
            } catch (error) { if (typeof error?.candidatePath === "string") contractRefusal = error.message; return {ok:false,code:"CAC-SOURCE-UNAVAILABLE"}; }
          }
          return transition.ok
            ? {
              ...transition,
              state: {
                ...transition.state,
                ...(sealedContinuity === null ? {} : { continuity: sealedContinuity }),
                updatedAt: approvedAt,
                ...(recordMiniChatAttribution
                  ? { planApprovalAttribution: chatAttributionRecord({ kind: "plan", by }) }
                  : {}),
                ...(verifiedMini ? { miniPlanApproval: buildMiniPlanApprovalRecord({ mini: verifiedMini, by, approvedAt }) } : {}),
              },
            }
            : transition;
        },
        beforeCommit: () => {
          const observed = poGateAuthority({ repoRoot: dir });
          const observedProfile = (deps.poGateProfile ?? ((request) => validatePoGateProfileForRepository(request)))({ repoRoot: dir });
          const currentMode = (deps.readHumanApprovalMode ?? readHumanApprovalMode)(dir, { spawn: deps.spawn });
          const finalPackageStillValid = !advisorRequired || (() => {
            if (currentMode?.mode !== approvalMode?.mode) return false;
            const current = observeDesignApprovalRequest({ dir, presentation: base.planPresentation, submission: base.planSubmission, deps, signature: designApproval.mode === "signature" });
            return current.ok && current.bindingSha256 === designApproval.bindingSha256 && current.intentSha256 === designApproval.intentSha256
              && (designApproval.mode === "chat" || current.proofSha256 === designApproval.proofSha256);
          })();
          return finalPackageStillValid && observed?.ok
            && JSON.stringify(observed.value) === JSON.stringify(authority.value)
            && observedProfile?.ok
            && sha256CanonicalJson(observedProfile.value) === profileSha256
            ? { ok: true }
            : { ok: false, code: observed?.code ?? "PO-GATE-AUTHORITY-STALE" };
        },
        // The seal moves `continuity.authority` from the draft to the bound shape in this one transaction (revision + 1).
        ...(sealGate.draft ? { allowContinuityAdvance: true } : {}),
        sourceCompanionCapture: () => acceptedCapture,
        sourceCompanionMaterialization: () => adrPlan,
        afterValidation: ({ lock } = {}) => {
          if (adrPlan?.targets?.length) {
            const out = publishChosenAdrs({ dir, lock, targets: adrPlan.targets, seal: sCtx.sealRetainedCompanion });
            if (!out.ok) return { ok: false, code: out.code };
            adrPublished = out;
          }
          // `rollback` is run by the State writer itself when its own write is refused before commit, inside the companion write (a catalogue reads the effects back before this call returns).
          if (!acceptedCapture) return {ok:true,rollback:adrPublished?.rollback};
          const stored = (deps.persistAcceptedContractEnvelope ?? psFacadeOps.persistAcceptedContractEnvelope)({dir,path:acceptedCapture.path,sha256:acceptedCapture.sha256,envelope:acceptedCapture.envelope});
          if (stored?.ok && stored.path === acceptedCapture.path && stored.sha256 === acceptedCapture.sha256) return {ok:true,externalMutation:stored.externalMutation === true,rollback:adrPublished?.rollback};
          adrPublished?.rollback(); adrPublished = null;
          return {ok:false,code:stored?.code ?? "CAC-CAPTURE-READBACK",externalMutation:stored?.externalMutation === true};
        },
        requirePhysicalReadback: true,
      });
      if (!stateWriteSucceeded(written)) {
        if (sealRefusal !== null) { printSealRefusal("approve-plan", sealRefusal); console.error("No approval was recorded and nothing was sealed."); return 2; }
        if (contractRefusal !== null) {
          console.error(`Error: approve-plan failed before commit (${written.code}): ${contractRefusal}; no approval was recorded.`);
          console.error("The signature binds that commit, so a new commit needs a new request: commit the file, run present-plan again, and the PO signs the new request. present-plan of this build checks this before a request exists.");
          return 2;
        }
        console.error(`Error: approve-plan authority or v2 transition failed before commit (${written.code}); no approval was recorded.`);
        return 2;
      }
      if (sealGate.draft) {
        removeSealPlanFile(dir);
        console.log(`PRD and Spec sealed in this approval (seal plan ${sealGate.plan.planSha256.slice(0, 12)}...); the lock and reopen-design apply from now on.`);
      }
      const aggregateArchitecture=inspectApprovedDesignDecisionBindings({rootDir:dir,area:'architecture'});
      const aggregateModel=inspectApprovedDesignDecisionBindings({rootDir:dir,area:'model-policy'});
      if(!aggregateArchitecture.ok || !aggregateModel.ok) {
        const recheckCode = aggregateArchitecture.code ?? aggregateModel.code ?? 'DDB-RECHECK';
        console.error(`Plan approval was committed, but aggregate design binding recheck is incomplete (${recheckCode}); no aggregate authority is inferred.`);
        console.error(`This is NOT a successful approval yet: materialize-architecture and set-phase implementation will refuse until it is repaired. Repair: ${entryGateRepair(recheckCode) ?? `run node <plugin-root>/scripts/check-po-gate-authority.mjs --root <root> for the cause of ${recheckCode}`}. Do not continue to set-phase before that.`);
      } else if(aggregateModel.required) {
        const modelDecision=readApprovedDesignDecisionBindingsHandle(aggregateModel.handle);
        if(!modelDecision.ok) console.error(`Plan approval was committed, but model-policy recheck failed (${modelDecision.code}); model authority is unavailable.`);
        else if(modelDecision.modelRequest) {
          const retained=retainApprovedDesignModelPolicyReference(aggregateModel.handle);
          if(!retained.ok) console.error(`Plan approval was committed, but durable model-policy reference retention failed (${retained.code}); model authority is unavailable.`);
          else {
            const requestPath=written.transition.state.planPresentation.designApprovalRequestPath;
            const requestFile=physicalRebindFile(dir,requestPath);
            const request=requestFile ? readPhysicalScratchJson(dir,requestPath) : null;
            let sealed=!!requestFile && !!request && Array.isArray(request.binding?.reviewReceipts);
            const sealedPaths=new Map();
            const sealRetained=(path,expectedSha)=>{
              const retainedFile=physicalRebindFile(dir,path);
              if(!retainedFile || retainedFile.sha256!==expectedSha) { sealed=false; return; }
              if(sealedPaths.has(path)) { if(sealedPaths.get(path)!==expectedSha) sealed=false; return; }
              sCtx.sealRetainedCompanion(path,retainedFile.bytes);
              sealedPaths.set(path,expectedSha);
            };
            if(sealed) {
              sealRetained(`project/design-approval-evidence/${requestFile.sha256}.json`,requestFile.sha256);
              for(const receipt of request.binding.reviewReceipts) sealRetained(`project/design-approval-evidence/${receipt.sha256}.json`,receipt.sha256);
              sealRetained(retained.referencePath,retained.referenceSha256);
            }
            if(!sealed) console.error("Plan approval was committed, but retained model-policy effects did not pass companion readback sealing.");
          }
        }
      }
      psFacadeOps.syncNextActionDocs(dir, written.transition.state);
      console.log(`Plan approved by "${by}" on ${approvedAt}; lifecycle="approved".`);
      // G20-32 (Claude greenfield): this line named only set-phase. set-phase then refused with an adoption text, and the session took
      // the brownfield adoption route (signatures, two override ceremonies, about eight PO terminal commands). An approved greenfield
      // design package is materialized by the agent first; say so here, with no PO step in between.
      let approvedDesignStatus = null;
      try {
        approvedDesignStatus = (deps.architectureDesignAfterApproval ?? ((root) => inspectArchitectureDesign(root, undefined, {
          gitCandidate: deps.gitCandidate,
          trustedAdvisorExecutablePath: deps.trustedAdvisorExecutablePath,
          verifyReadinessExecution: deps.verifyDesignReadinessHostExecution,
        })))(dir)?.status ?? null;
      } catch { approvedDesignStatus = null; }
      if (!enterParsed.enterImplementation) {
        if (approvedDesignStatus === "materialization-required") {
          console.log('Next (agent, no PO step): run `pipeline-state.mjs materialize-architecture`, then `set-phase --phase implementation`. (Or one-shot: `pipeline-state.mjs enter-implementation [--verify-command "<cmd>"]` — takes no `--by` flag.) The approved design package is the architecture decision; never take the architecture-adoption route for it.');
        } else {
          console.log('Next: implementation writes remain refused until you run `set-phase --phase implementation` -- approval and implementation-start are separate deliberate acts.');
        }
      }
      // H-AC-11 human-legible briefing (PHX-WP-HUMANLEGIBLE-APPROVAL): the
      // gate presentation shows the same closed-vocabulary briefing derived
      // and persisted at submit-plan time -- never raw digests/paths alone --
      // so the approver sees, in words, exactly what this approval binds.
      const approvedBriefing = written.transition?.state?.planApprovalBriefing;
      console.log(validPlanApprovalBriefing(approvedBriefing)
        ? `Briefing: ${summarizePlanApprovalBriefing(approvedBriefing)}`
        : "Briefing: not available (submission predates the human-legible approval briefing).");
      return enterParsed.enterImplementation ? exitContinuityCompanionScope(() => psFacadeOps.run(["enter-implementation", ...(enterParsed.verifyCommand !== null ? ["--verify-command", enterParsed.verifyCommand] : [])], deps)) : 0;
    }
}

export function handleStateVerb_25(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  
      return runApproveCriticAcknowledgement({ dir, rest, base, now, deps });
}

export function handleStateVerb_26(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  
      return runApproveSpecAddendum({ dir, rest, base, now, deps });
}
