// SPDX-License-Identifier: SUL-1.0
/**
 * C71 F (ADR-0024 addendum 2026-11-29): the high-risk Critic (Opus, effort max) is selected ONLY by a critical zone that the SIGNED Spec declares and the reviewed
 * diff touches; a trigger (T1 to T4), a guardrail touch or a risk class alone selects the normal Critic (Sonnet, effort high on Claude).
 *
 * The declaration is the Spec section `## Critical zones`: one bullet per zone, "`<repository-relative path glob>` — <one-line reason>" (the separator is an em dash,
 * an en dash, a hyphen or a colon). The agent can add no zone without a new signature (ADR-0095), so the zones are read from the BOUND Spec bytes: the file the plan
 * approval names in the project state, read from the candidate commit (a git object, never the working tree) and accepted only when its digest equals the signed one.
 * Every doubt (no approval, an unreadable state, a digest that differs, an unreadable or malformed bullet) resolves to "no zone": the normal Critic.
 *
 * Pure functions; the caller supplies the parsed state and a reader for the candidate's bytes.
 */
import { createHash } from "node:crypto";

const MAX_ZONES = 32;
const MAX_GLOB_LENGTH = 200;
const DIGEST = /^[a-f0-9]{64}$/u;
/** The closed glob alphabet: path characters plus `*` and `?`. Anything else (braces, classes, negation, backslashes, drive letters) is not a glob this reader matches. */
const GLOB_CHARS = /^[A-Za-z0-9._@+=,/*?-]+$/u;
const BULLET = /^`([^`]+)`\s*(?:—|–|--|-|:)\s*(\S.*?)\s*$/u;
const EFFORT_LADDER = Object.freeze(["low", "medium", "high", "xhigh", "max"]);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The position of an effort on the ladder low < medium < high < xhigh < max; -1 for a value outside it (no ordering is claimed for it). */
export function effortRank(effort) {
  return typeof effort === "string" ? EFFORT_LADDER.indexOf(effort.trim().toLowerCase()) : -1;
}

/** True for a Claude Opus model name: the alias `opus` or a full id such as `claude-opus-4-1`. */
export function isOpusModel(model) {
  return typeof model === "string" && /(?:^|[^a-z])opus(?![a-z])/iu.test(model);
}

/** A glob is admitted when it is repository-relative, bounded and inside the closed alphabet. */
export function isAdmittedGlob(glob) {
  if (typeof glob !== "string" || glob.length === 0 || glob.length > MAX_GLOB_LENGTH || !GLOB_CHARS.test(glob)) return false;
  if (glob.startsWith("/") || glob.startsWith("./")) return false;
  return !glob.split("/").some((segment) => segment === "..");
}

/** The regular expression of an admitted glob: `*` and `?` stay inside one path segment, `**` crosses segments, a trailing `/` means everything below. */
export function globToRegExp(glob) {
  const text = glob.endsWith("/") ? `${glob}**` : glob;
  let out = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "*") {
      if (text[index + 1] === "*") {
        const slash = text[index + 2] === "/";
        index += slash ? 2 : 1;
        out += slash ? "(?:.*/)?" : ".*";
      } else out += "[^/]*";
    } else if (char === "?") out += "[^/]";
    else out += char === "." || char === "+" ? `\\${char}` : char;
  }
  return new RegExp(`^${out}$`, "u");
}

/**
 * The zones a Spec text declares. `zones` holds only well-formed bullets; every other bullet of the section is listed in `invalid` and declares nothing.
 * Comments and fenced code are ignored, so the template's explanation never reads as a declaration.
 */
