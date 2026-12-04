fix: C75 A an open required scanner stops the onboarding and cap.sca is required only with package sources

GW-17 (PO tiles 2026-12-02). Held patch c75-a by Goldfish
C75-A-REQUIRED-SCANNERS-STOP-THE-ONBOARDING-AND-SCA-NEEDS-PACKAGE-SOURCES: the
onboarding driver returns required-tools-missing with each tool's readiness
repair instead of an install-or-defer question, and repo.hasPackageSources is
read from the tracked lockfile and manifest names the SBOM close knows. The
security-scan v2 integration fixtures carry one tracked lockfile, because they
pin a project that needs the SCA scanner.

AI-Assisted: true
Dispatch: stage-0 (elephant)
