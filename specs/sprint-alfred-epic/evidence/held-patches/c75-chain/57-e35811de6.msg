refactor(architecture): C75 the wave-7 lib entry points are declared public contracts and the bypass ratchet falls

The lib modules that the wave-7 guard and script changes newly import are
now declared public contracts of pipeline-core-lib, each with a reason line:
close-acceptance-record, open-minors (C75 AB), grammar-denials-core (C75 AF),
guard-command-grammar-core and protected-test-paths (C75 AA). The
contract-bypass baseline is lowered by its record route (guard 82 to 67,
scripts 1159 to 1149) and the map overview is regenerated.

AI-Assisted: true
Dispatch: stage-0 (elephant)
