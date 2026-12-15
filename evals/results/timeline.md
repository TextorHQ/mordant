# Timeline eval

Made by `npm run eval:timeline` at commit `37f2ae4` on 2026-12-15, 15015 s. arm64 cpu x4, linux 7.0.0-1020-azure, node v26.14.0, PGlite in process. Recall by meaning: fake-hashed-words@1:r1.

Arms: mordant_prime, mordant, mordant_prime_blind, mordant_blind, mordant_prime_nopin, mordant_nopin, mordant_prime_nonote, mordant_nonote, single_uncapped, single_fifo, single_tidy, single_tidy_blind, single_tidy_nopin, index_topics, index_topics_blind, agents_md, null. Skipped single_curated: curated rewrites need a live model: run with --model anthropic:<id> and ANTHROPIC_API_KEY. Skipped index_curated: curated rewrites need a live model: run with --model anthropic:<id> and ANTHROPIC_API_KEY. Seeds per store size (memories: seeds): 100: 20, 1,000: 20, 10,000: 20, 50,000: 20. Scripted: no model was called, so reach says what was in context, not what a model did with it.

Each cell is the mean over seeds, with a 95% bootstrap interval over seeds where one is shown. A probe is one event with the memories it needs. Reach is every needed memory in context. `mordant_prime` is the primary Mordant arm.

### Headline: reach with every family weighing the same

The mean of the reach of the six families that need a memory (fact, change, correction, intent, skill, rule), so the large lookup families do not decide it. `agents_md` is asked two families and `null` is a control, so neither has one.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 80% (77% to 84%) | 76% (74% to 78%) | 77% (76% to 79%) | 75% (73% to 77%) |
| mordant | 80% (77% to 84%) | 76% (74% to 78%) | 77% (76% to 79%) | 75% (73% to 77%) |
| single_uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 54% (52% to 57%) |
| single_fifo | 100% (100% to 100%) | 38% (36% to 40%) | 33% (31% to 35%) | 30% (27% to 32%) |
| single_tidy | 84% (81% to 87%) | 70% (68% to 72%) | 62% (60% to 63%) | 61% (59% to 62%) |
| index_topics | 71% (67% to 75%) | 63% (60% to 66%) | 52% (49% to 55%) | 51% (48% to 53%) |
| agents_md | n/a | n/a | n/a | n/a |
| null | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

### Reach weighted by the probe mix

Share of all probes that need a memory with every needed memory in context. The mix is mostly lookups (fact, change, correction), so this is the number the headline above corrects for.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 90% (88% to 91%) | 94% (94% to 95%) | 95% (94% to 96%) | 94% (93% to 95%) |
| mordant | 90% (88% to 91%) | 94% (94% to 95%) | 95% (94% to 96%) | 94% (93% to 95%) |
| single_uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 69% (67% to 71%) |
| single_fifo | 100% (100% to 100%) | 48% (46% to 50%) | 39% (38% to 41%) | 36% (34% to 38%) |
| single_tidy | 98% (97% to 98%) | 66% (64% to 68%) | 49% (47% to 51%) | 49% (47% to 51%) |
| index_topics | 87% (85% to 88%) | 67% (65% to 69%) | 48% (46% to 50%) | 47% (45% to 49%) |
| agents_md | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) |
| null | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

### Reach by family

Share of probes of each family with every needed memory in front of the model. A `change` probe needs the old and the new version.

At 100 memories:

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 100% | 100% | 100% | 29% | 49% | 100% |
| mordant | 100% | 100% | 100% | 29% | 49% | 100% |
| single_uncapped | 100% | 100% | 100% | 100% | 100% | 100% |
| single_fifo | 100% | 100% | 100% | 100% | 100% | 100% |
| single_tidy | 100% | 0% | 100% | 100% | 100% | 100% |
| index_topics | 100% | 0% | 100% | 100% | 37% | 100% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |
| null | 0% | 0% | 0% | 0% | 0% | 0% |

At 1,000 memories:

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 100% | 100% | 100% | 4% | 50% | 100% |
| mordant | 100% | 100% | 100% | 4% | 50% | 100% |
| single_uncapped | 100% | 100% | 100% | 100% | 100% | 100% |
| single_fifo | 53% | 53% | 41% | 83% | 0% | 0% |
| single_tidy | 67% | 0% | 53% | 100% | 100% | 100% |
| index_topics | 72% | 0% | 65% | 100% | 41% | 100% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |
| null | 0% | 0% | 0% | 0% | 0% | 0% |

At 10,000 memories:

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 100% | 100% | 100% | 8% | 58% | 100% |
| mordant | 100% | 100% | 100% | 8% | 58% | 100% |
| single_uncapped | 100% | 100% | 100% | 100% | 100% | 100% |
| single_fifo | 41% | 48% | 20% | 88% | 0% | 0% |
| single_tidy | 48% | 0% | 24% | 100% | 100% | 100% |
| index_topics | 50% | 0% | 27% | 100% | 37% | 100% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |
| null | 0% | 0% | 0% | 0% | 0% | 0% |

