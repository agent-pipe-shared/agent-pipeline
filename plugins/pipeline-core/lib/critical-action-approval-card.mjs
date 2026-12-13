// SPDX-License-Identifier: SUL-1.0
/**
 * C30I-S5 (AC-112, queue C30-20): the plain-language card that opens the attended signature confirmation of
 * `po-human-approval.mjs authorize-critical`, above the unchanged evidence lines and hashes. C30J-J12 adds the same card for the two
 * ceremonies that go through `sign-intent` (the guard-override signature digest and the design approval) as `signingCeremonyCard`.
 *
 * Pure and read-only: it is built ONLY from values the request already holds (the kind, the candidate commit and tree, the expiry, the
 * feature id and the subject preimage when `--subject` or a kind builder supplied one). It reads nothing, runs no git command and changes no
 * bound field: the request, the approval intent, its digest, the subject preimage and the proof are not its business.
 *
 * A fact the request does not hold is left out of the card, never guessed: every preimage field is rendered only when it is a single-line
 * string (or a list of them), and a sentence that needs a missing fact is dropped or says that the confirmation does not show it.
 *
 * Localization follows the existing frame mechanism of the confirmation (`humanFacingLanguage`, `en` or `de`; anything else is English);
 * names, paths, ids and hashes are data and are never translated.
 */
import { criticDispositionSentence } from "./close-critic-disposition.mjs";
import { validatePrMergeBinding } from "./pr-merge-core.mjs";

/** The fixed line that ends the card, so a reader (and a test) can tell the card from the evidence lines that follow it. */
export const CARD_END_LINE = "-----";

const LABELS = Object.freeze({
  en: ["WHAT YOU ARE SIGNING:", "WHY YOU ARE ASKED NOW:", "WHAT THIS ALLOWS, AND UNTIL WHEN:", "WHAT THIS DOES NOT ALLOW:", "IF YOU DECLINE:", "HOW TO READ THE LINES BELOW:"],
  de: ["WAS SIE UNTERSCHREIBEN:", "WARUM JETZT GEFRAGT WIRD:", "WAS DAS ERLAUBT, UND BIS WANN:", "WAS DAS NICHT ERLAUBT:", "WENN SIE ABLEHNEN:", "SO LESEN SIE DIE ZEILEN DARUNTER:"],
});

const MONTHS = Object.freeze({
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  de: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
});

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** A string that is safe to put in one card line: non-empty, bounded, no control character. */
const line = (value) => (typeof value === "string" && value.length > 0 && value.length <= 300 && !/[\u0000-\u001f\u007f]/u.test(value) ? value : null);
const short = (oid) => (typeof oid === "string" ? oid.slice(0, 12) : "");
const list = (value) => (Array.isArray(value) ? value : []);
const plural = (count, one, many) => (count === 1 ? one : many);

// C66-LOCALTIME: zone names that ARE UTC; for them the local rendering would only repeat the UTC one.
const UTC_ZONE_NAMES = new Set(["UTC", "Etc/UTC", "Etc/GMT", "GMT", "Etc/Universal", "Universal", "Etc/Zulu", "Zulu", "Etc/UCT", "UCT"]);
const IANA_ZONE = /^[A-Za-z][A-Za-z0-9_+\-]*(?:\/[A-Za-z0-9_+\-]+){0,2}$/u;

/** The machine's own IANA time zone as the runtime resolves it (TZ, /etc/localtime, the Windows setting), or null. */
export function systemTimeZone() {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === "string" && IANA_ZONE.test(zone) ? zone : null;
  } catch { return null; }
}

/** Wall-clock parts of `at` in `timeZone`, with the offset that zone has at that instant (so daylight saving is right), or null. */
function zonedParts(at, timeZone) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "longOffset",
    }).formatToParts(at).map((part) => [part.type, part.value]));
    const offset = parts.timeZoneName === "GMT" ? "UTC+00:00" : String(parts.timeZoneName).replace(/^GMT/u, "UTC");
    const month = Number(parts.month) - 1;
    if (!/^UTC[+-]\d{2}:\d{2}$/u.test(offset) || !(month >= 0 && month <= 11)) return null;
    return { day: Number(parts.day), month, year: Number(parts.year), clock: `${parts.hour}:${parts.minute}`, offset };
  } catch { return null; }
}

/**
 * The expiry as the human reads it: the local wall-clock time of this machine (zone name and offset stated), then the fixed-format UTC
 * rendering and the stored ISO value, which stay identical on every machine. C66-LOCALTIME: before this, only UTC was shown, which never
 * matched the PO's clock. A UTC machine, an unknown zone or an unreadable time shows the UTC rendering alone, never a guessed local time.
 */
function expiryText(language, iso, timeZone = systemTimeZone()) {
  const parsed = Date.parse(iso);
  const stored = line(iso) ?? "unknown";
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== iso) return stored;
  const at = new Date(parsed);
  const clock = `${String(at.getUTCHours()).padStart(2, "0")}:${String(at.getUTCMinutes()).padStart(2, "0")}`;
  const month = MONTHS[language][at.getUTCMonth()];
  const utc = language === "de"
    ? `${at.getUTCDate()}. ${month} ${at.getUTCFullYear()}, ${clock} Uhr UTC (gespeichert als ${stored})`
    : `${at.getUTCDate()} ${month} ${at.getUTCFullYear()}, ${clock} UTC (stored as ${stored})`;
  if (typeof timeZone !== "string" || !IANA_ZONE.test(timeZone) || UTC_ZONE_NAMES.has(timeZone)) return utc;
  const local = zonedParts(at, timeZone);
  if (local === null) return utc;
  const localMonth = MONTHS[language][local.month];
  return language === "de"
    ? `${local.day}. ${localMonth} ${local.year}, ${local.clock} Uhr Ortszeit (${timeZone}, ${local.offset}), entspricht ${utc}`
    : `${local.day} ${localMonth} ${local.year}, ${local.clock} local time (${timeZone}, ${local.offset}), which is ${utc}`;
}

/** "id1 (minor), id2 (minor) and 4 more" -- bounded, so a long list never floods the card. */
function boundedList(language, entries, limit = 10) {
  const shown = entries.slice(0, limit).join(", ");
  const rest = entries.length - limit;
  return rest > 0 ? `${shown} ${language === "de" ? "und" : "and"} ${rest} ${language === "de" ? "weitere" : "more"}` : shown;
}

