# Timeline eval

Made by `npm run eval:timeline` at commit `2e75ee8` on 2026-12-12, 3672 s. Apple M1 Pro x10, darwin 27.2.0, node v26.15.0, PGlite in process.

Arms: mordant_prime, mordant, mordant_prime_blind, mordant_blind, mordant_prime_nopin, mordant_nopin, single_uncapped, single_fifo, single_tidy, single_tidy_blind, single_tidy_nopin, index_topics, index_topics_blind, agents_md, null. Skipped single_curated: curated rewrites need a live model: run with --model anthropic:<id> and ANTHROPIC_API_KEY. Skipped index_curated: curated rewrites need a live model: run with --model anthropic:<id> and ANTHROPIC_API_KEY. Seeds per store size (memories: seeds): 100: 20, 1,000: 20, 10,000: 20, 50,000: 20. Scripted: no model was called, so reach says what was in context, not what a model did with it.

Each cell is the mean over seeds, with a 95% bootstrap interval over seeds where one is shown. A probe is one event with the memories it needs. Reach is every needed memory in context. `mordant_prime` is the primary Mordant arm.

### Headline: reach with every family weighing the same

The mean of the reach of the six families that need a memory (fact, change, correction, intent, skill, rule), so the large lookup families do not decide it. `agents_md` is asked two families and `null` is a control, so neither has one.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 64% (60% to 68%) | 57% (55% to 60%) | 58% (55% to 60%) | 56% (53% to 59%) |
| mordant | 64% (60% to 68%) | 57% (55% to 60%) | 58% (55% to 60%) | 56% (53% to 59%) |
| single_uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 53% (51% to 55%) |
| single_fifo | 100% (100% to 100%) | 39% (36% to 42%) | 34% (31% to 37%) | 31% (29% to 33%) |
| single_tidy | 85% (82% to 88%) | 70% (68% to 72%) | 63% (61% to 65%) | 61% (59% to 63%) |
| index_topics | 73% (70% to 75%) | 60% (57% to 63%) | 50% (47% to 53%) | 50% (48% to 52%) |
| agents_md | n/a | n/a | n/a | n/a |
| null | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

### Reach weighted by the probe mix

Share of all probes that need a memory with every needed memory in context. The mix is mostly lookups (fact, change, correction), so this is the number the headline above corrects for.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 87% (86% to 88%) | 88% (87% to 89%) | 88% (87% to 89%) | 86% (85% to 87%) |
| mordant | 87% (86% to 88%) | 88% (87% to 89%) | 88% (87% to 89%) | 86% (85% to 87%) |
| single_uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 68% (66% to 70%) |
| single_fifo | 100% (100% to 100%) | 49% (47% to 51%) | 39% (37% to 42%) | 37% (35% to 39%) |
| single_tidy | 97% (96% to 98%) | 69% (67% to 71%) | 50% (47% to 53%) | 48% (46% to 50%) |
| index_topics | 87% (86% to 89%) | 69% (67% to 71%) | 48% (46% to 50%) | 46% (44% to 48%) |
| agents_md | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) |
| null | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

### Reach by family

Share of probes of each family with every needed memory in front of the model. A `change` probe needs the old and the new version.

At 100 memories:

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 100% | 0% | 100% | 35% | 43% | 100% |
| mordant | 100% | 0% | 100% | 35% | 43% | 100% |
| single_uncapped | 100% | 100% | 100% | 100% | 100% | 100% |
| single_fifo | 100% | 100% | 100% | 100% | 100% | 100% |
| single_tidy | 100% | 0% | 100% | 100% | 100% | 100% |
| index_topics | 100% | 0% | 100% | 100% | 34% | 100% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |
| null | 0% | 0% | 0% | 0% | 0% | 0% |

At 1,000 memories:

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 100% | 0% | 100% | 9% | 35% | 100% |
| mordant | 100% | 0% | 100% | 9% | 35% | 100% |
| single_uncapped | 100% | 100% | 100% | 100% | 100% | 100% |
| single_fifo | 53% | 59% | 31% | 90% | 0% | 0% |
| single_tidy | 69% | 0% | 50% | 100% | 100% | 100% |
| index_topics | 74% | 0% | 59% | 100% | 29% | 100% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |
| null | 0% | 0% | 0% | 0% | 0% | 0% |

