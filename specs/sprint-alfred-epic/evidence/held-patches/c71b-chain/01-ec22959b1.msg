fix(windows): the private-directory hardener builds a fresh DACL instead of editing a non-canonical inherited one

A Windows greenfield stopped at apply-portable-seed with InvalidOperationException: the new project folder inherited a DACL out of canonical order, and .NET refuses SetAccessRuleProtection and ResetAccessRule on such an ACL. The hardener now reads only the Owner section and persists a freshly built protected DACL with the one current-user ACE, plus the owner when it differs. Pinned by a source case and a Windows-only case that builds a non-canonical DACL first.

AI-Assisted: true
Dispatch: stage-0 (elephant)
