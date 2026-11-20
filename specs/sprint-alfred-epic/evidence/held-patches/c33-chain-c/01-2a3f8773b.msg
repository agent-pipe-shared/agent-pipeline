refactor(layering): session-requester-bridge splits into four part files behind the unchanged facade, and three pins read the facade and its parts

Replaces the one-part variant of the previous split: the facade drops from 1,431 to 129 lines over four parts (core, child, continuity, owner-route); 170 declarations moved byte-identically, 45 exports unchanged, no import cycle. Three suites that read the facade text now read the facade and the four parts (the windows requester-ancestors structural pin, case C21D of finish-feature, the native platform process observer); each pins the same content as before. The four part files replace the former support file in the kernel list and the threat model. The kernel-closure suite reports the same eight base violations. A test change under QG-04 and a protected-route change that the PO applies as the human operator.

AI-Assisted: true
Dispatch: stage-0 (elephant)
