# Try it on your machine

You need [Node](https://nodejs.org) 22 or newer. There is no Docker, no account to create and no server to keep running.

```sh
npx mordant demo                 # load a sample mind and watch the recall rule work
npx mordant connect claude-code  # give Claude Code its own memory here
```

> Until the first release is on npm, run it from source: `git clone` this repo, then `npm install && npm run build && npm link`. After that the command is `mordant`.

## What happens

Nothing runs until it is needed. The first command starts Mordant in the background. It listens on this machine only (`127.0.0.1`, port 4673), and it stops by itself after 30 quiet minutes. The next command or agent call starts it again in a second or two.

The first start makes your account, so sign-up is never open to anyone else. There is no password to remember.

## Where things are kept

Mordant follows the [XDG Base Directory](https://specifications.freedesktop.org/basedir-spec/latest/) rules, on macOS as well as Linux:

| What | Where | Variable |
| --- | --- | --- |
| Each memory: database, files, its owner's sign-in, agent tokens | `~/.local/share/mordant/<name>/` | `XDG_DATA_HOME` |
| Settings: the list of memories and the default one | `~/.config/mordant/config.json` | `XDG_CONFIG_HOME` |
| Logs | `~/.local/state/mordant/<name>.log` | `XDG_STATE_HOME` |

On Windows the defaults are `%LOCALAPPDATA%\mordant` and `%APPDATA%\mordant`. Set `MORDANT_HOME` to keep all of it in one folder, for example to try something without touching your real memory.

The record of the running server (`run.json`) sits in the memory's data folder, not in `XDG_RUNTIME_DIR`. It is what stops a second server from opening the same data, so it has to be found by every program, and an app started from the dock does not have the shell's variables.

## More than one memory

A memory is a whole Mordant of its own: its own data, its own server and port, its own owner and its own agents. Nothing is shared between two of them.

```sh
mordant new work                  # make one
mordant connect cursor -m work    # give Cursor a memory in it
mordant status -m work
mordant memories                  # list them
mordant use work                  # make it the default
```

The first memory is named `default` and is made on first use. Any other is made with `mordant new`, so a mistyped name is an error and not a new empty memory. `--memory <name>` (or `-m`, or `MORDANT_MEMORY`) picks one for a single command.

An app is connected to one memory by name. It shows up in the app as `mordant`, or as `mordant-work` for a memory named `work`, and an app can be connected to several. Changing the default later does not move an app.

## Bring in your Claude Code sessions

```sh
mordant ingest claude --dry-run             # count what would come in
mordant ingest claude                       # from the Claude folders on this machine
mordant ingest claude ~/.claude ~/work/.claude -m work
```

With no folder named, it reads `CLAUDE_CONFIG_DIR`, `~/.claude` and `~/.config/claude`. Name any others: a Claude folder, its `projects` folder, one project's folder or one `.jsonl` file.

Each session becomes one episode in your private channel:

- **The gist** is what you asked, in your words. No model sums it up, so nothing leaves your machine.
- **The exact words** of you and Claude are kept as verbatim traces, up to about 600,000 characters a session.
- **The cues** are the folder it happened in, the day, the project and branch.
- **Left out:** tool calls and their output, thinking, subagents' own talk and the harness's notes.

Run it again whenever you like. It keeps count in `ingested.json` and adds only new sessions and what was said since. Six hundred sessions took about ten seconds in a test.

The episodes are raw material, as they are in a person. To turn them into lasting facts, ask a connected agent to consolidate, or set `MORDANT_CONSOLIDATOR_MODEL`.

Know what you are bringing in. A session can hold anything you typed or Claude wrote back, a pasted key included. Every agent you connect to that memory can recall it. A separate memory for imports (`mordant new archive`) keeps them apart until you have looked.

## Review what agents propose

An agent's trait, adaptation, narrative or skill is only a proposal. It counts once you approve it. Your commands:

```sh
mordant review                    # what is waiting: id, kind, agent, audience, age, gist
mordant review --all              # everything you may see that is not erased, to find a fact to pin
mordant show 1a2b3c4d             # one memory's page, with its ledger. A skill shows its whole file
mordant approve 1a2b3c4d          # agents that may read it now see it
mordant reject 1a2b3c4d --reason "not true of me"   # erases it, and the ledger says reject
mordant pin 1a2b3c4d              # keep a fact in what agents read before each turn
mordant unpin 1a2b3c4d
mordant forget 1a2b3c4d           # erases the memory and what came from it
```

An id can be its first few characters (four or more) while only one memory of yours starts with them. `forget` cannot be undone, so on a terminal it asks first. Anywhere else, in a script for example, it needs `--yes`. A memory that is missing, erased or not yours answers `Not found` and exits 1. A forgotten memory's page stays, blank, with its ledger, for `show` with the full id.

## Connect an agent

```sh
mordant connect claude-code      # runs `claude mcp add` for you
mordant connect claude-desktop   # writes Claude Desktop's settings file
mordant connect cursor           # writes ~/.cursor/mcp.json
mordant connect my-script        # any other name: prints the setting to paste in
```

Each name becomes its own agent with its own grant: it may recall and remember, not forget, in your private channel. You can revoke it with `DELETE /v1/grants/<id>`. Running `connect` again after a revoke issues a new grant. Nothing else does.

The setting tells the app to run `mordant mcp <name>`. That small program speaks MCP to the app and passes each call to the background server, starting it first if it has stopped. So the app starts Mordant itself, and several apps share the one server.

## Commands

| Command | What it does |
| --- | --- |
| `mordant demo` | Loads a sample mind once (you, Alice and Bob), then asks one question in two rooms to show that a private memory stays out of the group. |
| `mordant connect <app>` | Gives an agent app its own memory here. |
| `mordant ingest claude [folder...]` | Brings in Claude Code sessions. `--dry-run` only counts. |
| `mordant memories`, `new <name>`, `use <name>` | Lists memories, makes one, sets the default. |
| `mordant review`, `show <id>` | Lists what waits for your approval, and reads one memory. |
| `mordant approve <id>`, `reject <id>` | Decides on a proposal. `reject` takes `--reason`. |
| `mordant pin <id>`, `unpin <id>` | Keeps a fact in what agents read, or lets it go. |
| `mordant forget <id>` | Erases a memory. Asks first, or needs `--yes`. `--reason` is kept in the ledger. |
| `mordant status` | Says whether Mordant is running, where its data is and which apps are connected. |
| `mordant start` | Starts it in the background. With `--keep` it runs until you stop it. |
| `mordant stop` | Stops it. |

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `MORDANT_HOME` | unset | One folder for everything, in place of the XDG folders. |
| `MORDANT_MEMORY` | the default | The memory a command works on. |
| `MORDANT_PORT` | `4673`, then one more for each memory | Port on `127.0.0.1`, for this run only. |
| `MORDANT_IDLE_MINUTES` | `30` | Quiet minutes before it stops. `0` keeps it running. |
| `MORDANT_BOOTSTRAP_SECRET` | unset | For an app that starts Mordant as its child. See [child process](child-process.md). |
| `MORDANT_EMBEDDER` | `local` | How a memory's meaning becomes a vector. `local` runs `Xenova/bge-small-en-v1.5` on this machine and downloads its 34 MB once, with a notice on the daemon's log. `off` makes no vectors. |
| `MORDANT_EMBEDDING_MODEL`, `MORDANT_EMBEDDING_REVISION` | the pinned model and commit | Another Hugging Face model that makes 384 numbers per text. Changing it re-embeds every memory. |
| `MORDANT_MODELS_DIR` | `<data folder>/models` | Where the weights are kept. |
| `MORDANT_EMBEDDING_CACHE_DIR` | unset | For evals. It keeps each vector by the hash of its text, and the cached vectors outlive `erase`. Leave it unset for real memories. |
| `MORDANT_CONSOLIDATOR_MODEL` | unset | The Claude model that pulls ideas out of an episode right away. The key is read from `ANTHROPIC_API_KEY`. Unset, a connected agent consolidates. |

An app can also start Mordant as its own child process, with no account step. See [run Mordant as a child process](child-process.md).

### If embeddings are off

The embedding runtime, `@huggingface/transformers` and its `onnxruntime`, is an optional dependency. If npm could not install it (an unsupported platform, or an install with `--omit=optional`), Mordant works as before and logs once, "embeddings are off: the embedding runtime is not installed". To turn them on, run `npm install @huggingface/transformers@4.3.2` in the Mordant folder and restart. A failed model download is retried at most once a minute and is logged once.

## Limits

- One person per memory, on one machine. Other devices can't reach it.
- The embedded database allows one process per data folder. Mordant keeps a record of the running server in `run.json` and a second start leaves it alone.
- Anyone who can read a memory's folder as you can read that memory. The folder and its records are readable by your user only.
- To back up, stop Mordant and copy the memory's folder. To start over, stop it, remove the folder and take the name out of `config.json`.
- Tested on Linux. macOS should behave the same. Windows is untested.
