# What's new in 0.7.0

> **Status.** `0.7.0` is not released: it is not tagged, not published and not a
> recommendation for production use. Full verification, the independent review
> and the final acceptance are still outstanding; this page names what changed,
> not what has been accepted. See the [overview](overview.md#the-next-release-line-070).

`0.7.0` turns the guided adoption of `0.6.0` into a path a new project can walk
from an idea to a signed design and on into implementation, on Claude Code,
Codex and Antigravity. At every stop the tool names the reason and the repair.

## What you can do now

- **Take a feature from an idea to a signed design.** The agent writes the
  requirements document (PRD) and the spec with you, an independent read-only
  reviewer reads them, and you sign once. The chapter
  [From an idea to the implementation phase](usage.md#from-an-idea-to-the-implementation-phase)
  walks the path and says who does each step.
- **A design readiness review with an upper bound.** Design readiness review
  runs one full review and at most two follow-up rounds; findings still open
  after the third go to your signature instead of a fourth round. Independent
  Critic code review runs one full review followed by diff-scoped delta rounds.
- **Choose the slim `mini` work profile for smaller changes.** Alongside
  `feature` and `epic`, [`mini`](usage.md#work-profiles-mini-feature-and-epic)
  supports one-input express plan preparation (`prepare-mini-plan`), one-command
  post-approval implementation entry (`approve-plan ... --enter-implementation`
  with automatic architecture inheritance or additive `ownedPaths` growth), and
  direct Elephant implementation (with optional Goldfish slicing) without a
  line or file cap. Low-risk `mini` closes skip the independent Critic
  (`skipped-mini-low-risk`); when a `mini` change touches critical surfaces,
  you actively choose in chat whether to run the independent Critic or waive it
  for that feature (`--waive-mini-critic`), binding `waived-by-po-mini` inside
  your single final acceptance signature while Verify, Security-Scan, and SBOM
  remain mandatory. Low-risk or PO-waived `mini` closes emit a lightweight
  summary at `audit-bundles/<feature>/<commit>/README.md` (without
  `manifest.json`).
- **Architecture decisions travel with the design.** A decision you accept with
  the design is recorded as a proposal and published by the same signature.
- **An architecture boundary check you can preview.** Before you sign a design
  that changes the architecture rules of existing code, the check shows what it
  would report, without a signature and without writing anything. It also reads
  the local `<script src>` of HTML files that belong to a module.
- **Restart without losing what you said.** Input you gave in the session is
  kept in a short, bounded note and read back at the start of the next session.
- **Streamlined signing ceremonies and automated one-shot close.** Passphrase
  signatures require one human act without typing a prior `approve` word, show
  expiry in local time first with a 3-hour window, and accept the compact
  `sign --request` CLI alias. `finish-feature --one-shot` lists criteria,
  journeys, risk trace, scanner results, and Verify together, auto-commits
  through `closed-local` with push-ready evidence refresh, and exports portable
  [audit bundles](audit-bundles.md) including a 1-page auditor summary.
- **A write-free `browser-verifier` role and `browser-smoke` step.** The
  dedicated read/report-only `browser-verifier` role checks web-UI journeys
  alongside the reserved Verify id `browser-smoke`, with a system
  Chrome/Chromium fallback when Playwright is absent (or stops with a typed
  pending check when no launchable browser is available).
- **Clear refusals and `--help` on core CLIs.** Refusals name what is wrong
  and where—such as draft markers in the PRD or Spec, fields in the
  architecture block, missing output directories, or stale scratch files—and
  core close/governance scripts provide exit-0 `--help`.
- **Switch or uninstall runners cleanly across Claude Code, Codex, and
  Antigravity.** Use `runner-switch.mjs` to switch active runners mid-flight and
  PO-terminal-only global `runner-uninstall.mjs` to remove global runner
  registrations cleanly.

## What remains open

`0.7.0` does not claim:

- publication, a Git tag, marketplace availability or production support;
- that the end-to-end runs substitute for full verification, security checks,
  independent review, your acceptance and the remote readback, none of which is
  complete;
- that every host and platform enforces the same way: runner evidence and
  platform evidence stay separate ([runner support](runner-support.md));
- native macOS support;
- that it has been exercised on an existing system of the size of a business
  application with many bounded contexts: the module design starts from a new
  project, and the file and module rules it enforces are not yet verified for
  such a system.

The [known issues](known-issues.md) list the limits you can meet on the path
today, each with its repair.

---

## Deutsche Lesefassung (nicht normativ)

`0.7.0` ist noch nicht veröffentlicht, nicht getaggt und keine Empfehlung für
den Produktivbetrieb. Vollständige Verifikation, unabhängiges Review und die
finale Abnahme stehen aus.

**Was jetzt geht:** Ein neues Projekt wird auf Claude Code, Codex und
Antigravity von der Idee über ein signiertes Design bis in die Implementierung
geführt. Der Agent schreibt PRD und Spec mit dir, ein unabhängiger lesender
Reviewer prüft sie, und du signierst einmal. Die Design-Readiness-Prüfung hat
eine Obergrenze: eine volle Runde und höchstens zwei Folgerunden; danach gehen
offene Befunde in deine Signatur (das unabhängige Code-Review des Critic nutzt
dagegen diff-bezogene Delta-Runden). Für kleinere Änderungen unterstützt das
schlanke Profil `mini` eine kompakte Planeinreichung über `prepare-mini-plan`,
den direkten Implementierungseinstieg über `approve-plan ... --enter-implementation`
(mit automatischer Architekturvererbung bzw. additivem `ownedPaths`-Ausbau),
direkte Elephant-Implementierung (optional mit Goldfish-Slicing) ohne
Zeilen-/Dateigrenze, den Critic-Verzicht bei niedrigem Risiko
(`skipped-mini-low-risk`) oder bei kritischen Bereichen die bewusste
PO-Entscheidung im Chat für Critic oder einmaligen Verzicht
(`--waive-mini-critic`, in der Schlussabnahme als `waived-by-po-mini`
signiert), sowie eine schlanke Zusammenfassung unter
`audit-bundles/<feature>/<commit>/README.md` (ohne `manifest.json`). Eine
Architekturentscheidung, die du mit dem Design annimmst, wird mit derselben
Signatur veröffentlicht; die Architekturgrenzprüfung lässt sich vor der
Signatur vorschauen und liest auch lokale `<script src>` in HTML-Dateien eines
Moduls. Material aus der Sitzung bleibt über einen Neustart in einer kurzen
Notiz erhalten. Passphrase-Signaturen brauchen genau einen menschlichen Schritt
ohne getipptes `approve`, zeigen das 3-Stunden-Ablaufdatum zuerst in Ortszeit
und kennen den kurzen Alias `sign --request`. `finish-feature --one-shot` führt
Kriterien, Journeys, Risikospur, Scanner-Ergebnisse und Verify zusammen,
committet automatisch bis `closed-local` mit push-fertiger Nachweispflege und
erzeugt portierbare Audit-Bundles inklusive einseitiger Prüfer-Zusammenfassung.
Eine eigene schreibfreie Rolle `browser-verifier` ergänzt die reservierte
Verify-ID `browser-smoke` samt System-Chrome/Chromium-Fallback, wenn Playwright
fehlt. Ablehnungen nennen konkret Was und Wo, Kernskripte bieten `--help`, und
`runner-switch.mjs` sowie das PO-Terminal-Kommando `runner-uninstall.mjs`
wechseln oder entfernen Runner-Registrierungen sauber über Claude Code, Codex
und Antigravity.

**Offen:** keine Veröffentlichung, kein Tag, keine Marketplace-Verfügbarkeit;
die Läufe ersetzen weder Full Verify noch Review, Abnahme und Remote-Readback;
Runner- und Plattformnachweise bleiben getrennt; keine native macOS-Unterstützung;
nicht erprobt an einem bestehenden System von der Größe einer Geschäftsanwendung
mit vielen Teilbereichen: das Moduldesign beginnt bei einem neuen Projekt, und die
Datei- und Modulregeln sind für ein solches System noch nicht geprüft.