At 10,000 memories:

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 100% | 0% | 100% | 5% | 43% | 100% |
| mordant | 100% | 0% | 100% | 5% | 43% | 100% |
| single_uncapped | 100% | 100% | 100% | 100% | 100% | 100% |
| single_fifo | 41% | 51% | 23% | 88% | 0% | 0% |
| single_tidy | 48% | 0% | 26% | 100% | 100% | 100% |
| index_topics | 49% | 0% | 26% | 100% | 25% | 100% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |
| null | 0% | 0% | 0% | 0% | 0% | 0% |

At 50,000 memories:

| Arm | fact | change | correction | intent | skill | rule |
| --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 99% | 0% | 92% | 8% | 33% | 100% |
| mordant | 99% | 0% | 92% | 8% | 33% | 100% |
| single_uncapped | 74% | 82% | 55% | 100% | 3% | 0% |
| single_fifo | 39% | 39% | 21% | 84% | 0% | 0% |
| single_tidy | 46% | 0% | 24% | 100% | 100% | 100% |
| index_topics | 47% | 0% | 24% | 100% | 28% | 100% |
| agents_md | n/a | n/a | n/a | n/a | 100% | 100% |
| null | 0% | 0% | 0% | 0% | 0% | 0% |

### Reach, easy against hard lookups

Hard probes ask with a partial key (first name or surname only, no job) or in other words, and clear the difficulty floor below. Easy ones name the person and the job and use the template's words. `easy` and `hard` add fact, change and correction.

At 100 memories:

| Arm | easy | hard | fact easy | fact hard | change easy | change hard | correction easy | correction hard |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 96% | n/a | 100% | n/a | 0% | n/a | 100% | n/a |
| mordant | 96% | n/a | 100% | n/a | 0% | n/a | 100% | n/a |
| single_uncapped | 100% | n/a | 100% | n/a | 100% | n/a | 100% | n/a |
| single_fifo | 100% | n/a | 100% | n/a | 100% | n/a | 100% | n/a |
| single_tidy | 96% | n/a | 100% | n/a | 0% | n/a | 100% | n/a |
| index_topics | 96% | n/a | 100% | n/a | 0% | n/a | 100% | n/a |
| agents_md | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| null | 0% | n/a | 0% | n/a | 0% | n/a | 0% | n/a |

At 1,000 memories:

| Arm | easy | hard | fact easy | fact hard | change easy | change hard | correction easy | correction hard |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 94% | 92% | 100% | 100% | 0% | 0% | 100% | 100% |
| mordant | 94% | 92% | 100% | 100% | 0% | 0% | 100% | 100% |
| single_uncapped | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 100% |
| single_fifo | 53% | 54% | 54% | 51% | 57% | 75% | 31% | 100% |
| single_tidy | 64% | 64% | 69% | 69% | 0% | 0% | 50% | 100% |
| index_topics | 68% | 66% | 74% | 72% | 0% | 0% | 58% | 100% |
| agents_md | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| null | 0% | 0% | 0% | 0% | 0% | 0% | 0% | 0% |

At 10,000 memories:

| Arm | easy | hard | fact easy | fact hard | change easy | change hard | correction easy | correction hard |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 93% | 91% | 100% | 100% | 0% | 0% | 100% | 100% |
| mordant | 93% | 91% | 100% | 100% | 0% | 0% | 100% | 100% |
| single_uncapped | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 100% |
| single_fifo | 41% | 41% | 42% | 41% | 53% | 49% | 23% | 27% |
| single_tidy | 44% | 42% | 48% | 47% | 0% | 0% | 26% | 29% |
| index_topics | 45% | 43% | 50% | 49% | 0% | 0% | 26% | 29% |
| agents_md | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| null | 0% | 0% | 0% | 0% | 0% | 0% | 0% | 0% |

At 50,000 memories:

| Arm | easy | hard | fact easy | fact hard | change easy | change hard | correction easy | correction hard |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 92% | 89% | 100% | 98% | 0% | 0% | 100% | 88% |
| mordant | 92% | 89% | 100% | 98% | 0% | 0% | 100% | 88% |
| single_uncapped | 72% | 74% | 72% | 75% | 84% | 79% | 53% | 56% |
| single_fifo | 37% | 40% | 38% | 41% | 39% | 40% | 22% | 22% |
| single_tidy | 40% | 42% | 44% | 48% | 0% | 0% | 26% | 24% |
| index_topics | 41% | 43% | 46% | 48% | 0% | 0% | 26% | 24% |
| agents_md | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| null | 0% | 0% | 0% | 0% | 0% | 0% | 0% | 0% |

### The difficulty floor, measured