// Each kind: (facts, language) -> { what, why, allows, limits, closed }. `facts` is { commit, tree, feature, subject } with `subject` the preimage or null.
// Sentences are chosen with `de ? ... : ...` so the English and German of one idea sit next to each other.
const SPECS = Object.freeze({
  push: (f, de) => {
    const remote = line(f.subject?.remote); const destination = line(f.subject?.destination);
    const target = [remote === null ? null : (de ? `an das Remote "${remote}"` : `to remote "${remote}"`), destination === null ? null : (de ? `auf den Ziel-Ref "${destination}"` : `to destination ref "${destination}"`)].filter(Boolean).join(", ");
    const pm = validatePrMergeBinding(f.subject?.prMerge) ? f.subject.prMerge : null;
    const mergeWhat = pm === null ? "" : (de ? ` sowie das Mergen des PR in Zielbranch "${pm.baseRef}" (Methode: ${pm.mergeMethod}, Remote-Branch löschen: ${pm.deleteRemoteBranch})` : ` plus PR merge into base ref "${pm.baseRef}" (method: ${pm.mergeMethod}, delete remote branch: ${pm.deleteRemoteBranch})`);
    const mergeAllows = pm === null ? "" : (de ? ` Zusätzlich darf der Agent den zugehörigen Pull Request in "${pm.baseRef}" per ${pm.mergeMethod} mergen (Remote-Branch löschen: ${pm.deleteRemoteBranch}; kein lokaler Checkout-Wechsel).` : ` Additionally, this approves merging the pull request into "${pm.baseRef}" via ${pm.mergeMethod} (delete remote branch: ${pm.deleteRemoteBranch}; no local checkout switch).`);
    const mergeLimits = pm === null ? "" : (de ? " Ein anderer PR-Zielbranch, eine andere Merge-Methode oder ein anderer Repository-Fingerabdruck ist nicht abgedeckt." : " Another PR base ref, merge method or repository fingerprint is not covered.");
    const hidden = remote === null || destination === null
      ? (de ? " Diese Bestätigung zeigt das Remote oder den Ziel-Ref nicht an; sie sind nur im Subject-Digest unten gebunden." : " This confirmation does not show the remote or the destination ref; they are only bound inside the subject digest below.")
      : "";
    return {
      what: de ? `Ein Push des Commits ${short(f.commit)} (Feature ${f.feature})${target === "" ? "" : ` ${target}`}${mergeWhat}.${hidden}` : `A push of commit ${short(f.commit)} (feature ${f.feature})${target === "" ? "" : ` ${target}`}${mergeWhat}.${hidden}`,
      why: de ? "Das Push-Gate (GIT-05, ADR-0061) lässt einen Push nur mit einer Freigabe zu, die genau für diesen Commit signiert wurde." : "The push gate (GIT-05, ADR-0061) admits a push only with an approval signed for exactly this commit.",
      allows: (de ? "Der Agent darf genau diesen Commit pushen; der Push-Guard prüft die signierte Freigabe gegen Commit, Remote und Ziel-Ref." : "The agent may push exactly this commit; the push guard checks the signed approval against the commit, the remote and the destination ref.") + mergeAllows,
      limits: (de ? "Ein anderer Commit, ein anderes Remote oder ein anderer Ziel-Ref ist nicht abgedeckt." : "A push of any other commit, to any other remote or destination ref, is not covered.") + mergeLimits,
      closed: de ? "der Push bleibt ohne Freigabe" : "the push stays without approval",
    };
  },
  deploy: (f, de) => ({
    what: de ? `Ein Deploy des Commits ${short(f.commit)} (Feature ${f.feature}).` : `A deploy of commit ${short(f.commit)} (feature ${f.feature}).`,
    why: de ? "Ein Deploy kann eine Wirkung nach außen auslösen; solche Aktionen brauchen eine signierte Freigabe des genauen Commits (ADR-0061)." : "A deploy can create an external effect; such an action needs a signed approval of the exact commit (ADR-0061).",
    allows: de ? "Der Agent darf genau diesen Commit deployen, so wie der Subject-Digest unten ihn bindet." : "The agent may deploy exactly this commit, as the subject digest below binds it.",
    limits: de ? "Ein anderer Commit, ein anderes Ziel oder eine andere Art von Aktion ist nicht abgedeckt." : "Any other commit, target or kind of action is not covered.",
    closed: de ? "der Deploy bleibt ohne Freigabe" : "the deploy stays without approval",
  }),
  publication: (f, de) => ({
    what: de ? `Eine Veröffentlichung des Commits ${short(f.commit)} (Feature ${f.feature}).` : `A publication of commit ${short(f.commit)} (feature ${f.feature}).`,
    why: de ? "Eine Veröffentlichung kann eine Wirkung nach außen auslösen; solche Aktionen brauchen eine signierte Freigabe des genauen Commits (ADR-0061, ADR-0075)." : "A publication can create an external effect; such an action needs a signed approval of the exact commit (ADR-0061, ADR-0075).",
    allows: de ? "Der Agent darf genau diesen Commit veröffentlichen, so wie der Subject-Digest unten ihn bindet." : "The agent may publish exactly this commit, as the subject digest below binds it.",
    limits: de ? "Ein anderer Commit, ein anderes Ziel oder eine andere Art von Aktion ist nicht abgedeckt." : "Any other commit, target or kind of action is not covered.",
    closed: de ? "die Veröffentlichung bleibt ohne Freigabe" : "the publication stays without approval",
  }),
  "feature-package-reconcile": (f, de) => ({
    what: de ? `Der Abgleich (Reconcile) des freigegebenen Pakets von Feature ${f.feature} auf den Commit ${short(f.commit)}.` : `The reconcile of the approved package of feature ${f.feature} at commit ${short(f.commit)}.`,
    why: de ? "Der Paket-Abgleich ist ein Gate mit menschlicher Signatur (ADR-0056, Nachtrag vom 2026-08-11)." : "The package reconcile is a human-signed gate (ADR-0056, follow-up of 2026-08-11).",
    allows: de ? "Der Agent darf genau diesen Abgleich für diesen Commit und dieses Subject festhalten." : "The agent may record exactly this reconcile for this commit and subject.",
    limits: de ? "Ein anderer Commit, ein anderes Subject oder eine andere Art von Aktion ist nicht abgedeckt." : "Any other commit, subject or kind of action is not covered.",
    closed: de ? "der Abgleich bleibt ohne Freigabe" : "the reconcile stays without approval",
  }),
  "release-preflight": (f, de) => {
    const version = line(f.subject?.version); const lifecycle = line(f.subject?.lifecycle?.featureId);
    return {
      what: de
        ? `Ihre Zustimmung, dass ein Release-Versuch${version === null ? "" : ` für Version ${version}`}${lifecycle === null ? "" : ` (Lifecycle-Feature ${lifecycle})`} aus dem Commit ${short(f.commit)} vorbereitet werden darf.`
        : `Your consent that a release attempt${version === null ? "" : ` for version ${version}`}${lifecycle === null ? "" : ` (lifecycle feature ${lifecycle})`} may be prepared from commit ${short(f.commit)}.`,
      why: de ? "Das Release-Gate fragt nach Ihrer Zustimmung, bevor ein Release-Versuch vorbereitet und zu den unabhängig betriebenen Abschluss-Gates geführt wird (ADR-0064)." : "The release gate asks for your consent before a release attempt is prepared and taken to the independently operated final gates (ADR-0064).",
      allows: de ? "Der Agent darf den Release-Versuch für genau dieses Subject vorbereiten und zu den Abschluss-Gates führen." : "The agent may prepare the release attempt for exactly this subject and take it to the final gates.",
      limits: de ? "Es gibt nichts frei und veröffentlicht nichts und besteht kein Abschluss-Gate." : "It releases and publishes nothing and passes no final gate.",
      closed: de ? "der Release-Versuch bleibt ohne Zustimmung" : "the release attempt stays without consent",
    };
  },
  "interruption-promotion": (f, de) => {
    const baseline = line(f.subject?.baselineSha256); const start = line(f.subject?.window?.start?.value); const end = line(f.subject?.window?.end?.value);
    const measured = start !== null && end !== null ? (de ? `, gemessen von ${start} bis ${end}` : `, measured from ${start} to ${end}`) : "";
    return {
      what: de ? `Die Übernahme einer gemessenen Unterbrechungs-Baseline${baseline === null ? "" : ` (sha256 ${short(baseline)})`}${measured} als aktuelle Baseline, am Commit ${short(f.commit)}.` : `The promotion of a measured interruption baseline${baseline === null ? "" : ` (sha256 ${short(baseline)})`}${measured} as the current baseline, at commit ${short(f.commit)}.`,
      why: de ? "Erst Ihre Signatur macht eine gemessene Baseline zur aktuellen (AC-6, N12)." : "Only your signature turns a measured baseline into the current one (AC-6, N12).",
      allows: de ? "Der Agent darf genau diese Baseline übernehmen; ihre Bytes sind gebunden." : "The agent may promote exactly this baseline; its bytes are bound.",
      limits: de ? "Eine geänderte Baseline macht diese Freigabe ungültig." : "A changed baseline invalidates this approval.",
      closed: de ? "die Baseline wird nicht übernommen" : "the baseline is not promoted",
    };
  },
  "accept-residual-critic-findings": (f, de) => {
    const findings = list(f.subject?.findings).map((entry) => (isObject(entry) && line(entry.id) !== null && line(entry.severity) !== null ? `${entry.id} (${entry.severity})` : null)).filter(Boolean);
    const named = findings.length === 0 ? "" : (de ? ` ${findings.length} offene Critic-${plural(findings.length, "Feststellung", "Feststellungen")}: ${boundedList("de", findings)}` : ` ${findings.length} open Critic ${plural(findings.length, "finding", "findings")}: ${boundedList("en", findings)}`);
    return {
      what: de ? `Die Annahme als Rest (residual) für den Commit ${short(f.commit)}:${named === "" ? " der offenen Critic-Feststellungen dieses Pakets." : named}.` : `Accepting as residual for commit ${short(f.commit)}:${named === "" ? " the open Critic findings of this packet." : named}.`,
      why: de ? "Ein Kandidat mit offenen Critic-Feststellungen braucht Ihre Signatur, um die genannten als Rest zu tragen (D190)." : "A candidate with open Critic findings needs your signature to carry the listed ones as residual (D190).",
      allows: de ? "Der Agent darf genau diese Feststellungen für diesen Commit als akzeptierten Rest festhalten." : "The agent may record exactly these findings as accepted residual for this commit.",
      limits: de ? "Keine nicht genannte Feststellung wird akzeptiert, ein Blocker wird nie akzeptiert, eine neue Feststellung blockiert wieder; das ist kein Critic-Bestanden." : "No finding that is not listed is accepted, a blocker is never accepted, and a new finding blocks again; this is not a Critic pass.",
      closed: de ? "die Feststellungen bleiben offen" : "the findings stay open",
    };
  },
  "acknowledge-caller-authored-critic": (f, de) => {
    const packet = line(f.subject?.packetId);
    return {
      what: de ? `Die Kenntnisnahme, dass das Critic-Urteil${packet === null ? "" : ` des Pakets ${packet}`} vom aufrufenden Agenten geliefert wurde und nicht vom eigenen Stopp eines Critic-Subagenten (Commit ${short(f.commit)}).` : `Acknowledging that the Critic verdict${packet === null ? "" : ` of packet ${packet}`} was supplied by the calling agent, not by a Critic subagent's own stop (commit ${short(f.commit)}).`,
      why: de ? "Ein Urteil, das der aufrufende Agent selbst geliefert hat, wird so gekennzeichnet und braucht Ihre Kenntnisnahme (C21B)." : "A verdict the calling agent supplied itself is labelled as such and needs your acknowledgement (C21B).",
      allows: de ? "Der Agent darf die Kenntnisnahme für dieses Paket festhalten; der Abschluss behält die Kennzeichnung." : "The agent may record the acknowledgement for this packet; the close record keeps the label.",
      limits: de ? "Es macht das Urteil nicht unabhängig und prüft die Arbeit nicht." : "It does not make the verdict independent and does not review the work.",
      closed: de ? "das Urteil bleibt ohne Kenntnisnahme" : "the verdict stays unacknowledged",
    };
  },
  "spec-addendum": (f, de) => {
    const addendum = line(f.subject?.addendumPath); const spec = line(f.subject?.specPath);
    const count = list(f.subject?.findingIds).filter((id) => line(id) !== null).length;
    return {
      what: de
        ? `Die Annahme${addendum === null ? " eines Spec-Nachtrags" : ` des Spec-Nachtrags ${addendum}`} als Korrektur der freigegebenen Spec${spec === null ? "" : ` ${spec}`}, die unverändert bleibt${count === 0 ? "" : `; ${count} ${plural(count, "Feststellung", "Feststellungen")} betroffen`}.`
        : `Accepting${addendum === null ? " a Spec addendum" : ` the Spec addendum ${addendum}`} as a correction of the approved Spec${spec === null ? "" : ` ${spec}`}, which stays unchanged${count === 0 ? "" : `; ${count} ${plural(count, "finding", "findings")} concerned`}.`,
      why: de ? "Eine Korrektur der freigegebenen Spec während der Umsetzung ist ein signierter Nachtrag (ADR-0095)." : "A correction of the approved Spec during implementation is a signed addendum (ADR-0095).",
      allows: de ? "Der Agent darf genau diesen Nachtrag als freigegeben festhalten; die nächste Critic-Runde prüft die Korrektur." : "The agent may record exactly this addendum as approved; the next Critic round reviews the correction.",
      limits: de ? "Nur dieser Nachtrag und nur innerhalb der bestehenden Kriterien; die Design-Freigabe wird nicht neu geöffnet." : "Only this addendum and only inside the existing criteria; the design approval is not reopened.",
      closed: de ? "die Spec bleibt unkorrigiert" : "the Spec stays uncorrected",
    };
  },
  "acknowledge-gate-definition-changes": (f, de) => {
    const changes = list(f.subject?.changes).filter((entry) => isObject(entry) && line(entry.path) !== null && line(entry.commit) !== null);
    const files = new Set(changes.map((entry) => entry.path)).size; const commits = new Set(changes.map((entry) => entry.commit)).size;
    const feature = line(f.subject?.featureId) ?? f.feature;
    return {
      what: changes.length === 0
        ? (de ? `Die Kenntnisnahme von Änderungen der Gate-Definition ohne Nachweis im Bereich von Feature ${feature}.` : `Acknowledging gate-definition changes without a proof in the range of feature ${feature}.`)
        : (de ? `Die Kenntnisnahme von ${changes.length} ${plural(changes.length, "Änderung", "Änderungen")} der Gate-Definition ohne Nachweis in ${files} ${plural(files, "Datei", "Dateien")} aus ${commits} ${plural(commits, "Commit", "Commits")} von Feature ${feature}.`
          : `Acknowledging ${changes.length} gate-definition ${plural(changes.length, "change", "changes")} without a proof in ${files} ${plural(files, "file", "files")} across ${commits} ${plural(commits, "commit", "commits")} of feature ${feature}.`),
      why: de ? "Eine Änderung, wie stark ein Gate ist, braucht einen gebundenen Nachweis; wo keiner existiert, fragt der Abschluss nach Ihrer Kenntnisnahme (ADR-0096)." : "A change of how strong a gate is needs a bound proof; where none exists, the close asks for your acknowledgement (ADR-0096).",
      allows: de ? "Der Agent darf genau diese Änderungen nachträglich als zur Kenntnis genommen festhalten, damit der Abschluss weitergehen kann." : "The agent may record exactly these changes as acknowledged after the fact, so that the close can go on.",
      limits: de ? "Es beurteilt nicht, ob eine Änderung vertretbar ist, und eine spätere Änderung braucht eine neue Kenntnisnahme." : "It does not judge whether any change is sound, and a later change needs a new acknowledgement.",
      closed: de ? "der Abschluss bleibt an diesen Änderungen stehen" : "the close stays held at these changes",
    };
  },
  "acknowledge-maintenance-red-check": (f, de) => {
    const count = list(f.subject?.checks).length; const feature = line(f.subject?.featureId) ?? f.feature;
    return {
      what: count === 0
        ? (de ? `Die Kenntnisnahme, dass Prüfungen ohne Spec-Kriterium schon vor Feature ${feature} rot waren.` : `Acknowledging that checks without a Spec criterion were already red before feature ${feature}.`)
        : (de ? `Die Kenntnisnahme, dass ${count} ${plural(count, "Prüfung", "Prüfungen")} ohne Spec-Kriterium schon vor Feature ${feature} rot ${plural(count, "war", "waren")}.` : `Acknowledging that ${count} ${plural(count, "check", "checks")} without a Spec criterion ${plural(count, "was", "were")} already red before feature ${feature}.`),
      why: de ? "Eine Prüfung, die schon vor dem Feature rot war, darf eine Wartungs-Dispatch erst nach Ihrer Kenntnisnahme reparieren (ADR-0097)." : "A check that was red before the feature may be repaired by a maintenance dispatch only after your acknowledgement (ADR-0097).",
      allows: de ? "Eine Wartungs-Dispatch darf sie danach nur in Test- oder Werkzeugpfaden reparieren, für den Rest dieses Features unter dieser Plan-Freigabe." : "A maintenance dispatch may then repair them in test or tooling paths only, for the rest of this feature under this plan approval.",
      limits: de ? "Der Critic prüft die Reparatur weiterhin, und jede Reparatur muss die Prüfung grün machen; eine rote Prüfung wird damit nicht für in Ordnung erklärt." : "The Critic still reviews the fix and every repair still has to turn the check green; a red check is not declared fine.",
      closed: de ? "die Prüfungen bleiben ohne Kenntnisnahme" : "the checks stay unacknowledged",
    };
  },
  "replace-verify-command": (f, de) => {
    const command = line(f.subject?.verifyCommand); const files = list(f.subject?.entries).filter((entry) => isObject(entry) && line(entry.path) !== null).length;
    return {
      what: command === null
        ? (de ? "Der Austausch des konfigurierten Verify-Befehls." : "The replacement of the configured verify command.")
        : (de ? `Der Austausch des konfigurierten Verify-Befehls durch "${command}"${files === 0 ? "" : ` in ${files} ${plural(files, "Kalibrierungsdatei", "Kalibrierungsdateien")}`}.` : `The replacement of the configured verify command with "${command}"${files === 0 ? "" : ` in ${files} calibration ${plural(files, "file", "files")}`}.`),
      why: de ? "Den Befehl zu ändern, der entscheidet, ob ein Feature grün ist, braucht eine Signatur (ADR-0100)." : "Changing the command that decides whether a feature is green needs one signature (ADR-0100).",
      allows: de ? "Der configure-verify-Weg darf genau die unten aufgeführten Dateien mit genau den signierten Bytes schreiben." : "The configure-verify route may write exactly the files listed below with exactly the signed bytes.",
      limits: de ? "Sonst wird nichts geschrieben; ein anderer Befehl oder andere Bytes brauchen eine neue Signatur." : "Nothing else is written; a different command or different bytes need a new signature.",
      closed: de ? "der Verify-Befehl bleibt wie er ist" : "the verify command stays as it is",
    };
  },
});

