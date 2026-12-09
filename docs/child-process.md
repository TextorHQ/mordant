# Run Mordant as a child process

An app can start its own Mordant for one owner, with no account step, and talk to it as that owner. Millhand does this. The app owns the process: Mordant starts with the app and stops with it.

This is local mode (see [Try it on your machine](local.md)) with four settings for a parent: its own data folder and port, a ready line, a secret for the owner's session, and the pages allowed to frame it.

## Start

Run `mordant serve` as a foreground child. Do not detach it. It binds to `127.0.0.1`, uses the embedded database and makes the owner on first start.

| Variable | Set it to |
| --- | --- |
| `MORDANT_HOME` | The data folder the app owns. The memory lives in `<MORDANT_HOME>/default`; the logs and `config.json` sit in `MORDANT_HOME`. |
| `MORDANT_PORT` | A port, or `0` to take a free one. |
| `MORDANT_IDLE_MINUTES` | `0`, so it never stops by itself. |
| `MORDANT_BOOTSTRAP_SECRET` | A random secret of 32 characters or more, new for each run. See below. |
| `MORDANT_EMBED_ORIGINS` | The origins that may frame `/embed`, such as `http://127.0.0.1:5173`. See [embedding](embed.md). |

From source use `node dist/cli.js serve`. With the package installed, `mordant serve`. Pass the variables in the child's environment, never in its arguments.

## Ready line

Standard output carries the server's log lines too. When the server is listening, it prints one line of JSON:

```json
{"ready":true,"url":"http://127.0.0.1:54321"}
```

Read lines until one parses as JSON with `ready: true`. The `url` has the port the system chose. If the process exits first, nothing else is coming: another Mordant holds that data folder, or start-up failed. Read standard error. The record `run.json` in the memory's folder is still written, but you do not need to read it.

## Get the owner's session

Trade the secret you set for the owner's session:

```
POST /v1/auth/bootstrap
{ "secret": "<MORDANT_BOOTSTRAP_SECRET>" }
→ 200 { "token": "mdt_session_…" }
```

Send the token as `Authorization: Bearer <token>`. It lasts 30 days, which is longer than any run you will keep up. Each call makes a new session.

- A missing, wrong or malformed secret gets the same answer, `401 {"error":"unauthorized"}`.
- With no secret set, the route does not exist (`404`).
- Setting a secret outside local mode, or one shorter than 32 characters, stops the server at start. The secret is never logged.
- The route allows 10 tries, then one more every 6 seconds (`429`).
- The secret lives in your process and the child's environment. Keep it out of arguments and logs.

You never need to read `owner.json` or the other records in the data folder.

## What the owner session can do

It is the person's own session, the same as a sign-in. From it:

- `GET /v1/me` says who you are.
- `GET /v1/channels` lists channels. The one with `kind: "owner_only"` is the owner's private one.
- `POST /v1/principals` with `{"kind":"agent","display_name":"millhand"}` makes an agent, and `POST /v1/grants` with `{"agent_id":"…","default_channel_id":"<private channel>"}` issues its grant. The answer has the agent's token, shown once. The default grant may recall and remember, not forget.
- `POST /v1/auth/handoff` gives a code for a frame. See [embedding](embed.md).

## Stop

Send `SIGTERM` (or `SIGINT`). The server stops taking requests, gives open ones two seconds, closes the database, removes `run.json` and exits with code 0. Wait for the exit before you delete or copy the data folder.

If the parent dies without a signal, the child keeps running. The next start of the same folder finds it held and exits. Stop it by its process number, or have the parent kill it on exit.

## Example

Save as `child.mjs` and run `node child.mjs` from a checkout after `npm run build`.

```js
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const secret = randomBytes(32).toString("base64url");
const child = spawn(process.execPath, ["dist/cli.js", "serve"], {
  stdio: ["ignore", "pipe", "inherit"],
  env: { ...process.env, MORDANT_HOME: mkdtempSync(join(tmpdir(), "mordant-")), MORDANT_PORT: "0",
         MORDANT_IDLE_MINUTES: "0", MORDANT_BOOTSTRAP_SECRET: secret },
});
const url = await new Promise((resolve, reject) => {
  child.once("exit", (code) => reject(new Error(`mordant exited with ${code}`)));
  createInterface({ input: child.stdout }).on("line", (line) => {
    try { if (JSON.parse(line).ready) resolve(JSON.parse(line).url); } catch {}
  });
});
const post = (path, body, token) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json",
  ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) }).then((r) => r.json());
const { token } = await post("/v1/auth/bootstrap", { secret });
console.log(await (await fetch(url + "/v1/me", { headers: { authorization: `Bearer ${token}` } })).json());
child.kill("SIGTERM");
await new Promise((done) => child.once("exit", done));