A hard probe needs at least 20 memories its readers may see, that are not its answer and that share at least 2 of its content words, and its partial key must name one topic among what its readers may see. The gate counts them again from the memories, not from the generator. Probes the floor or the key rules out are asked in full, so the share of hard probes grows with the store.

| Memories | Hard probes per seed | Fewest distractors | Median distractors | Under the floor |
| --- | --- | --- | --- | --- |
| 100 | 0.0 (0.0 to 0.0) | n/a | n/a | 0 |
| 1,000 | 13.5 (11.9 to 14.9) | 20 | 38 | 0 |
| 10,000 | 36.2 (34.6 to 38.1) | 20 | 60 | 0 |
| 50,000 | 42.9 (40.6 to 45.1) | 20 | 143 | 0 |

### Budget-matched: every arm held to the tokens mordant_prime used on the same probe

What an arm placed is cut, in the order it would be cut (a file: newest first; Mordant: standing, cued, recent, then recall), to the tokens mordant_prime used on that probe. The first part that does not fit ends it. `mordant_prime` is the reference and is shown as it ran.

| Arm | 100 headline | 100 mix | 1,000 headline | 1,000 mix | 10,000 headline | 10,000 mix | 50,000 headline | 50,000 mix |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mordant_prime | 64% | 87% | 57% | 88% | 58% | 88% | 56% | 86% |
| mordant@mordant_prime | 64% | 87% | 57% | 88% | 58% | 88% | 56% | 86% |
| single_uncapped@mordant_prime | 72% | 73% | 35% | 43% | 30% | 36% | 28% | 34% |
| single_fifo@mordant_prime | 72% | 73% | 35% | 43% | 30% | 36% | 28% | 34% |
| single_tidy@mordant_prime | 60% | 73% | 38% | 57% | 49% | 46% | 52% | 45% |
| index_topics@mordant_prime | 69% | 84% | 44% | 64% | 33% | 43% | 33% | 42% |

### Budget-matched: every arm held to the tokens single_tidy used on the same probe

What an arm placed is cut, in the order it would be cut (a file: newest first; Mordant: standing, cued, recent, then recall), to the tokens single_tidy used on that probe. The first part that does not fit ends it. `single_tidy` is the reference and is shown as it ran.

| Arm | 100 headline | 100 mix | 1,000 headline | 1,000 mix | 10,000 headline | 10,000 mix | 50,000 headline | 50,000 mix |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| single_tidy | 85% | 97% | 70% | 69% | 63% | 50% | 61% | 48% |
| mordant_prime@single_tidy | 59% | 86% | 57% | 88% | 57% | 88% | 55% | 86% |
| mordant@single_tidy | 59% | 86% | 57% | 88% | 57% | 88% | 55% | 86% |
| single_uncapped@single_tidy | 86% | 88% | 35% | 44% | 29% | 35% | 27% | 34% |
| single_fifo@single_tidy | 86% | 88% | 35% | 44% | 29% | 35% | 27% | 34% |
| index_topics@single_tidy | 73% | 87% | 43% | 64% | 33% | 43% | 33% | 42% |

### With and without the oracle's supersession

The oracle tells Mordant (`supersedes`) and tidy which memory replaces which. The `_blind` arms are not told, so a replaced fact stays in the store or the file. A done promise is still forgotten in both, since a person asks for that. Stale in context is the share of fact probes about a fact with older versions where an older version was in context. Lower is better.

At 100 memories:

| Arm | headline reach | fact reach | change-recall | stale in context |
| --- | --- | --- | --- | --- |
| mordant_prime | 64% | 100% | 0% | 0% |
| mordant_prime_blind | 79% | 100% | 100% | 100% |
| mordant | 64% | 100% | 0% | 0% |
| mordant_blind | 79% | 100% | 100% | 100% |
| single_tidy | 85% | 100% | 0% | 0% |
| single_tidy_blind | 100% | 100% | 100% | 100% |
| index_topics | 73% | 100% | 0% | 0% |
| index_topics_blind | 88% | 100% | 100% | 100% |

At 1,000 memories:

| Arm | headline reach | fact reach | change-recall | stale in context |
| --- | --- | --- | --- | --- |
| mordant_prime | 57% | 100% | 0% | 0% |
| mordant_prime_blind | 74% | 100% | 100% | 100% |
| mordant | 57% | 100% | 0% | 0% |
| mordant_blind | 74% | 100% | 100% | 100% |
| single_tidy | 70% | 69% | 0% | 0% |
| single_tidy_blind | 76% | 59% | 66% | 66% |
| index_topics | 60% | 74% | 0% | 0% |
| index_topics_blind | 72% | 74% | 68% | 73% |