/** The kinds `authorize-critical` accepts; each has a card. A test pins this list to the command's own kind list. */
export const CARD_KINDS = Object.freeze(Object.keys(SPECS));

// C30J-J12 (queue C30-20 gap): the two ceremonies that go through `sign-intent` instead of `authorize-critical`. They have their own table so the
// twelve kinds above stay exactly as they were. Each entry is (facts, de) -> { what, why, allows, limits, closed }, and `facts` holds only what the
// request already carries: a fact that is absent or malformed is left out, never guessed. A count must be a positive safe integer to be stated.
const count = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);

const CEREMONY_SPECS = Object.freeze({
  // The signature digest of a guard override: facts { toolName, commandClass, expiresAt, pathCount } from the structured plan the request resolves to.
  "guard-override": (f, de, language, timeZone) => {
    const tool = line(f.toolName); const klass = line(f.commandClass); const paths = count(f.pathCount); const expiry = line(f.expiresAt);
    const call = [tool === null ? null : (de ? `Werkzeug "${tool}"` : `tool "${tool}"`), klass === null ? null : (de ? `Befehlsklasse "${klass}"` : `command class "${klass}"`)].filter(Boolean).join(", ");
    const until = expiry === null
      ? (de ? "Diese Bestätigung zeigt den Ablauf nicht an." : "This confirmation does not show the expiry.")
      : (de ? `Das gilt bis ${expiryText(language, expiry, timeZone)}; danach ist eine neue Anfrage mit neuer Signatur nötig.` : `This holds until ${expiryText(language, expiry, timeZone)}; after that a new request and a new signature are needed.`);
    return {
      what: de
        ? `Ihre Signatur unter eine Freigabe, mit der der Agent genau einen von einem Guard abgelehnten Werkzeugaufruf${call === "" ? "" : ` (${call})`} wiederholen darf${paths === null ? "" : `; ${paths} ${plural(paths, "zulässiger Pfad", "zulässige Pfade")} stehen unten`}.`
        : `Your signature on an authorization that lets the agent retry exactly one tool call that a guard denied${call === "" ? "" : ` (${call})`}${paths === null ? "" : `; ${paths} eligible ${plural(paths, "path is", "paths are")} listed below`}.`,
      why: de ? "Eine Ablehnung durch einen Guard lässt sich nur mit Ihrer Signatur unter genau diese Anfrage aufheben (ADR-0059, ADR-0061)." : "A guard denial can be lifted only by your signature on exactly this request (ADR-0059, ADR-0061).",
      allows: de
        ? `Danach darf der Agent authorize-by-signature ausführen; das schaltet die Freigabe für eine einzige Verwendung genau dieses Aufrufs in identischen Bytes scharf, und die erste Verwendung verbraucht sie. ${until}`
        : `After you sign, the agent may run authorize-by-signature, which arms the override for one use of that byte-identical call; the first use consumes it. ${until}`,
      limits: de ? "Ein anderer Werkzeugaufruf, eine andere Befehlsklasse, eine zweite Verwendung oder ein Aufruf nach dem Ablauf ist nicht abgedeckt; es ist keine Push-, Release- oder Design-Freigabe." : "A different tool call, another command class, a second use or a call after the expiry is not covered; it is not a push, release or design approval.",
      closed: de ? "die Ablehnung des Guards und der blockierte Aufruf bleiben bestehen" : "the guard denial and the blocked call stay as they are",
      reading: de
        ? "Die Zeilen oben sind die Bedeutung. Die Zeilen darunter sind der Beleg, an den die Signatur gebunden ist: der Intent-Digest, den Ihr Schlüssel signiert, die aufgezeichnete Anfrage, die zulässigen Pfade, die Begründung des ablehnenden Guards und der signierte Ablauf sowie Pfad und Digest des vollständigen Prüfmaterials."
        : "The lines above are the meaning. The lines below are the evidence this signature is bound to: the intent digest your key signs, the recorded request, the eligible paths, the denying guard's rationale and the signed expiry, and the path and digest of the full review material.",
    };
  },
  // The design approval: facts { featureId, prdPath, specPath, companionCount, receiptCount, verdict, openFindingCount, candidateCommit } from its binding.
  "design-approval": (f, de) => {
    const feature = line(f.featureId); const prd = line(f.prdPath); const spec = line(f.specPath); const commit = line(f.candidateCommit);
    const companions = count(f.companionCount); const receipts = count(f.receiptCount); const open = f.verdict === "open-findings" ? count(f.openFindingCount) : null;
    const package_ = [prd === null ? null : `PRD ${prd}`, spec === null ? null : `Spec ${spec}`].filter(Boolean).join(de ? " und " : " and ");
    const extras = [
      companions === null ? null : (de ? `${companions} ${plural(companions, "Begleitdatei", "Begleitdateien")}` : `${companions} ${plural(companions, "companion file", "companion files")}`),
      receipts === null ? null : (de ? `${receipts} ${plural(receipts, "Bereitschafts-Prüfrunde", "Bereitschafts-Prüfrunden")}` : `${receipts} readiness ${plural(receipts, "review round", "review rounds")}`),
      commit === null ? null : (de ? `Commit ${short(commit)}` : `commit ${short(commit)}`),
    ].filter(Boolean).join(", ");
    return {
      what: de
        ? `Ihre Freigabe des geprüften Designs${feature === null ? "" : ` von Feature ${feature}`}${package_ === "" ? "" : `: ${package_}`}${extras === "" ? "" : ` (${extras})`}.`
        : `Your approval of the reviewed design${feature === null ? "" : ` of feature ${feature}`}${package_ === "" ? "" : `: ${package_}`}${extras === "" ? "" : ` (${extras})`}.`,
      why: de ? "Der Schritt vom Design zur Umsetzung braucht Ihre Signatur unter genau das geprüfte Paket (ADR-0085); kein Agent kann sie für Sie geben." : "The step from design to implementation needs your signature on exactly the reviewed package (ADR-0085); no agent can give it for you.",
      allows: (de
        ? "Der Agent darf diese signierte Entscheidung zu approve-plan bringen, das sie unabhängig verbrauchen muss, damit die Umsetzung unter dem unten gebundenen Paket beginnen kann. Die Anfrage trägt keinen Ablauf; sie gilt genau für diese Quellen, Prüfberichte und diesen Commit, und jede Änderung daran braucht eine neue Freigabe."
        : "The agent may take this signed decision to approve-plan, which must consume it independently, so that implementation can start under the package bound below. The request carries no expiry; it holds for exactly these sources, reviews and this commit, and a change of any of them needs a new approval.")
        + (open === null ? "" : (de ? ` Sie signieren über ${open} blockierende ${plural(open, "Feststellung", "Feststellungen")}, die nach der letzten erlaubten Prüfrunde offen ${plural(open, "ist", "sind")}; die Signatur nimmt sie wissentlich hin.` : ` You sign over ${open} blocking ${plural(open, "finding", "findings")} still open after the last allowed review round; signing accepts ${plural(open, "it", "them")} knowingly.`)),
      limits: de ? "Es ist keine Push-, Release- oder Veröffentlichungs-Freigabe und keine Guard-Freigabe, und es ändert weder PRD noch Spec." : "It is not a push, release or publication approval and not a guard override, and it changes neither the PRD nor the Spec.",
      closed: de ? "der Plan bleibt ohne Freigabe und approve-plan hat keine signierte Entscheidung zu verbrauchen" : "the plan stays unapproved and approve-plan has no signed decision to consume",
      reading: de
        ? "Die Zeilen oben sind die Bedeutung. Die Zeilen darunter sind der Beleg, an den die Signatur gebunden ist: der Intent-Digest, den Ihr Schlüssel signiert, Commit und Tree des Kandidaten, der Digest der Design-Bindung, die Prüfberichte und die vollständige begrenzte Design-Bindung."
        : "The lines above are the meaning. The lines below are the evidence this signature is bound to: the intent digest your key signs, the candidate commit and tree, the design binding digest, the review reports and the complete bounded design binding.",
    };
  },
});