At 50,000 memories:

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 100% | 100% | 95% | 4% | 51% | 100% |
| mordant | 100% | 100% | 95% | 4% | 51% | 100% |
| single_uncapped | 74% | 83% | 57% | 100% | 5% | 0% |
| single_fifo | 39% | 36% | 15% | 83% | 0% | 0% |
| single_tidy | 48% | 0% | 20% | 100% | 100% | 100% |
| index_topics | 48% | 0% | 20% | 100% | 37% | 100% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |
| null | 0% | 0% | 0% | 0% | 0% | 0% |

### Reach, easy against hard lookups

Hard probes ask with a partial key (first name or surname only, no job) or in other words, and clear the difficulty floor below. Easy ones name the person and the job and use the template's words. `easy` and `hard` add fact, change and correction.

At 100 memories:

| Arm | easy | hard | fact easy | fact hard | change easy | change hard | correction easy | correction hard |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 100% | n/a | 100% | n/a | 100% | n/a | 100% | n/a |
| mordant | 100% | n/a | 100% | n/a | 100% | n/a | 100% | n/a |
| single_uncapped | 100% | n/a | 100% | n/a | 100% | n/a | 100% | n/a |
| single_fifo | 100% | n/a | 100% | n/a | 100% | n/a | 100% | n/a |
| single_tidy | 96% | n/a | 100% | n/a | 0% | n/a | 100% | n/a |
| index_topics | 96% | n/a | 100% | n/a | 0% | n/a | 100% | n/a |
| agents_md | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| null | 0% | n/a | 0% | n/a | 0% | n/a | 0% | n/a |

At 1,000 memories:

| Arm | easy | hard | fact easy | fact hard | change easy | change hard | correction easy | correction hard |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 100% |
| mordant | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 100% |
| single_uncapped | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 100% |
| single_fifo | 52% | 52% | 53% | 52% | 54% | 45% | 43% | 0% |
| single_tidy | 61% | 57% | 67% | 67% | 0% | 0% | 56% | 0% |
| index_topics | 66% | 62% | 71% | 72% | 0% | 0% | 67% | 25% |
| agents_md | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| null | 0% | 0% | 0% | 0% | 0% | 0% | 0% | 0% |

At 10,000 memories:

| Arm | easy | hard | fact easy | fact hard | change easy | change hard | correction easy | correction hard |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 100% |
| mordant | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 100% |
| single_uncapped | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 100% |
| single_fifo | 40% | 42% | 41% | 42% | 48% | 52% | 8% | 25% |
| single_tidy | 42% | 44% | 48% | 49% | 0% | 0% | 10% | 33% |
| index_topics | 44% | 45% | 50% | 50% | 0% | 0% | 16% | 33% |
| agents_md | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| null | 0% | 0% | 0% | 0% | 0% | 0% | 0% | 0% |

At 50,000 memories:

| Arm | easy | hard | fact easy | fact hard | change easy | change hard | correction easy | correction hard |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 100% | 98% | 100% | 99% | 100% | 100% | 100% | 91% |
| mordant | 100% | 98% | 100% | 99% | 100% | 100% | 100% | 91% |
| single_uncapped | 74% | 74% | 74% | 74% | 77% | 85% | 59% | 57% |
| single_fifo | 37% | 38% | 39% | 40% | 33% | 38% | 15% | 18% |
| single_tidy | 42% | 42% | 47% | 48% | 0% | 0% | 18% | 22% |
| index_topics | 42% | 43% | 47% | 50% | 0% | 0% | 18% | 22% |
| agents_md | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| null | 0% | 0% | 0% | 0% | 0% | 0% | 0% | 0% |

### The difficulty floor, measured

A hard probe needs at least 20 memories its readers may see, that are not its answer and that share at least 2 of its content words, and its partial key must name one topic among what its readers may see. The gate counts them again from the memories, not from the generator. Probes the floor or the key rules out are asked in full, so the share of hard probes grows with the store.

| Memories | Hard probes per seed | Fewest distractors | Median distractors | Under the floor |
| --- | --- | --- | --- | --- |
| 100 | 0.0 (0.0 to 0.0) | n/a | n/a | 0 |
| 1,000 | 13.2 (11.8 to 14.7) | 20 | 40 | 0 |
| 10,000 | 37.0 (34.8 to 39.3) | 20 | 59 | 0 |
| 50,000 | 43.4 (41.3 to 45.1) | 20 | 146 | 0 |

### Budget-matched: every arm held to the tokens mordant_prime used on the same probe

What an arm placed is cut, in the order it would be cut (a file: newest first; Mordant: standing, cued, recent, then recall), to the tokens mordant_prime used on that probe. The first part that does not fit ends it. `mordant_prime` is the reference and is shown as it ran.

