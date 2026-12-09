# Try it on your machine

You need [Node](https://nodejs.org) 22 or newer. There is no Docker, no account to create and no server to keep running.

```sh
npx mordant demo                 # load a sample mind and watch the recall rule work
npx mordant connect claude-code  # give Claude Code its own memory here
npx mordant open                 # look at the mind in your browser
```

> Until the first release is on npm, run it from source: `git clone` this repo, then `npm install && npm run build && npm link`. After that the command is `mordant`.

## What happens

Mordant keeps everything in one folder, `~/.mordant`: the database, your files, and its own records. Set `MORDANT_HOME` to use another folder, for example to try something without touching your real memory.

Nothing runs until it is needed. The first command starts Mordant in the background. It listens on this machine only (`127.0.0.1`, port 4673), and it stops by itself after 30 quiet minutes. The next command or agent call starts it again in a second or two.

The first start makes your account, so sign-up is never open to anyone else. `mordant open` signs the browser in with a code that works once. There is no password to remember.

## Connect an agent

```sh
mordant connect claude-code      # runs `claude mcp add` for you
mordant connect claude-desktop   # writes Claude Desktop's settings file
mordant connect cursor           # writes ~/.cursor/mcp.json
mordant connect my-script        # any other name: prints the setting to paste in
```

Each name becomes its own agent with its own grant: it may recall and remember, not forget, in your private channel. You can see, change or revoke it under Settings in the web app. Running `connect` again after a revoke issues a new grant. Nothing else does.

The setting tells the app to run `mordant mcp <name>`. That small program speaks MCP to the app and passes each call to the background server, starting it first if it has stopped. So the app starts Mordant itself, and several apps share the one server.

## Commands

| Command | What it does |
| --- | --- |
| `mordant demo` | Loads a sample mind once (you, Alice and Bob), then asks one question in two rooms to show that a private memory stays out of the group. |
| `mordant connect <app>` | Gives an agent app its own memory here. |
| `mordant open` | Opens the web app, signed in. |
| `mordant status` | Says whether Mordant is running, where its data is and which apps are connected. |
| `mordant start` | Starts it in the background. With `--keep` it runs until you stop it. |
| `mordant stop` | Stops it. |

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `MORDANT_HOME` | `~/.mordant` | Where everything is kept. |
| `MORDANT_PORT` | `4673` | Port on `127.0.0.1`. |
| `MORDANT_IDLE_MINUTES` | `30` | Quiet minutes before it stops. `0` keeps it running. |
| `MORDANT_THINKER_MODEL` | unset | As in [self-hosting](self-hosting.md): the Claude model that pulls ideas out of a ramble. |

## Limits

- One person. For a household or a team, [run it with Docker](self-hosting.md).
- Other devices can't reach it, so the phone apps and sign-in from claude.ai or ChatGPT need a hosted or self-hosted server.
- The embedded database allows one process per data folder. Mordant keeps a record of the running server in `run.json` and a second start leaves it alone. Don't run the server commands (`migrate`, `tenants`, `verify-ledger`) against `~/.mordant` while it is running.
- Anyone who can read `~/.mordant` as you can read your memory. The folder and its records are readable by your user only.
- To back up, stop Mordant and copy the folder. To start over, stop it and remove the folder.
- Tested on Linux. macOS should behave the same. Windows is untested.
