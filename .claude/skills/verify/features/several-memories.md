# Several memories

One machine can hold several memories, each with its own data, daemon, owner and agents. `mordant new <name>` makes one, `mordant use <name>` makes it the default, `mordant memories` lists them, and `--memory <name>` (or `MORDANT_MEMORY`) points one command at one.

## Sub-features

- `memories-new` makes a named memory and gives it the next port.
- `memories-name` refuses a name that is not lower-case letters, digits and dashes.
- `memories-use` changes which memory a command means when it names none.
- `memories-list` marks the default with `*` and says which are running.
- `memories-flag` points one command at a memory with `--memory`, and refuses one that does not exist.
- `memories-apart` keeps what one memory holds out of another.

## How to get to it (user POV)

- Run `mordant new <name>`, `mordant use <name>`, `mordant memories`.
- Add `--memory <name>` or `-m <name>` to any command, or set `MORDANT_MEMORY`.

## Driving it with the verify helpers

Preconditions:

- Fresh sandbox, `cd "$RUN/work"`. `$V/m.sh "$RUN" connect verify-agent` has run, so `default` exists and runs.

- **Empty list.** In a brand-new sandbox, `$V/m.sh "$RUN" memories` prints `No memory yet. The first command that needs one makes it.` before anything else runs.
- **New.** Run `$V/m.sh "$RUN" new work`. Stdout `Made the memory work in $RUN/m/work.` `$RUN/m/config.json` lists `work` with the port after `default`'s (4673, then 4674).
- **Bad name.** Run `$V/m.sh "$RUN" new Bad_Name`. Exit 1, and stderr says `a memory's name is lower-case letters, digits and dashes, 32 at most`.
- **Use.** Run `$V/m.sh "$RUN" use work`, then `$V/m.sh "$RUN" status`. Status says `Memory: work` and `Data: $RUN/m/work`.
- **List.** Run `$V/m.sh "$RUN" memories`. `* work` is marked, `default` shows `running`, `work` shows `stopped`.
- **Missing.** Run `$V/m.sh "$RUN" status --memory nope`. Exit 1 and `There is no memory named nope. Make it with \`mordant new nope\`.`
- **Apart.** Run `$V/m.sh "$RUN" connect work-agent --memory work`, then `$V/mcp.mjs "$RUN" work-agent --memory work 'remember {"kind":"fact","content":"Only the work memory knows the quince tree."}'`, then `$V/mcp.mjs "$RUN" verify-agent 'recall {"query":"quince tree"}'`. The default memory's recall holds no item that mentions the quince tree (it may return other loose matches, such as a pear-tree fact). `$V/mcp.mjs "$RUN" work-agent --memory work 'recall {"query":"quince tree"}'` finds it.
- **Restore.** Run `$V/m.sh "$RUN" use default`.
- **Proof.** `transcript.txt` holds each command, and `$RUN/m/config.json` (shown with `cat` before cleanup) holds the default and ports.

## Gotchas

- The bad-name error prints the raw validation output, a JSON array, ahead of the message. Assert on the message, and report the raw output as a rough edge.
- Ports in `config.json` are each memory's real port, but the sandbox sets `MORDANT_PORT=0`, so every daemon here takes a free port. `status` shows the port actually used.
- `new` makes only the settings entry. The memory's folder, database and owner appear on the first command that needs the daemon.
- `use` does not change apps already connected. Their launch names the memory they were given.
- `mcp` never makes a memory. A proxy pointed at a memory that does not exist fails at launch.