export function parseCriticalZones(text) {
  const zones = [], invalid = [];
  if (typeof text !== "string") return { zones, invalid };
  let inSection = false, fenced = false;
  for (const line of text.replace(/<!--[\s\S]*?-->/gu, "").split(/\r?\n/u)) {
    if (/^\s{0,3}(?:```|~~~)/u.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/u.exec(line);
    if (heading !== null) {
      if (heading[1].length <= 2) inSection = heading[1].length === 2 && heading[2].toLowerCase() === "critical zones";
      continue;
    }
    const bullet = inSection ? /^\s{0,3}[-*+]\s+(\S.*)$/u.exec(line) : null;
    if (bullet === null) continue;
    const parts = BULLET.exec(bullet[1].trim());
    if (parts === null || !isAdmittedGlob(parts[1]) || zones.length >= MAX_ZONES) { invalid.push(bullet[1].trim().slice(0, 160)); continue; }
    zones.push({ glob: parts[1], reason: parts[2] });
  }
  return { zones, invalid };
}

/** The Spec (path and digest) the plan approval of the project state binds, or null. Plan approval v8/v9 carry it in the design approval binding, v4 as the gate digest. */
export function boundSpecOfState(state, fallbackSpecPath = null) {
  if (!isObject(state) || state.planApproved !== true || !isObject(state.planApproval)) return null;
  const spec = state.planApproval.designApprovalBinding?.sources?.spec;
  if (isObject(spec) && typeof spec.path === "string" && spec.path !== "" && !spec.path.startsWith("/") && DIGEST.test(spec.sha256)) return { path: spec.path, sha256: spec.sha256 };
  const gate = state.planApproval.poGateAuthority?.specSha256;
  if (typeof fallbackSpecPath === "string" && fallbackSpecPath !== "" && DIGEST.test(gate)) return { path: fallbackSpecPath, sha256: gate };
  return null;
}

/**
 * The critical zones of the signed Spec. `readBlob(path)` returns the candidate commit's bytes of that path (or throws / returns null).
 * status: "declared" (at least one well-formed zone), "none" (the signed Spec declares none), "no-binding" (no usable plan approval) or "drift" (the bytes at the
 * candidate are not the signed bytes, or are unreadable: nothing in them is trusted).
 */
export function readSignedSpecZones({ state, readBlob, fallbackSpecPath = null }) {
  const bound = boundSpecOfState(state, fallbackSpecPath);
  if (bound === null) return { status: "no-binding", specPath: null, zones: [], invalid: [] };
  let bytes = null;
  try { bytes = readBlob(bound.path); } catch { bytes = null; }
  if (!Buffer.isBuffer(bytes) || sha256(bytes) !== bound.sha256) return { status: "drift", specPath: bound.path, zones: [], invalid: [] };
  const { zones, invalid } = parseCriticalZones(bytes.toString("utf8"));
  return { status: zones.length === 0 ? "none" : "declared", specPath: bound.path, specSha256: bound.sha256, zones, invalid };
}

/** The declared zones the changed paths touch, each with the paths it matched. */
export function zonesTouched(zones, changedPaths) {
  const paths = changedPaths.map((path) => String(path).replaceAll("\\", "/"));
  return zones.map((zone) => ({ ...zone, paths: paths.filter((path) => globToRegExp(zone.glob).test(path)) })).filter((zone) => zone.paths.length > 0);
}

/** Why a high-risk Critic is not selected, in the words the refusals print. */
function statusSentence(signed) {
  if (signed.status === "no-binding") return "The project state carries no approved plan that binds a Spec, so no zone is signed.";
  if (signed.status === "drift") return `The bytes of ${signed.specPath} at the candidate are not the signed bytes, so nothing in them counts as signed.`;
  if (signed.status === "none") return `The signed Spec ${signed.specPath} declares no critical zone.`;
  return `No zone of the signed Spec ${signed.specPath} (${signed.zones.map((zone) => zone.glob).join(", ")}) is touched by the reviewed diff.`;
}

/**
 * The preflight's refusal of a requested Critic route, or null. `highRisk` is the zone selection (true only for a signed, touched zone); `normalEffort` the effort of
 * the registered critic_normal cell. An Opus route needs the zone; any other route may not run above the normal cell's effort.
 */
export function criticRouteRefusal({ highRisk, signed, model, effort, normalEffort }) {
  if (highRisk) return null;
  if (isOpusModel(model)) {
    const reason = `The requested Critic route ${model} is the high-risk Critic, and only the signed Spec selects it: the Spec bound to the plan approval must carry a "## Critical zones" section (one bullet per zone: a repository-relative path glob and a one-line reason) with a zone the reviewed diff touches. ${statusSentence(signed)} Repair: dispatch the normal Critic (Sonnet at effort ${normalEffort ?? "high"}), or add the zone to the Spec through a new plan approval.`;
    return { code: "CDP-CRITIC-HIGH-RISK-NO-ZONE", reason };
  }
  if (effortRank(effort) > effortRank(normalEffort) && effortRank(normalEffort) >= 0) {
    const reason = `The requested Critic effort ${effort} is above the route cell of the normal Critic (effort ${normalEffort}); a higher effort belongs only to the high-risk Critic, which the signed Spec selects through a "## Critical zones" zone the diff touches. ${statusSentence(signed)} Repair: dispatch at effort ${normalEffort} or lower.`;
    return { code: "CDP-CRITIC-EFFORT-ABOVE-ROUTE", reason };
  }
  return null;
}
