perf(authority): C75 AL the session-authority registry closure walk is memoized per boundary

PO tile 2026-12-03 (Claude Windows greenfield 070_15 V7 follow-up: one
admission read the registry for 249 s, 1017 checks). registryClosure
memoizes its proven result on the live authority boundary, keyed by the
repository digest, the indexed row refs and participant digest, and the
lstat identity (dev, ino, mode, nlink, uid, size, mtime, ctime) and names
of every walked directory and entry. A second state read in the same
boundary with an unchanged key reuses the result; any key change, any
publish/move/unlink through the registry writer, or a new boundary walks
again with every owner, DACL, bound and unknown-entry check unchanged. The
slow-admission refusal prints full walks and memo hits. The next Windows
greenfield is the proof.

Cases C75-AL-1..6 (incl. AL-2b) in session-authority-registry-fewer-checks.

AI-Assisted: true
Dispatch: stage-0 (elephant)