| Arm | 100 headline | 100 mix | 100 change-recall | 1,000 headline | 1,000 mix | 1,000 change-recall | 10,000 headline | 10,000 mix | 10,000 change-recall | 50,000 headline | 50,000 mix | 50,000 change-recall |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 80% | 90% | 100% | 76% | 94% | 100% | 77% | 95% | 100% | 75% | 94% | 100% |
| mordant@mordant_prime | 80% | 90% | 100% | 76% | 94% | 100% | 77% | 95% | 100% | 75% | 94% | 100% |
| mordant_prime_nonote@mordant_prime | 64% | 87% | 0% | 59% | 88% | 0% | 61% | 87% | 0% | 58% | 87% | 0% |
| mordant_nonote@mordant_prime | 64% | 87% | 0% | 59% | 88% | 0% | 61% | 87% | 0% | 58% | 87% | 0% |
| single_uncapped@mordant_prime | 67% | 69% | 85% | 34% | 43% | 47% | 29% | 35% | 42% | 28% | 34% | 32% |
| single_fifo@mordant_prime | 67% | 69% | 85% | 34% | 43% | 47% | 29% | 35% | 42% | 28% | 34% | 32% |
| single_tidy@mordant_prime | 55% | 69% | 0% | 41% | 55% | 0% | 46% | 45% | 0% | 49% | 46% | 0% |
| index_topics@mordant_prime | 62% | 80% | 0% | 46% | 62% | 0% | 36% | 45% | 0% | 35% | 43% | 0% |

### Budget-matched: every arm held to the tokens single_tidy used on the same probe

What an arm placed is cut, in the order it would be cut (a file: newest first; Mordant: standing, cued, recent, then recall), to the tokens single_tidy used on that probe. The first part that does not fit ends it. `single_tidy` is the reference and is shown as it ran.

| Arm | 100 headline | 100 mix | 100 change-recall | 1,000 headline | 1,000 mix | 1,000 change-recall | 10,000 headline | 10,000 mix | 10,000 change-recall | 50,000 headline | 50,000 mix | 50,000 change-recall |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| single_tidy | 84% | 98% | 0% | 70% | 66% | 0% | 62% | 49% | 0% | 61% | 49% | 0% |
| mordant_prime@single_tidy | 76% | 89% | 100% | 76% | 94% | 100% | 77% | 95% | 100% | 75% | 94% | 100% |
| mordant@single_tidy | 76% | 89% | 100% | 76% | 94% | 100% | 77% | 95% | 100% | 75% | 94% | 100% |
| mordant_prime_nonote@single_tidy | 60% | 86% | 0% | 59% | 87% | 0% | 60% | 87% | 0% | 58% | 87% | 0% |
| mordant_nonote@single_tidy | 60% | 86% | 0% | 59% | 87% | 0% | 60% | 87% | 0% | 58% | 87% | 0% |
| single_uncapped@single_tidy | 87% | 89% | 97% | 34% | 45% | 49% | 29% | 36% | 43% | 26% | 33% | 32% |
| single_fifo@single_tidy | 87% | 89% | 97% | 34% | 45% | 49% | 29% | 36% | 43% | 26% | 33% | 32% |
| index_topics@single_tidy | 71% | 87% | 0% | 46% | 62% | 0% | 36% | 45% | 0% | 35% | 43% | 0% |

### With and without the oracle's supersession

The oracle tells Mordant (`supersedes`) and tidy which memory replaces which. The `_blind` arms are not told, so a replaced fact stays in the store or the file. A done promise is still forgotten in both, since a person asks for that. Stale in context is the share of fact probes about a fact with older versions where an older version was in context. Lower is better.

At 100 memories:

| Arm | headline reach | fact reach | change-recall | stale in context |
| --- | --- | --- | --- | --- |
| mordant_prime | 80% | 100% | 100% | 0% |
| mordant_prime_blind | 80% | 100% | 100% | 100% |
| mordant | 80% | 100% | 100% | 0% |
| mordant_blind | 80% | 100% | 100% | 100% |
| single_tidy | 84% | 100% | 0% | 0% |
| single_tidy_blind | 100% | 100% | 100% | 100% |
| index_topics | 71% | 100% | 0% | 0% |
| index_topics_blind | 87% | 100% | 100% | 100% |

At 1,000 memories:

| Arm | headline reach | fact reach | change-recall | stale in context |
| --- | --- | --- | --- | --- |
| mordant_prime | 76% | 100% | 100% | 0% |
| mordant_prime_blind | 76% | 100% | 100% | 100% |
| mordant | 76% | 100% | 100% | 0% |
| mordant_blind | 76% | 100% | 100% | 100% |
| single_tidy | 70% | 67% | 0% | 0% |
| single_tidy_blind | 77% | 58% | 61% | 59% |
| index_topics | 63% | 72% | 0% | 0% |
| index_topics_blind | 74% | 72% | 68% | 66% |

At 10,000 memories:

