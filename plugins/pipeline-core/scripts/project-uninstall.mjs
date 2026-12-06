#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// Source target: plugins/pipeline-core/scripts/project-uninstall.mjs
import {createProjectUninstallController} from '../lib/project-uninstall.mjs';
import {validateUninstallContract} from '../lib/project-uninstall-contract.mjs';
import {isDirectInvocation} from '../lib/entrypoint.mjs';
const USAGE = "Usage: project-uninstall.mjs <plan|apply|resume> --root <dir> [--plan-sha256 <64-hex> --activate]";
const HELP = [
 USAGE,
 "",
 "Repository-level Agent Pipeline uninstaller (removes Pipeline hooks, projection keys, and .agents/ entries",
 "for one repository; archives private hook state; records a declined scope).",
 "Preserves AGENTS.md, CLAUDE.md, docs/, specs/, backlog/, Git history, user stores, and PO signing keys.",
 "",
 "Flags:",
 "  --root <dir>            Repository root path (required)",
 "  --plan-sha256 <64-hex>  Digest printed by plan (required for apply/resume)",
 "  --activate              Explicit activation flag (required for apply/resume)",
 "",
 "Execution boundary:",
 "  Agents may run read-only `plan`. Only the PO may run `apply` or `resume` in their own terminal.",
 "",
 "Global runner plugin removal (Claude Code, Codex, Antigravity):",
 "  Run `node <plugin-root>/scripts/runner-uninstall.mjs --help` for global plugin uninstall.",
].join("\n");
export function main(argv=process.argv.slice(2),{write=value=>console.log(JSON.stringify(value))}={}){
 if(argv.length===1&&(argv[0]==='--help'||argv[0]==='-h')){process.stdout.write(`${HELP}\n`);return 0;}
 try{const [verb,...rest]=argv;if(!['plan','apply','resume'].includes(verb))throw Error('PU-CLI');const flags=new Map();for(let i=0;i<rest.length;i++){const flag=rest[i];if(!['--root','--plan-sha256','--activate'].includes(flag)||flags.has(flag))throw Error('PU-CLI');if(flag==='--activate')flags.set(flag,true);else{const value=rest[++i];if(!value||value.startsWith('--'))throw Error('PU-CLI');flags.set(flag,value);}}const rootDir=flags.get('--root');if(!rootDir)throw Error('PU-CLI');const request={schema:'pipeline.project-uninstall-request.v1',verb,rootDir,activate:flags.get('--activate')===true,planSha256:flags.get('--plan-sha256')??null};if(!validateUninstallContract('request',request))throw Error('PU-CLI');if(verb==='plan'&&(flags.has('--activate')||flags.has('--plan-sha256')))throw Error('PU-CLI');const controller=createProjectUninstallController();let result;if(verb==='plan')result=controller.plan({rootDir});else{if(flags.get('--activate')!==true||!/^[a-f0-9]{64}$/.test(flags.get('--plan-sha256')??''))throw Error('PU-CLI');const options={rootDir,planSha256:flags.get('--plan-sha256'),activate:true};try{result=controller.resume(options);}catch(e){if(verb==='resume'||e.code!=='PU-JOURNAL-MISSING')throw e;const plan=controller.plan({rootDir});result=controller.apply(plan,options);}}write(result);return 0;}catch(e){write({schema:'pipeline.project-uninstall-error.v1',status:'refused',code:e.code??e.message??'PU-FAILED',...(e.instructions?{instructions:e.instructions}:{}),implementationAuthority:false});return 1;}
}
if(isDirectInvocation(import.meta.url))process.exitCode=main();