/** The ceremony kinds `sign-intent` can open with a card; kept apart from CARD_KINDS (the twelve `authorize-critical` kinds). */
export const CEREMONY_CARD_KINDS = Object.freeze(Object.keys(CEREMONY_SPECS));

/**
 * The card for a `sign-intent` ceremony, as lines ending in CARD_END_LINE; an unknown kind has no card (empty list). `facts` is what the request
 * holds for that kind (see CEREMONY_SPECS); the decline part covers both ways of saying no, since a passphrase-protected key has no typed token.
 */
export function signingCeremonyCard({ kind, facts, language, requestFile = true, timeZone = systemTimeZone() } = {}) {
  const spec = Object.hasOwn(CEREMONY_SPECS, kind) ? CEREMONY_SPECS[kind] : null;
  if (spec === null) return [];
  const lang = Object.hasOwn(LABELS, language) ? language : "en";
  const de = lang === "de";
  const labels = LABELS[lang];
  const parts = spec(isObject(facts) ? facts : {}, de, lang, timeZone);
  // `requestFile` is false on the digest-only route (`sign-intent --intent-sha256`), where no request file exists; derived by the caller, never stored.
  const left = requestFile !== false
    ? (de ? "Die Anfrage bleibt ohne Signatur in scratch/ und gewährt nichts" : "The request file stays in scratch/ without a signature and grants nothing")
    : (de ? "Auf diesem Weg gibt es keine Anfragedatei, und ohne Signatur wird nichts gewährt" : "No request file exists on this route; without a signature nothing is granted");
  const decline = de
    ? `Nichts wird signiert und kein Nachweis geschrieben, solange Sie nicht bestätigen (bei einem passphrasengeschützten Schlüssel: solange Sie die Passphrase nicht eingeben). ${left}; ${parts.closed}.`
    : `Nothing is signed and no proof is written unless you confirm (with a passphrase-protected key: unless you enter the passphrase). ${left}; ${parts.closed}.`;
  return [
    `${labels[0]} ${parts.what}`,
    `${labels[1]} ${parts.why}`,
    `${labels[2]} ${parts.allows}`,
    `${labels[3]} ${parts.limits}`,
    `${labels[4]} ${decline}`,
    `${labels[5]} ${parts.reading}`,
    CARD_END_LINE,
  ];
}

