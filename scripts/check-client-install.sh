#!/bin/sh
# Proves the install line in client/README.md. The client-dist branch is client/ alone at the root of a git repository,
# so this makes that repository from the committed client/ folder, installs it the way a consumer does (a git
# dependency), then imports it and type-checks a call against it. Run from the repository root, with client/ committed.
set -eu
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
branch=client-install-check
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/dist" "$tmp/app"
git -C "$root" archive HEAD:client | tar -x -C "$tmp/dist"
git -C "$tmp/dist" init -q -b client-dist
git -C "$tmp/dist" add -A
git -C "$tmp/dist" -c user.name=ci -c user.email=ci@example.com commit -qm "client"
cd "$tmp/app"
npm init -y >/dev/null
npm install --no-audit --no-fund "git+file://$tmp/dist#client-dist"
test ! -e node_modules/typescript || { echo "the client pulled a dependency into the consumer" >&2; exit 1; }
cat > check.mjs <<'JS'
import { createMordant, MordantError } from "@textorhq/mordant-client";
import { readyUrl } from "@textorhq/mordant-client/node";
if (typeof createMordant !== "function" || typeof MordantError !== "function" || typeof readyUrl !== "function") process.exit(1);
JS
node check.mjs
cat > check.ts <<'TS'
import { createMordant } from "@textorhq/mordant-client";
const mordant = createMordant({ url: "http://127.0.0.1", token: "t" });
const recall: Promise<{ items: { id: string }[] }> = mordant.memories.recall({ query: "x" });
void recall;
TS
"$root/node_modules/.bin/tsc" --noEmit --strict --module nodenext --moduleResolution nodenext --target es2023 --lib es2023,dom --skipLibCheck check.ts
echo "client install ok"