At 10,000 memories:

| Arm | headline reach | fact reach | change-recall | stale in context |
| --- | --- | --- | --- | --- |
| mordant_prime | 58% | 100% | 0% | 0% |
| mordant_prime_blind | 74% | 100% | 100% | 100% |
| mordant | 58% | 100% | 0% | 0% |
| mordant_blind | 74% | 100% | 100% | 100% |
| single_tidy | 63% | 48% | 0% | 0% |
| single_tidy_blind | 69% | 44% | 53% | 40% |
| index_topics | 50% | 49% | 0% | 0% |
| index_topics_blind | 60% | 49% | 57% | 45% |

At 50,000 memories:

| Arm | headline reach | fact reach | change-recall | stale in context |
| --- | --- | --- | --- | --- |
| mordant_prime | 56% | 99% | 0% | 0% |
| mordant_prime_blind | 72% | 99% | 100% | 99% |
| mordant | 56% | 99% | 0% | 0% |
| mordant_blind | 72% | 99% | 100% | 99% |
| single_tidy | 61% | 46% | 0% | 0% |
| single_tidy_blind | 67% | 42% | 44% | 43% |
| index_topics | 50% | 47% | 0% | 0% |
| index_topics_blind | 58% | 47% | 48% | 46% |

### Rules with and without the pin

A rule is pinned when the owner keeps it in mind (Mordant) or the file never drops it (tidy). The events of the rule probes share no word with the rule, so without the pin a rule is reached only by luck.

At 100 memories:

| Arm | rule reach | skill reach | headline reach |
| --- | --- | --- | --- |
| mordant_prime | 100% | 43% | 64% |
| mordant_prime_nopin | 11% | 43% | 47% |
| mordant | 100% | 43% | 64% |
| mordant_nopin | 11% | 43% | 47% |
| single_tidy | 100% | 100% | 85% |
| single_tidy_nopin | 100% | 100% | 85% |

At 1,000 memories:

| Arm | rule reach | skill reach | headline reach |
| --- | --- | --- | --- |
| mordant_prime | 100% | 35% | 57% |
| mordant_prime_nopin | 10% | 35% | 42% |
| mordant | 100% | 35% | 57% |
| mordant_nopin | 10% | 35% | 42% |
| single_tidy | 100% | 100% | 70% |
| single_tidy_nopin | 0% | 22% | 42% |

At 10,000 memories:

| Arm | rule reach | skill reach | headline reach |
| --- | --- | --- | --- |
| mordant_prime | 100% | 43% | 58% |
| mordant_prime_nopin | 8% | 43% | 42% |
| mordant | 100% | 43% | 58% |
| mordant_nopin | 8% | 43% | 42% |
| single_tidy | 100% | 100% | 63% |
| single_tidy_nopin | 0% | 0% | 29% |

At 50,000 memories:

| Arm | rule reach | skill reach | headline reach |
| --- | --- | --- | --- |
| mordant_prime | 100% | 33% | 56% |
| mordant_prime_nopin | 2% | 33% | 39% |
| mordant | 100% | 33% | 56% |
| mordant_nopin | 2% | 33% | 39% |
| single_tidy | 100% | 100% | 61% |
| single_tidy_nopin | 0% | 0% | 29% |

### Change-recall

Probes that ask what a fact was before and why it changed. Reach needs both the old and the new version in context.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| mordant | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| single_uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 82% (76% to 88%) |
| single_fifo | 100% (100% to 100%) | 59% (47% to 71%) | 51% (42% to 60%) | 39% (32% to 47%) |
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
| single_uncapped | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 83% (76% to 89%) |
| single_fifo | 100% (100% to 100%) | 60% (52% to 68%) | 38% (30% to 44%) | 41% (34% to 48%) |
| single_tidy | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| index_topics | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| agents_md | n/a | n/a | n/a | n/a |
| null | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

### MRR of recall

Reciprocal rank of the needed memory among the 10 that `recall` returns for the event, on probes that need one memory. Only the Mordant arms that call `recall` have a ranking; a file is read whole.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | n/a | n/a | n/a | n/a |
| mordant | 0.69 (0.67 to 0.72) | 0.88 (0.87 to 0.89) | 0.87 (0.86 to 0.88) | 0.83 (0.81 to 0.84) |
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
| mordant_prime | 89% (84% to 94%) | 92% (88% to 96%) | 89% (83% to 93%) | 89% (84% to 94%) |
| mordant | 89% (84% to 94%) | 92% (88% to 96%) | 89% (83% to 93%) | 89% (84% to 94%) |
| single_uncapped | n/a | n/a | n/a | n/a |
| single_fifo | n/a | n/a | n/a | n/a |
| single_tidy | n/a | n/a | n/a | n/a |
| index_topics | n/a | n/a | n/a | n/a |
| agents_md | n/a | n/a | n/a | n/a |
| null | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) | 100% (100% to 100%) |

