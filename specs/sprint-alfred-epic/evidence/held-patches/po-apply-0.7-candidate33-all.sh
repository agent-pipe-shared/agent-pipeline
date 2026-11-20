#!/usr/bin/env bash
# Candidate 33, ONE command for the PO: applies every held chain of candidate 33 that is not applied yet, in order.
# Run from anywhere inside the repository with a clean tree: bash specs/sprint-alfred-epic/evidence/held-patches/po-apply-0.7-candidate33-all.sh
#
# Order: the first chain (c33-chain), then c33-chain-b, c33-chain-c, ... in alphabetical order of the suffix. New chains that are
# exported later are picked up automatically; nothing here needs editing.
# Idempotent and resumable: a chain whose every patch subject is already in the history of HEAD is skipped as a whole; a partly applied
# chain is run again and its own script skips the patches that are in. The script stops at the first failure and says which chain.
# It never stamps, installs, pushes or approves anything. Each chain script commits as the human operator (--no-verify), as before.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
H=specs/sprint-alfred-epic/evidence/held-patches

if [ -n "$(git status --porcelain)" ]; then
  echo "refusing to start: the work tree is not clean. Commit or move the changes first:"
  git status --short
  exit 1
fi

chains=("$H/c33-chain/po-apply-0.7-candidate33.sh")
for f in "$H"/c33-chain-*/po-apply-0.7-candidate33-*.sh; do
  [ -e "$f" ] && chains+=("$f")
done

applied=0
skipped=0
for script in "${chains[@]}"; do
  if [ ! -f "$script" ]; then echo "missing chain script $script"; exit 1; fi
  # The subjects this chain applies are the quoted second argument of its `step <id> '<subject>'` lines.
  total=0
  present=0
  history=$(git log --format=%s)
  while IFS= read -r line; do
    # The line is `step <id> '<subject>'` in shell quoting (an apostrophe in a subject is written '"'"'): let the shell unquote it.
    eval "set -- ${line#step }"
    subject=$2
    total=$((total + 1))
    if grep -Fxq -- "$subject" <<<"$history"; then present=$((present + 1)); fi
  done < <(grep -E "^step [^ ]+ '" "$script" || true)
  name=$(basename "$(dirname "$script")")
  if [ "$total" -gt 0 ] && [ "$present" -eq "$total" ]; then
    echo "== $name: already applied ($present of $total patches), skipped"
    skipped=$((skipped + 1))
    continue
  fi
  echo "== $name: applying ($present of $total patches already in)"
  if ! bash "$script"; then
    echo "FAILED in $name. The tree may hold a partly applied chain: look at 'git status' and 'git log -3', then run this command again (it resumes)."
    exit 1
  fi
  applied=$((applied + 1))
done

echo
echo "candidate 33: $applied chain(s) applied, $skipped already applied."
echo "NOT stamped, NOT installed, NOT pushed. Full Verify and Critic have not run; PO acceptance is pending."
git log --oneline -3
git status --short
