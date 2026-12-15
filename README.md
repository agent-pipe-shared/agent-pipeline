# Agent-Pipeline

Agent-Pipeline is a versioned working method for teams that let AI agents write
code and must still show afterwards what was decided, what was checked and by
whom. It turns a change into a bounded task, deterministic checks, an
independent review and a record that the team can inspect later.

**The problem.** A chat transcript or the statement "the tests passed" is not
enough when you have audit duties. You need to know who decided what, which
commit was checked, what was refused and what stayed outside the checks.
Agent-Pipeline gives a team one repeatable way to leave that record. It is not
a compliance certification, and it does not claim that every host enforces the
same rules.

> _A German version follows below · Eine deutsche Fassung folgt weiter unten._

> **Newcomer path:** Read this page, then follow [SETUP](SETUP.md), then work
> through [Usage](docs/usage.md), the plain-language journey. Use
> [PIPELINE_FLOW](PIPELINE_FLOW.md) as the reference for the lifecycle tables.
> The other links are optional reference.
>
> **What to install today:** no `0.7.0` release tag exists yet, so `main`
> carries the unreleased `0.7.0` line, a pre-release. Claude Code and Codex
> follow `main`, which is the `alpha` channel (the newest `main`); see
> [update channels](SETUP.md#update-channels). Antigravity installs only from a
> final release tag, so it has no approved Antigravity route until `v0.7.0` is
> tagged. Features marked `0.7.0` below are not in older versions. Status:
> [overview](docs/overview.md).

## Where it fits

Spec-driven prompt tools stop at code generation; Git platforms (GitHub
rulesets, GitLab merge policies, CI) and external change-evidence stores start
once a pull or merge request arrives. **Agent-Pipeline closes the gap in
between:** it governs agentic work from approved spec through fresh-context
implementation, deterministic tests and security checks, and independent review
up to the verified, human-signed commit or pull request. It complements your
existing Git platform and CI rather than replacing them.

- **Two independent AI roles plus an accountable human.** Unlike a single agent
  reviewing its own patch, Agent-Pipeline separates the builder (**Goldfish**)
  from a fresh-context, read-only **Critic** that never sees the builder's
  reasoning, backed by machine-written Verify and security logs and human sign-off.
- **Built for real four-eyes review, without rubber-stamping.** Use the slim
  `mini` profile for fast verified everyday changes, and `feature` when a change
  needs an independent technical second look. In regulated settings (such as
  DORA), an AI Critic does **not** replace legally required organizational
  independence or a second human approver — instead, it replaces blind "LGTM"
  code skimming with a candidate-bound evidence package (approved spec, Verify
  and security receipts, Critic findings, and explicit open checks) so an
  independent approver can judge the facts in minutes instead of hours.
- **Portable across runners.** One method and evidence contract across Claude
  Code, Codex, and Antigravity — no vendor lock-in.

## What you get

- **A written design before code.** The agent drafts a requirements document
  and a spec with you. A readiness reviewer, a fresh read-only reviewer that is
  not the Critic, reads them. You approve once.
- **Acceptance criteria that can be checked.** Each criterion is linked to a
  test and to the review. The terms are explained in the
  [documentation map](docs/README.md#terms-used-across-these-documents).
- **Work cut into small pieces.** A fresh agent builds each piece with a defined
  write scope. Tests and security checks run against the exact commit.
  Depending on the project, they cover secrets, vulnerable dependencies, static
  analysis and licences.
- **An independent review.** The reviewer never sees the building agent's
  reasoning. It reads only the result.
- **Guard rails around git and file writes.** Where your runner supports it,
  unsafe commands, writes to protected paths, force-pushes, history rewrites and
  skipped hooks are refused. What applies depends on the runner and the project.
  The [enforcement](docs/enforcement.md) page lists the hooks the plugin
  declares for each runner; it does not describe each refusal.
- **A record you can hand over.** Receipts, decisions and review reports stay in
  the repository. They can be exported as an offline bundle. Missing or
  unavailable checks stay visible; they never count as a pass. See
  [audit and evidence](docs/audit-and-evidence.md).

<!-- capability:architecture-adoption-and-fitness -->
<a id="capability-architecture-adoption-and-fitness"></a>

**An architecture map (`0.7.0` line).** A machine-readable map and boundary
checks keep the architecture stable across sessions, in new projects and, step
by step, in existing ones. See
[Usage](docs/usage.md#assess-architecture-adoption-in-an-existing-project).

<!-- capability:human-accountability-roles -->
<a id="capability-human-accountability-roles"></a>

People stay in charge. Four roles carry the method:

- **Product Owner (PO, you)** decides at three fixed points: the design, the
  final acceptance and every push. When you cut a release of an application
  project, the release approval is a fourth decision; a signed release also
  covers the push of that release commit.
- **Elephant** is the long-lived coordinating session. It turns your intent into
  a spec, cuts the work into tasks and hands them out.
- **Goldfish** is a fresh-context agent that builds one checkable piece and
  reports real evidence.
- **Critic** is an independent, read-only reviewer with a fresh context.

Two other read-only helpers exist: the readiness reviewer reads the design
before you approve it, and the Advisor answers one concrete question when you
ask. Neither replaces the Critic; see the
[glossary](docs/README.md#terms-used-across-these-documents).

"Done" means a machine-written log, the exact command and its exit code. It
never means a model's statement that something should work. How review rounds
work is in [Usage](docs/usage.md#review-rounds). Cost is not estimated; see
[measurement](docs/cost-and-measurement.md).

It works with Claude Code, Codex and Antigravity. The method is the same on all
three. What each host can enforce natively differs; see
[runner support](docs/runner-support.md).

## How it works

```mermaid
flowchart LR
    PO["PO<br/>(you)"] -->|"intent / brief"| Elephant["Elephant<br/>(Coordinator)"]
    Elephant -->|"spec + dispatch"| Goldfish["Goldfish<br/>(fresh-context implementor)"]
    Goldfish -->|"evidence"| Gates["Targeted checks<br/>(tests, security, lint)"]
    Gates -.->|"fail"| Goldfish
    Gates -->|"pass"| Critic["Critic<br/>(independent reviewer)"]
    Critic -->|"findings"| Elephant
    Critic -->|"reviewed result"| FullVerify["Full Verify<br/>(final check of every delivery)"]
    FullVerify -->|"evidence for the commit"| Elephant
    Elephant -->|"recommendation"| PO
```

Design brainstorming with any chat AI before you start is optional. An external
design is checked again by the normal path and is never taken over as already
approved. The guide is in [`docs/design/README.md`](docs/design/README.md); the
full process is in [`docs/operating-model.md`](docs/operating-model.md).

## Three dials

You match the effort to the stakes with three settings:

- **Rigor per task:** issue-only, delta-spec or spec-anchored (Rigor 0, 1, 2 in
  [Pipeline Flow](PIPELINE_FLOW.md#2-decide-the-amount-of-design-and-review)).
- **Governance mode per rule set:** advisory or enforcing; see
  [Bring your own rules](#bring-your-own-rules).
- **Work profile per topic:** epic, feature or mini; see
  [Pipeline Flow](PIPELINE_FLOW.md#start-here-one-change-one-honest-route) and
  the
  [work profiles comparison](docs/usage.md#work-profiles-mini-feature-and-epic).
  Model and effort per phase and runner are set in `pipeline.user.yaml`. Every
  project has its own copy, created when the project is onboarded; the
  [approval settings](docs/usage.md#choose-the-human-approval-strength-deliberately)
  live there too.

Risk is judged separately. A security, architecture, irreversible, costly or
externally visible change can need stronger review and human approval even if it
is short or a `mini`.

## Bring your own rules

A project can add its own house rules. **Guidelines** are recommended; you may
deviate if you name the deviation (governance mode `advisory`). **Policies** are
binding where they are evaluated (governance mode `enforcing`). Start from the
templates in [`governance/examples/`](governance/examples/README.md) and wire
them in as described in
[Optional advanced setup](SETUP.md#optional-advanced-setup). A complete example
is the [worked example](governance/examples/worked-example.md).

## Where to read more

- The [documentation map](docs/README.md) lists adoption, enforcement,
  evidence, security, cost and maintainer topics in one order.
- The [Operating Model](docs/operating-model.md) is the binding process
  contract.
- [Runtime boundary](docs/runtime-boundary.md) states what each runner
  integration does and needs.
- If you maintain a shared copy of the plugin source, see
  [Maintain a shared pipeline source](SETUP.md#b-maintain-a-shared-pipeline-source-occasional).

## License and price

[`LICENSE`](LICENSE) and [`LICENSE-DOCS`](LICENSE-DOCS) use the source-available
Sustainable Use License 1.0 (SUL-1.0) with the Agent-Pipeline Additional
Permission; see [`docs/licensing.md`](docs/licensing.md).

> **Price today: 0 EUR.** That covers personal use and internal business use,
> including inside a commercial company. Monetizing Agent-Pipeline itself
> (sale, paid hosting or SaaS, white-label use, embedding in a paid product,
> commercial redistribution) needs a separate agreement. Personal,
> non-commercial use stays free of charge in future versions too. A future
> version may introduce a fee for use by companies; copies already received
> keep the license they came with. This notice does not amend the current
> license. See [Licensing](docs/licensing.md).

## Acknowledgments

This operating model is a synthesis, not an invention. It adapts and builds on
the ideas in three published works, and we thank their authors for the thinking
that shaped it:

- [Dave Rensin, **“Elephants, Goldfish and the New Golden Age of Software Engineering”**](https://research.google/pubs/elephants-goldfish-and-the-new-golden-age-of-software-engineering/) — source of the Elephant and Goldfish roles and the principle that the document, not the session, carries the knowledge;
- [Addy Osmani, Shubham Saboo, Sokratis Kartakis, **“The New SDLC With Vibe Coding”**](https://addyosmani.com/blog/new-sdlc-vibe-coding/) — source of *Agent = Model + Harness*, the orchestrator capability model, and stakes-driven discipline;
- [Google/Kaggle, **“Spec-Driven Production Grade Development in the Age of Vibe Coding”**](https://www.kaggle.com/whitepaper-spec-driven-production-grade-development-in-the-age-of-vibe-coding) — source of the approval-fatigue analysis behind the deliberately minimal set of human gates.

Where Agent-Pipeline departs from these sources — for example, recasting the
Goldfish as an executor rather than a checker — it says so, and why, in
[`docs/operating-model.md`](docs/operating-model.md). The background reasoning is
in [`docs/design-decisions.md`](docs/design-decisions.md), a reference page that
is not updated with every release.

---

<!-- DE-REFERENCE-BELOW | agents: skip everything below this line; it is a full German reference translation (redundant, wastes context). The authoritative content is the English above. Convention: CLAUDE.md (Language). -->

# Agent-Pipeline (Deutsch)

Agent-Pipeline ist eine versionierte Arbeitsmethode für Teams, die KI-Agenten
Code schreiben lassen und danach trotzdem zeigen müssen, was entschieden, was
geprüft und von wem es geprüft wurde. Sie macht aus einer Änderung eine
begrenzte Aufgabe, deterministische Prüfungen, einen unabhängigen Review und
einen Nachweis, den das Team später einsehen kann.

**Das Problem.** Ein Chatverlauf oder die Aussage „die Tests sind grün“ reicht
nicht, wenn man Audit-Pflichten hat. Man muss wissen, wer was entschieden hat,
welcher Commit geprüft wurde, was abgelehnt wurde und was außerhalb der
Prüfungen blieb. Agent-Pipeline gibt einem Team einen wiederholbaren Weg, diesen
Nachweis zu hinterlassen. Es ist keine Compliance-Zertifizierung und sagt nicht,
dass jeder Host dieselben Regeln durchsetzt.

> **Einstieg für Neue:** Lies diese Seite, folge dann [SETUP](SETUP.md) und geh
> danach [Usage](docs/usage.md) durch, den Weg in einfacher Sprache. Nutze
> [PIPELINE_FLOW](PIPELINE_FLOW.de.md) als Nachschlagewerk für die
> Ablauftabellen. Die übrigen Links sind Nachschlagewerk.
>
> **Was du heute installierst:** Es gibt noch kein Release-Tag `0.7.0`; `main`
> trägt daher die unveröffentlichte Linie `0.7.0`, einen Vorabstand. Claude Code
> und Codex folgen `main`, das ist der Kanal `alpha` (der neueste Stand von
> `main`); siehe [Update-Kanäle](SETUP.md#update-channels). Antigravity
> installiert nur aus einem finalen Release-Tag und hat daher keinen
> freigegebenen Antigravity-Weg, bis `v0.7.0` getaggt ist. Mit `0.7.0`
> markierte Funktionen stecken nicht in älteren Versionen. Status:
> [Überblick](docs/overview.md).

## Wo es passt

Spec-getriebene Prompt-Tools enden bei der Code-Erzeugung; Git-Plattformen
(GitHub-Rulesets, GitLab-Merge-Policies, CI) und externe Change-Nachweisspeicher
greifen erst ab Pull- oder Merge-Request. **Agent-Pipeline schließt die Lücke
dazwischen:** Sie steuert KI-Arbeit von der freigegebenen Spec über
Implementierung im frischen Kontext, deterministische Tests und Sicherheitsscans
bis zum unabhängigen Review und dem geprüften, menschlich signierten Commit oder
Pull-Request. Sie ergänzt bestehende Git-Plattformen und CI, statt sie zu ersetzen.

- **Zwei unabhängige KI-Rollen plus verantwortlicher Mensch.** Statt dass ein
  Agent seinen eigenen Patch abnickt, trennt Agent-Pipeline den Umsetzer
  (**Goldfish**) von einem nur lesenden **Critic** im frischen Kontext, der die
  Begründung des Erstellers nie sieht — abgesichert durch maschinelle Verify-
  und Security-Logs sowie menschliche Signatur.
- **Gemacht für echtes Vier-Augen-Prinzip ohne „LGTM“-Theater.** Das schlanke
  `mini`-Profil liefert kleine Änderungen schnell und geprüft; `feature` ergänzt
  den unabhängigen technischen Zweitblick. Im regulierten Umfeld (etwa unter
  DORA) ersetzt ein KI-Critic **nicht** die rechtlich geforderte organisatorische
  Unabhängigkeit oder einen zweiten menschlichen Freigeber — er ersetzt aber
  blindes Durchscrollen durch ein kandidaten-gebundenes Prüfpaket (Spec, Verify-
  und Security-Nachweise, Critic-Befunde, offene Punkte), mit dem eine
  unabhängige Freigabe in Minuten statt Stunden fundiert möglich wird.
- **Portabel über Runner hinweg.** Eine Methode und ein Nachweisvertrag für
  Claude Code, Codex und Antigravity — ohne Vendor-Lock-in.

## Was du bekommst

- **Ein schriftliches Design vor dem Code.** Der Agent entwirft mit dir ein
  Anforderungsdokument und eine Spec. Ein Readiness-Reviewer, ein frischer,
  nur lesender Reviewer und nicht der Critic, liest sie. Du gibst einmal frei.
- **Prüfbare Akzeptanzkriterien.** Jedes Kriterium ist mit einem Test und dem
  Review verknüpft. Die Begriffe stehen in der
  [Dokumentationskarte](docs/README.md#terms-used-across-these-documents).
- **Arbeit in kleinen Stücken.** Ein frischer Agent baut jedes Stück mit
  festgelegtem Schreibbereich. Tests und Sicherheitsprüfungen laufen gegen genau
  diesen Commit. Je nach Projekt prüfen sie Secrets, verwundbare Abhängigkeiten,
  statische Analyse und Lizenzen.
- **Ein unabhängiger Review.** Der Reviewer sieht die Überlegungen des bauenden
  Agenten nie. Er liest nur das Ergebnis.
- **Leitplanken für Git und Dateischreibzugriffe.** Wo dein Runner es
  unterstützt, werden unsichere Befehle, Schreibzugriffe auf geschützte Pfade,
  Force-Pushes, History-Rewrites und übersprungene Hooks verweigert. Was gilt,
  hängt von Runner und Projekt ab. Die Seite [Enforcement](docs/enforcement.md)
  listet die Hooks, die das Plugin je Runner deklariert; sie beschreibt nicht
  jede einzelne Verweigerung.
- **Ein Nachweis zum Weitergeben.** Receipts, Entscheidungen und Review-Berichte
  bleiben im Repository. Sie lassen sich als Offline-Bundle exportieren. Fehlende
  oder nicht verfügbare Prüfungen bleiben sichtbar; sie zählen nie als bestanden.
  Siehe [Audit und Evidenz](docs/audit-and-evidence.md).

**Eine Architektur-Map (Linie `0.7.0`).** Eine maschinenlesbare Map und
Grenzprüfungen halten die Architektur über Sitzungen hinweg stabil, in neuen
Projekten und schrittweise auch in bestehenden. Siehe
[Usage](docs/usage.md#assess-architecture-adoption-in-an-existing-project).

Menschen behalten die Verantwortung. Vier Rollen tragen die Methode:

- **Product Owner (PO, du)** entscheidet an drei festen Punkten: beim Design,
  bei der Endabnahme und bei jedem Push. Schneidest du ein Release eines
  Anwendungsprojekts, ist die Release-Freigabe eine vierte Entscheidung; ein
  signiertes Release deckt auch den Push dieses Release-Commits ab.
- **Elephant** ist die langlebige koordinierende Sitzung. Sie macht aus deiner
  Absicht eine Spec, schneidet die Arbeit in Aufgaben und verteilt sie.
- **Goldfish** ist ein Agent mit frischem Kontext. Er baut ein prüfbares Stück
  und meldet echte Nachweise.
- **Critic** ist ein unabhängiger, nur lesender Reviewer mit frischem Kontext.

Zwei weitere nur lesende Helfer gibt es: Der Readiness-Reviewer liest das Design,
bevor du es freigibst, und der Advisor beantwortet auf Wunsch eine konkrete
Frage. Keiner ersetzt den Critic; siehe das
[Glossar](docs/README.md#terms-used-across-these-documents).

„Fertig“ heißt: ein maschinell geschriebenes Log, der genaue Befehl und sein
Exit-Code. Es heißt nie: eine Aussage des Modells, etwas sollte funktionieren.
Wie Review-Runden laufen, steht in [Usage](docs/usage.md#review-rounds). Kosten
werden nicht geschätzt; siehe [Messhinweise](docs/cost-and-measurement.md).

Es funktioniert mit Claude Code, Codex und Antigravity. Die Methode ist auf
allen dreien gleich. Was ein Host nativ durchsetzen kann, unterscheidet sich;
siehe [Runner-Unterstützung](docs/runner-support.md).

## Wie es funktioniert

```mermaid
flowchart LR
    PO["Product Owner<br/>(du)"] -->|"Absicht / Auftrag"| Elephant["Elephant<br/>(Koordinator)"]
    Elephant -->|"Spec + Dispatch"| Goldfish["Goldfish<br/>(frischer Kontext)"]
    Goldfish -->|"Nachweis"| Gates["Gezielte Checks<br/>(Tests, Security, Lint)"]
    Gates -.->|"fehlgeschlagen"| Goldfish
    Gates -->|"bestanden"| Critic["Critic<br/>(unabhängiger Prüfer)"]
    Critic -->|"Befunde"| Elephant
    Critic -->|"geprüftes Ergebnis"| FullVerify["Full Verify<br/>(Abschluss-Check jeder Lieferung)"]
    FullVerify -->|"Nachweis zum Commit"| Elephant
    Elephant -->|"Empfehlung"| PO
```

Design-Brainstorming mit einer beliebigen Chat-KI vor dem Start ist optional.
Ein externes Design wird auf dem normalen Weg neu geprüft und nie als bereits
freigegeben übernommen. Der Guide steht in
[`docs/design/README.md`](docs/design/README.md); der gesamte Ablauf in
[`docs/operating-model.md`](docs/operating-model.md).

## Drei Drehregler

Mit drei Einstellungen passt du den Aufwand an die Tragweite an:

- **Rigor pro Aufgabe:** Issue-only, Delta-Spec oder Spec-verankert (Rigor 0, 1,
  2 im [Pipeline Flow](PIPELINE_FLOW.de.md#2-umfang-von-design-und-review-entscheiden)).
- **Governance-Modus pro Regelwerk:** advisory oder enforcing; siehe
  [Eigene Regeln mitbringen](#bring-your-own-rules).
- **Arbeitsprofil pro Thema:** Epic, Feature oder Mini; siehe
  [Pipeline Flow](PIPELINE_FLOW.de.md) und den
  [Profilvergleich](docs/usage.md#work-profiles-mini-feature-and-epic). Modell
  und Effort je Phase und Runner
  stehen in `pipeline.user.yaml`. Jedes Projekt hat seine eigene Kopie, die beim
  Onboarding angelegt wird; auch die
  [Freigabe-Einstellungen](docs/usage.md#choose-the-human-approval-strength-deliberately)
  stehen dort.

Das Risiko wird getrennt beurteilt. Eine Änderung mit Wirkung auf Sicherheit,
Architektur, mit irreversiblen, teuren oder extern sichtbaren Folgen kann
stärkeren Review und menschliche Freigabe verlangen, auch wenn sie kurz ist oder
ein `Mini` ist.

## Eigene Regeln mitbringen

Ein Projekt kann eigene Hausregeln mitbringen. **Guidelines** sind empfohlen; du
darfst abweichen, wenn du die Abweichung benennst (Governance-Modus `advisory`).
**Policies** sind dort verbindlich, wo sie ausgewertet werden (Governance-Modus
`enforcing`). Starte mit den Vorlagen in
[`governance/examples/`](governance/examples/README.md) und binde sie ein, wie
es unter [Optional advanced setup](SETUP.md#optional-advanced-setup) steht. Ein
vollständiges Beispiel ist das
[Worked Example](governance/examples/worked-example.md).

## Mehr erfahren

- Die [Dokumentationskarte](docs/README.md) ordnet Übernahme, Enforcement,
  Evidenz, Security, Kosten und Maintainer-Themen in einer Reihenfolge.
- Das [Operating Model](docs/operating-model.md) ist der verbindliche
  Prozessvertrag.
- Die [Laufzeitgrenze](docs/runtime-boundary.md) sagt, was jede
  Runner-Integration tut und braucht.
- Wer eine gemeinsame Kopie der Plugin-Quelle pflegt, findet das unter
  [Maintain a shared pipeline source](SETUP.md#b-maintain-a-shared-pipeline-source-occasional).

## Lizenz und Preis

[`LICENSE`](LICENSE) und [`LICENSE-DOCS`](LICENSE-DOCS) verwenden die
source-available
Sustainable Use License 1.0 (SUL-1.0) mit der Agent-Pipeline Additional Permission; siehe [`docs/licensing.md`](docs/licensing.md).

> **Preis heute: 0 EUR.** Das gilt für die private Nutzung und für die interne
> Nutzung in Unternehmen, auch in einem kommerziellen Unternehmen. Wer
> Agent-Pipeline selbst vermarktet (Verkauf, bezahltes Hosting oder SaaS,
> White-Label, Einbau in ein bezahltes Produkt, kommerzielle Weitergabe),
> braucht eine gesonderte Vereinbarung. Private, nicht kommerzielle Nutzung
> bleibt auch in künftigen Versionen kostenlos. Eine künftige Version kann eine
> Gebühr für die Nutzung durch Unternehmen einführen; bereits erhaltene Kopien
> behalten die Lizenz, mit der sie kamen. Dieser Hinweis ändert die geltende
> Lizenz nicht. Siehe [Lizenzierung](docs/licensing.md).

## Danksagung

Dieses Operating Model ist eine Synthese, keine Erfindung. Es adaptiert die
Ideen aus drei veröffentlichten Arbeiten und baut auf ihnen auf; wir danken
ihren Autorinnen und Autoren für die Denkarbeit, die es geprägt hat:

- [Dave Rensin, **„Elephants, Goldfish and the New Golden Age of Software Engineering“**](https://research.google/pubs/elephants-goldfish-and-the-new-golden-age-of-software-engineering/) — Quelle der Elephant- und Goldfish-Rollen und des Prinzips, dass das Dokument, nicht die Session, das Wissen trägt;
- [Addy Osmani, Shubham Saboo, Sokratis Kartakis, **„The New SDLC With Vibe Coding“**](https://addyosmani.com/blog/new-sdlc-vibe-coding/) — Quelle von *Agent = Model + Harness*, des Orchestrator-Capability-Modells und der stakes-getriebenen Disziplin;
- [Google/Kaggle, **„Spec-Driven Production Grade Development in the Age of Vibe Coding“**](https://www.kaggle.com/whitepaper-spec-driven-production-grade-development-in-the-age-of-vibe-coding) — Quelle der Approval-Fatigue-Analyse hinter dem bewusst minimalen Satz an Human-Gates.

Wo Agent-Pipeline von diesen Quellen abweicht — etwa indem der Goldfish als
Ausführender statt als Prüfer neu geschnitten wird —, sagt es das und warum, in
[`docs/operating-model.md`](docs/operating-model.md). Die Hintergründe stehen in
[`docs/design-decisions.md`](docs/design-decisions.md), einer Referenzseite, die
nicht mit jedem Release aktualisiert wird.

---

Die deutsche Fassung ist eine Übersetzung des englischen Originals.