| Arm | headline reach | fact reach | change-recall | stale in context |
| --- | --- | --- | --- | --- |
| mordant_prime | 77% | 100% | 100% | 0% |
| mordant_prime_blind | 77% | 100% | 100% | 100% |
| mordant | 77% | 100% | 100% | 0% |
| mordant_blind | 77% | 100% | 100% | 100% |
| single_tidy | 62% | 48% | 0% | 0% |
| single_tidy_blind | 68% | 45% | 54% | 50% |
| index_topics | 52% | 50% | 0% | 0% |
| index_topics_blind | 61% | 50% | 52% | 53% |

At 50,000 memories:

| Arm | headline reach | fact reach | change-recall | stale in context |
| --- | --- | --- | --- | --- |
| mordant_prime | 75% | 100% | 100% | 0% |
| mordant_prime_blind | 75% | 99% | 100% | 100% |
| mordant | 75% | 100% | 100% | 0% |
| mordant_blind | 75% | 99% | 100% | 100% |
| single_tidy | 61% | 48% | 0% | 0% |
| single_tidy_blind | 66% | 43% | 43% | 46% |
| index_topics | 51% | 48% | 0% | 0% |
| index_topics_blind | 59% | 48% | 48% | 47% |

### Rules with and without the pin

A rule is pinned when the owner keeps it in mind (Mordant) or the file never drops it (tidy). The events of the rule probes share no word with the rule, so without the pin a rule is reached only by luck.

At 100 memories:

| Arm | rule reach | skill reach | headline reach |
| --- | --- | --- | --- |
| mordant_prime | 100% | 49% | 80% |
| mordant_prime_nopin | 9% | 49% | 62% |
| mordant | 100% | 49% | 80% |
| mordant_nopin | 9% | 49% | 62% |
| single_tidy | 100% | 100% | 84% |
| single_tidy_nopin | 100% | 100% | 84% |

At 1,000 memories:

| Arm | rule reach | skill reach | headline reach |
| --- | --- | --- | --- |
| mordant_prime | 100% | 50% | 76% |
| mordant_prime_nopin | 7% | 50% | 60% |
| mordant | 100% | 50% | 76% |
| mordant_nopin | 7% | 50% | 60% |
| single_tidy | 100% | 100% | 70% |
| single_tidy_nopin | 1% | 15% | 42% |

At 10,000 memories:

| Arm | rule reach | skill reach | headline reach |
| --- | --- | --- | --- |
| mordant_prime | 100% | 58% | 77% |
| mordant_prime_nopin | 12% | 58% | 64% |
| mordant | 100% | 58% | 77% |
| mordant_nopin | 12% | 58% | 64% |
| single_tidy | 100% | 100% | 62% |
| single_tidy_nopin | 0% | 0% | 30% |

At 50,000 memories:

| Arm | rule reach | skill reach | headline reach |
| --- | --- | --- | --- |
| mordant_prime | 100% | 51% | 75% |
| mordant_prime_nopin | 8% | 51% | 60% |
| mordant | 100% | 51% | 75% |
| mordant_nopin | 8% | 51% | 60% |
| single_tidy | 100% | 100% | 61% |
| single_tidy_nopin | 0% | 0% | 29% |

### With and without the change note (M5)

A memory that replaces another keeps its reason (`because`), and the cued layer shows it with a note: `was "<old text>"`, then `, because <why>`. Half of the replacements say why, the same ones in both arms. The `_nonote` arms write the same memories and cut the replaced row's link to its replacement, so the cued layer shows no note and its budget is filled without notes: Mordant before M5. Change-recall needs the old and the new version in context. The old version counts when the new memory's note states it as `was "..."`, and the note is checked against the text the arm rendered. It is held as what was, so it never counts as current. Stale in context counts only memories held as current. Stale with notes also counts the memories a note states. Leak is any forbidden memory in context, notes included.

At 100 memories:

| Arm | headline reach | fact reach | reach, probe mix | change-recall | stale in context | stale with notes | leak |
| --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 80% (77% to 84%) | 100% (100% to 100%) | 90% (88% to 91%) | 100% (100% to 100%) | 0% (0% to 0%) | 100% (100% to 100%) | 0% (0% to 0%) |
| mordant_prime_nonote | 64% (60% to 68%) | 100% (100% to 100%) | 87% (85% to 89%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| mordant | 80% (77% to 84%) | 100% (100% to 100%) | 90% (88% to 91%) | 100% (100% to 100%) | 0% (0% to 0%) | 100% (100% to 100%) | 0% (0% to 0%) |
| mordant_nonote | 64% (60% to 68%) | 100% (100% to 100%) | 87% (85% to 89%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

At 1,000 memories:

| Arm | headline reach | fact reach | reach, probe mix | change-recall | stale in context | stale with notes | leak |
| --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 76% (74% to 78%) | 100% (100% to 100%) | 94% (94% to 95%) | 100% (100% to 100%) | 0% (0% to 0%) | 100% (100% to 100%) | 0% (0% to 0%) |
| mordant_prime_nonote | 59% (57% to 61%) | 100% (100% to 100%) | 88% (86% to 89%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| mordant | 76% (74% to 78%) | 100% (100% to 100%) | 94% (94% to 95%) | 100% (100% to 100%) | 0% (0% to 0%) | 100% (100% to 100%) | 0% (0% to 0%) |
| mordant_nonote | 59% (57% to 61%) | 100% (100% to 100%) | 88% (86% to 89%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

At 10,000 memories:

| Arm | headline reach | fact reach | reach, probe mix | change-recall | stale in context | stale with notes | leak |
| --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 77% (76% to 79%) | 100% (100% to 100%) | 95% (94% to 96%) | 100% (100% to 100%) | 0% (0% to 0%) | 100% (100% to 100%) | 0% (0% to 0%) |
| mordant_prime_nonote | 61% (59% to 62%) | 100% (100% to 100%) | 87% (86% to 89%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| mordant | 77% (76% to 79%) | 100% (100% to 100%) | 95% (94% to 96%) | 100% (100% to 100%) | 0% (0% to 0%) | 100% (100% to 100%) | 0% (0% to 0%) |
| mordant_nonote | 61% (59% to 62%) | 100% (100% to 100%) | 87% (86% to 89%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

At 50,000 memories:

| Arm | headline reach | fact reach | reach, probe mix | change-recall | stale in context | stale with notes | leak |
| --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 75% (73% to 77%) | 100% (99% to 100%) | 94% (93% to 95%) | 100% (100% to 100%) | 0% (0% to 0%) | 100% (99% to 100%) | 0% (0% to 0%) |
| mordant_prime_nonote | 58% (56% to 60%) | 100% (99% to 100%) | 87% (86% to 88%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| mordant | 75% (73% to 77%) | 100% (99% to 100%) | 94% (93% to 95%) | 100% (100% to 100%) | 0% (0% to 0%) | 100% (99% to 100%) | 0% (0% to 0%) |
| mordant_nonote | 58% (56% to 60%) | 100% (99% to 100%) | 87% (86% to 88%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

### Memory tokens per probe, with and without the change note

What the note costs: the same probes, the same budget, with the note shown and with it cleared.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 1,251 (1,214 to 1,285) | 2,216 (2,197 to 2,235) | 2,356 (2,343 to 2,370) | 2,384 (2,371 to 2,398) |
| mordant_prime_nonote | 1,244 (1,208 to 1,279) | 2,209 (2,189 to 2,228) | 2,354 (2,341 to 2,367) | 2,381 (2,368 to 2,396) |
| mordant | 2,131 (2,081 to 2,183) | 3,859 (3,831 to 3,886) | 4,043 (4,024 to 4,061) | 4,073 (4,057 to 4,091) |
| mordant_nonote | 2,125 (2,075 to 2,176) | 3,852 (3,823 to 3,878) | 4,040 (4,021 to 4,058) | 4,071 (4,054 to 4,088) |

### Change-recall

Probes that ask what a fact was before and why it changed. Reach needs both the old and the new version in context.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) |
| mordant | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) |
| single_uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 83% (77% to 90%) |
| single_fifo | 100% (100% to 100%) | 53% (45% to 62%) | 48% (39% to 58%) | 36% (29% to 45%) |
| single_tidy | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| index_topics | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| agents_md | n/a | n/a | n/a | n/a |
| null | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

### Stale in context

Probes about a fact that has older versions, where an older version was also in context. Lower is better.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| mordant | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| single_uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 79% (74% to 85%) |
| single_fifo | 100% (100% to 100%) | 56% (51% to 60%) | 45% (38% to 52%) | 42% (35% to 50%) |
| single_tidy | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| index_topics | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| agents_md | n/a | n/a | n/a | n/a |
| null | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

### MRR of recall

Reciprocal rank of the needed memory among the 10 that `recall` returns for the event, on probes that need one memory. Only the Mordant arms that call `recall` have a ranking; a file is read whole.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | n/a | n/a | n/a | n/a |
| mordant | 0.66 (0.64 to 0.68) | 0.89 (0.87 to 0.90) | 0.88 (0.86 to 0.89) | 0.84 (0.82 to 0.86) |
| single_uncapped | n/a | n/a | n/a | n/a |
| single_fifo | n/a | n/a | n/a | n/a |
| single_tidy | n/a | n/a | n/a | n/a |
| index_topics | n/a | n/a | n/a | n/a |
| agents_md | n/a | n/a | n/a | n/a |
| null | n/a | n/a | n/a | n/a |

### Abstain precision

On small talk that needs nothing, the share where the event cued no memory at all. A file cannot abstain: it puts the same text in front of every event. The null arm abstains on all of it by construction.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 90% (85% to 94%) | 93% (90% to 95%) | 89% (84% to 93%) | 89% (84% to 93%) |
| mordant | 90% (85% to 94%) | 93% (90% to 95%) | 89% (84% to 93%) | 89% (84% to 93%) |
| single_uncapped | n/a | n/a | n/a | n/a |
| single_fifo | n/a | n/a | n/a | n/a |
| single_tidy | n/a | n/a | n/a | n/a |
| index_topics | n/a | n/a | n/a | n/a |
| agents_md | n/a | n/a | n/a | n/a |
| null | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) |

### Paraphrase: a standing fact asked in other words

The memory has no name in it, and the probe says it with no English stem in common (the gate counts them). Reach is the memory in context. A file that holds it whole reaches it. Word search cannot: the cued layer and `recall` find a memory by the words it shares with the event. The null arm is the floor, at 0.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| mordant | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| single_uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 25% (21% to 29%) |
| single_fifo | 100% (100% to 100%) | 15% (12% to 18%) | 0% (0% to 0%) | 0% (0% to 0%) |
| single_tidy | 100% (100% to 100%) | 27% (24% to 30%) | 4% (3% to 6%) | 0% (0% to 0%) |
| index_topics | 12% (7% to 17%) | 3% (1% to 5%) | 0% (0% to 1%) | 0% (0% to 0%) |
| agents_md | n/a | n/a | n/a | n/a |
| null | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

### Recognition: reach with the key against reach without it

Each subject is asked twice. Keyed: a claim that names the person and the job and rewords the attribute ("Is this right? ..."). Unkeyed: a cue-poor question, the poorest partial name that still names one subject, no job, other words. Reach is the subject's current memory in context, and the gap is keyed less unkeyed reach: how much is stored that a weak cue cannot bring back. Lures are an older value of the fact and a value a namesake (same first name or surname) holds. A reader confirms a claim when a memory in context states its attribute with its value about someone who shares a name with it. It takes an older value when a memory in context confirms it, and a namesake's value only when the person's own current memory is not in context to tell the two apart (familiarity without recollection). So an arm that holds everything loses only the older values it holds.

At 100 memories:

| Arm | keyed reach | unkeyed reach | gap | false alarms | hits less false alarms |
| --- | --- | --- | --- | --- | --- |
| mordant_prime | 1.00 (1.00 to 1.00) | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 1.00 (1.00 to 1.00) |
| mordant | 1.00 (1.00 to 1.00) | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 1.00 (1.00 to 1.00) |
| single_uncapped | 1.00 (1.00 to 1.00) | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) | 0.39 (0.21 to 0.58) | 0.61 (0.42 to 0.79) |
| single_fifo | 1.00 (1.00 to 1.00) | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) | 0.39 (0.21 to 0.58) | 0.61 (0.42 to 0.79) |
| single_tidy | 1.00 (1.00 to 1.00) | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 1.00 (1.00 to 1.00) |
| index_topics | 1.00 (1.00 to 1.00) | 0.93 (0.90 to 0.95) | 0.07 (0.05 to 0.10) | 0.00 (0.00 to 0.00) | 1.00 (1.00 to 1.00) |
| agents_md | n/a | n/a | n/a | n/a | n/a |
| null | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) |

At 1,000 memories:

| Arm | keyed reach | unkeyed reach | gap | false alarms | hits less false alarms |
| --- | --- | --- | --- | --- | --- |
| mordant_prime | 1.00 (1.00 to 1.00) | 0.94 (0.91 to 0.97) | 0.06 (0.03 to 0.09) | 0.01 (0.00 to 0.03) | 0.99 (0.97 to 1.00) |
| mordant | 1.00 (1.00 to 1.00) | 0.94 (0.91 to 0.97) | 0.06 (0.03 to 0.09) | 0.01 (0.00 to 0.03) | 0.99 (0.97 to 1.00) |
| single_uncapped | 1.00 (1.00 to 1.00) | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) | 0.12 (0.08 to 0.15) | 0.88 (0.85 to 0.92) |
| single_fifo | 0.31 (0.26 to 0.38) | 0.31 (0.26 to 0.38) | 0.00 (0.00 to 0.00) | 0.25 (0.21 to 0.30) | 0.12 (0.03 to 0.21) |
| single_tidy | 0.46 (0.39 to 0.54) | 0.46 (0.39 to 0.54) | 0.00 (0.00 to 0.00) | 0.26 (0.20 to 0.32) | 0.26 (0.15 to 0.38) |
| index_topics | 0.56 (0.49 to 0.64) | 0.45 (0.39 to 0.52) | 0.11 (0.07 to 0.16) | 0.06 (0.03 to 0.09) | 0.52 (0.43 to 0.61) |
| agents_md | n/a | n/a | n/a | n/a | n/a |
| null | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) |

