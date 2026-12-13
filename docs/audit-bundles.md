# Audit bundles

An Audit Bundle is a create-only, offline-verifiable copy of the validated
artifacts of one completed Feature Package (see the
[Terms](README.md#terms-used-across-these-documents)). Its manifest binds the exact
candidate commit/tree, every copied byte digest, and the resolved organization
policy digest. It is evidence, not governance authority and not a release or
compliance claim.

Before planning, obtain the repository or organization's approved policy-pack
JSON and confirm its compatibility with the selected Core version using the
[policy-pack inspection procedure](organization-policy-packs.md). The pack is
an explicit governance input, not a file the Audit Bundle command creates or
an authority substitute. If there is no approved pack, stop rather than
inventing one. (The feature close can instead select the shipped baseline pack
by id in its own audit; the `plan` command below takes only a pack file.) Then
use the local CLI to emit a reviewable plan, build from that plan, and verify
an existing bundle. In the commands:

- `<plugin-root>` is the installed plugin directory (the command convention in
  the [documentation map](README.md)).
- `<feature-id>` is the Feature Package's folder name under `specs/`.
- `<core-version>` is the installed plugin version as plain `x.y.z`, without
  any `+build` suffix; the `pipeline-start` version line shows it.
- `<bundle-id>` is a name you choose for this bundle (the one-shot close uses
  the feature id).

```bash
node <plugin-root>/scripts/audit-bundle.mjs plan \
  --repo "$PWD" --manifest specs/<feature-id>/lifecycle.json \
  --bundle-id <bundle-id> --core-version <core-version> \
  --pack-file <policy-pack.json>
```

The `plan` command writes one JSON object to standard output. Redirect that
exact output into a pending JSON file in an operator-controlled location (for
example, append `> /absolute/path/to/reviewed-plan.json` to the command), review
the file, and pass the same file path as `--plan-file` to `build`. Do not pipe an
unreviewed plan directly into a build. Use `verify --bundle …` for the offline
digest check. Signing remains a separate provider boundary.

Choose the output path explicitly. The normal repository-relative convention
is `audit-bundles/<bundle-id>`; it is not an implicit `dist/` directory, and a
caller may select another safe repository-relative destination when its
retention policy requires it. For example:

```bash
node <plugin-root>/scripts/audit-bundle.mjs build \
  --repo "$PWD" --plan-file /absolute/path/to/reviewed-plan.json \
  --output "audit-bundles/<bundle-id>"

node <plugin-root>/scripts/audit-bundle.mjs verify \
  --bundle "./audit-bundles/<bundle-id>"
```

Each newly built bundle contains `README.md` beside `manifest.json`. It names
the candidate and copied artifacts, gives the portable offline verification
command and prerequisites, and states the assurance limits. The manifest
binds that README's digest, so verification rejects a missing or modified
guide. The guide does not claim that the bundle is self-contained, a signed
approval, a deployment record, or release authorization.

The bundle service refuses an invalid package, a missing candidate binding, an
incompatible policy pack, changed source bytes, and an existing destination.
Verification rehashes each bundled artifact and returns `invalid` for a missing
or tampered byte.

## What a successful check means

`verify` confirms that the bundle's present files still match its manifest.
`verified` means consistent, not complete: the check covers only what the
manifest names, and the generated README says which approvals this bundle type
does not enumerate.

The one-shot close (the single finish step that closes a feature; see
[Usage](usage.md)) can build a bundle for you. When it does, an approval it
could not carry (a chat-mode plan approval, a human-guard override) appears as a
typed gap item in the manifest. A bundle planned by hand with the commands above
names no such item, so a missing item is not evidence that none exists. Push and
release approvals and the final Verify and Security records are added to the
bundle by later follow-up lists under `proofs/`.

On a `mini` feature closed without an independent Critic (`skipped-mini-low-risk`
or `waived-by-po-mini`), `finish-feature --one-shot` writes a lightweight summary
guide at `audit-bundles/<feature>/<commit>/README.md` (without `manifest.json`),
whereas Critic-reviewed closes write full manifest-backed bundles verified with
`audit-bundle.mjs verify`.

A verified bundle does not prove who created or approved its contents, when they
were produced, or how an exported bundle was stored or transported. Signing and
long-term retention are separate operations: a signature can bind bytes but
cannot prove legal identity, key custody, trusted time, or external
authorization. Keep the bundle under your own access and retention policy. For the exact
threats, code-level checks and policy derivation, see the
[maintainer's Audit Bundle reference](audit-bundles-technical.md).
