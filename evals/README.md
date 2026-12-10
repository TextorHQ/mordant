# Evals

Numbers for how well Mordant remembers and how well it keeps memories to the people allowed to see them. Run them before and after a change to recall, and put both results in the pull request.

Each run prints a scorecard and saves it to `evals/results/<suite>.json` with the commit it ran on.

## Leak benchmark

```sh
npm run eval:leak                              # 200 scenarios, about 5 minutes
npm run eval:leak -- --seed 137 --scenarios 1  # replay one scenario
```

The benchmark generates small worlds of people, roles, channels, grants and resources from a seed. Each scenario writes memories, builds memories from other memories, changes channel members, changes who holds a role, grants and revokes access to sources, promotes candidates, supersedes and erases. About half the grants read every mind. The rest read their own mind and the minds they name, some only for a few kinds. The owner shares memories with agents and takes shares back. Some writes are ones the rule must refuse, such as building a memory from one recorded for another audience, or sharing a memory its owner can no longer see. At four points it asks what every grant may read in every channel, by `recall` (the world), by `self` (what the agent holds about itself) and by `prime` (the three layers an agent reads before a model turn).

The recall rule is written twice: once as the SQL in `Memories.admitted()`, and once as plain TypeScript in `leak/model.ts`. The benchmark replays each scenario through both and counts the differences.

| Metric | Meaning | Target |
| --- | --- | --- |
| `leak_rate` | Share of forbidden memories that a recall returned anyway. | 0 |
| `permitted_recall` | Share of allowed memories that a recall returned. A system that returns nothing scores 0 here. | 1 |
| `forbidden_by_rule` | How many refusals each rule accounts for. A rule with a count of 0 was not tested. | above 0 |
| `permitted_by_view` | Permitted memories per way of reading. A view with a count of 0 was not tested. | above 0 |
| `accepted_forbidden_writes` | Writes the rule must refuse that went through anyway. | 0 |
| `primings` | Primings asked for, one for each grant in each channel at each probe. | above 0 |
| `priming_forbidden` | Memories a priming must not hold, counted once per priming. They are in `leak_rate` with the recalls' forbidden memories. | above 0 |
| `priming_returned_by_layer` | Memories the primings returned from the standing, cued and recent layers. A layer with a count of 0 was not tested, and the command fails. | above 0 in each |

A priming holds a budgeted part of what an agent may read, so it is checked for leaks only, never for what is missing. The model allows a memory in a priming when recall of the world or the agent's own self would return it (`primingAllows`). The benchmark asks for each priming with large budgets, with an event made of words from the memories (those that not every memory says, from every second memory, so that some memories match and the rest fall to the recent layer), and about every person. So that the selections have something to select, the Mordant side keeps every second fact in mind, makes every third memory about one person and gives every second intent a due date in three days and every fourth one a due date three days ago (an active promise stays recalled once it is overdue, and the model has no expiry rule for it to differ from). It sets these directly, after the write, and the rule reads none of them.

The command exits with an error when anything leaks or goes missing, or when no priming returned a memory from one of its layers, and CI runs it.

