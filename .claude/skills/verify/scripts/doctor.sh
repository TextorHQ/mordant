#!/usr/bin/env bash
# Is this sandbox worth driving? Read-only: it starts nothing and writes nothing.
#
#   doctor.sh <RUN>
#
# Checks the checkout (node, tsx, revision), that the sandbox environment stays inside RUN, and for each memory
# in the sandbox whether its daemon is ours and answering. Exits 1 on anything that makes a drive meaningless.
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
run="${1:?usage: doctor.sh <RUN>}"
bad=0
ok() { echo "ok    $*"; }
no() { echo "FAIL  $*"; bad=1; }

[[ -f "$run/sandbox.env" && "$(basename "$run")" == mordant-verify.* ]] || { no "$run is not a sandbox made by sandbox.sh new"; exit 1; }
# shellcheck disable=SC1091
source "$run/sandbox.env"
ok "sandbox $run, evidence $EVIDENCE"

major="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$major" -ge 22 ]] && ok "node $(node --version)" || no "node $(node --version), package.json wants >=22"
[[ -x "$REPO/node_modules/.bin/tsx" ]] && ok "tsx installed" || no "no node_modules/.bin/tsx; run npm ci in $REPO"
ok "revision $(git -C "$REPO" rev-parse --short HEAD)$(git -C "$REPO" diff --quiet HEAD || echo ' plus uncommitted changes')"

envs="$("$here/sandbox.sh" env "$run")"
for key in HOME MORDANT_HOME TMPDIR; do
  val="$(grep "^$key=" <<< "$envs" | cut -d= -f2-)"
  [[ "$val" == "$run"/* ]] && ok "$key=$val" || no "$key=$val is outside the sandbox"
done
grep -q '^MORDANT_PORT=0$' <<< "$envs" && ok "MORDANT_PORT=0 (each daemon takes a free port)" || no "MORDANT_PORT is not 0"
grep -qE '^(XDG_|CLAUDE_CONFIG_DIR)' <<< "$envs" && no "XDG_* or CLAUDE_CONFIG_DIR leaks into the sandbox" || ok "no XDG_* or CLAUDE_CONFIG_DIR in the sandbox"

if [[ ! -f "$run/m/config.json" ]]; then
  ok "no memory yet (the first command that needs one makes default)"
else
  for name in $(node -p "Object.keys(JSON.parse(require('fs').readFileSync('$run/m/config.json','utf8')).memories).join(' ')"); do
    rec="$run/m/$name/run.json"
    if [[ ! -f "$rec" ]]; then ok "memory $name: stopped"; continue; fi
    read -r pid id port < <(node -p "const r=JSON.parse(require('fs').readFileSync('$rec','utf8')); [r.pid,r.id,r.port??''].join(' ')")
    if ! kill -0 "$pid" 2>/dev/null; then no "memory $name: run.json names pid $pid, which is gone (stale record)"; continue; fi
    if [[ -z "$port" ]]; then no "memory $name: pid $pid is still starting (no port yet)"; continue; fi
    said="$(curl -s --max-time 2 "http://127.0.0.1:$port/local/run" || true)"
    if [[ "$said" == *"\"$id\""* ]]; then ok "memory $name: daemon pid $pid answers as this run on 127.0.0.1:$port"
    else no "memory $name: 127.0.0.1:$port does not answer as run $id (got: ${said:-nothing})"; fi
  done
fi
exit "$bad"
