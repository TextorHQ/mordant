#!/usr/bin/env bash
# Run the mordant CLI from this checkout's source, inside a sandbox, in the current folder.
#
#   m.sh <RUN> <mordant args...>       e.g. (cd "$RUN/work" && m.sh "$RUN" connect cursor)
#
# It refuses to run unless the current folder is inside RUN.
# Prints stdout and stderr as the CLI did and exits with its code. Each call is also appended to
# <evidence>/transcript.txt: the command, the folder, stdout, stderr and the exit code.
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
run="${1:?usage: m.sh <RUN> <mordant args...>}"
shift
env_lines="$("$here/sandbox.sh" env "$run")" || exit 2
# `project publish` writes into the git repository it runs in. Run only inside the sandbox, so it never writes this checkout.
case "$(pwd -P)/" in
  "$(cd "$run" && pwd -P)"/*) ;;
  *) echo "m.sh runs only inside the sandbox. cd \"$run/work\" (or a fixture repo under it) first." >&2; exit 2 ;;
esac
# shellcheck disable=SC1091
source "$run/sandbox.env"

out="$(mktemp "$run/tmp/out.XXXXXX")"
err="$(mktemp "$run/tmp/err.XXXXXX")"
envargs=()
while IFS= read -r line; do envargs+=("$line"); done <<< "$env_lines"
env -i "${envargs[@]}" "$REPO/node_modules/.bin/tsx" "$REPO/src/cli.ts" "$@" > "$out" 2> "$err" < /dev/null
code=$?
cat "$out"
cat "$err" >&2
{
  printf '\n### $ mordant %s\n' "$*"
  printf 'cwd: %s\n' "$PWD"
  printf -- '--- stdout\n'; cat "$out"
  printf -- '--- stderr\n'; cat "$err"
  printf -- '--- exit %s\n' "$code"
} >> "$EVIDENCE/transcript.txt"
rm -f "$out" "$err"
exit "$code"