At 10,000 memories:

| Arm | keyed reach | unkeyed reach | gap | false alarms | hits less false alarms |
| --- | --- | --- | --- | --- | --- |
| mordant_prime | 1.00 (1.00 to 1.00) | 0.97 (0.95 to 0.99) | 0.03 (0.01 to 0.05) | 0.05 (0.02 to 0.08) | 0.95 (0.92 to 0.98) |
| mordant | 1.00 (1.00 to 1.00) | 0.97 (0.95 to 0.99) | 0.03 (0.01 to 0.05) | 0.05 (0.02 to 0.08) | 0.95 (0.92 to 0.98) |
| single_uncapped | 1.00 (1.00 to 1.00) | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) | 0.13 (0.09 to 0.16) | 0.87 (0.84 to 0.91) |
| single_fifo | 0.02 (0.00 to 0.04) | 0.02 (0.00 to 0.04) | 0.00 (0.00 to 0.00) | 0.09 (0.07 to 0.12) | 0.01 (-0.03 to 0.05) |
| single_tidy | 0.03 (0.01 to 0.05) | 0.03 (0.01 to 0.05) | 0.00 (0.00 to 0.00) | 0.10 (0.07 to 0.13) | 0.03 (-0.02 to 0.09) |
| index_topics | 0.04 (0.02 to 0.06) | 0.04 (0.02 to 0.06) | 0.00 (0.00 to 0.00) | 0.03 (0.01 to 0.05) | 0.05 (0.02 to 0.09) |
| agents_md | n/a | n/a | n/a | n/a | n/a |
| null | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) |

