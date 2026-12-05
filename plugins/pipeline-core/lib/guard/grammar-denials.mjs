// SPDX-License-Identifier: SUL-1.0
// Guard module "grammar-denials": a re-export facade. The declarations live in lib/grammar-denials-core.mjs (layering: lib code that needs
// them imports the core, never lib/guard); every name this module exported stays exported here.
export {
  GRAMMAR_DENIAL_GUIDANCE,
  MAX_AND_CHAIN_SEGMENTS,
  READ_SCOPE_DENIAL_CODE,
  READ_SCOPE_DENIAL_GUIDANCE,
  READ_COMMAND_UNSUPPORTED_CODE,
  READ_COMMAND_UNSUPPORTED_GUIDANCE,
  READ_COMMAND_UNSUPPORTED_NOTE,
  READ_CREDENTIAL_TARGET_CODE,
  READ_CREDENTIAL_TARGET_GUIDANCE,
  READ_CREDENTIAL_TARGET_REMEDY,
  READ_CREDENTIAL_TARGET_REMEDY_NATIVE,
  nativeReadCredentialTargetDenialText,
  ADMITTED_GRAMMAR_SHAPES,
  GRAMMAR_CD_TEST_ALTERNATIVE_EXAMPLE,
  POWERSHELL_GRAMMAR_EXAMPLES,
  READ_TARGET_CODE,
  READ_TARGET_EXACT_FILE_ADVICE,
  GRAMMAR_DENIAL_REMEDY,
  GRAMMAR_DENIAL_REMEDY_COMPACT,
  READ_SCOPE_DENIAL_REMEDY,
  GRAMMAR_DENIAL_REMEDY_SHORT,
} from "../grammar-denials-core.mjs";
import { POWERSHELL_ADMITTED_SHAPES as CORE_POWERSHELL_ADMITTED_SHAPES } from "../grammar-denials-core.mjs";

// C72b G2 (C10): the PowerShell tool lists with `Get-ChildItem -Force`, searches ONE literal file with `Select-String`, and `rg` is not on the PATH of every Windows machine, so the
// table the PowerShell refusals print follows. The table lives in the core module; this facade (the one the PowerShell dialect and its tests import) adds the two rows before the
// row that names `rg` and says where `rg` may be assumed. Every example is submitted to the dialect by lib/pins/shell-reads-and-refusals-fit-the-shell.test.mjs.
const RG_ROW = /^the version probes/u;
export const POWERSHELL_ADMITTED_SHAPES = CORE_POWERSHELL_ADMITTED_SHAPES.flatMap((entry) => (RG_ROW.test(entry.spelling)
  ? [
    { spelling: "a listing with Get-ChildItem (`-Force` for hidden entries, `-Name` for names only) of one contained path; `ls -la` and its relatives are shell spellings and are not admitted here",
      example: "Get-ChildItem -Force docs" },
    { spelling: "a search of ONE literal, contained file with Select-String (-Path or -LiteralPath, -Pattern, optionally -SimpleMatch and -CaseSensitive); this is the search to use where rg is not installed",
      example: "Select-String -Path docs/a.md -Pattern needle" },
    { ...entry, spelling: entry.spelling.replace("and a read-only `rg` search", "and, only where rg is installed (it is not on the PATH of every Windows machine), a read-only `rg` search") },
  ]
  : [entry]));
