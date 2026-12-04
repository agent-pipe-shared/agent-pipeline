fix(guard): C75 the State path shell lane is a never-liftable kernel module of the guard split map

C75 AA added lib/guard/state-path-shell-write.mjs, but the split map and the
never-liftable kernel list did not name it (GSC01/GSC05 red): a guard
maintenance window could have lifted it. The map names it at layer 6
(it imports shell-grammar at layer 3; lifecycle-gate and evaluate import
it), the kernel paths list and the threat model list it, and the module
count in GSC01 is restated from 29 to 30 under QG-04.

AI-Assisted: true
Dispatch: stage-0 (elephant)
