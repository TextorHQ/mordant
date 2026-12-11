#!/usr/bin/env bash
# A throwaway place to drive Mordant in, so nothing touches the real ~/.local/share/mordant, ~/.claude.json
# or Claude Desktop's settings.
#
#   sandbox.sh new         Make a sandbox. Prints its folder (the RUN every other helper takes) and nothing else.
#   sandbox.sh env <RUN>   Print the whole environment a command in the sandbox gets, one KEY=VALUE a line.
#
# The environment is built from nothing (env -i), so XDG_*, CLAUDE_CONFIG_DIR and any MORDANT_* in your shell
# never reach Mordant. Only MORDANT_IDLE_MINUTES and MORDANT_MEMORY pass through when you set them.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../../.." && pwd)"

case "${1:-}" in
  new)
    tmp="${TMPDIR:-/tmp}"
    run="$(mktemp -d "${tmp%/}/mordant-verify.XXXXXX")"
    id="$(date +%Y%m%d-%H%M%S)-${run##*.}"
    evidence="$repo/.verify-evidence/$id"
    mkdir -p "$run/home" "$run/m" "$run/work" "$run/tmp" "$evidence"
    printf 'REPO=%s\nEVIDENCE=%s\n' "$repo" "$evidence" > "$run/sandbox.env"
    {
      echo "run: $run"
      echo "evidence: $evidence"
      echo "revision: $(git -C "$repo" rev-parse --short HEAD)$(git -C "$repo" diff --quiet HEAD || echo ' (uncommitted changes)')"
      echo "node: $(node --version)"
      echo "started: $(date -u +%FT%TZ)"
    } > "$evidence/meta.txt"
    echo "$run"
    ;;
  env)
    run="${2:?usage: sandbox.sh env <RUN>}"
    [[ -f "$run/sandbox.env" ]] || { echo "$run is not a sandbox (no sandbox.env)" >&2; exit 2; }
    echo "PATH=$PATH"
    echo "HOME=$run/home"
    echo "TMPDIR=$run/tmp"
    echo "LANG=${LANG:-en_US.UTF-8}"
    echo "MORDANT_HOME=$run/m"
    echo "MORDANT_PORT=0"
    [[ -n "${MORDANT_IDLE_MINUTES:-}" ]] && echo "MORDANT_IDLE_MINUTES=$MORDANT_IDLE_MINUTES"
    [[ -n "${MORDANT_MEMORY:-}" ]] && echo "MORDANT_MEMORY=$MORDANT_MEMORY"
    true
    ;;
  *)
    sed -n '2,10p' "$0" >&2
    exit 2
    ;;
esac