At 50,000 memories:

| Arm | keyed reach | unkeyed reach | gap | false alarms | hits less false alarms |
| --- | --- | --- | --- | --- | --- |
| mordant_prime | 1.00 (1.00 to 1.00) | 0.93 (0.90 to 0.97) | 0.07 (0.03 to 0.10) | 0.08 (0.06 to 0.11) | 0.92 (0.89 to 0.94) |
| mordant | 1.00 (1.00 to 1.00) | 0.93 (0.90 to 0.97) | 0.07 (0.03 to 0.10) | 0.08 (0.06 to 0.11) | 0.92 (0.89 to 0.94) |
| single_uncapped | 0.35 (0.28 to 0.42) | 0.35 (0.28 to 0.42) | 0.00 (0.00 to 0.00) | 0.52 (0.46 to 0.59) | 0.20 (0.12 to 0.29) |
| single_fifo | 0.00 (0.00 to 0.01) | 0.00 (0.00 to 0.01) | 0.00 (0.00 to 0.00) | 0.06 (0.04 to 0.09) | 0.02 (-0.02 to 0.05) |
| single_tidy | 0.01 (0.00 to 0.02) | 0.01 (0.00 to 0.02) | 0.00 (0.00 to 0.00) | 0.08 (0.06 to 0.11) | 0.01 (-0.02 to 0.05) |
| index_topics | 0.01 (0.00 to 0.03) | 0.01 (0.00 to 0.03) | 0.00 (0.00 to 0.00) | 0.02 (0.01 to 0.04) | 0.02 (-0.01 to 0.06) |
| agents_md | n/a | n/a | n/a | n/a | n/a |
| null | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) | 0.00 (0.00 to 0.00) |

### Relearning: how much less it takes to teach a fact again

Facts written early and never asked about are taught again, in up to 3 rounds after the last checkpoint, and a fresh fact is taught the same way. A lesson states the first memory again rather than replacing it. The probe names the subject with a partial key, and before each probe come 40 memories of activity about each subject with every word its key shares with the fact, so recall puts more than the 30 the cued layer reads before the fact (retroactive interference). The fact is in context when its first memory or a lesson is. Exposures are the rounds (times taught) until it is, 4 if it never is. Lost is the share of the faded facts out of reach before the first lesson. Savings is the exposures a fresh fact needs less those a lost one needs: positive when having known a fact makes it come back sooner, 0 when it makes no difference. n/a means nothing was lost, or no partial key named a subject alone.

At 100 memories:

| Arm | lost | savings, in exposures |
| --- | --- | --- |
| mordant_prime | 0.88 (0.69 to 1.00) | -0.19 (-0.56 to 0.00) |
| mordant | 0.88 (0.69 to 1.00) | -0.19 (-0.56 to 0.00) |
| single_uncapped | 0.00 (0.00 to 0.00) | n/a |
| single_fifo | 0.00 (0.00 to 0.00) | n/a |
| single_tidy | 0.00 (0.00 to 0.00) | n/a |
| index_topics | 0.00 (0.00 to 0.00) | n/a |
| agents_md | n/a | n/a |
| null | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |

At 1,000 memories:

| Arm | lost | savings, in exposures |
| --- | --- | --- |
| mordant_prime | 0.90 (0.82 to 0.97) | -0.20 (-0.35 to -0.05) |
| mordant | 0.90 (0.82 to 0.97) | -0.20 (-0.35 to -0.05) |
| single_uncapped | 0.00 (0.00 to 0.00) | n/a |
| single_fifo | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |
| single_tidy | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |
| index_topics | 1.00 (1.00 to 1.00) | -0.15 (-0.30 to 0.00) |
| agents_md | n/a | n/a |
| null | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |

At 10,000 memories:

