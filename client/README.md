# Mordant client

A typed client for the [Mordant](../README.md) REST API, for apps and agent harnesses that call a Mordant server. It is plain `fetch`, has no dependencies, and runs in Node 22 and in a browser. It is [Apache 2.0](LICENSE), like the apps, so a plug-in under any licence may use it. The server is AGPL-3.0.

The types are written out here and checked against the server's own schemas in the server's repository, so they cannot drift from it. See [How the types stay true](#how-the-types-stay-true).

## Install

Nothing is on npm yet. Install it from git. npm cannot install a folder of a repository, so the client has a branch of its own, `client-dist`, that holds only this folder:

```sh
npm install "github:TextorHQ/mordant#client-dist"
```

npm builds it on install (`prepare` runs `tsc`) and leaves no dependencies in your `node_modules`. To pin it, use the commit hash of the branch's head in place of `client-dist`.

Maintainers refresh the branch after a change to `client/`:

```sh
git subtree split --prefix=client -b client-dist
git push --force-with-lease origin client-dist
```

`scripts/check-client-install.sh` runs the whole path on a local copy: split, install as a consumer, import, type-check.

## Use

Start a Mordant as your child process (see [Run Mordant as a child process](../docs/child-process.md)), make an agent, and give it a grant:

```ts
import { spawn } from "node:child_process";
import { createMordant } from "@textorhq/mordant-client";
import { readyUrl } from "@textorhq/mordant-client/node";

const secret = crypto.randomUUID() + crypto.randomUUID();
const child = spawn("mordant", ["serve"], {
  stdio: ["ignore", "pipe", "inherit"],
  env: { ...process.env, MORDANT_PORT: "0", MORDANT_IDLE_MINUTES: "0", MORDANT_BOOTSTRAP_SECRET: secret },
});
const url = await readyUrl(child.stdout);

const owner = createMordant({ url, token: (await createMordant({ url }).auth.bootstrap(secret)).token });
const channel = (await owner.channels.list()).find((c) => c.kind === "owner_only")!;
const { id } = await owner.principals.create({ kind: "agent", display_name: "my-app" });
const grant = await owner.grants.issue({ agent_id: id, default_channel_id: channel.id, authorization_details: { actions: ["recall", "remember"], minds: [] } });

const agent = createMordant({ url, token: grant.token });
await agent.memories.remember({ content: "Alice likes plum jam", kind: "fact" });
const priming = await agent.memories.prime({ event: { text: "What should I bring Alice?" } });
console.log(priming.cued.items.map((i) => i.content));
child.kill();
```

## Calls

`createMordant({ url, token, fetch? })` returns plain async functions. It keeps no state, retries nothing and caches nothing. Pass `fetch` to use your own. Every call takes and returns the API's own JSON shapes, with its `snake_case` names.

| Group | Calls | Token |
| --- | --- | --- |
| `auth` | `bootstrap(secret)`, `handoff()` | none, session |
| `me()` | who the token belongs to | session |
| `principals` | `create`, `retire` | session |
| `grants` | `issue` (with `minds`), `setMinds`, `revoke` | session |
| `channels` | `list`, `create` | agent or session (`create`: session) |
| `memories` | `remember`, `recall`, `prime`, `forget` | agent or session |
| `self()` | the agent's traits, adaptations and narrative | agent |
| `skills` | `list`, `read` | agent or session |
| `mind` | `list`, `summary`, `item`, `keepInMind`, `letGo`, `share`, `unshare` | session |
| `ledger` | `decisions`, `verify` | session of an owner or admin |

Not covered: files on a memory (multipart upload), `consolidate`, `reflect`, roles, resource access, billing, sign-in with OIDC, SCIM and OAuth.

A failed call throws one `MordantError` with `status`, `code` (the server's `error`, such as `not_found`, `unauthorized`, `bad_request`, `forbidden`, `plan_limit` or `rate_limited`), `message` and the parsed `body`. A missing and a forbidden memory both come back as `not_found`. A network failure is the error `fetch` threw.

```ts
import { MordantError } from "@textorhq/mordant-client";

try {
  await owner.mind.item(someId);
} catch (e) {
  if (e instanceof MordantError && e.code === "not_found") { /* … */ }
  else throw e;
}
```

`@textorhq/mordant-client/node` holds `readyUrl(stream)`, which reads a child's standard output for the ready line. It uses Node, so keep it out of browser code. The main entry has no Node imports.

## How the types stay true

`src/types.ts` is written by hand. In the server's repository, `test/client.test.ts` checks each type for exact equality with the type the server builds from its zod schemas (what it accepts) or returns (what it sends). An added, dropped or reshaped field on the server fails `npm run typecheck` there until this file says the same. Those checks cover the types this client uses. A route the client does not call is not checked.

## Develop

```sh
npm run build --prefix client   # needs the root install
npm test                        # in the repository root: runs the client against the real app
```
