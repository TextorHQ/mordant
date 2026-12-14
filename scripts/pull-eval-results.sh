#!/usr/bin/env bash
# Regenerates the committed eval results on GitHub-hosted runners and unpacks them into this working tree.
# usage: scripts/pull-eval-results.sh <branch> [all|timeline|memory-file]
# The second argument regenerates one suite only (default all); the other suite's files are left as they are.
# Then review `git status`, commit the files, and push: CI runs on the commit as usual.
set -euo pipefail

branch="${1:?usage: scripts/pull-eval-results.sh <branch> [all|timeline|memory-file]}"
suites="${2:-all}"
case "$suites" in all|timeline|memory-file) ;; *) echo "unknown suite: $suites (all, timeline or memory-file)" >&2; exit 2 ;; esac
workflow=eval-results.yml
cd "$(git rev-parse --show-toplevel)"

# A dispatched run builds what is on the remote, not this checkout.
if [ "$(git rev-parse "$branch" 2>/dev/null || true)" != "$(git rev-parse "origin/$branch" 2>/dev/null || true)" ]; then
  echo "warning: $branch differs from origin/$branch; the run uses origin/$branch" >&2
fi

since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
gh workflow run "$workflow" --ref main -f "ref=$branch" -f "suites=$suites"
# The new run takes a moment to be listed.
run=""
for _ in $(seq 1 30); do
  run="$(gh run list --workflow "$workflow" --event workflow_dispatch --created ">=$since" --limit 1 --json databaseId --jq '.[0].databaseId // empty')"
  [ -n "$run" ] && break
  sleep 2
done
[ -n "$run" ] || { echo "no run of $workflow started" >&2; exit 1; }
echo "run $run: $(gh run view "$run" --json url --jq .url)"

gh run watch "$run" --exit-status --interval 30 >/dev/null

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
gh run download "$run" --name eval-results --dir "$tmp"
cp -R "$tmp"/. .
git status --short -- evals/results docs/evals
