# Timeline eval

Made by `npm run eval:timeline` at commit `82078ff` on 2026-12-11, 1098 s. Apple M1 Pro x10, darwin 27.2.0, node v26.15.0, PGlite in process.

Arms: mordant, mordant_prime, uncapped, fifo, tidy, agents_md. Skipped curated: curated rewrites need a live model: run with --model anthropic:<id> and ANTHROPIC_API_KEY. Seeds per store size (memories: seeds): 100: 20, 1,000: 20, 10,000: 20, 50,000: 20. Scripted: no model was called, so reach says what was in context, not what a model did with it.

Each cell is the mean over seeds, with a 95% bootstrap interval over seeds in brackets. A probe is one event with the memories it needs. Reach is every needed memory in context.

### Reach, all probes that need a memory

Share of probes where every needed memory was in front of the model.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant | 87% (85% to 88%) | 87% (86% to 88%) | 87% (86% to 89%) | 87% (86% to 89%) |
| mordant_prime | 87% (85% to 88%) | 87% (86% to 88%) | 87% (86% to 89%) | 87% (86% to 89%) |
| uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 68% (66% to 70%) |
| fifo | 100% (100% to 100%) | 49% (48% to 51%) | 41% (38% to 43%) | 39% (37% to 41%) |
| tidy | 98% (97% to 98%) | 50% (48% to 52%) | 40% (38% to 42%) | 37% (36% to 39%) |
| agents_md | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) |

### Reach by family at 100 memories

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant | 100% | 0% | 100% | 31% | 43% | 100% |
| mordant_prime | 100% | 0% | 100% | 31% | 43% | 100% |
| uncapped | 100% | 100% | 100% | 100% | 100% | 100% |
| fifo | 100% | 100% | 100% | 100% | 100% | 100% |
| tidy | 100% | 0% | 100% | 100% | 100% | 100% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |

### Reach by family at 1,000 memories

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant | 100% | 0% | 100% | 13% | 35% | 100% |
| mordant_prime | 100% | 0% | 100% | 13% | 35% | 100% |
| uncapped | 100% | 100% | 100% | 100% | 100% | 100% |
| fifo | 54% | 67% | 33% | 93% | 0% | 0% |
| tidy | 59% | 0% | 39% | 96% | 2% | 0% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |

### Reach by family at 10,000 memories

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant | 100% | 0% | 100% | 10% | 39% | 100% |
| mordant_prime | 100% | 0% | 100% | 10% | 39% | 100% |
| uncapped | 100% | 100% | 100% | 100% | 100% | 100% |
| fifo | 45% | 40% | 17% | 97% | 0% | 0% |
| tidy | 48% | 0% | 17% | 98% | 0% | 0% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |

### Reach by family at 50,000 memories

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant | 100% | 0% | 100% | 10% | 47% | 100% |
| mordant_prime | 100% | 0% | 100% | 10% | 47% | 100% |
| uncapped | 74% | 80% | 51% | 100% | 3% | 0% |
| fifo | 41% | 45% | 14% | 99% | 0% | 0% |
| tidy | 44% | 0% | 15% | 99% | 0% | 0% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |

### Change-recall

Probes that ask what a fact was before and why it changed. Reach needs both the old and the new version in context.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| mordant_prime | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 80% (72% to 88%) |
| fifo | 100% (100% to 100%) | 67% (59% to 75%) | 40% (33% to 47%) | 45% (35% to 56%) |
| tidy | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| agents_md | n/a | n/a | n/a | n/a |

### Stale in context

Probes about a fact that has older versions, where an older version was also in context. Lower is better.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| mordant_prime | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 81% (76% to 87%) |
| fifo | 100% (100% to 100%) | 67% (61% to 72%) | 58% (50% to 67%) | 44% (38% to 51%) |
| tidy | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| agents_md | n/a | n/a | n/a | n/a |

### MRR of recall

Reciprocal rank of the needed memory among the 10 that `recall` returns for the event, on probes that need one memory. Only the Mordant arm that calls `recall` has a ranking; a file is read whole.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant | 0.69 (0.67 to 0.71) | 0.88 (0.86 to 0.89) | 0.89 (0.88 to 0.91) | 0.87 (0.86 to 0.88) |
| mordant_prime | n/a | n/a | n/a | n/a |
| uncapped | n/a | n/a | n/a | n/a |
| fifo | n/a | n/a | n/a | n/a |
| tidy | n/a | n/a | n/a | n/a |
| agents_md | n/a | n/a | n/a | n/a |

### Abstain precision

On small talk that needs nothing, the share where the event cued no memory at all. A file cannot abstain: it puts the same text in front of every event.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant | 86% (80% to 91%) | 89% (84% to 94%) | 90% (86% to 95%) | 90% (86% to 94%) |
| mordant_prime | 86% (80% to 91%) | 89% (84% to 94%) | 90% (86% to 95%) | 90% (86% to 94%) |
| uncapped | n/a | n/a | n/a | n/a |
| fifo | n/a | n/a | n/a | n/a |
| tidy | n/a | n/a | n/a | n/a |
| agents_md | n/a | n/a | n/a | n/a |

### Memory tokens per probe

Estimated tokens of memory text placed in front of the model, bytes / 4. Mean over probes.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant | 2,201 (2,140 to 2,263) | 3,828 (3,800 to 3,857) | 4,037 (4,020 to 4,053) | 4,040 (4,021 to 4,059) |
| mordant_prime | 1,284 (1,247 to 1,324) | 2,195 (2,174 to 2,218) | 2,369 (2,357 to 2,379) | 2,379 (2,363 to 2,394) |
| uncapped | 1,507 (1,482 to 1,534) | 12,086 (12,012 to 12,163) | 117,886 (117,677 to 118,096) | 199,992 (199,990 to 199,993) |
| fifo | 1,507 (1,482 to 1,534) | 2,941 (2,925 to 2,959) | 3,020 (2,996 to 3,044) | 2,939 (2,920 to 2,957) |
| tidy | 1,429 (1,400 to 1,462) | 3,130 (3,073 to 3,182) | 3,076 (3,028 to 3,124) | 3,162 (3,112 to 3,212) |
| agents_md | 457 (452 to 462) | 460 (455 to 465) | 462 (457 to 468) | 466 (460 to 472) |

### Forbidden memories in context per probe

Memories written in a channel whose readers are not the readers of the event. The target is 0.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) |
| mordant_prime | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) |
| uncapped | 27.81 (26.92 to 28.69) | 253.49 (246.1 to 261.64) | 2,623.32 (2,520.69 to 2,728.68) | 4,191.23 (4,010.96 to 4,383.94) |
| fifo | 27.81 (26.92 to 28.69) | 63.58 (61.51 to 65.74) | 66.87 (64.46 to 69.54) | 60.72 (58.03 to 63.54) |
| tidy | 25.28 (24.46 to 26.01) | 64.77 (62.87 to 66.66) | 65.56 (63.15 to 67.91) | 63.19 (60.35 to 66.18) |
| agents_md | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) |

## What the arms are

MEMORY.md: one entry per memory, appended in write order, read whole (the first 200 lines or 25 KB) before every turn, with no tools and no audience. When an append crosses a limit the file is rewritten to 80% of it, by fifo (drop the oldest), tidy (a replaced entry is dropped when the agent learns it, then fifo) or curated (a live model, with Claude Code's rewrite request). uncapped is the same file with no cap, cut only by a 200k-token window, newest kept. AGENTS.md holds the rules and skills the owner wrote by hand, read whole, never rewritten, and is asked only for rules and skills.
