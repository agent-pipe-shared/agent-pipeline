# Pipeline-Flow — der V3-Optionenführer

> _Gekürzte deutsche Lesefassung: Der vollständige Text, etwa zum Handover-Größenlimit und zu den Host-Grenzen, steht in [PIPELINE_FLOW.md](PIPELINE_FLOW.md)._

Diese Datei ist der **eine gepflegte visuelle Leitfaden für den nutzerseitigen
V3-Ablauf**. Sie hilft dir, einen Weg zu wählen und zu verstehen, wer was tut.
V3 ist die aktuelle Generation der Konfiguration und des Ablaufs der Pipeline:
die `pipeline.user.yaml` des Projekts plus erzeugte Laufzeiteinstellungen, mit
einer registrierten Route je Profil, Phase, Runner und Aufgabe. Sie erlaubt nicht, ein Gate zu überspringen oder ein Projekt zu verändern. Das
aktive PRD und die Spec definieren die Arbeit; das
[Operating Model](docs/operating-model.md), die `pipeline.user.yaml` des
Projekts, das optionale Manifest und die Projektkalibrierung definieren den
anwendbaren Vertrag. Bei einem Widerspruch mit einer dieser Authority-Quellen
gilt die jeweilige Authority.

## Hier beginnen: eine Änderung, ein ehrlicher Weg

Du bringst ein Ergebnis in klarer Sprache ein: einen Bugfix, ein Feature oder
ein sichereres Refactoring. Der **Elephant** (die dispatchende Hauptsession,
in den Lieferschritten Koordinator genannt) formt daraus eine begrenzte
schriftliche Aufgabe; frische **Goldfish**-Kontexte implementieren begrenzte
Pakete; ein lesender **Critic** prüft das Ergebnis unabhängig. Du bleibst an den
Freigabe- und Eskalationspunkten menschlicher Entscheider.

Zwei weitere Reviewer-Arten tauchen in den Tabellen auf. Der
**Readiness-Reviewer** ist ein frischer, lesender Reviewer, der Design und Spec
prüft, bevor du sie freigibst. Der **Advisor** ist ein Berater auf Abruf, lesend,
für genau eine konkrete Frage in einem `epic` oder `feature`. Er braucht deine
Advisor-und-Critic-Export-Einwilligung, gibt nur Rat, ist nie ein Gate und
ersetzt weder Critic noch Readiness-Reviewer.

Diese Begriffe tauchen durchgehend auf:

- Ein **Profil** (`epic`, `feature` oder `mini`) ist die V3-*Session-Hülle*. Es
  wählt die registrierte Route und die erlaubte Lifecycle-Zeremonie. Es ist kein
  Prioritätslabel und ersetzt keine Risikobewertung.
- **Rigor** (0, 1 oder 2; die README nennt sie issue-only, delta-spec und
  spec-anchored) bestimmt, wie viel schriftliche Spezifikation eine
  Änderung verdient. **Risiko** (niedrig, mittel oder hoch) bestimmt, wie viel
  unabhängiges Review sie braucht. Eine winzige Guardrail-Änderung kann deshalb
  hohes Risiko haben.
- Ein **Sprint** ist eine Planungsgruppe für zusammenhängende Arbeit. Er ist
  kein Profil, wählt kein Modell und umgeht kein Gate.
- Eine **Phase** ist eine Lebenszyklusstelle: `design_phase` formt und
  genehmigt Arbeit, `execution_phase` liefert sie. Eine Phase ist kein Profil.

Der Elephant schlägt das Profil aus der Form der Aufgabe vor, und du bestätigst
es mit der Design-Freigabe (bei einem `mini` mit der Plan-Bestätigung, die
dieselbe Entscheidung ist). Vor der Lieferarbeit startet der Elephant mit diesem
Profil `/pipeline-core:pipeline-start`. Seine Bestätigungszeile ist
der Bootstrap-Nachweis: Sie validiert V3-Quelle und Runtime-Projektion,
Kalibrierung, anwendbaren Status und das verfügbare Verify-Gate. Sie nutzt Profil
und Phase der aktiven Aufgabe.

## Die Hauptreise