/**
 * The card as lines (without indentation), ending in CARD_END_LINE. An unknown kind has no card (empty list).
 * `subject` is the subject preimage the request holds (or null); `language` is the resolved human-facing language.
 */
export function criticalActionApprovalCard({ kind, candidate, expiresAt, featureId, subject, language, timeZone = systemTimeZone() } = {}) {
  const spec = Object.hasOwn(SPECS, kind) ? SPECS[kind] : null;
  if (spec === null || !isObject(candidate)) return [];
  const lang = Object.hasOwn(LABELS, language) ? language : "en";
  const de = lang === "de";
  const labels = LABELS[lang];
  const parts = spec({ commit: candidate.commit, tree: candidate.tree, feature: line(featureId) ?? "?", subject: isObject(subject) ? subject : null }, de);
  const allows = `${parts.allows} ${de ? `Das gilt bis ${expiryText(lang, expiresAt, timeZone)}; danach ist eine neue Freigabe nötig.` : `This holds until ${expiryText(lang, expiresAt, timeZone)}; after that a new approval is needed.`}`;
  // C66-SIGNONCE: with a passphrase-protected key (the only kind every signing command admits) declining means not entering the passphrase.
  const decline = de
    ? `Solange Sie die Passphrase nicht eingeben, wird nichts signiert und kein Nachweis geschrieben. Die unsignierte Anfrage bleibt ohne jede Freigabe im Freigabe-Verzeichnis und wird beim nächsten Lauf überschrieben; ${parts.closed}.`
    : `Nothing is signed and no proof is written unless you enter the passphrase. The unsigned request stays in the approval directory without any approval and is overwritten by the next run; ${parts.closed}.`;
  const reading = de
    ? "Die Zeilen oben sind die Bedeutung. Die Zeilen darunter sind der Beleg, an den die Signatur gebunden ist: Commit- und Tree-Hashes, der Subject-Digest und der Digest der Freigabe-Absicht; Ihr Schlüssel signiert diesen Digest."
    : "The lines above are the meaning. The lines below are the evidence this signature is bound to: the commit and tree hashes, the subject digest and the approval intent digest; your key signs that digest.";
  return [
    `${labels[0]} ${parts.what}`,
    `${labels[1]} ${parts.why}`,
    `${labels[2]} ${allows}`,
    `${labels[3]} ${parts.limits}`,
    `${labels[4]} ${decline}`,
    `${labels[5]} ${reading}`,
    CARD_END_LINE,
  ];
}

