fix(guard): C76 FU1b mkdir of a protected test path is judged by the protected-test-path rules

mkdir is a writer in the parsed branch only, through the new
PARSED_ONLY_WRITE_EXECUTABLES set. The unparsed fallback keeps
WRITE_EXECUTABLES, so a command that only names the word mkdir is still no
write. Its operand rule skips the value of -m / --mode / -pm and marks the
targets as directory creation. The dev-plan lane no longer names mkdir
operands twice. mkdir of a protected test path is now judged like touch.
The C75-AO cases and the FU1 cases stay green.

AI-Assisted: true
Dispatch: C76-FU1B-MKDIR-OF-A-PROTECTED-TEST-PATH-IS-JUDGED-BY-THE-PROTECTED-TEST-PATH-RULES (goldfish)