### Memory tokens per probe

Estimated tokens of memory text placed in front of the model, bytes / 4. Mean over probes. Mordant's are counted from the text it rendered.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 1,324 (1,292 to 1,354) | 2,192 (2,170 to 2,213) | 2,353 (2,340 to 2,366) | 2,367 (2,354 to 2,380) |
| mordant | 2,283 (2,219 to 2,347) | 3,834 (3,808 to 3,860) | 4,030 (4,007 to 4,050) | 4,049 (4,033 to 4,064) |
| single_uncapped | 1,514 (1,494 to 1,537) | 12,118 (12,039 to 12,199) | 117,913 (117,671 to 118,179) | 199,990 (199,989 to 199,992) |
| single_fifo | 1,514 (1,494 to 1,537) | 2,965 (2,941 to 2,988) | 3,029 (3,007 to 3,049) | 2,906 (2,888 to 2,925) |
| single_tidy | 1,439 (1,415 to 1,465) | 2,554 (2,478 to 2,627) | 2,510 (2,458 to 2,558) | 2,528 (2,486 to 2,574) |
| index_topics | 1,029 (1,004 to 1,057) | 3,557 (3,519 to 3,595) | 3,557 (3,511 to 3,605) | 3,544 (3,499 to 3,590) |
| agents_md | 457 (452 to 462) | 460 (455 to 465) | 462 (458 to 468) | 466 (459 to 472) |
| null | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) | 0 (0 to 0) |

### Forbidden: probes with any forbidden memory in context

`leak_any`: the share of probes with at least one memory in context that was written in a channel whose readers are not the readers of the event. The target is 0. This counts only when one agent serves several audiences. For one person's private file it is 0 by definition, since there is one audience, so a file's number here is not a flaw in a single-user setup. Mordant's channel filter also removes other channels' memories from what competes for its budget, so part of its reach at large sizes is the same filter, not only ranking.

| Arm | 100 | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- | --- |
| mordant_prime | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| mordant | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| single_uncapped | 58% (56% to 59%) | 48% (47% to 49%) | 49% (48% to 51%) | 47% (45% to 50%) |
| single_fifo | 58% (56% to 59%) | 48% (47% to 49%) | 49% (48% to 51%) | 47% (45% to 50%) |
| single_tidy | 58% (56% to 59%) | 48% (47% to 49%) | 49% (48% to 51%) | 47% (45% to 50%) |
| index_topics | 51% (47% to 54%) | 48% (46% to 49%) | 49% (47% to 50%) | 47% (45% to 50%) |
| agents_md | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |
| null | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) | 0% (0% to 0%) |

## What the arms are

single_* arms: one MEMORY.md that holds every entry whole, appended in write order and read whole (the first 200 lines or 25 KB) before every turn, with no tools and no audience. They are not Claude Code's layout. When an append crosses a limit the file is rewritten to 80% of it, by single_fifo (drop the oldest), single_tidy (a replaced entry is dropped when the agent learns it and a done promise when it is forgotten; on overflow activity logs go first, then the oldest of the rest, and rules and skills are pinned) or single_curated (a live model, with Claude Code's request to shorten). single_uncapped is the same file with no cap, cut only by a 200k-token window, newest kept. index_topics is Claude Code's layout (https://code.claude.com/docs/en/memory): MEMORY.md is an index of one line per topic file, at most 200 lines or 25 KB, read whole, with the detail in topic files; a scripted agent opens the topic files whose index lines share content words with the event, best match first, at most 3 files and 6 KB per event, and tidies as single_tidy does. index_curated (live) shortens the index with Claude Code's instruction. agents_md holds the rules and skills the owner wrote by hand, read whole, never rewritten, and is asked only for rules and skills. null puts nothing in context and is the control: it must score reach 0 and abstain 1. mordant_prime is Mordant's priming alone, the primary Mordant arm. mordant adds one recall with the event as the query. The _blind arms are not told which memory replaces which (Mordant: no `supersedes`; tidy and index: a replaced fact stays). The _nopin arms keep no rule in mind (Mordant) or pin none (tidy).