// C34-SIG (PO requirement 2026-11-21): every signing-command handover carries a plain-language purpose disclosure in the PO's language
// stating (1) what is approved, (2) what the signature binds, (3) what happens after signing, and (4) what happens without signing.
const HANDOVER_PURPOSES = Object.freeze({
  push: {
    en: {
      approves: "Approves pushing the prepared repository commit to the target remote and branch.",
      binds: "Binds the exact commit, repository tree, remote, destination ref, threat model digest, and expiry window.",
      afterSigning: "After you sign, the agent records the push approval and pushes only that prepared commit to that destination.",
      withoutSigning: "If you do not sign, nothing is pushed and the repository stays local only.",
    },
    de: {
      approves: "Genehmigt das Pushen des vorbereiteten Commits an das gewählte Remote und den Ziel-Branch.",
      binds: "Bindet exakt diesen Commit, den Repository-Tree, Remote, Ziel-Ref, Threat-Model-Digest sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur übernimmt der Agent die Push-Freigabe und pusht ausschließlich diesen vorbereiteten Commit an dieses Ziel.",
      withoutSigning: "Wenn Sie nicht signieren, wird nichts gepusht und alle Commits bleiben rein lokal.",
    },
  },
  deploy: {
    en: {
      approves: "Approves deploying the prepared commit to the designated deployment target.",
      binds: "Binds the exact commit, repository tree, deployment subject digest, and expiry window.",
      afterSigning: "After you sign, the agent may execute the deployment for this exact commit and target.",
      withoutSigning: "If you do not sign, no deployment runs and the target environment stays unchanged.",
    },
    de: {
      approves: "Genehmigt das Deployment des vorbereiteten Commits auf das vorgesehene Zielsystem.",
      binds: "Bindet exakt diesen Commit, den Repository-Tree, den Deployment-Subject-Digest sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur darf der Agent genau diesen Commit auf das gebundene Ziel deployen.",
      withoutSigning: "Wenn Sie nicht signieren, findet kein Deployment statt und die Zielumgebung bleibt unverändert.",
    },
  },
  publication: {
    en: {
      approves: "Approves publishing the prepared release or package artifact from the current commit.",
      binds: "Binds the exact commit, repository tree, publication subject digest, and expiry window.",
      afterSigning: "After you sign, the agent may publish only the artifact bound to this commit and subject.",
      withoutSigning: "If you do not sign, nothing is published externally.",
    },
    de: {
      approves: "Genehmigt die Veröffentlichung des vorbereiteten Pakets oder Artefakts aus dem aktuellen Commit.",
      binds: "Bindet exakt diesen Commit, den Repository-Tree, den Veröffentlichungs-Digest sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur darf der Agent ausschließlich das gebundene Artefakt veröffentlichen.",
      withoutSigning: "Wenn Sie nicht signieren, wird nichts nach außen veröffentlicht.",
    },
  },
  "feature-package-reconcile": {
    en: {
      approves: "Approves reconciling the feature package manifest and bound implementation result onto the current commit.",
      binds: "Binds the exact feature identifier, commit, repository tree, reconcile subject digest, and expiry window.",
      afterSigning: "After you sign, the agent records the package reconcile so feature close can proceed.",
      withoutSigning: "If you do not sign, the feature package stays unreconciled and close remains paused.",
    },
    de: {
      approves: "Genehmigt den Abgleich des Feature-Pakets samt gebundenem Umsetzungsergebnis auf den aktuellen Commit.",
      binds: "Bindet exakt die Feature-Kennung, den Commit, den Repository-Tree, den Abgleichs-Digest sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur hält der Agent den Paket-Abgleich fest, sodass der Feature-Abschluss weiterlaufen kann.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt das Paket unabgeglichen und der Abschluss pausiert.",
    },
  },
  "release-preflight": {
    en: {
      approves: "Approves preparing a release preflight candidate and taking it to the final release gates.",
      binds: "Binds the exact commit, repository tree, target version, lifecycle manifest digest, and expiry window.",
      afterSigning: "After you sign, the agent prepares the release preflight bundle without publishing anything yet.",
      withoutSigning: "If you do not sign, no release preflight bundle is prepared.",
    },
    de: {
      approves: "Genehmigt die Vorbereitung eines Release-Preflight-Kandidaten bis zu den abschließenden Release-Gates.",
      binds: "Bindet exakt diesen Commit, den Repository-Tree, die Zielversion, den Lifecycle-Manifest-Digest sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur erstellt der Agent den Release-Preflight, veröffentlicht jedoch noch nichts.",
      withoutSigning: "Wenn Sie nicht signieren, wird kein Release-Preflight vorbereitet.",
    },
  },
  "interruption-promotion": {
    en: {
      approves: "Approves promoting the measured interruption baseline to become the active repository baseline.",
      binds: "Binds the exact commit, repository tree, measured baseline digest, measurement window, and expiry window.",
      afterSigning: "After you sign, the agent promotes those exact baseline bytes as the active baseline.",
      withoutSigning: "If you do not sign, the existing baseline remains in force.",
    },
    de: {
      approves: "Genehmigt die Übernahme der gemessenen Unterbrechungs-Baseline als aktive Baseline des Projekts.",
      binds: "Bindet exakt diesen Commit, den Repository-Tree, den Baseline-Digest, das Messfenster sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur aktiviert der Agent genau diese gemessene Baseline.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt die bisherige Baseline unverändert gültig.",
    },
  },
  "accept-residual-critic-findings": {
    en: {
      approves: "Approves carrying the listed non-blocker Critic findings as accepted residual risk for this candidate.",
      binds: "Binds the exact commit, repository tree, Critic packet receipt digest, listed findings, and expiry window.",
      afterSigning: "After you sign, the agent records the residual acceptance so feature close can continue on this candidate.",
      withoutSigning: "If you do not sign, the Critic findings remain open and the candidate must be corrected before close.",
    },
    de: {
      approves: "Genehmigt das Weitertragen der aufgeführten nicht-blockierenden Critic-Feststellungen als akzeptiertes Restrisiko.",
      binds: "Bindet exakt diesen Commit, den Repository-Tree, den Critic-Paket-Digest, die benannten Feststellungen sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur speichert der Agent die Restrisiko-Annahme, sodass der Abschluss für diesen Kandidaten weitergehen kann.",
      withoutSigning: "Wenn Sie nicht signieren, bleiben die Feststellungen offen und müssen vor dem Abschluss behoben werden.",
    },
  },
  "acknowledge-caller-authored-critic": {
    en: {
      approves: "Acknowledges that the Critic verdict for this packet was supplied via caller-authored fallback rather than an isolated child stop.",
      binds: "Binds the exact commit, repository tree, Critic packet identifier, receipt digest, and expiry window.",
      afterSigning: "After you sign, the agent records your acknowledgement while preserving the fallback label in the close audit.",
      withoutSigning: "If you do not sign, feature close stays held until an independent Critic run or acknowledgement is provided.",
    },
    de: {
      approves: "Bestätigt Ihre Kenntnisnahme, dass das Critic-Urteil dieses Pakets über den Caller-Fallback statt über einen isolierten Subagent-Stopp kam.",
      binds: "Bindet exakt diesen Commit, den Repository-Tree, die Paket-Kennung, den Beleg-Digest sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur hält der Agent Ihre Kenntnisnahme unter Beibehaltung der Fallback-Kennzeichnung fest.",
      withoutSigning: "Wenn Sie nicht signieren, pausiert der Abschluss bis zu einem unabhängigen Critic-Lauf oder Ihrer Kenntnisnahme.",
    },
  },
  "spec-addendum": {
    en: {
      approves: "Approves a bounded Spec addendum correcting the approved specification during implementation without reopening design.",
      binds: "Binds the exact commit, repository tree, addendum digest, original specification digest, and expiry window.",
      afterSigning: "After you sign, the agent records the approved addendum and schedules the next Critic review against it.",
      withoutSigning: "If you do not sign, the specification remains unchanged and the addendum does not take effect.",
    },
    de: {
      approves: "Genehmigt einen begrenzten Spec-Nachtrag zur Korrektur der freigegebenen Spezifikation während der Umsetzung.",
      binds: "Bindet exakt diesen Commit, den Repository-Tree, den Nachtrags-Digest, den Spec-Digest sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur verbucht der Agent den Nachtrag als freigegeben, damit die nächste Critic-Runde dagegen prüft.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt die ursprüngliche Spezifikation unverändert bestehen.",
    },
  },
  "acknowledge-gate-definition-changes": {
    en: {
      approves: "Acknowledges gate-definition file changes in this feature's commit range that carry no separate gate proof.",
      binds: "Binds the exact commit, repository tree, feature identifier, listed gate-definition changes, and expiry window.",
      afterSigning: "After you sign, the agent records the acknowledgement so feature close can move past the gate-change check.",
      withoutSigning: "If you do not sign, feature close stays held at the unproven gate-definition changes.",
    },
    de: {
      approves: "Bestätigt Ihre Kenntnisnahme von Änderungen an Gate-Definitionen im Feature-Bereich ohne separaten Nachweis.",
      binds: "Bindet exakt diesen Commit, den Repository-Tree, die Feature-Kennung, die Änderungsliste sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur vermerkt der Agent die Kenntnisnahme, sodass der Feature-Abschluss fortgesetzt werden kann.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt der Abschluss an den unbewiesenen Gate-Änderungen stehen.",
    },
  },
  "acknowledge-maintenance-red-check": {
    en: {
      approves: "Acknowledges checks without a Spec criterion that were already failing before this feature started.",
      binds: "Binds the exact commit, repository tree, feature identifier, failing check digest, and expiry window.",
      afterSigning: "After you sign, a maintenance dispatch may repair those failing test or tooling checks under this plan approval.",
      withoutSigning: "If you do not sign, maintenance dispatches remain blocked from touching those pre-existing red checks.",
    },
    de: {
      approves: "Bestätigt Ihre Kenntnisnahme von Prüfungen ohne Spec-Kriterium, die bereits vor diesem Feature rot waren.",
      binds: "Bindet exakt diesen Commit, den Repository-Tree, die Feature-Kennung, den Prüfungs-Digest sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur darf eine Wartungs-Dispatch diese Prüfungen in Test- oder Werkzeugpfaden reparieren.",
      withoutSigning: "Wenn Sie nicht signieren, bleiben Wartungs-Dispatches für diese vorbestehenden roten Prüfungen gesperrt.",
    },
  },
  "replace-verify-command": {
    en: {
      approves: "Approves replacing the project's calibrated verify command with the newly tested command.",
      binds: "Binds the exact commit, repository tree, new verify command string, target calibration file digests, and expiry window.",
      afterSigning: "After you sign, the calibration writer updates only the bound calibration files with those exact bytes.",
      withoutSigning: "If you do not sign, the calibrated verify command remains unchanged.",
    },
    de: {
      approves: "Genehmigt den Austausch des kalibrierten Verify-Befehls gegen den neu geprüften Befehl.",
      binds: "Bindet exakt diesen Commit, den Repository-Tree, den neuen Befehlsstring, die Kalibrierungs-Digests sowie das Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur schreibt das Werkzeug ausschließlich die gebundenen Kalibrierungsdateien.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt der bisherige Verify-Befehl unverändert.",
    },
  },
  "design-approval": {
    en: {
      approves: "Approves the reviewed PRD and Spec design package so implementation can begin.",
      binds: "Binds the exact feature identifier, PRD and Spec digests, companion files, readiness review receipts, and candidate commit.",
      afterSigning: "After you sign, the agent consumes the proof to unlock implementation dispatches under this exact design package.",
      withoutSigning: "If you do not sign, the plan stays unapproved and implementation writes remain blocked.",
    },
    de: {
      approves: "Gibt das geprüfte Design-Paket aus PRD und Spec frei, damit die Umsetzung starten kann.",
      binds: "Bindet exakt die Feature-Kennung, die PRD- und Spec-Digests, Begleitdateien, Prüfberichte sowie den aktuellen Commit.",
      afterSigning: "Nach Ihrer Signatur verbraucht der Agent den Nachweis und schaltet die Umsetzungsphase für dieses Paket frei.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt das Design ohne Freigabe und Umsetzungs-Änderungen bleiben gesperrt.",
    },
  },
  "guard-override": {
    en: {
      approves: "Approves a single retry of one specific tool call that a safety guard denied.",
      binds: "Binds the exact denied request digest, repository commit and tree, eligible paths, tool class, and short expiry window.",
      afterSigning: "After you sign, the agent imports the proof to arm a one-time override consumed by that exact retry.",
      withoutSigning: "If you do not sign, the guard denial stands and the blocked call cannot run.",
    },
    de: {
      approves: "Genehmigt genau eine einmalige Wiederholung eines konkreten, von einem Sicherheits-Guard abgelehnten Aufrufs.",
      binds: "Bindet exakt den abgelehnten Request-Digest, Commit und Tree, die zulässigen Pfade, die Werkzeugklasse sowie das kurze Ablauffenster.",
      afterSigning: "Nach Ihrer Signatur importiert der Agent den Nachweis für genau eine Ausführung dieses identischen Aufrufs.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt die Guard-Ablehnung bestehen und der Aufruf wird nicht ausgeführt.",
    },
  },
  "feature-acceptance": {
    en: {
      approves: "Approves final product acceptance of the verified feature candidate so feature close can complete.",
      binds: "Binds the exact feature identifier, verified candidate commit and tree, Critic course key, open checks, and started note.",
      afterSigning: "After you sign, the close driver records the signed acceptance and writes the final close commit and audit bundle.",
      withoutSigning: "If you do not sign, the feature stays open and you may either inspect further or record a decline for correction.",
    },
    de: {
      approves: "Erteilt die abschließende Produktabnahme für den verifizierten Feature-Kandidaten zum Abschluss des Features.",
      binds: "Bindet exakt die Feature-Kennung, Commit und Tree des Kandidaten, den Critic-Verlauf, offene Prüfungen sowie die Startnotiz.",
      afterSigning: "Nach Ihrer Signatur verbucht der Close-Treiber die Abnahme und erstellt den Abschluss-Commit samt Audit-Bundle.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt das Feature offen; Sie können weiter prüfen oder Änderungen zur Korrektur anfordern.",
    },
  },
  "sbom-override": {
    en: {
      approves: "Approves overriding the listed Software Bill of Materials lockfile or dependency findings for this close candidate.",
      binds: "Binds the exact feature identifier, blocked SBOM findings, and current candidate commit and tree.",
      afterSigning: "After you sign, the close driver records the signed SBOM override in the evidence bundle and continues feature close.",
      withoutSigning: "If you do not sign, feature close stays stopped until the lockfile or SBOM gap is repaired.",
    },
    de: {
      approves: "Genehmigt eine Ausnahme für die aufgeführten SBOM- oder Lockfile-Befunde dieses Abschluss-Kandidaten.",
      binds: "Bindet exakt die Feature-Kennung, die blockierenden SBOM-Befunde sowie Commit und Tree des aktuellen Kandidaten.",
      afterSigning: "Nach Ihrer Signatur dokumentiert der Close-Treiber die Ausnahme im SBOM-Beleg und setzt den Abschluss fort.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt der Abschluss gestoppt, bis die SBOM- oder Lockfile-Lücke behoben ist.",
    },
  },
  "critic-po-exception": {
    en: {
      approves: "Approves skipping a Critic round or split entry by explicit Product Owner exception.",
      binds: "Binds the exact Critic packet identifier, skipped scope or entry, open findings, and candidate commit and tree.",
      afterSigning: "After you sign, the finalizer records the exception receipt as passed with open findings so the workflow can proceed.",
      withoutSigning: "If you do not sign, the Critic round or split entry remains required before finalization.",
    },
    de: {
      approves: "Genehmigt das Überspringen einer Critic-Runde oder eines Split-Teils per ausdrücklicher PO-Ausnahme.",
      binds: "Bindet exakt die Critic-Paket-Kennung, den übersprungenen Umfang, offene Befunde sowie Commit und Tree des Kandidaten.",
      afterSigning: "Nach Ihrer Signatur verbucht der Finalizer die Ausnahme als bestanden mit offenen Befunden, sodass weitergearbeitet werden kann.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt der reguläre Critic-Lauf vor dem Finalisieren erforderlich.",
    },
  },
  "bootstrap-plan-acknowledgement": {
    en: {
      approves: "Approves the initial staging PRD, architecture design block, and Spec created during project onboarding.",
      binds: "Binds the exact repository root, staging PRD and Spec digests, and onboarding acknowledgement intent digest.",
      afterSigning: "After you sign, onboarding binds the approved initial design package and unlocks normal pipeline readiness.",
      withoutSigning: "If you do not sign, onboarding stays at the acknowledgement step and implementation remains locked.",
    },
    de: {
      approves: "Bestätigt das initiale Staging-PRD samt Architektur-Block und Staging-Spec aus dem Projekt-Onboarding.",
      binds: "Bindet exakt das Projektverzeichnis, die Digests von Staging-PRD und Spec sowie den Onboarding-Intent-Digest.",
      afterSigning: "Nach Ihrer Signatur bindet das Onboarding das Startpaket fest ein und schaltet die reguläre Einsatzbereitschaft frei.",
      withoutSigning: "Wenn Sie nicht signieren, verbleibt das Onboarding im Bestätigungsschritt und die Umsetzung bleibt gesperrt.",
    },
  },
  "architecture-adoption": {
    en: {
      approves: "Approves the repository's architecture adoption disposition, scope, rationale, and review date.",
      binds: "Binds the exact adoption decision, scope, rationale, review or expiry date, decision timestamp, and repository candidate.",
      afterSigning: "After you sign, applying the proof writes the signed adoption state into architecture/adoption-state.json.",
      withoutSigning: "If you do not sign, architecture/adoption-state.json is not updated and the prior adoption state remains.",
    },
    de: {
      approves: "Genehmigt den Architektur-Adoptionsstatus samt Geltungsbereich, Begründung und Wiedervorlagedatum.",
      binds: "Bindet exakt die Adoptions-Entscheidung, den Umfang, die Begründung, das Prüfdatum, den Zeitstempel sowie den Commit.",
      afterSigning: "Nach Ihrer Signatur schreibt der Apply-Schritt den signierten Status nach architecture/adoption-state.json.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt architecture/adoption-state.json unverändert auf dem bisherigen Stand.",
    },
  },
  "model-family-approval": {
    en: {
      approves: "Approves admitting a model family and its role routing assignments for this repository.",
      binds: "Binds the exact repository root, request identifier, role-mapping assignments, adapter contract digests, and intent digest.",
      afterSigning: "After you sign, the host store admits the signed model-family mapping for dispatches in this repository.",
      withoutSigning: "If you do not sign, the unapproved model family remains refused for governed dispatches.",
    },
    de: {
      approves: "Genehmigt die Zulassung einer Modellfamilie samt Rollen-Zuordnung für dieses Projekt.",
      binds: "Bindet exakt das Projektverzeichnis, die Anfrage-Kennung, die Rollen-Zuordnungen, Vertrags-Digests sowie den Intent-Digest.",
      afterSigning: "Nach Ihrer Signatur lässt der Host-Speicher diese Modellfamilien-Zuordnung für Dispatches im Projekt zu.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt die nicht freigegebene Modellfamilie für gesteuerte Dispatches gesperrt.",
    },
  },
  "po-key-setup": {
    en: {
      approves: "Initializes or registers your personal Ed25519 signing key directory outside the repository.",
      binds: "Binds your operator name, key reference, and public-key trust anchor in the external key directory and machine config.",
      afterSigning: "After completion, your public trust anchor can be enrolled in the project while your private key stays outside the repo.",
      withoutSigning: "If you do not run it, no signing key is configured and signature-gated approvals remain unavailable.",
    },
    de: {
      approves: "Erstellt oder registriert Ihr persönliches Ed25519-Signaturschlüssel-Verzeichnis außerhalb des Projekts.",
      binds: "Bindet Ihren Namen, die Schlüssel-Referenz sowie den öffentlichen Vertrauensanker im externen Schlüsselordner.",
      afterSigning: "Nach Ausführung kann der öffentliche Vertrauensanker im Projekt hinterlegt werden, während der private Schlüssel extern bleibt.",
      withoutSigning: "Wenn Sie den Schritt nicht ausführen, ist kein Signaturschlüssel eingerichtet und Signatur-Gates bleiben nicht nutzbar.",
    },
  },
  "runner-switch-packet-rebind": {
    en: {
      approves: "Approves rebinding an open Critic packet and its settled child returns to the target runner after a mid-flight runner switch.",
      binds: "Binds the exact packet identifier, candidate commit and tree, source and target runner routes, settled return digests, reason, and expiry.",
      afterSigning: "After you sign, runner-switch apply-rebind transfers packet ownership so only missing entries run on the target runner before finalization.",
      withoutSigning: "If you do not sign, the open Critic packet stays bound to the original runner and cannot finalize from the new runner.",
    },
    de: {
      approves: "Genehmigt die Übernahme eines offenen Critic-Pakets samt bereits vorliegender Teil-Urteile auf den Ziel-Runner nach einem Runner-Wechsel.",
      binds: "Bindet exakt Paket-Kennung, Kandidaten-Commit und Tree, Quell- und Ziel-Route, Digests erledigter Rückläufe, Begründung sowie Ablaufzeit.",
      afterSigning: "Nach Ihrer Signatur überträgt runner-switch apply-rebind das Paket auf den Ziel-Runner, sodass nur fehlende Teile dort nachlaufen müssen.",
      withoutSigning: "Wenn Sie nicht signieren, bleibt das offene Critic-Paket an den ursprünglichen Runner gebunden und ist im neuen Runner nicht abschließbar.",
    },
  },
});