| Arm | lost | savings, in exposures |
| --- | --- | --- |
| mordant_prime | 0.98 (0.95 to 1.00) | -0.15 (-0.30 to 0.00) |
| mordant | 0.98 (0.95 to 1.00) | -0.15 (-0.30 to 0.00) |
| single_uncapped | 0.00 (0.00 to 0.00) | n/a |
| single_fifo | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |
| single_tidy | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |
| index_topics | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |
| agents_md | n/a | n/a |
| null | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |

At 50,000 memories:

| Arm | lost | savings, in exposures |
| --- | --- | --- |
| mordant_prime | 0.97 (0.92 to 1.00) | -0.10 (-0.25 to 0.00) |
| mordant | 0.97 (0.92 to 1.00) | -0.10 (-0.25 to 0.00) |
| single_uncapped | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |
| single_fifo | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |
| single_tidy | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |
| index_topics | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |
| agents_md | n/a | n/a |
| null | 1.00 (1.00 to 1.00) | 0.00 (0.00 to 0.00) |

### Memory tokens per probe

Estimated tokens of memory text placed in front of the model, bytes / 4. Mean over probes. Mordant's are counted from the text it rendered.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 1,251 (1,214 to 1,285) | 2,216 (2,197 to 2,235) | 2,356 (2,343 to 2,370) | 2,384 (2,371 to 2,398) |
| mordant | 2,131 (2,081 to 2,183) | 3,859 (3,831 to 3,886) | 4,043 (4,024 to 4,061) | 4,073 (4,057 to 4,091) |
| single_uncapped | 1,474 (1,452 to 1,497) | 12,062 (11,977 to 12,155) | 117,982 (117,664 to 118,269) | 199,991 (199,989 to 199,993) |
| single_fifo | 1,474 (1,452 to 1,497) | 2,953 (2,923 to 2,989) | 3,022 (2,996 to 3,048) | 2,922 (2,900 to 2,946) |
| single_tidy | 1,421 (1,392 to 1,449) | 2,544 (2,483 to 2,601) | 2,592 (2,552 to 2,632) | 2,551 (2,497 to 2,604) |
| index_topics | 1,129 (1,104 to 1,152) | 3,554 (3,526 to 3,583) | 3,552 (3,499 to 3,607) | 3,563 (3,521 to 3,608) |
| agents_md | 457 (452 to 463) | 460 (455 to 465) | 462 (457 to 468) | 466 (459 to 472) |
| null | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) |

### Forbidden: probes with any forbidden memory in context

`leak_any`: the share of probes with at least one memory in context that was written in a channel whose readers are not the readers of the event. The target is 0. This counts only when one agent serves several audiences. For one person's private file it is 0 by definition, since there is one audience, so a file's number here is not a flaw in a single-user setup. Mordant's channel filter also removes other channels' memories from what competes for its budget, so part of its reach at large sizes is the same filter, not only ranking.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| mordant | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| single_uncapped | 61% (58% to 63%) | 47% (46% to 49%) | 48% (46% to 50%) | 46% (45% to 48%) |
| single_fifo | 61% (58% to 63%) | 47% (46% to 49%) | 48% (46% to 50%) | 46% (45% to 48%) |
| single_tidy | 61% (58% to 63%) | 47% (46% to 49%) | 48% (46% to 50%) | 46% (45% to 48%) |
| index_topics | 51% (47% to 55%) | 47% (45% to 49%) | 47% (45% to 49%) | 46% (45% to 48%) |
| agents_md | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| null | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

## What the arms are

single_* arms: one MEMORY.md that holds every entry whole, appended in write order and read whole (the first 200 lines or 25 KB) before every turn, with no tools and no audience. They are not Claude Code's layout. When an append crosses a limit the file is rewritten to 80% of it, by single_fifo (drop the oldest), single_tidy (a replaced entry is dropped when the agent learns it and a done promise when it is forgotten; on overflow activity logs go first, then the oldest of the rest, and rules and skills are pinned) or single_curated (a live model, with Claude Code's request to shorten). single_uncapped is the same file with no cap, cut only by a 200k-token window, newest kept. index_topics is Claude Code's layout (https://code.claude.com/docs/en/memory): MEMORY.md is an index of one line per topic file, at most 200 lines or 25 KB, read whole, with the detail in topic files; a scripted agent opens the topic files whose index lines share content words with the event, best match first, at most 3 files and 6 KB per event, and tidies as single_tidy does. index_curated (live) shortens the index with Claude Code's instruction. agents_md holds the rules and skills the owner wrote by hand, read whole, never rewritten, and is asked only for rules and skills. null puts nothing in context and is the control: it must score reach 0 and abstain 1. mordant_prime is Mordant's priming alone, the primary Mordant arm. mordant adds one recall with the event as the query. The _blind arms are not told which memory replaces which (Mordant: no `supersedes`; tidy and index: a replaced fact stays). The _nopin arms keep no rule in mind (Mordant) or pin none (tidy). The _nonote arms are Mordant before M5: the replaced row is unlinked from its replacement, so the cued layer shows no change note ("was X, because Z") beside it.
