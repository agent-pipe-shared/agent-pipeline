fix(windows): C75 AH parallel dispatch on Windows retries transient authority sharing and CAS contention and names the cause

Claude Windows greenfield 070_15 report V7 (PO tile: code analysis and fix
in C75; the next Windows greenfield is the proof). The owned-authority
helper opens directory handles with read+write sharing (never DELETE) and
carries the Win32 error on every WIN-AUTH-OPEN; the backend retries a
read-only memo-miss observation with jittered waits only inside the
admission deadline and records attempts, OS error and failed path; the
readiness wrapper treats WIN-AUTH-CAS as contention (jittered pause, probe
repeated before the cause is believed); the lock-held race retry is
jittered; the slow-admission refusal counts checks per class and names the
exact heal command and its no-Goldfish-running rule. Root-cause analysis of
all four symptoms in the held-patch notes; the registry read bound and the
host-commit drift retry stay follow-ups. No DACL, owner or private-path
check changed.

Cases NR14-NR19, E5 x7, NGFO12, NGFO13.

AI-Assisted: true
Dispatch: stage-0 (elephant)