export const SIGNATURE_HANDOVER_KINDS = Object.freeze(Object.keys(HANDOVER_PURPOSES));

// C70 Z (T1 S3; ADR-0056 addendum 2026-11-28): the purpose of the merged acceptance-and-push signature. It replaces "approves no push" for this kind only and says acceptance first: signing means "I tested this
// result and accept it, and it may be pushed". Kept beside, not inside, HANDOVER_PURPOSES: SIGNATURE_HANDOVER_KINDS (the list the existing kinds are pinned against) is unchanged.
export const MERGED_ACCEPTANCE_PURPOSE_KIND = "feature-acceptance-push";
const MERGED_ACCEPTANCE_PURPOSES = Object.freeze({
  en: {
    approves: "Signing means: I tested this result and accept it, and it may be pushed.",
    binds: "Binds the exact feature, the accepted candidate commit and tree, the README start section, the acceptance criteria, the open checks, the started note, the Critic disposition, remote, destination, threat model digest and the 12-hour expiry of the push permission.",
    afterSigning: "After you sign, the close records the signed acceptance and writes the close commit; the push approval later reuses this one signature for the close's own commits only.",
    withoutSigning: "If you do not sign, the feature stays open: nothing is accepted and nothing is pushed; you may keep testing or decline for correction.",
  },
  de: {
    approves: "Mit der Signatur erkläre ich: Ich habe dieses Ergebnis getestet und nehme es ab, und es darf gepusht werden.",
    binds: "Bindet exakt das Feature, Commit und Tree des abgenommenen Kandidaten, den README-Startabschnitt, die Abnahmekriterien, die offenen Prüfungen, die Startnotiz, die Critic-Zusicherung, Remote, Ziel, den Threat-Model-Digest sowie die 12-Stunden-Frist der Push-Freigabe.",
    afterSigning: "Nach Ihrer Signatur verbucht der Abschluss die signierte Abnahme und erstellt den Abschluss-Commit; die Push-Freigabe nutzt später diese eine Signatur nur für die eigenen Abschluss-Commits.",
    withoutSigning: "Wenn Sie nicht signieren, bleibt das Feature offen: nichts ist abgenommen und nichts wird gepusht; Sie können weiter testen oder Änderungen zur Korrektur anfordern.",
  },
});

