#!/usr/bin/env bash
# Tear down one sandbox: stop the daemons it started, confirm each pid is gone, keep the evidence, remove the rest.
#
#   cleanup.sh <RUN>
#
# Stops each memory's daemon with `mordant stop --memory <name>` in the same sandbox, never by process name.
# Before removing the sandbox it copies the daemon logs and any app settings `connect` wrote into the evidence
# folder, then writes <evidence>/cleanup.txt. Safe to run twice. Exits 1 if a daemon would not stop; the sandbox
# is then left in place so you can look.
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
run="${1:?usage: cleanup.sh <RUN>}"
[[ -d "$run" ]] || { echo "$run is already gone."; exit 0; }
[[ -f "$run/sandbox.env" && "$(basename "$run")" == mordant-verify.* ]] || { echo "$run is not a sandbox made by sandbox.sh new; not touching it." >&2; exit 2; }
# shellcheck disable=SC1091
source "$run/sandbox.env"
report="$EVIDENCE/cleanup.txt"
: > "$report"
say() { echo "$*" | tee -a "$report"; }
stuck=0

if [[ -f "$run/m/config.json" ]]; then
  for name in $(node -p "Object.keys(JSON.parse(require('fs').readFileSync('$run/m/config.json','utf8')).memories).join(' ')"); do
    rec="$run/m/$name/run.json"
    if [[ ! -f "$rec" ]]; then say "memory $name: not running"; continue; fi
    pid="$(node -p "JSON.parse(require('fs').readFileSync('$rec','utf8')).pid")"
    (cd "$run/work" && "$here/m.sh" "$run" stop --memory "$name") 2>&1 | sed 's/^/  /' | tee -a "$report"
    for _ in $(seq 1 100); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
    if kill -0 "$pid" 2>/dev/null; then say "memory $name: daemon pid $pid is STILL RUNNING"; stuck=1
    else say "memory $name: daemon pid $pid is gone"; fi
  done
fi

mkdir -p "$EVIDENCE/sandbox"
cp "$run"/m/*.log "$EVIDENCE/sandbox/" 2>/dev/null
[[ -f "$run/home/.claude.json" ]] && cp "$run/home/.claude.json" "$EVIDENCE/sandbox/home.claude.json"
[[ -f "$run/home/.cursor/mcp.json" ]] && cp "$run/home/.cursor/mcp.json" "$EVIDENCE/sandbox/home.cursor.mcp.json"
desktop="$run/home/Library/Application Support/Claude/claude_desktop_config.json"
[[ -f "$desktop" ]] && cp "$desktop" "$EVIDENCE/sandbox/claude_desktop_config.json"

if [[ "$stuck" == 1 ]]; then say "left $run in place because a daemon did not stop"; exit 1; fi
rm -rf "$run"
say "removed $run"
say "evidence kept in $EVIDENCE"