```mermaid
flowchart LR
    SP[Freigegebene aktuelle Spec] --> PF[Preflight: Route, Authority, Kapazität, Scope]
    PF --> G[Ein Goldfish: vollständiges Ergebnis, Tests, Code und gezielte Korrekturen]
    G --> CM[Koordinator committet sauberen Kandidaten]
    CM --> VE[Ein konfigurierter Verify-Befehl]
    VE -->|grüner Nachweis| CR[Frischer lesender Critic]
    VE -->|roter Nachweis| RE[Eingeordnete Recovery]
    CR -->|klar / Disposition| FV[Finales Full Verify zum Review]
    FV -->|grün| CO[Close]
    FV -->|rot| RE
    CR -->|Korrektur| RE
    RE -->|zulässige Korrektur| PF
```

Der vollständige Weg mit allen optionalen Zweigen ist das Diagramm in
[Abschnitt 3](#3-in-unabhängig-prüfbaren-paketen-liefern).

Die Pfeile versprechen nicht, dass jede Änderung jede Box besucht. Die Tabellen
sagen, wann ein Zweig existiert, wer ihn besitzt, welcher Nachweis ihn real macht
und wo er wieder einmündet.

## 1. Zuerst das V3-Profil wählen

| Profil | Einstieg, wenn | Owner | Nachweis / Schutz | Wiedereinstieg oder Stopp |
|---|---|---|---|---|
| `epic` | Die Arbeit Architektur, mehrere Blöcke oder ein breites koordiniertes Ergebnis umfasst. | Elephant schlägt vor und handelt; du entscheidest materiellen Scope und bestätigst das Profil. | Registrierte V3-`epic`-Route sowie modellfreier V2-Capability-Status und Assurance. Beratung erfolgt nur für eine konkrete Frage. | Direkt zur Triage. `unknown` oder `unavailable` dokumentiert den Capability-Status; es ist weder ein Bootstrap-Timeout noch ein Beratungsergebnis. |
| `feature` | Eine begrenzte Produktänderung trotzdem normale Design- und Lieferdisziplin braucht. | Elephant schlägt vor und handelt; du bestätigst das Profil. | Registrierte V3-`feature`-Route sowie modellfreier V2-Capability-Status und Assurance. Beratung erfolgt nur für eine konkrete Frage. | Direkt zur Triage. SessionStart, Resume und Compact starten keinen Advisor. |
| `mini` | Es wirklich ein kleines, eng begrenztes Feature oder ein Hotfix ist. | Elephant schlägt vor und handelt; du bestätigst das Profil. | V3-`mini`-Route; Beratung ist absichtlich deaktiviert. Die leichte Grenze umfasst etwa fünf Dateien, keine Guardrail-/Canon-Dateien und keine neue Abhängigkeit. | Leichten Pfad fortsetzen. Wächst der Scope oder erscheint eine geschützte Oberfläche, zu `feature` oder `epic` eskalieren und den vollen Pfad erneut betreten. |

Das Profil kommt aus aktivem Feature und Aufgabenform, nicht aus einem alten
`advisor`-, `design-first`- oder `speed`-Label. Das sind keine V3-Profile.

Drei Begriffe der Tabelle:

- **Capability-Status** („V2-Capability-Status“) ist ein Eintrag, der beim
  Session-Start nach einer Prüfung ohne Modellaufruf festhält, ob auf diesem Host
  ein Advisor laufen könnte. `unknown` oder `unavailable` ist eine ehrliche
  Antwort, kein Fehler.
- **Triage** ist der Schritt, in dem der Elephant Rigor und Risiko der Aufgabe
  festhält und entscheidet, ob eine Design-Phase nötig ist.
- **Beratung** ist eine Advisor-Antwort auf eine konkrete Frage. Session-Start,
  Resume und Compact starten keine.

## 2. Umfang von Design und Review entscheiden

| Entscheidung | Einstiegsbedingung | Owner | Nachweis | Wiedereinstieg |
|---|---|---|---|---|
| Optionale Design-Phase | Problem, Alternativen, User Experience, Architektur oder Aufgabenschnitt brauchen bewusste Exploration. | Elephant; der Mensch entscheidet materielle Abwägungen. | Schriftliche Optionen, gewählte Richtung, Nicht-Ziele und Akzeptanzkriterien. | Rigor-/Risiko-Triage, dann PRD/Spec. |
| Rigor 0 | Eine echte kleine, reversible Änderung ohne Architektur-, Schema-, öffentliche API-, Test-, Guardrail-, Abhängigkeits- oder Security-Oberflächenwirkung. | Elephant. | Kurzes begrenztes Briefing und normaler Verify-Nachweis. | Execution-Preflight; kein voller PRD-Pfad, außer das Risiko verlangt ihn trotzdem. |
| Rigor 1 | Eine normale Änderung braucht eine Delta-Spec mit prüfbaren Akzeptanzkriterien. | Elephant. | Aktuelles PRD/Spec und nötigenfalls ausdrückliche Freigabe. | Readiness/Freigabe, dann Execution. |
| Rigor 2 | Architektur-, Guardrail-, Core-Contract- oder sonst substanzielle Arbeit. | Elephant und Mensch am Freigabe-Gate. | Gepflegte Spec, verpflichtendes Readiness-Ergebnis, ausdrückliche PRD-Freigabe und aktuelle Bindungen. | Execution erst nach allen erforderlichen Nachweisen. |
| Hohes Risiko | Sensible Security-, Guardrail-, Architektur-, irreversible, kostspielige oder extern sichtbare Wirkung — unabhängig von Zeilenzahl. | Elephant klassifiziert; Mensch klärt unklare Stakes. | Festgehaltenes Risiko, stärkere Critic-Route und konfigurierte Security-Nachweise. | Critic- und menschliche Gates gelten vor Close. |

**PRD, Spec und Readiness.** Ein PRD beschreibt Produktabsicht; eine Spec den
implementierbaren Vertrag und die Akzeptanzkriterien. Ausdrückliche menschliche
PRD-Freigabe ist bei Rigor 1 oder 2 sowie bei hohem Risiko Pflicht. Ein
Readiness-Review ist bei Rigor 2, Architektur-/Guardrail-/Core-Contract-Arbeit
oder hohem Risiko Pflicht; sonst kann der Elephant es wählen. Ein frischer
lesender Reviewer muss das Dokument allein verstehen und umsetzen können. Lücken
gehen zurück in die Spec, dann prüft ein *neuer* Reviewer erneut. Weder eine
optionale Readiness-Entscheidung noch ein `mini`-Profil umgehen eine verpflichtende
Freigabe.

## 3. In unabhängig prüfbaren Paketen liefern

Der vollständige Weg von der Absicht bis zur abgeschlossenen Änderung:

```mermaid
flowchart TD
    I[Absicht: Feature, Fix oder Refactoring] --> P{Aktives V3-Profil bestätigen}
    P --> B[Session mit diesem Profil bootstrappen]
    B -->|Epic oder Feature| A[Modellfreier Advisor-Capability-Preflight]
    B -->|Mini| T[Triage]
    A --> T
    T --> D{Design sinnvoll oder nötig?}
    D -->|ja| DS[Design-Phase: Optionen, gegebenenfalls UI und Akzeptanzkriterien]
    D -->|nein| RR[Rigor und Risiko festhalten]
    DS --> RR
    RR --> EL{Epic oder Feature?}
    EL -->|ja| AQ{Konkrete Advisor-Frage und Grund?}
    EL -->|nein (Mini)| S
    AQ -->|ja| AC[Bedarfsgebundene frische lesende Beratung]
    AQ -->|nein| S
    AC --> S
    S[PRD und Spec soweit nötig]
    S --> R{Readiness nötig oder gewählt?}
    R -->|ja| RD[Frisches lesendes Readiness-Review]
    RD -->|Lücken| S
    RD -->|reif| G{Explizite menschliche PRD-Freigabe nötig?}
    R -->|nein| G
    G -->|ja, freigegeben| X[Execution-Preflight und Dispatch]
    G -->|nein, gültiger Schnellweg| X
    X --> IM[Ein Goldfish: Analyse, Tests, Code und gezielte Korrekturen je Ergebnis]
    IM --> CM[Koordinator integriert und committet; sauberer Kandidat]
    CM --> V[Konfiguriertes Verify liefert Maschinen-Nachweis]
    V -->|rot| RC[Ursache einordnen und recovern]
    V -->|grün| SQ{Security erforderlich?}
    SQ -->|ja| SEC[Security-Nachweis]
    SQ -->|nein| GQ{Governance erforderlich?}
    SEC --> GQ
    GQ -->|ja| GOV[Guideline- oder Policy-Prüfung]
    GQ -->|nein| C[Frischer unabhängiger Critic]
    GOV --> C
    C --> CR[Critic-Ergebnis und Disposition]
    CR -->|Korrektur nötig| RC
    CR -->|klar oder Disposition festgehalten| FV[Finales Full Verify zum reviewten Kandidaten]
    FV -->|rot| RC
    FV -->|grün| HD[Deine Abnahme des gelieferten Kandidaten]
    HD -->|angenommen| CL[Feature-Lifecycle abschließen]
    HD -->|abgelehnt| RC
    CL --> PU[Deine Push-Freigabe für den exakten Commit, dann pusht der Agent]
    PU --> REL{Release-Phase deklariert?}
    REL -->|ja| RP[Release-Nachweis und menschliches Promotion-Gate]
    REL -->|nein| DONE[Änderung abgeschlossen]
    RP --> DONE
    RC -->|begrenzte Korrektur| X
    RC -->|Limit, Unklarheit oder Konflikt| PO[Menschliche Kursentscheidung oder Stopp]
    PO -->|neue Richtung freigegeben| T
```

Guardrails und die Codex-Host-Bridge sind keine Lieferschritte; sie stehen in
den [optionalen Ausführungs- und Host-Grenzen](#optionale-ausführungs--und-host-grenzen).

| Schritt | Owner | Bedeutung | Nachweis und Grenze |
|---|---|---|---|
| Preflight | Elephant und deterministische Checks. | Aktuelles PRD/Spec, Profil-/Phasenroute, Kapazität, Scope und Authority-Bindungen passen weiterhin zusammen. | Ein Mismatch vertagt oder öffnet eine Kursentscheidung; er wird nie zum informellen Dispatch. |
| Tests im Item | Item-Goldfish. | Testfälle und neue Regressionstests entstehen im selben Kontext wie der Code. | Bestehende Akzeptanzprüfer erhalten; notwendige Änderungen sichtbar begründen und unabhängig prüfen lassen. Assertions auf ursprüngliche Kriterien abbilden; RED durch den Produktfehler belegen. |
| Implementieren | Item-Goldfish. | Ein vollständiges, unabhängig prüfbares Akzeptanzkriterium oder Backlog-Ergebnis bis zu gezielten Checks und Korrekturen verantworten. | Das Fan-out selbst ist beratend: Der Elephant plant getrennte Dateien, kollidierende Items warten. Die Überlappungsverweigerung ist erzwungen: Der Dispatch-Guard verweigert überlappende Schreibbereiche standardmäßig ([Details](docs/parallel-work.md)). Original-Owner enden nach getesteter Lieferung und Integration. |
| Kandidaten-Commit | Koordinator oder autorisierter Host nach Prüfung der Rückgabe. | Begrenztes Ergebnis integrieren und vor kandidatengebundenem Verify einen sauberen Commit-Kandidaten schaffen. | Tatsächlichen Commit und Tree festhalten; ein vorgeschlagener Child-Commit oder schmutziger Checkout ersetzt sie nicht. |
| Verify — Pflicht | Der Koordinator ruft den konfigurierten Evidence-Producer für den committeten Kandidaten auf. | Modus `work` nach einem gelieferten Paket, Modus `critic` für den Batch, der an den Critic geht, Modus `push` vor einem Push. Diese grenzbewussten Modi fahren die feste Baseline plus registrierte Befehle für geänderte Bereiche; die Modi `candidate` und `release` fahren den einen konfigurierten Projektbefehl. Der Projektbefehl allein erzeugt keinen Verify-Receipt. | Grün heißt: Der Producer hat ein exaktes maschinell geschriebenes Nachweis-Artefakt für den Kandidaten geschrieben. Rot ist Fehlernachweis, kein Teilerfolg. |
| Critic — Pflicht | Frischer lesender Critic; Elephant besitzt die Disposition. | Code und Tests gegen ursprüngliche Kriterien prüfen: ein kohärenter Batch, vor Dispatch festgelegt und nach Integration eingefroren. | Runde eins liest den ganzen Batch; jede weitere Runde liest nur den Korrektur-Diff, und es gibt keine Rundenobergrenze. Review-Regeln: [Usage](docs/usage.md#review-rounds) (englisch). |
| Finales Verify — Pflicht | Der Koordinator führt nach dem substanziellen Critic-Review einmal den vollständigen Evidence-Producer aus; das gehört zu jeder Lieferung, der Modus `release` gilt, wenn ein Release deklariert ist. | Der Receipt im Modus `candidate` (oder `release`) bindet den reviewten Kandidaten und das konsumierte Critic-Paket; Korrekturen gehen erneut durch das Review. | Vor Close oder Promotion braucht der exakte Commit einen grünen finalen Receipt. |
| Abnahme — immer Pflicht | Du, beim Close. | Du nimmst den gelieferten Kandidaten an oder lehnst ihn ab. Kein Profil, kein Rigor und keine Einstellung überspringt das. | Eine Ablehnung führt das Feature in eine Korrekturrunde zurück. |
| Push — Freigabe nötig | Der Agent bereitet vor; du signierst; der Agent pusht. | Der Agent führt `push-init` aus, du signierst mit einer Passphrase-Eingabe für den exakten Commit, der Agent hält es mit `approve-push` fest und führt `git push` aus. Die Stärke ist `gates.push_approval`: `signature` (Standard) oder `chat`. | Das Push-Gate blockiert standardmäßig. Ein signiertes Release deckt den Push seines Release-Commits ab. Schritte: [Usage](docs/usage.md#push-approval) (englisch). |


Ein Item-Owner behält Analyse, Testvorbereitung, Code und gezielte Korrekturen,
um Übergaben zu reduzieren. Dabei kann derselbe Irrtum Code und Tests prägen.
Erhaltene Akzeptanzprüfer und unabhängiges Critic-Urteil gegen ursprüngliche
Kriterien bleiben nötig; Tests allein sind keine Abnahme. Der Koordinator erhält
alle Lieferungen und wiederholt gezielte Checks nicht routinemäßig. Nach
manuellem Merge-Konflikt laufen betroffene Checks; Drift oder fehlende Evidenz
verlangt Goldfish-Requalifikation. Full Verify qualifiziert anschließend einmal
den integrierten, reviewten Kandidaten. Das gilt für jede Risikostufe.

Verify-Modi und geprüfte Basis: [Verify a consumer
project](docs/usage.md#verify-a-consumer-project) (englisch).

Plugin-Maintainer finden den Release-Ablauf dieses Source-Checkouts im
[Push- und Release-Ablauf](docs/push-release-flow.md). Ein Repository, das das
Plugin nur nutzt, folgt stattdessen der Push-Zeile oben und
[Usage](docs/usage.md#push-approval).

## 4. Optionale Zweige sind explizit, nicht implizit

| Zweig | Er existiert nur, wenn | Owner | Nachweis | Wiedereinstieg / Terminalzustand |
|---|---|---|---|---|
| Security | Das Manifest die Security-Phase deklariert oder Aufgabenrisiko die konfigurierten Checks verlangt. | Deterministischer Security-Harness; Elephant besitzt die Disposition. | Scanner-Status und exakter Kandidaten-Nachweis. `SKIPPED` ist nicht `PASS`; `ERROR` schlägt fail-closed fehl. | Policy-akzeptables Ergebnis mündet in Critic/Close ein. Befunde oder nicht verfügbare Pflicht-Checks gehen in Recovery oder Stopp. |
| UI-Design | Das Projekt UI-Arbeit (`has_ui`) hat oder die Aufgabe UI-Design deklariert. | Elephant und zuständiger Design-Owner; Mensch entscheidet materielle Experience-Abwägungen. | Design-Entscheidung und UI-Akzeptanzkriterien, nicht nur eine visuelle Behauptung. | Vor der Umsetzung wieder in Spec/Readiness einmünden. Kein UI-Zweig impliziert kein UI-Review. |
| Governance | Das Projekt Guidelines oder Policies unter seinen Governance-Pfaden konfiguriert. | Projekt-/Team-Owner liefert Regeln; Elephant wendet sie auf die Aufgabe an. | Gültige konfigurierte Inputs, deklarierter Policy-Modus und daraus entstehender Review-/Gate-Nachweis. | Beratende Guidelines informieren Design; erzwingende Vorgaben münden im passenden Gate ein oder blocken. Das ist kein zentrales IAM und keine Control Plane. |
| Release / Promotion | Das Projekt eine `release`-Sektion deklariert. | Release-Adapter und menschliches Promotion-Gate. | Nachweis je Umgebung, Rollback-Anker und Deploy-Log-Eintrag. | Test-Promotion geht Produktionsfreigabe voraus. Ohne `release`-Sektion existiert der Zweig nicht und kostet nichts. |

## Integrations- und Update-Grenzen

Unabhängige Pakete dürfen nur parallel laufen, wenn Dateien und State nicht
überlappen. Die Integration hebt den ausdrücklich ausgewählten merge-bereiten
Sprint vor; geschützte oder überlappende Baseline-Änderungen brauchen zuvor eine
begrenzte Auswirkungsprüfung. Siehe [parallele Arbeit](docs/parallel-work.md).

Die Update-Kanäle (`alpha`, `beta`, `stable`) bestimmen, welcher Linie der
Pipeline du folgst. Was jeder bedeutet und wie du wählst, steht in
[SETUP](SETUP.md#update-channels); die Wahl eines Kanals installiert,
aktiviert oder verifiziert kein Update.

## 5. Bewusst abschließen; begrenzt recovern

**Close** heißt nicht nur „der Code ist gemergt“. Es synchronisiert
Verify-Nachweis, Result/State, Handover, Dokumentation, Telemetrie und
Selbst-Retro. Ist der aktive Feature-Lifecycle vollständig beendet, dient
`/pipeline-core:close-feature` seinem Abschluss. `/pipeline-core:close-block`
ist ausschließlich für ein gestopptes Thema oder einen echten Runtime-Transfer
vorgesehen. Hat ein Projekt einen Release-Zweig, folgt Release/Promotion der
Close-Grenze unter eigenen Nachweis- und Freigaberegeln.

Skills machen Bootstrap, Beratung, Observation Intake, Review und Close
auffindbar; ein Skill genehmigt weder Plan noch Commit oder Release. Eine
V3-Route benennt Runner, Pflichtnachweis und Verhalten bei Nichtverfügbarkeit.
Prüfe ihre tatsächliche Verfügbarkeit auf dem aktuellen Host: eine deklarierte
Route ist noch kein erfolgreicher Dispatch, und ein angefragtes Modell belegt
nicht das effektiv gelaufene Modell. Die englische Fassung enthält die
[ausführliche Routen- und Evidenzgrenze](PIPELINE_FLOW.md#1-confirm-the-v3-profile-before-bootstrap).

| Situation | Owner | Zulässige Recovery | Wiedereinstieg / Stopp |
|---|---|---|---|
| Deterministisches Gate ist rot mit bekannter Produktursache | Goldfish, dann Elephant. | Ein automatischer Produkt-Retry für dieselbe Ursache (insgesamt zwei Versuche). | Ein bestandener Retry kehrt zum deterministischen Gate/normalen Review zurück. Der zweite Fehlschlag öffnet eine menschliche Kursentscheidung. |
| Vertrauenswürdiger Umgebungsfehler vor Produktarbeit | Elephant. | Ein enger frischer Umgebungs-Failover mit eingefrorener Authority und ohne Delegation. | Bei Erfolg begrenzte Arbeit fortsetzen; bei weiterem Fehler oder unbewiesener Ursache für Kursentscheidung stoppen. |
| Critic-Befund braucht semantische Korrektur | Standardmäßig verantwortet ein frischer Korrektur-Goldfish (der Goldfish, der einen Review-Batch behebt) den Batch. Parallele modulbezogene Korrektur-Goldfish sind nur erlaubt, wenn jeder Befund lokal in genau einem Architekturmodul liegt und die Pfade der Module disjunkt sind (Entscheidungsdokument ADR-0114). | Kohärente Batch-Korrektur (oder integrierte modul-disjunkte Korrekturen), dann nur Reviews des Korrektur-Diffs, wie in den [Review-Runden](docs/usage.md#review-rounds). | Bei PASS stoppen. Es gibt keine Rundenobergrenze; eine ungelöste Schleife geht in eine Kursentscheidung. Umbenennen oder Aufteilen eines Batches kauft nie ein neues volles Review. |
| Spec-, Scope-, Nachweis- oder Authority-Drift | Elephant und nötigenfalls Mensch. | Neu planen oder freigeben; alte Freigabe nie in einen veränderten Vertrag tragen. | Zur Triage, Spec, Readiness oder Freigabe zurück — je nachdem, was veraltet ist. |
| Unbekannte Ursache, wiederholte Signatur, erschöpftes Budget oder Konflikt | Menschlicher Entscheider. | Mit neuer Richtung fortsetzen, verschieben oder stoppen. | Keine endlose Retry-Schleife und kein Erfolg ohne erforderliche Nachweise. |

## Optionale Ausführungs- und Host-Grenzen

Der Claude-spezifische AFK-Worker (AFK = away from keyboard, ein Hintergrundhelfer,
der läuft, während du nicht da bist) kann nach Aktivierung einen begrenzten
Analyse-Vorschlag aus freigegebenen Repository-Eingaben liefern. Er führt
keine Befehle aus, ändert keine Dateien und erteilt keine Freigaben.
Lokale Worker-Aufsicht ist ein optionaler Host-Vorgang; ein Provider-Worker
braucht ein eigenes ausdrückliches Flag. Daraus folgt weder OS-Isolation noch
ein Standard für Hintergrundausführung.

Bewahre für prüfbare Lieferungen den kandidatengebundenen Verify-Beleg auf.
Rot, übersprungen, veraltet oder nicht passend bedeutet nicht grün; die
[Audit- und Evidenzgrenzen](docs/audit-and-evidence.md) gelten weiter. Wo
Claude-Hooks aktiv installiert sind, prüfen konfigurierte Guards
Host-Aktionen; bei Antigravity ist die Hook-Durchsetzung hostabhängig (native
Hook-Messung steht aus). Codex nutzt nur die Command- und Write-Path-Kontrollen,
die sein Host-Bridge tatsächlich bereitstellt; gleiche Hook-Ereignisse oder
universelle Durchsetzung sind damit nicht behauptet. Einzelheiten stehen in
der [englischen Host-Grenzen-Referenz](PIPELINE_FLOW.md#optional-execution-and-host-boundary-reference).

## Supportgrenze und aktueller Scope

Dieser Leitfaden beschreibt den V3-Prozess und seine
Konfigurationspunkte. Er macht aus einer Repository-Regel keine hostweite
Durchsetzung, aus einem Governance-Pfad kein IAM und aus einem Maschinen-Gate
keinen Beweis jeder semantischen Eigenschaft.

Release-Stand von `0.7.0`: siehe [Überblick](docs/overview.md).

Das optionale Manifest ist `.claude/pipeline.yaml`; wo die Kalibrierungsdatei
liegt, steht in
[SETUP, Schritt 2](SETUP.md#2-complete-project-calibration-after-onboarding).

Normative Details stehen im [Operating Model](docs/operating-model.md). Für
Adoption und Migration nutze [SETUP.md](SETUP.md) und
[docs/migration.md](docs/migration.md). Migrationsbefehle für die
Pipeline-Source gehören in den gelegentlichen Maintainer-Pfad und nicht in
diesen Consumer-Lifecycle; SETUP beschreibt diesen Pfad sowie die geordnete
Runner-Bindung, den Neustart, die Klassifizierung und die Übernahme eines
Projekts. Für den optionalen Deploy-Ausklang siehe
[docs/deploy/README.md](docs/deploy/README.md).