export const PUSH_PR_MERGE_PURPOSE_KIND = "push-pr-merge";
export const PR_MERGE_PURPOSE_KIND = "pr-merge";
const PUSH_PR_MERGE_PURPOSES = Object.freeze({
  en: {
    approves: "Approves pushing this verified commit to the target branch AND merging its pull request into the bound base branch on the remote.",
    binds: "Binds the exact commit and tree, remote, repository fingerprint, head branch, PR base branch, merge method, remote-branch deletion flag, threat-model digest, and expiry.",
    afterSigning: "After you sign, the agent records the combined approval, pushes the commit, merges the pull request remotely when checks pass, and records readback.",
    withoutSigning: "If you do not sign, nothing is pushed or merged: all commits stay local only.",
  },
  de: {
    approves: "Genehmigt den Push dieses verifizierten Commits auf den Ziel-Branch UND das anschließende Mergen des Pull Requests in den gebundenen Ziel-Branch auf dem Remote.",
    binds: "Bindet exakt Commit und Tree, Remote, Repository-Fingerabdruck, Quell-Branch, PR-Zielbranch, Merge-Methode, Remote-Branch-Löschung, Threat-Model-Digest und Ablaufzeit.",
    afterSigning: "Nach Ihrer Signatur verbucht der Agent die kombinierte Freigabe, pusht den Commit, merged den Pull Request bei grünen Checks remote und hält die Rücklesung fest.",
    withoutSigning: "Wenn Sie nicht signieren, wird weder gepusht noch gemerged: alle Commits bleiben rein lokal.",
  },
});
const PR_MERGE_PURPOSES = Object.freeze({
  en: {
    approves: "Approves merging the named pull request on the remote into its bound base branch without switching the local checkout.",
    binds: "Binds the exact PR number, candidate commit and tree, remote, repository fingerprint, head branch, base branch, merge method, remote-branch deletion flag, and expiry.",
    afterSigning: "After you sign, the agent verifies PR readiness, merges the pull request remotely, optionally deletes the remote head branch, and writes a hash-chained readback.",
    withoutSigning: "If you do not sign, the pull request stays unmerged on the remote.",
  },
  de: {
    approves: "Genehmigt das Remote-Mergen des genannten Pull Requests in den gebundenen Ziel-Branch ohne lokalen Checkout-Wechsel.",
    binds: "Bindet exakt die PR-Nummer, Commit und Tree des Kandidaten, Remote, Repository-Fingerabdruck, Quell-Branch, Ziel-Branch, Merge-Methode, Remote-Branch-Löschung und Ablaufzeit.",
    afterSigning: "Nach Ihrer Signatur prüft der Agent die PR-Bereitschaft, merged den Pull Request remote, löscht bei Freigabe den Remote-Branch und schreibt eine Hash-verkettete Rücklesung.",
    withoutSigning: "Wenn Sie nicht signieren, bleibt der Pull Request auf dem Remote unmerged.",
  },
});

export function wrapSignaturePurposeLines(text, maxColumns = 72) {
  const words = String(text ?? "").trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return [];
  const out = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (candidate.length <= maxColumns) current = candidate;
    else { out.push(current); current = words[i]; }
  }
  out.push(current);
  return Object.freeze(out);
}

// C71 H (W3/W4, ADR-0093 addendum 2026-11-29): the acceptance card lists each triage receipt (finding id, rule, path, decision, reason), because the receipts are part of the
// accepted candidate. The reason is free text from the writer (up to 2000 characters), so each field is flattened to one bounded line and the list is bounded like every card list.
const receiptField = (value, max) => { const flat = String(value ?? "").replace(/[\u0000-\u001f\u007f\s]+/gu, " ").trim(); return flat.length > max ? `${flat.slice(0, max - 3)}...` : (flat === "" ? "?" : flat); };
function triageReceiptSentence(receipts, lang) {
  const valid = list(receipts).filter((entry) => isObject(entry) && typeof entry.findingId === "string");
  if (valid.length === 0) return "";
  const dismissals = valid.filter((entry) => entry.decision === "accepted-with-reason");
  const rows = valid.map((entry) =>
    `${receiptField(entry.findingId, 24)} ${receiptField(entry.rule, 60)} ${receiptField(entry.path, 80)} ${receiptField(entry.decision, 24)}: "${receiptField(entry.reason, 120)}"`);
  const rest = rows.length - 10;
  const shown = `${rows.slice(0, 10).join("; ")}${rest > 0 ? ` ${lang === "de" ? "und" : "and"} ${rest} ${lang === "de" ? "weitere" : "more"}` : ""}`;
  const base = lang === "de" ? `Die Triage-Belege dieses Kandidaten (${rows.length}; Befund, Regel, Pfad, Entscheidung, Begründung): ${shown}.` : `The triage receipts of this candidate (${rows.length}; finding, rule, path, decision, reason): ${shown}.`;
  if (dismissals.length === 0) return base;
  const heading = lang === "de"
    ? `MIT DIESER SIGNATUR AKZEPTIERTE SICHERHEITS-AUSNAHMEN (${dismissals.length}; von der Agenten-Triage vorgeschlagen und erst durch Ihre Abnahme-Signatur entschieden):`
    : `SECURITY DISMISSALS ACCEPTED BY THIS SIGNATURE (${dismissals.length}; proposed by agent triage and decided only by your acceptance signature):`;
  return `${heading} ${base}`;
}

// C68 D1: the acceptance request of a close whose Critic assurance is reduced names that disposition (round, route, reason, open findings) in this text and in its signed binding.
export function signatureHandoverPurpose({ kind, language = "en", criticDisposition = null, triageReceipts = [] } = {}) {
  const merged = kind === MERGED_ACCEPTANCE_PURPOSE_KIND;
  const special = merged ? MERGED_ACCEPTANCE_PURPOSES
    : kind === PUSH_PR_MERGE_PURPOSE_KIND ? PUSH_PR_MERGE_PURPOSES
    : kind === PR_MERGE_PURPOSE_KIND ? PR_MERGE_PURPOSES
    : null;
  if (special === null && !Object.hasOwn(HANDOVER_PURPOSES, kind)) return null;
  const lang = /^de(?:[-_]|$)/iu.test(String(language ?? "")) ? "de" : "en";
  const entry = special !== null ? special[lang] : HANDOVER_PURPOSES[kind][lang];
  const named = kind === "feature-acceptance" || merged ? criticDispositionSentence(criticDisposition, lang) : "";
  const receipted = kind === "feature-acceptance" || merged ? triageReceiptSentence(triageReceipts, lang) : "";
  // The merged purpose line stays the exact sentence the PO is asked to stand behind; a named Critic disposition is added to what the signature binds.
  const approves = named === "" || merged ? entry.approves : `${entry.approves} ${named}`;
  const bindsNamed = named === "" ? entry.binds : `${entry.binds} ${merged ? `${named} ` : ""}${lang === "de" ? "Bindet zusätzlich die genannte Critic-Zusicherung." : "Also binds the Critic disposition named above."}`;
  const binds = receipted === "" ? bindsNamed : `${bindsNamed} ${receipted}`;
  const text = `${approves} ${binds} ${entry.afterSigning} ${entry.withoutSigning}`;
  return Object.freeze({
    kind,
    language: lang,
    approves,
    binds,
    afterSigning: entry.afterSigning,
    withoutSigning: entry.withoutSigning,
    text,
    lines: wrapSignaturePurposeLines(text, 72),
  });
}
