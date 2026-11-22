feat(agy,routing): migrate Antigravity V3 routes and pin defaults to Gemini 4 (C34-G4M)

- Move Antigravity cells in runner-profiles-v3.json and runner-mappings.json from retired gemini-3.1-pro-* / gemini-3.8-flash-* defaults to live agy models Gemini 4 IDs (gemini-4-carbon-high for design/advisory, gemini-4-neon-high for execution/mini/deep/test_author/readiness/review, gemini-4-hydrogen-high/medium/low for implement/read/mechanic)
- Teach tierOf in lib/agy-native-goldfish.mjs the Gemini 4 carbon/argon (pro) and neon/hydrogen (flash) families, including -tiered-* host variants (F4a)
- Update APPROVED_IMPLEMENT_MODEL/EFFORT in elephant-agy-implementation-dispatch.mjs and add labelled low-confidence Gemini 4 estimates to config/model-list-prices.json
- Teach runner-profile-migration-v3.mjs to migrate projects pinned to the outgoing Gemini-3 registry digest (pin and default Antigravity cells, preserving custom overrides and open split packets) and migrate this repository's pipeline.user.yaml

AI-Assisted: true
Dispatch: stage-0 (elephant)
