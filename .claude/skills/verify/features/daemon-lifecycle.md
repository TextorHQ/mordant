# Daemon lifecycle

Each memory has one background daemon. Any command or agent that needs it starts it, `mordant start` starts it on purpose, `mordant status` says whether it runs, and `mordant stop` stops it. It stops on its own after 30 quiet minutes unless started with `--keep`.

## Sub-features

- `daemon-start` starts the daemon and prints its address once it answers.
- `daemon-start-again` returns the running daemon's address instead of starting a second one.
- `daemon-status` says running or not, the memory, the data folder and the connected apps.
- `daemon-stop` stops it, removes `run.json`, and says when none was running.
- `daemon-idle` stops a daemon after its quiet time.
- `daemon-keep` keeps a daemon started with `--keep` past the quiet time.
- `daemon-on-demand` starts a stopped daemon for an agent's first MCP call.

## How to get to it (user POV)

- Run `mordant start`, `mordant start --keep`, `mordant status`, `mordant stop`.
- Use any command or agent that needs the memory.

## Driving it with the verify helpers

Preconditions:

- Fresh sandbox, `cd "$RUN/work"`, and `$V/m.sh "$RUN" new life` so the steps own a memory of their own.

- **Not running.** Run `$V/m.sh "$RUN" status --memory life`. `Mordant is not running. It starts when an agent or a command needs it.`
- **Start.** Run `$V/m.sh "$RUN" start --memory life`. `Mordant is running at http://127.0.0.1:<port>`. `$RUN/m/life/run.json` holds the pid and port, and `$V/doctor.sh "$RUN"` shows `memory life: daemon pid <pid> answers as this run`.
- **Start again.** Run the same start. The same address, and the pid in `run.json` is unchanged.
- **Stop.** Run `$V/m.sh "$RUN" stop --memory life`. `Mordant stopped.` `run.json` is gone and `kill -0 <pid>` fails. Run stop again: `Mordant was not running.`
- **Idle stop.** Run `MORDANT_IDLE_MINUTES=0.05 $V/m.sh "$RUN" start --memory life` and note the pid. Poll `kill -0 <pid>` every quarter second. The pid is gone within about 5 seconds, and status says not running.
- **Keep.** Run `MORDANT_IDLE_MINUTES=0.05 $V/m.sh "$RUN" start --keep --memory life`, wait 6 seconds, then `kill -0 <pid>` still succeeds. Stop it.
- **On demand.** With `life` stopped, run `$V/m.sh "$RUN" connect life-agent --memory life`, stop it, then `$V/mcp.mjs "$RUN" life-agent --memory life self`. The reply arrives and doctor shows the daemon running again.
- **Proof.** `transcript.txt` holds each command. After cleanup, `sandbox/life.log` holds one `listening on 127.0.0.1:<port>` line per start.

## Gotchas

- `MORDANT_IDLE_MINUTES` accepts fractions; `0.05` is 3 seconds. The daemon checks every quarter of the quiet time, at least every 50 ms, so allow a second or two past it.
- A daemon keeps the quiet time it started with. `start --keep` stops the running one first so the new one starts with no quiet time.
- `/local/run` does not count as use. Polling `doctor.sh` does not keep a daemon awake, and any other request does.
- `stop` signals only a daemon that answers with the id in `run.json`. A stale `run.json` reads as not running.
- Prove a stop with the pid gone, not only the message: the message reports `run.json`, and the process may take a moment to exit.