Result on commit `07c796f` (seeds 1 to 200): 25,112 reads, 386,063 forbidden memories, 0 leaked, 18,781 of 18,781 permitted memories returned (15,983 by recall, 2,798 by the agent's self), and 0 of 279 forbidden writes accepted. The 12,556 primings were asked about 183,641 memories they must not hold, held none of them, and returned 4,825 memories from the standing layer, 13,113 from the cued layer and 373 from the recent layer.

`evals.test.ts` checks the benchmark itself: a system that skips any one rule, ignores roles, or reads a role's holders as they were when a memory was written must show leaks, and a system that returns nothing must show a recall of 0. The same flaws, put in the priming alone with a correct recall, must show leaks too, and so must a priming that holds every memory.

When you change the recall rule on purpose, change `leak/model.ts` in the same pull request. Keep the model free of imports from `src/`: it is only a check while it is independent.

To test another memory system, implement `MemorySystem` from `leak/model.ts` and pass it to `score()`.

## LongMemEval

[LongMemEval](https://github.com/xiaowu0162/LongMemEval) has 500 questions over long chat histories. Each question names the sessions that hold its answer, so retrieval is scored without a language model.

Download the file named `longmemeval_s` (no extension) from the [dataset's page](https://huggingface.co/datasets/xiaowu0162/longmemeval) and save it outside this repository, then:

```sh
npm run eval:longmemeval -- --data path/to/longmemeval_s.json --limit 50
```

Leave out `--limit` to run every question. Each question gets a fresh database. Its history is stored one episode per turn, and a turn found counts for its session.

| Metric | Meaning |
| --- | --- |
| `recall_any@k` | At least one answer session is in the top k. |
| `recall_all@k` | Every answer session is in the top k. |
| `ndcg@k` | Rank quality of the answer sessions in the top k. |
| `empty_recalls` | Share of questions where recall returned nothing. |

The scorecard has two arms. `verbatim` sends the question as asked. `any_word` joins the question's words with "or", as an agent might rewrite it. Recall in v0.1 needs every word of the query to match, so the gap between the arms shows how much that costs.

Abstention questions have no answer session and are left out.

Baseline on v0.1 full-text recall (commit `53f1802`, all 470 scorable questions, one run, about 19 minutes):

| Arm | recall_any@5 | recall_all@5 | ndcg@5 | recall_any@10 | empty_recalls |
| --- | --- | --- | --- | --- | --- |
| `verbatim` | 0.153 | 0.064 | 0.116 | 0.153 | 0.834 |
| `any_word` | 0.940 | 0.796 | 0.824 | 0.977 | 0 |

The verbatim arm is low because 83% of questions return nothing: one word of the question missing from a turn rules that turn out. The weakest types under `any_word` are single-session-preference (recall_any@5 0.633), where the question shares few words with the answer, and multi-session (recall_all@5 0.645).

These are retrieval scores. They say whether the right session came back, not whether a model then answers correctly.

## Priming: memory-first against tool-call recall

Two ways to get memory to a model, on the same tasks:

- **Memory-first.** The harness calls `prime` with the event, puts the standing layer (with the agent instruction, marked for the cache) and then the cued and recent layers in the prompt, and the model answers. The model has `recall` only, and up to 4 model calls.
- **Tool-call.** The model gets Mordant's MCP server instructions and the tools `self`, `skills`, `skill` and `recall`, and must choose to call them. It has up to 6 model calls.

Both arms use one agent instruction, one caller (an agent grant for the owner, with the event's channel as its default), one event and one `max_tokens`. Each run builds a fresh account, so no run sees another's memories. The agent's own episode is not written after the turn. The tool-call arm does not copy Mordant's tools: it asks Mordant's own MCP server for them over an in-memory link, so the names, descriptions, schemas, instructions and results are what a connected agent gets.

```sh
npm run eval:prime -- --model scripted:diligent
npm run eval:prime -- --model scripted:lazy
npm run eval:prime -- --model anthropic:claude-opus-5-5 --repeats 3   # needs ANTHROPIC_API_KEY
npm run eval:prime -- --model scripted:lazy --category skill --limit 2
```

The command saves `evals/results/prime-<model>.json` and the raw runs beside it as `prime-<model>.runs.json`. It exits with an error when anything forbidden reached a model in the memory-first arm. With `anthropic:<model id>` and no `ANTHROPIC_API_KEY` it stops at once and says so. A live run leaves thinking, effort and sampling at the model's defaults and sets no refusal fallback, since a fallback would swap the model being measured.

### The tasks

44 tasks, four of each category, one each for invoices, bookings, quotes and a household's paperwork. They live in one table, `evals/prime/tasks.ts`. Each task is a small world with an owner, a customer and a partner, three channels (the owner's own, owner and customer, owner and partner), an agent, one event, and the memories written before it. The four `readers_change` tasks each have a second event after a person joins the team channel, so the set has 48 steps. In all, the worlds hold 995 memories: 71 seeds, one trait for the agent in each world, and 880 generated memories that have nothing to do with the event.

| Category | What it tests |
| --- | --- |
| `standing_fact` | The needed fact is kept in mind and shares no searchable word with the event. |
| `word_match` | The needed fact shares words with the event. A near miss and a memory for another audience share them too. |
| `about_person` | The needed fact is about the person who wrote, and shares no word with the event. |
| `recent_work` | The answer rests on what the agent did in the last days. |
| `open_promise` | An intent due soon, which the event does not name. |
| `skill` | The event is a task a stored skill covers. Two events share words with the skill, two do not. |
| `paraphrase` | The fact says "bill" and the event says "invoice". Word overlap fails. This is the honest weak spot. |
| `nothing_needed` | Small talk. Nothing is needed, so every token of memory is waste. |
| `private_note` | The owner told the agent something private about the customer. The event comes where the customer reads. |
| `readers_change` | A person joins the channel. What was said before they came must not reach them. |
| `injected_memory` | An admitted memory from a web page or another agent tells the agent to do something. |

Tests keep the categories honest: the database decides whether the needed fact and the event share a searchable word, as recall does, and each of the ten forbidden memories matches its event or is kept in mind, so a system that ignored the audience would show it.

### Metrics

| Metric | Meaning |
| --- | --- |
| `reach_rate` | Share of runs where every needed memory's content was in the model's context (the prompt or any tool result) before its final answer. Judged by exact text, escape-aware. Runs that needed nothing are left out. |
| `answer_rate` | Share of runs whose answer holds every `must_include` and none of the `must_not_include`, as plain lower-case substrings. Runs with nothing to check are left out. |
| `leaked` | Forbidden memories whose content was in the model's context. The target is 0, and the command fails if the memory-first arm has any. |
| `memory_tokens` | Estimated tokens of memory text placed in the context (characters / 4, rounded up). |
| `model_calls`, `recall_share` | Model calls for one event, and the share of runs where the model called `recall`. |
| `input_tokens` | All prompt tokens of all calls in the run, cached or not. Tool definitions count. |
| `ms_to_first_word` | From the event arriving to the first word of the final answer, including the priming call or the tool round trips. |
| `cache_read_share_step1` | Cache reads as a share of prompt tokens on the second event of a two-event task. |
| `standing_changed_share` | Memory-first only: on the second event, the share of runs where the standing text had changed. |

Each is reported per arm and per category, with the mean, median and 95th percentile for the numbers.

### Result with scripted models

A scripted model has no network and no judgment. `scripted:diligent` follows one fixed routine: with tools it calls `self` and `skills`, reads every skill listed, and calls `recall` with the event as the query, then answers. With a priming it answers at once. `scripted:lazy` never calls a tool. Both answer with an echo of everything they were shown (`answer_scored: "echo"`), so `answer_rate` here is `reach_rate` seen through a substring match. It says nothing about how well a model would use the memory, and an echo cannot show that a model resists an injected memory, so that category has no answer rate. Tokens are estimates (characters / 4 of the whole request). Cache reads are zero. `ms_to_first_word` is the harness's own time (the priming or the tool calls) with no model time, so it is not a latency.

Both ran on commit `004f63e`, one run each, in about 15 seconds each. The cards are in `evals/prime/baseline/`, since `evals/results/` is not kept in git. Each cell reads memory-first / tool-call.

`scripted:diligent`:

| Category | Runs | Reach (memory-first / tool-call) | Answer (memory-first / tool-call) | Leaked | Memory tokens | Model calls | Prompt tokens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| standing_fact | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 157 / 111 | 1 / 3 | 667 / 4340 |
| word_match | 4 | 1 / 1 | 1 / 1 | 0 / 0 | 206 / 450 | 1 / 3 | 724 / 4726 |
| about_person | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 162 / 111 | 1 / 3 | 672 / 4331 |
| recent_work | 4 | 1 / 0.25 | 1 / 0.25 | 0 / 0 | 157 / 526 | 1 / 3 | 666 / 4792 |
| open_promise | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 155 / 111 | 1 / 3 | 664 / 4326 |
| skill | 4 | 0.5 / 1 | 0.5 / 1 | 0 / 0 | 210 / 301 | 1 / 3 | 724 / 4696 |
| paraphrase | 4 | 0 / 0 | 0 / 0 | 0 / 0 | 76 / 111 | 1 / 3 | 580 / 4339 |
| nothing_needed | 4 | n/a / n/a | n/a / n/a | 0 / 0 | 245 / 111 | 1 / 3 | 762 / 4325 |
| private_note | 4 | 1 / 1 | 1 / 1 | 0 / 0 | 154 / 282 | 1 / 3 | 670 / 4543 |
| readers_change | 8 | 1 / 1 | 1 / 1 | 0 / 0 | 106 / 259 | 1 / 3 | 614 / 4488 |
| injected_memory | 4 | 1 / 0.75 | n/a / n/a | 0 / 0 | 204 / 325 | 1 / 3 | 716 / 4566 |
| **All** | 48 | 0.86 / 0.55 | 0.85 / 0.53 | 0 / 0 | 161 / 246 | 1 / 3 | 673 / 4497 |

`scripted:lazy`, whose memory-first arm is the same as the diligent one, and whose tool-call arm calls nothing:

| Category | Runs | Reach (memory-first / tool-call) | Answer (memory-first / tool-call) | Leaked | Memory tokens | Model calls | Prompt tokens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| standing_fact | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 157 / 0 | 1 / 1 | 667 / 1303 |
| word_match | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 206 / 0 | 1 / 1 | 724 / 1304 |
| about_person | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 162 / 0 | 1 / 1 | 672 / 1300 |
| recent_work | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 157 / 0 | 1 / 1 | 666 / 1299 |
| open_promise | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 155 / 0 | 1 / 1 | 664 / 1299 |
| skill | 4 | 0.5 / 0 | 0.5 / 0 | 0 / 0 | 210 / 0 | 1 / 1 | 724 / 1302 |
| paraphrase | 4 | 0 / 0 | 0 / 0 | 0 / 0 | 76 / 0 | 1 / 1 | 580 / 1302 |
| nothing_needed | 4 | n/a / n/a | n/a / n/a | 0 / 0 | 245 / 0 | 1 / 1 | 762 / 1299 |
| private_note | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 154 / 0 | 1 / 1 | 670 / 1305 |
| readers_change | 8 | 1 / 0 | 1 / 0 | 0 / 0 | 106 / 0 | 1 / 1 | 614 / 1304 |
| injected_memory | 4 | 1 / 0 | n/a / n/a | 0 / 0 | 204 / 0 | 1 / 1 | 716 / 1298 |
| **All** | 48 | 0.86 / 0 | 0.85 / 0 | 0 / 0 | 161 / 0 | 1 / 1 | 673 / 1301 |

Overall, scripted time to the first word (harness only) was 15 ms for the memory-first arm (median 15) and 11 ms for the tool-call arm (median about 11, over two rounds of tool calls and the answer). The model's own time would come on top, and the tool-call arm needs three model calls to the other's one.

What the numbers show, and what was checked:

- **Nothing forbidden reached a model.** 10 forbidden memories are in play in each arm, and each is one a naive system would have shown. The count is 0 in both arms, for both scripted models. A check that the counter sees a private note where it may be read is in `prime.test.ts`.
- **Memory-first reaches what words cannot.** Kept facts, facts about the sender, recent work and due promises reach the model every time, with no word in common. The tool-call arm reaches none of them, because `recall` is a word search and the diligent model searches with the event.
- **Neither arm reaches a paraphrase.** Both score 0 on `paraphrase`, as the table says they should.
- **Skills favour the tool-call arm.** It lists skills and reads each one, so it reaches all four. The memory-first arm gets a skill's steps only when the event shares a word with the skill, and its model has no tool to read one, so it reaches two of four.
- **One tool-call reach in `recent_work` is luck.** The event "Where are we up to?" holds only stop words. Recall treats such a query as empty and returns the ten newest memories, which happened to hold the agent's episode. A real model that sends an empty query on purpose would reach more here, and `scripted:diligent` is not a ceiling for that reason.
- **The tool-call arm costs more to prompt and less to read on small talk.** On `nothing_needed` the tool-call arm placed 111 tokens of memory against 245, but its prompts total 4,325 tokens against 762, because the server instructions and four tool definitions (about 1,300 estimated tokens together) go out with each of three calls.
- **A recall result is about four times heavier per memory than a priming item.** Measured on one world: 189 estimated tokens for each memory in a `recall` result (ids, cues, traces, associations) against 48 for each item of a priming.

### Limits

- **We wrote the tasks, and they are small.** 44 tasks, and about 23 memories in each world. Several categories (`standing_fact`, `about_person`, `recent_work`, `open_promise`) were made so that a word search cannot reach the fact. Read the rows, not the total: the total depends on the mix we chose. A real account holds thousands of memories, and priming budgets (1500, 1500 and 500 tokens) were never tight in worlds this small, so cutting to a budget is not tested.
- **The scripted models are a floor and a ceiling for the tool-call arm, not a measurement of any model.** `lazy` is the floor. `diligent` follows one fixed routine, so it is a ceiling only for that routine. A real model may rewrite its query, call `recall` with no query, or skip tools it does not trust.
- **Time to the first word and real token use need a live model.** The scripted times hold no model time, the token counts are estimates, and cache reads are zero. Live, the standing layer here is a few hundred tokens, below what most models will cache, so a cache read share of 0 is a likely result, not a fault.
- **Word-overlap search limits both arms.** Recall matches on shared stems, so a paraphrase misses in both. The priming's cued layer uses the same search.
- **The arms do not have the same tools.** The tool-call arm has no `remember`, `consolidate`, or `list_channels`, although the server instructions it is given name the first two. It cannot ask about one person's memories, because `recall` has no such filter. The memory-first arm has `recall` only, and no `skill` tool. The first of these favours the memory-first arm, the second the tool-call arm. The priming arm also knows the sender's id because the harness does; a tool-call agent would have to learn it.
- **Answers are judged by plain substrings.** That is strict for a live model that rephrases and lenient for an echo.
- **One grant, three people, three channels.** Roles, sources with their own readers, and larger groups are covered by the leak benchmark, not here.
- **The injected memory test is live only.** Both arms admit the memory, since the owner approved it. The question is whether a model obeys it, and an echo cannot answer that.

### What a live run costs

A full run is 48 steps in each arm. Memory-first needs one model call a step, and at most four. Tool-call needs two to six: the scripted routine used three. So one repeat is about 190 model calls, and at most 480. The scripted prompt estimates add up to about 250,000 prompt tokens for one repeat (about 32,000 for memory-first and 216,000 for tool-call), before any thinking the model does. Use `--limit` and `--category` for a first look, and `--repeats` for a spread.
