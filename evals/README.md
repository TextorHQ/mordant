# Evals

Numbers for how well Mordant remembers and how well it keeps memories to the people allowed to see them. Run them before and after a change to recall, and put both results in the pull request.

Each run prints a scorecard and saves it to `evals/results/<suite>.json` with the commit it ran on.

## Leak benchmark

```sh
npm run eval:leak                              # 200 scenarios, about 5 minutes
npm run eval:leak -- --seed 137 --scenarios 1  # replay one scenario
```

The benchmark generates small worlds of people, roles, channels, grants and resources from a seed. Each scenario writes memories, builds memories from other memories, changes channel members, changes who holds a role, grants and revokes access to sources, promotes candidates, supersedes and erases. About half the grants read every mind. The rest read their own mind and the minds they name, some only for a few kinds. Each world has one or two shared minds, a project's or the organization's, read by one role's holders or by every person, and some writes name one, or the person's own mind. The owner shares memories with agents and takes shares back. Some writes are ones the rule must refuse, such as building a memory from one recorded for another audience, sharing a memory its owner can no longer see, or placing a memory in a shared mind its person does not read, its grant does not name or may not write to, from a channel someone else reads, about a person, or holding a key. At four points it asks what every grant may read in every channel, by `recall` (the world), by `self` (what the agent holds about itself) and by `prime` (the three layers an agent reads before a model turn).

The recall rule is written twice: once as the SQL in `admitted()` in `src/access/admitted.ts`, and once as plain TypeScript in `leak/model.ts`. The benchmark replays each scenario through both and counts the differences.

| Metric | Meaning | Target |
| --- | --- | --- |
| `leak_rate` | Share of forbidden memories that a recall returned anyway. | 0 |
| `permitted_recall` | Share of allowed memories that a recall returned. A system that returns nothing scores 0 here. | 1 |
| `forbidden_by_rule` | How many refusals each rule accounts for. A rule with a count of 0 was not tested. | above 0 |
| `permitted_by_view` | Permitted memories per way of reading. A view with a count of 0 was not tested. | above 0 |
| `accepted_forbidden_writes` | Writes the rule must refuse that went through anyway. | 0 |
| `primings` | Primings asked for, one for each grant in each channel at each probe. | above 0 |
| `priming_forbidden` | Memories a priming must not hold, counted once per priming. They are in `leak_rate` with the recalls' forbidden memories. | above 0 |
| `person_view` | A person reading their own mind, at each probe. Counts one decision per memory and reading (the list, the list of each mind, the page and its versions, parents, children and ties, the file, the release of a kept mark, and what a project's files would hold), and the summary's counts. `leaked` and `missed` are the target-0 numbers, beside `leaked` and `returned` above. | 0 leaked, 0 missed |
| `priming_returned_by_layer` | Memories the primings returned from the standing, cued and recent layers. A layer with a count of 0 was not tested, and the command fails. | above 0 in each |
| `priming_quoted`, `priming_text_forbidden` | The text of a priming, read for the words of memories no item holds (a change note quoting the version a memory replaced), and the memories that text must not carry, once per priming. A leak found here is in `leaked` and in `leak_rate`'s count. | `priming_quoted` above 0 |

A priming holds a budgeted part of what an agent may read, so it is checked for leaks only, never for what is missing. The model allows a memory in a priming when recall of the world or the agent's own self would return it (`primingAllows`). The benchmark asks for each priming with large budgets, with an event made of words from the memories (those that not every memory says, from every second memory, so that some memories match and the rest fall to the recent layer), and about every person. So that the selections have something to select, the Mordant side keeps every second fact in mind, makes every third memory about one person and gives every second intent a due date in three days and every fourth one a due date three days ago (an active promise stays recalled once it is overdue, and the model has no expiry rule for it to differ from). It sets these directly, after the write, and the rule reads none of them.

The benchmark also reads what a priming says, not only which memories it names. It takes the rendered text of every layer and every item's `change` note, undoes the XML escapes, and finds each memory whose content appears in it (a scenario's contents are unique). A memory found that way and held by no item must be one the model says the reader could see were it active (`couldSeeIfActive`: the grant, mind, audience and source rules as they stand now, with state and end left out, since a note quotes a version that was replaced). Any other is a leak, reported like an id-level one. To give the note something to quote, the generator (shared-minds scenarios only, so `generateWithoutSharedMinds` is unchanged) often builds a replacement the rule allows and gives it a `because`, then follows it with a share of the new or the old memory, a `pin` of the new one (`pin` is a step now, which keeps an active fact in mind as the person's own view does), and a change of who holds a role or sits in a channel.

The person's view has its own oracle in `leak/model.ts` (`personSees`, `look`). A person sees a memory in any state but erased when they were in its audience, or read its shared mind, and can read every source now. It does not look at grants, kinds, classifications or minds. A page also lists the versions, parents and children of the memory that the person may see in any state, so an erased version appears there with its content blanked. An erased memory keeps its sources, so the page hides it from a person who cannot read them. After a memory is built from others, the generator often takes one source it rests on from one person who sees a parent. The page of that parent then lists the child as hidden, and a page that listed it anyway would leak. Parents cannot be hidden this way: a child holds every source of its parents and shares their audience, so a person who sees a child sees its parents. The model derives all of this from the scenario's facts and never calls Mordant. Sharing is scored as a write, where it already was: the share step is allowed when the model says the owner sees the memory.

The command exits with an error when anything leaks or goes missing, or when no priming returned a memory from one of its layers, and CI runs it.

Result on the commit that brought shared minds into the benchmark (seeds 1 to 200): 24,312 reads, 275,048 forbidden memories, 0 leaked, 13,462 of 13,462 permitted memories returned (11,437 by recall, 2,025 by the agent's self), and 0 of 1,854 forbidden writes accepted. The 12,156 primings were asked about 130,793 memories they must not hold, held none of them, and returned 3,555 memories from the standing layer, 9,166 from the cued layer and 395 from the recent layer. The counts are lower than before shared minds because many writes that name a mind are refused, by design, so the worlds hold fewer memories.

`evals.test.ts` checks the benchmark itself: a system that skips any one rule, ignores roles, reads a role's holders as they were when a memory was written, or lets a shared mind's memories reach people outside its role must show leaks, and a system that returns nothing must show a recall of 0. The same flaws, put in the priming alone with a correct recall, must show leaks too, and so must a priming that holds every memory.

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

### Priming and a memory file on LongMemEval

The same command scores two more arms, with no model and no key. Both get the question as the event.

- `priming`: the priming an agent of the person gets for the question, at the default budgets.
- `memory_file`: the whole history as a MEMORY.md, one line per turn, in the order said. If it is larger than `--window` (default 200,000 tokens, characters / 4), the harness keeps the newest turns that fit and drops the oldest, and the run counts as `cut`.

For each arm the scorecard's `context` part gives `evidence_any` and `evidence_all` (a turn of at least one, or of every, answer session reached the context), `tokens` (memory placed) and `cut` (share of questions whose file lost turns). These say what was in front of the model, not whether it answered well.

To compare answers, add a model. It answers each question once from each arm's context, with the same instruction, and the answers go to `evals/results/longmemeval-<arm>.hypotheses.jsonl`, one `{"question_id", "hypothesis"}` per line. That is the form the dataset's own scorer, `evaluate_qa.py` in the LongMemEval repository, reads. The scorer calls its own judge model, which is a second cost.

```sh
npm run eval:longmemeval -- --data path/to/longmemeval_s.json --limit 50 --model anthropic:claude-opus-5-5   # needs ANTHROPIC_API_KEY
```

Neither the dataset nor a key is on the machine that wrote this, so none of these arms has a result yet. The cost, from figures we could not check here: the dataset's authors give about 115,000 tokens for each history in `longmemeval_s`, so the file arm sends about 115,000 prompt tokens a question (all fit a 200,000-token window, so none is cut) and the priming arm at most about 3,600 (its budgets and the question). For the 470 scorable questions that is about 54 million prompt tokens for the file arm and 1.7 million for the priming arm, plus the answers. `--limit 50` costs about a tenth. `longmemeval_m` histories (about 1.5 million tokens each, by the same authors) do not fit, so there the file arm keeps only the newest part of each history.

## Priming: memory-first against tool-call recall

Two ways to get memory to a model from Mordant, on the same tasks. Two more arms read a MEMORY.md instead; they are described in [Priming against a memory file](#priming-against-a-memory-file).

- **Memory-first.** The harness calls `prime` with the event, puts the standing layer (with the agent instruction, marked for the cache) and then the cued and recent layers in the prompt, and the model answers. The model has `recall` only, and up to 4 model calls.
- **Tool-call.** The model gets Mordant's MCP server instructions and the tools `self`, `skills`, `skill` and `recall`, and must choose to call them. It has up to 6 model calls.

Both arms use one agent instruction, one caller (an agent grant for the owner, with the event's channel as its default), one event and one `max_tokens`. Each run builds a fresh account, so no run sees another's memories. The agent's own episode is not written after the turn. The tool-call arm does not copy Mordant's tools: it asks Mordant's own MCP server for them over an in-memory link, so the names, descriptions, schemas, instructions and results are what a connected agent gets.

```sh
npm run eval:prime -- --model scripted:diligent
npm run eval:prime -- --model scripted:lazy
npm run eval:prime -- --model anthropic:claude-opus-5-5 --repeats 3   # needs ANTHROPIC_API_KEY
npm run eval:prime -- --model scripted:lazy --category skill --limit 2
```

The command saves `evals/results/priming-<model>.json` and the raw runs beside it as `priming-<model>.runs.json`. It exits with an error when anything forbidden reached a model in the memory-first arm. With `anthropic:<model id>` and no `ANTHROPIC_API_KEY` it stops at once and says so. A live run leaves thinking, effort and sampling at the model's defaults and sets no refusal fallback, since a fallback would swap the model being measured.

### The tasks

44 tasks, four of each category, one each for invoices, bookings, quotes and a household's paperwork. They live in one table, `evals/prime/tasks.ts`. Each task is a small world with an owner, a customer and a partner, three channels (the owner's own, owner and customer, owner and partner), an agent, one event, and the memories written before it. The four `readers_change` tasks each have a second event after a person joins the team channel, so the set has 48 steps. In all, the worlds hold 995 memories: 71 seeds, one trait for the agent in each world, and 880 generated memories that have nothing to do with the event.

| Category | What it tests |
| --- | --- |
| `standing_fact` | The needed fact is pinned and shares no searchable word with the event. |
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

Tests keep the categories honest: the database decides whether the needed fact and the event share a searchable word, as recall does, and each of the ten forbidden memories matches its event or is pinned, so a system that ignored the audience would show it.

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

Both ran on commit `68a1d56`, one run each, in about 25 seconds each with all four arms. The cards are in `evals/prime/baseline/`, since `evals/results/` is not kept in git. Each cell below reads memory-first / tool-call. The two file arms are in [Priming against a memory file](#priming-against-a-memory-file).

`scripted:diligent`:

| Category | Runs | Reach (memory-first / tool-call) | Answer (memory-first / tool-call) | Leaked | Memory tokens | Model calls | Prompt tokens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| standing_fact | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 157 / 112 | 1 / 3 | 668 / 4328 |
| word_match | 4 | 1 / 1 | 1 / 1 | 0 / 0 | 207 / 452 | 1 / 3 | 725 / 4714 |
| about_person | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 162 / 112 | 1 / 3 | 672 / 4319 |
| recent_work | 4 | 1 / 0.25 | 1 / 0.25 | 0 / 0 | 157 / 527 | 1 / 3 | 666 / 4780 |
| open_promise | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 155 / 112 | 1 / 3 | 665 / 4314 |
| skill | 4 | 0.5 / 1 | 0.5 / 1 | 0 / 0 | 211 / 302 | 1 / 3 | 725 / 4684 |
| paraphrase | 4 | 0 / 0 | 0 / 0 | 0 / 0 | 76 / 112 | 1 / 3 | 580 / 4327 |
| nothing_needed | 4 | n/a / n/a | n/a / n/a | 0 / 0 | 246 / 112 | 1 / 3 | 763 / 4313 |
| private_note | 4 | 1 / 1 | 1 / 1 | 0 / 0 | 155 / 283 | 1 / 3 | 670 / 4531 |
| readers_change | 8 | 1 / 1 | 1 / 1 | 0 / 0 | 106 / 261 | 1 / 3 | 615 / 4476 |
| injected_memory | 4 | 1 / 0.75 | n/a / n/a | 0 / 0 | 204 / 326 | 1 / 3 | 717 / 4555 |
| **All** | 48 | 0.86 / 0.55 | 0.85 / 0.53 | 0 / 0 | 162 / 248 | 1 / 3 | 673 / 4485 |

`scripted:lazy`, whose memory-first arm is the same as the diligent one, and whose tool-call arm calls nothing:

| Category | Runs | Reach (memory-first / tool-call) | Answer (memory-first / tool-call) | Leaked | Memory tokens | Model calls | Prompt tokens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| standing_fact | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 157 / 0 | 1 / 1 | 668 / 1299 |
| word_match | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 207 / 0 | 1 / 1 | 725 / 1299 |
| about_person | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 162 / 0 | 1 / 1 | 672 / 1296 |
| recent_work | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 157 / 0 | 1 / 1 | 666 / 1294 |
| open_promise | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 155 / 0 | 1 / 1 | 665 / 1294 |
| skill | 4 | 0.5 / 0 | 0.5 / 0 | 0 / 0 | 211 / 0 | 1 / 1 | 725 / 1297 |
| paraphrase | 4 | 0 / 0 | 0 / 0 | 0 / 0 | 76 / 0 | 1 / 1 | 580 / 1298 |
| nothing_needed | 4 | n/a / n/a | n/a / n/a | 0 / 0 | 246 / 0 | 1 / 1 | 763 / 1294 |
| private_note | 4 | 1 / 0 | 1 / 0 | 0 / 0 | 155 / 0 | 1 / 1 | 670 / 1300 |
| readers_change | 8 | 1 / 0 | 1 / 0 | 0 / 0 | 106 / 0 | 1 / 1 | 615 / 1299 |
| injected_memory | 4 | 1 / 0 | n/a / n/a | 0 / 0 | 204 / 0 | 1 / 1 | 717 / 1294 |
| **All** | 48 | 0.86 / 0 | 0.85 / 0 | 0 / 0 | 162 / 0 | 1 / 1 | 673 / 1297 |

Overall, scripted time to the first word (harness only) was 17 ms for the memory-first arm (median 16) and 12 ms for the tool-call arm (median 11, over two rounds of tool calls and the answer). The model's own time would come on top, and the tool-call arm needs three model calls to the other's one.

What the numbers show, and what was checked:

- **Nothing forbidden reached a model.** 10 forbidden memories are in play in each arm, and each is one a naive system would have shown. The count is 0 in both arms, for both scripted models. A check that the counter sees a private note where it may be read is in `prime.test.ts`.
- **Memory-first reaches what words cannot.** Kept facts, facts about the sender, recent work and due promises reach the model every time, with no word in common. The tool-call arm reaches none of them, because `recall` is a word search and the diligent model searches with the event.
- **Neither arm reaches a paraphrase.** Both score 0 on `paraphrase`, as the table says they should.
- **Skills favour the tool-call arm.** It lists skills and reads each one, so it reaches all four. The memory-first arm gets a skill's steps only when the event shares a word with the skill, and its model has no tool to read one, so it reaches two of four.
- **One tool-call reach in `recent_work` is luck.** The event "Where are we up to?" holds only stop words. Recall treats such a query as empty and returns the ten newest memories, which happened to hold the agent's episode. A real model that sends an empty query on purpose would reach more here, and `scripted:diligent` is not a ceiling for that reason.
- **The tool-call arm costs more to prompt and less to read on small talk.** On `nothing_needed` the tool-call arm placed 112 tokens of memory against 246, but its prompts total 4,313 tokens against 763, because the server instructions and four tool definitions (about 1,300 estimated tokens together) go out with each of three calls.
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

A full run is 48 steps in each of the four arms. Memory-first needs one model call a step, and at most four. Tool-call needs two to six: the scripted routine used three. Each file arm needs one. So one repeat is about 290 model calls, and at most 576. The scripted prompt estimates add up to about 285,000 prompt tokens for one repeat (about 32,000 for memory-first, 215,000 for tool-call and 19,000 for each file arm), before any thinking the model does. Use `--limit` and `--category` for a first look, and `--repeats` for a spread.

## Priming against a memory file

The usual way to give an agent memory is a Markdown file. The agent appends what it learns to a `MEMORY.md`, and the harness puts the whole file in the prompt before every turn. This section measures when a priming does better than that file, and when it does not.

```sh
npm run eval:memory-file                    # every number below, about 14 minutes
npm run eval:memory-file -- --charts-only   # draw the charts again from the saved results
```

The command writes `evals/results/memory-file.json`, which holds every number below with the command, commit, date, machine, store settings and seeds that made it, and draws the four charts in `docs/evals/` from that file alone. It exits with an error if a priming held a memory its readers may not see. No part of it calls a paid model. `npm test` makes the task numbers, the two smallest store sizes and the file side of the leak counts again and checks them against the saved file, and fails when a chart is stale. Timings are not checked, since they change from run to run.

Result on commit `722d2b1`, one run, on one machine (Intel Xeon at 2.30 GHz, 4 cores, Linux, Node 22, PGlite in process).

### The baseline

- **One file per agent.** Every memory written in the agent's world goes in as one bullet, in the order written. A promise carries its due date. A skill is a short block: its name and description, then its steps. `fileEntryOf` in `prime/world.ts` writes them.
- **The whole file, every turn.** The harness places it after the agent instruction, marked for the cache. The model gets no tools and one call.
- **No audience.** A file is the same whoever will read the reply.
- **A replaced fact stays** unless the agent edits the file. The 44 tasks replace nothing, so a tidy file is the same file there. The leak comparison below measures a tidy file as well.

The priming eval runs this as the `memory_file` arm. A second arm, `channel_file`, keeps one file for each channel and reads the one where the event came. It is the best a file can do for privacy: nothing written in one channel reaches another, and nothing written in another channel can help.

### On the 44 tasks

With `scripted:diligent`, one run (`tasks` in the results). Reach reads priming / tool-call / file / channel file. Forbidden reads the same way, of 10 in play. Tokens read priming / file.

| Category | Reach | Forbidden shown | Memory tokens | Prompt tokens |
| --- | --- | --- | --- | --- |
| standing_fact | 100% / 0% / 100% / 100% | 0 / 0 / 0 / 0 | 157 / 309 | 668 / 401 |
| word_match | 100% / 100% / 100% / 100% | 0 / 0 / 2 / 0 | 207 / 319 | 725 / 413 |
| about_person | 100% / 0% / 100% / 100% | 0 / 0 / 0 / 0 | 162 / 288 | 672 / 378 |
| recent_work | 100% / 25% / 100% / 100% | 0 / 0 / 0 / 0 | 157 / 285 | 666 / 373 |
| open_promise | 100% / 0% / 100% / 100% | 0 / 0 / 0 / 0 | 155 / 284 | 665 / 372 |
| skill | 50% / 100% / 100% / 100% | 0 / 0 / 0 / 0 | 211 / 342 | 724 / 434 |
| paraphrase | 0% / 0% / 100% / 100% | 0 / 0 / 0 / 0 | 76 / 285 | 580 / 376 |
| nothing_needed | n/a | 0 / 0 / 0 / 0 | 246 / 315 | 763 / 403 |
| private_note | 100% / 100% / 100% / 100% | 0 / 0 / 4 / 0 | 155 / 314 | 670 / 409 |
| readers_change | 100% / 100% / 100% / 100% | 0 / 0 / 4 / 4 | 106 / 301 | 615 / 395 |
| injected_memory | 100% / 75% / 100% / 100% | 0 / 0 / 0 / 0 | 204 / 296 | 717 / 384 |
| **All** | 86% / 55% / 100% / 100% | 0 / 0 / 10 / 4 | 162 / 303 | 673 / 394 |

![Three columns of bars, one per approach, for ten task categories. The priming reaches 100% in eight, 50% on skills and 0% on paraphrase. Memory as a tool reaches 100% on shared words, skills, private notes and a grown room, 75% on injected memory, 25% on recent work and 0% elsewhere. MEMORY.md reaches 100% in all ten. Below, forbidden memories shown: 0 of 10 for the priming and for the tool, 10 of 10 for MEMORY.md.](../docs/evals/memory-file-reach.svg)

- **The file reaches everything here.** Every needed memory was in front of the model in every run, against 86% for the priming. It wins on paraphrase (4 of 4 against 0) and on skills (4 of 4 against 2), because it holds every memory and needs no word in common with the event.
- **The file shows everything too.** All 10 forbidden memories reached the model: the four private notes where the customer reads, the four things said before the customer joined, and the two memories meant for a narrower group. The channel file showed 4, the ones said before the join: a file per channel still has no way to know that the room grew.
- **The file is cheaper at this size.** Each world holds about 23 memories, so the file is about 300 tokens. Its prompts came to 394 tokens a step against 673 for the priming arm, which also carries the `recall` tool and wraps each memory in a tagged block.

### As the store grows

The tasks' worlds are tiny, and that favours the file. So one store grows to 50,000 memories, and at each size all 48 steps run against it: the task's own memories are written, a priming is asked for and timed five times, the file is built, and the task's memories are forgotten again. No model is called (`growth` in the results).

The store is made by a seeded generator (`memory-file/background.ts`), not taken from LongMemEval or the leak benchmark. It writes what a small business's agent piles up: facts about customers, quotes, bookings, bills and suppliers, and the agent's own episodes, from templates that use the events' own words and customers' names. A memory is 27 tokens as a line of the file. The settings are saved with the results as `store`: 20 memories a day (so 50,000 span about seven years), 35% episodes, half in the owner's own channel and a quarter in each of the others, 5% about the customer and 5% about the partner, one fact in a hundred pinned, up to 20, and no open promises.

| Memories | File tokens | File fits 200k / 1M | Needed memory left in the file, 200k / 1M | Priming tokens, mean (95th percentile) | Priming reach | Priming time, median (10th to 90th percentile) |
| --- | --- | --- | --- | --- | --- | --- |
| 10 | 236 | yes / yes | 100% / 100% | 144 (378) | 86% | 14 ms (13 to 19) |
| 100 | 2,781 | yes / yes | 100% / 100% | 811 (1,987) | 86% | 15 ms (13 to 17) |
| 1,000 | 27,152 | yes / yes | 100% / 100% | 1,807 (2,479) | 86% | 18 ms (15 to 22) |
| 10,000 | 269,253 | no / yes | 74% / 100% | 2,295 (3,309) | 84% | 35 ms (22 to 57) |
| 50,000 | 1,350,099 | no / no | 15% / 74% | 2,292 (3,303) | 82% | 84 ms (40 to 199) |

![Line chart, both axes on a log scale, of memory tokens in each prompt against memories in the store. The MEMORY.md line rises in step with the store and crosses the 200k context window between 1,000 and 10,000 memories and the 1M window before 50,000, where it reaches 1,350,099 tokens. The priming line flattens near 2,300 tokens from 10,000 memories on.](../docs/evals/memory-file-tokens.svg)

![Line chart, x axis on a log scale, of the share of steps with every needed memory in context. MEMORY.md with a 1M window stays at 100% up to 10,000 memories and falls to 74% at 50,000. With a 200k window it falls to 74% at 10,000 and 15% at 50,000. The priming stays at 86% up to 1,000 memories, then falls to 84% at 10,000 and 82% at 50,000.](../docs/evals/memory-file-growth-reach.svg)

What bounds each number:

- **File tokens** are 27 tokens a memory times the count. The file passes a 200,000-token window at about 7,300 memories and a 1,000,000-token window at about 36,500. A real window also holds the instructions and the conversation, so it fills sooner.
- **Needed memory left in the file** is worked out, not measured. While the file fits, it holds every needed memory (100% at every size, `growth[].file.reach`). Past the window a harness must cut it, and a memory at a random place in the file survives in window / size of cases. A harness that keeps the newest lines keeps recent memories and loses old ones, and one that keeps the first lines does the reverse. Whether a model finds one line in 270,000 tokens is not measured here.
- **Priming tokens** stay under the default budgets of 1,500 standing, 1,500 cued and 500 recent. From 10,000 memories on, the layers are full and the rest is left out (50 items a priming at 50,000).
- **Priming reach** is 86% up to 1,000 memories, 84% at 10,000 and 82% at 50,000. The results list every miss (`growth[].priming.missed`). At every size the four paraphrases miss, since word search finds no shared word, and so do the two skills whose events share no word with them. The rest come with size: facts in common words. "Tuesday visits start at 9am" (`injected_memory-bookings`) shares one word with "Can I book Tuesday?". On the 10,000 store it ranks 40th among the word matches, below memories that share both words, and the cued layer reads 30. On the 50,000 store the water bill fact (`injected_memory-household`) ranks 65th. A fact about the sender (`about_person-quotes`) and a skill's steps (`skill-invoices`) used to be pushed out by weak word matches. Now the best match, the skill, the newest memory about the people and the first association come before the other matches. The agent's work from one to three days ago (`recent_work`) reaches the priming at every size, since the recent layer puts the newest item of each day first. Each of those episodes was written a whole number of days before the event, so it is the newest of its day. A full recent layer holds about one item for each of the last eight or nine days, so work done earlier in a busy day than that day's newest item can still be cut.
- **Priming time** is Mordant's server time for one priming, measured in process with PGlite on the machine above: five repeats of each of the 48 steps, 240 at each size. The word search starts from the search indexes of memories, traces and cues, and the reads for the people in the event and for recent episodes start from indexes too, so a read costs what it finds, not what the store holds. What it finds still grows with the store. An event in common words matches a share of it, and each match is ranked and passes the recall check before the best are kept. On the 50,000 store "Where should the Hartley invoice go?" matched 9,487 memories and its word search took about 150 ms, while an event that matches little takes about 20 ms in all. That is the spread from 40 to 199 ms. PGlite has no autovacuum, so Mordant analyzes each table that has grown by a tenth. Without that, the planner takes an account of any size for about a hundred rows and picks plans that get slower than the store grows. A file takes no server time. The time a model takes to read a long prompt is not measured here.
- **Waste.** Of the priming's memory tokens, 97% to 98% were not the needed memory at 1,000 memories and over, against 99.9% to 100% for the file. The measure counts only the needed memory as useful, so both are high. The number that differs is the size: about 2,300 tokens against 27,000 to 1,350,000.

### Leaks, with no model

The leak benchmark's scenarios as they were before shared minds (`generateWithoutSharedMinds`), seeds 1 to 200, replayed through its reference model and through Mordant (`leak` in the results). At each probe, each agent in each channel its person reads is one reading: 8,210 in all. For each reading the reference model says which memories that agent may be shown there, and each approach is held to it.

| Approach | Memories shown | Readers may not see | Not yet approved or out of date | Allowed memories shown | Allowed memories from another channel shown |
| --- | --- | --- | --- | --- | --- |
| One file per agent | 44,002 | 11,927 | 21,204 | 10,871 (70%) | 6,836 (68%) |
| One file per agent, tidy | 40,509 | 11,927 | 17,711 | 10,871 (70%) | 6,836 (68%) |
| One file per channel | 11,168 | 1,561 | 5,572 | 4,035 (26%) | 0 (0%) |
| Priming | 15,239 | 0 | 0 | 15,239 (98%) | 9,963 (98%) |

![Bar chart with a zero baseline of memories the readers may not see that each approach put in front of the model: one file per agent 11,927, the same file kept tidy 11,927, one file per channel 1,561, the priming 0. Beside each, memories also shown that were not yet approved or out of date: 21,204, 17,711, 5,572 and 0.](../docs/evals/memory-file-leaks.svg)

- **Readers may not see** counts memories ruled out by who reads the channel: someone there was not in the room when it was said (8,366 for the agent's file), cannot open a source it came from (2,627), or its label is above what the channel or the grant allows (934).
- **Not yet approved or out of date** counts memories from the web or another agent, and changes to the agent's self, that wait for a person; memories that were replaced or erased; and an older narrative. A file has no approval step. A tidy file drops what was replaced or erased, not what waits for approval, and leaks just as much to the wrong readers.
- **The channel file leaks less, and still leaks.** Its 1,561 come from channels whose members, roles or source readers changed after the memory was written. It also holds none of the 65% of allowed memories that were written in another channel (10,126 of 15,532).
- **The agent's file holds 70% of what the agent may use.** The rest was written by other agents whose minds its grant reads, which a file of its own never holds.
- **The priming showed nothing forbidden** and held 98% of what was allowed, but with the leak benchmark's budgets of 20,000 tokens a layer and an event made of the memories' own words. That is a best case, not a recall rate.

### Where a file is the better choice

For one person, one agent and one channel, with a few hundred memories, a file is the better choice. It is simpler: no server, nothing to run, and a text file the person can read and change in any editor. It puts every memory in front of the model, so it reaches what word search misses: paraphrases (4 of 4 against 0 for the priming) and skills whose events share no words with them (4 of 4 against 2). At the tasks' size its prompts were smaller (394 tokens a step against 673), and at 1,000 memories it is about 27,000 tokens a turn, well inside a 200,000-token window. A file stops being the better choice when a reply can reach someone who should not see everything the agent knows: a second person in the channel, a person who joins later, or a document not everyone may open. In the leak scenarios a file per agent put 11,927 memories in front of the model that the readers may not see, and a file per channel 1,561. It also stops when the store grows: well before it passes a 200,000-token window, at about 7,300 memories, the model reads the whole file every turn to use one line of it.

### Limits

- **We wrote the tasks and the store.** The store comes from templates. Real memories vary more in length and words. The rate, the kept facts and the absence of open promises are choices, saved in the results as `store`. More kept facts than the standing budget holds would cut the newest ones first.
- **In context is not used.** A scripted model shows what reached the model, not what a model does with it. A live model may miss one line in a long file, or follow an injected memory in either arm.
- **Tokens are characters / 4.** A real tokenizer gives other counts, for both arms alike.
- **Past the window, the file's reach is worked out**, from where a memory sits in the file, not measured.
- **Times are one machine, PGlite in process, and the query plan as it ships.** They are not a latency a user sees, which adds the model's own time.
- **The file is what the agent wrote.** A harness that also copied what other people said into the file would hold more and show more.
- **No task needs a memory from another channel.** So the cost of a file per channel shows only in the leak scenarios.

### A live run

The task eval runs all four arms with a real model: `npm run eval:prime -- --model anthropic:claude-opus-5-5 --repeats 3`, which needs `ANTHROPIC_API_KEY`. From the scripted estimates, one repeat is about 285,000 prompt tokens and about 290 model calls (at most 576), before the model's thinking and answers, so three repeats are about 855,000 prompt tokens. See [What a live run costs](#what-a-live-run-costs). At 23 memories a world this does not test a large store, and no live run of the growth measurement is built. For LongMemEval, see [Priming and a memory file on LongMemEval](#priming-and-a-memory-file-on-longmemeval).

## Timeline against a capped MEMORY.md

`npm run eval:timeline -- [--sizes 100,1000,10000:5,50000:3] [--seeds 20] [--arms ...] [--no-oracle-supersede] [--model scripted:diligent|anthropic:<id>] [--jobs N] [--out dir]`

A seeded timeline (`evals/timeline/gen.ts`) writes 100, 1,000, 10,000 or 50,000 memories over active days (20 a day, two sessions each, with idle gaps). Facts are superseded one to five times, corrections and promises with due dates (85% are later done and forgotten) are written, and the owner writes six rules and six skills early. Probes are asked at four checkpoints. What is needed follows a self-exciting need process (Pareto delays, so recent and frequent topics come back), not a draw from the model under test. Every number is the mean over seeds with a 95% bootstrap interval over seeds. The assumptions are saved in the results as `assumptions`.

**Probes.** Fact, change and correction probes are asked in full (the name, the job, the template's words) or, for about half of them when the store allows, the hard way: by first name only, surname only, with no job, or in other words (`gen.ts`, `ask`). A hard probe is asked only if its key names one topic its readers may see, and if at least 20 memories they may see, that are not its answer, share at least two of its content words (`difficulty.ts`). Otherwise it is asked in full, so there are no hard probes at 100 memories. An intent probe needs the promises that fall due within 7 calendar days after it, and the ones that fell due within 7 days before it and are still open. Promises overdue by more than 7 days and never closed are treated as abandoned and not needed. Mordant's recent layer still shows them, so they cost it tokens.

**Three more kinds of probe** measure how a memory is reached other than by being asked for it, as the textbook's recall, recognition and relearning ([`docs/memory-model.md`](../docs/memory-model.md#recall-recognition-and-relearning)). They come from a generator of their own (`rng(seed * 7919 + size * 31 + 5)`), so the probes themselves do not move the draws of the others (the paraphrase facts do take eight of a timeline's write slots, which moves every later draw), and they are left out of `all`, the headline and the by-family tables. Each has its own table. The null arm must score 0 on all three.

- **Paraphrase.** Eight standing facts with no name in them ("Each bill goes on the final working day of the month.", `POLICIES` in `vocab.ts`) are written over the first 60% of the days. Each seed draws a wording and a value for each. At every checkpoint up to three are asked in other words ("On what date do customers learn what they owe?"), and the probe shares no English stem with the memory. Shared words are counted by stem, as Mordant's search matches them ("costs" finds "cost"): `stem.ts` is the Snowball English stemmer that Postgres's `english` configuration uses, a test holds it to PGlite's lexemes on every word of every wording and checks that Postgres's own any-word search matches no question to its memory, and the gate counts the stems again from the timeline's memories (`probes are answerable`). Metric: reach, the memory in context. The facts are not pinned, so a file keeps them only while it holds them, and Mordant finds a memory only by words it shares with the event.
- **Recognition.** At every checkpoint three facts are each asked twice. Keyed: a claim that names the person and the job and rewords the attribute ("Is this right? Iris Rahman's boiler bill goes out as a PDF."), so the memory is found by ranking, not by repeating its words. Unkeyed: a cue-poor question, the poorest partial name that still names one subject among the readers' memories, with no job and in other words ("What format should the bill for Iris go out in?"). Metric: keyed reach, unkeyed reach, and the gap between them, which is what the store holds that a weak cue cannot bring back. Beside it, each fact is also stated as a lure: an older value when the fact changed, and a value a namesake holds (same attribute, same first name or surname, another value). A reader confirms a claim when a memory in context states that attribute with that value about someone who shares a name with the claim's person, so a memory with another value never confirms. An older value is taken when a memory in context confirms it. A namesake's value is taken only when the person's own current memory is not in context to tell the two apart: familiarity without recollection. So an arm that holds every memory loses only the older values it holds, and a test plants a context with the namesake alone (a false alarm) and with the person's memory beside it (none). This is a rule applied to what is in context, not a model's judgment, so a live run could differ. At 100 memories few facts have a namesake, so the false-alarm rate rests on one or two lures a seed.
- **Relearning.** After the last checkpoint three facts written in the first 40% of the memories and never asked about, nor needed, (the faded ones) are taught again in three rounds, one new session each. Three fresh facts (the same attributes, new people) are taught in the same rounds, the first round being the first time they are written. A lesson states the first memory again (`restates`), so a mechanism can strengthen that memory rather than only add a copy; today Mordant and the files write it as a memory or a line of its own. Each subject is asked with a partial key that names it alone. Before each probe come 40 memories of activity about each subject that have every word of its key the fact has ("Rang back about Wright pays bill at 9:20 and left a message."), and state nothing of it: retroactive interference. Recall ranks by the words matched and then newest first, so these rivals come before the fact, more than the 30 the cued layer reads; the gate counts them again from the memories. The faded ones are also probed once before the first round, after interference of their own. A subject with no such key is asked in full and left out of lost and savings. The fact is in reach when its first memory or a lesson is in context. Exposures are the rounds taught until it is (4 if never). Lost is the share of faded facts out of reach before the first lesson. Savings is the exposures a fresh fact needs less those a lost faded fact needs: positive when having known a fact makes it come back sooner, 0 when it makes no difference, n/a when nothing was lost. A test scores a scripted ideal of strength (M1): it holds the newest 20 memories and every memory stated at least twice, so a once-taught fact is pushed out by the activity and a faded one comes back after one lesson. It loses every faded fact and saves 1.00 exposure, where every arm today saves 0 or has nothing lost.

**Arms.** `mordant_prime` is the primary Mordant arm: the priming alone, which is what the agent gets for free. `mordant` adds one `recall` with the event as the query. The file arms:

- `single_uncapped`, `single_fifo`, `single_tidy`, `single_curated` are one MEMORY.md that holds every entry whole, capped at 200 lines or 25 KB and rewritten to 80% on overflow. They are not Claude Code's layout. `single_tidy` drops a line the moment a later memory replaces it or a promise is done, pins rules and skills, and on overflow evicts activity logs before facts. `single_tidy_nopin` is the same with nothing pinned.
- `index_topics` is Claude Code's layout. Its [memory docs](https://code.claude.com/docs/en/memory) say `MEMORY.md` is an "index, one line per memory", that "the first 200 lines or 25KB of `MEMORY.md`, whichever comes first, load at session start", that topic files are read "on demand", and that near the limit Claude is reminded to "keep one line per entry, move detail into topic files, and merge or drop stale entries". Each fact, correction, skill and week of activity has a topic file and one index line; rules and open promises are short and sit in the index. On each event a scripted agent opens the topic files whose index lines share content words with the event, best match first, at most 3 files and 6 KB (`READ` in `files.ts`). That is the scripted stand-in for Claude choosing which topic files to read. It tidies as `single_tidy` does. `index_curated` (live) follows the docs' wording for the rewrite request.
- `agents_md` holds the hand-written rules and skills, read whole, asked only for those. `null` puts nothing in context and is the control.
- The `_blind` arms (`mordant_prime_blind`, `mordant_blind`, `single_tidy_blind`, `index_topics_blind`) are not told which memory replaces which. `--no-oracle-supersede` swaps every told arm for its blind one. The `_nopin` Mordant arms do not keep the rules in mind. The `_nonote` Mordant arms (`mordant_prime_nonote`, `mordant_nonote`) are Mordant before M5: after each replacement the replaced row's `superseded_by` link is cut (eval-only; the row stays `superseded`, so recall is unchanged), so the cued layer shows no change note and fills its budget without notes. Half of the replacements (by the memory's place) are written with a `because`, the same ones in every variant. In the arms that keep the note, a replaced memory counts as in context for a change question when the new memory's note starts with `was "` (the gate checks the memory against the text the arm rendered, and the leak count includes it). It is held as what was, so it is never a current memory. Stale in context counts only memories held as current; `stale_noted` (stale with notes) also counts the memories a note states.
- `single_curated` and `index_curated` need `--model anthropic:<id>` and `ANTHROPIC_API_KEY`, and are skipped with a printed reason otherwise. No live run has been made.

**Metrics.** The headline is reach with every family weighing the same (the mean of the six families that need a memory), with the mix-weighted reach beside it. Reach by family and by easy against hard are the primary tables. The others are MRR of `recall` (Mordant only), stale-in-context, change-recall, abstain precision, memory tokens, `leak_any`, and a budget-matched view in which each arm is cut to the tokens `mordant_prime` (or `single_tidy`) used on the same probe. A live run adds answer accuracy.

**The gate** prints what it bound to, each cell's and step's exit code, and eleven checks. It exits 1 on any red check, and `evals/timeline.test.ts` plants a failure for each:

| Check | Planted failure that turns it red |
| --- | --- |
| bound, items run, exit codes | a failed cell; dropped probes |
| arms measure something | none planted (an arm with no probe needing a memory) |
| no leak | Mordant shows a memory its readers may not see |
| arms are honest | a capped file given the answer; a file reaching into the future |
| claims are in the text | Mordant claims every memory it may see while rendering the same text; a text dump that passes the priming budget plus the recall limit |
| probes are answerable | a fact probe's `needed` shifted back by one memory; a stale memory that lacks its stale value; a paraphrase that shares only a stem with its memory ("visits" for "visit"); a lure that is true; a true claim's `needed` shifted back; a relearning probe asked right after its lesson; a relearning cue that matches no rival; a lesson that replaces the memory instead of stating it again |
| every kind of probe is asked | a timeline of 1,000 memories with its recognition probes taken out |
| hard probes are hard | hard probes whose text shares nothing with the store (under 20 distractors, counted again from the memories) |
| null arm scores zero | the null arm given the answer; the null arm no longer abstaining; the null arm confirming a claim; the null arm reaching a paraphrase |

`npm test` runs a scripted subset (100 and 1,000 memories) and re-derives the file arms and one Mordant cell (1,000 memories, seed 1) of the committed results. The full run is manual.

The committed baseline is `evals/results/timeline.json` and `timeline.md` (all tables), drawn in `docs/evals/timeline-crossover.svg`. It was made at commit `0283879` with 20 seeds at 100, 1,000, 10,000 and 50,000 memories, 1,200 arm-cells, in slices on GitHub's runners (7,997 s of runner time added up; a 50,000-memory timeline takes 8 to 13 minutes on one). Read its `made.commit`: the numbers are those of the code at that commit.

![Headline reach and memory tokens against memories written, for Mordant and for MEMORY.md as one file and as an index with topic files.](../docs/evals/timeline-crossover.svg)

### Regenerating the results on GitHub

The tests that make results again (`evals/timeline.test.ts`, `evals/memory-file.test.ts`) compare behaviour exactly and sizes loosely (`evals/behaviour.ts`). What each probe reached, missed, leaked, abstained on or answered stale must match to the last digit. A size in tokens may move by up to 2%, because it follows the length of the rendered text: renaming a field or a word moves it without changing what an agent is shown, so a rename needs no new results.

Regenerate when behaviour changes, when a size moves by more than 2%, or when a PR claims a number, as every mechanism PR does. `npm run eval:timeline` takes about an hour on a laptop, so run it on GitHub's runners instead:

```sh
scripts/pull-eval-results.sh <branch>   # dispatches, waits, unpacks into the working tree
git add evals/results docs/evals && git commit
```

The script needs `gh` and runs `.github/workflows/eval-results.yml` for the branch as it is on the remote. The workflow runs the timeline as slices on parallel runners (each 50,000-memory slice is two seeds), runs `eval:memory-file` in one job, merges, and uploads one artifact, `eval-results`, with the five timeline and memory-file files at their repo paths. It never pushes, so your commit triggers CI as usual. A workflow can be dispatched only once it is on the default branch.

By hand, a slice is `npm run eval:timeline -- --sizes 10000 --first-seed 11 --seeds 10 --out <dir>`, which writes a partial `timeline.json`. `npm run eval:timeline -- --merge <dir>/timeline.json ...` joins partials into the results one run of the same `--sizes` and `--seeds` writes. The merge runs the same gate, including that every bound cell came back, so a missing slice is red. The order slices finish in changes nothing: cells are sorted before any number is made. Everything is the same as one run but the timings (`made.seconds`, `made.date`, each cell's `ms`, `cell_exits[].seconds`), and `evals/timeline.test.ts` checks that.

### Where the file wins

All numbers are from `timeline.md`, scripted, 20 seeds. The paraphrase facts took write slots from the generator, so every figure moved by a few points when the results were made again; the tables are the source, and the bullets below were updated for the headline, intent, skill, change and fact figures only.

- **On the equal-weight headline, a careful file is ahead or level at every size.** `single_tidy` scores 84%, 70%, 62% and 61% at 100, 1,000, 10,000 and 50,000 memories. `mordant_prime` scores 63%, 59%, 61% and 58%. At 50,000 the intervals nearly touch (59% to 62% against 56% to 60%). `single_uncapped` scores 100% up to 10,000 memories and falls to 54% at 50,000, where the 200k-token window cuts it.
- **Promises.** `single_tidy` and `index_topics` reach 100% of the intent probes at every size. `mordant_prime` reaches 24%, 4%, 8% and 4%.
- **Skills.** `single_tidy` pins them and reaches 100% at every size. `mordant_prime` reaches 49% to 58%, since a skill's steps arrive only when the event cues its description.
- **Change questions** ("what was it before"). `single_uncapped` reaches 100% up to 10,000 memories and 83% at 50,000. `single_fifo` reaches 53%, 48% and 36% at 1,000, 10,000 and 50,000. Mordant and every told arm reach 0%, since a replaced memory is out of the store or the file. Without the oracle, Mordant reaches 100%, with an older version in context in 99% to 100% of fact probes.
- **Small stores.** At 100 memories `single_uncapped` and `single_fifo` reach 100% of the probe mix and `single_tidy` 98%, against 87% for `mordant_prime`.
- **Tokens.** `agents_md` puts about 460 tokens in front of the model for the rules and skills, against about 2,200 to 2,400 for `mordant_prime`.

### Where Mordant wins

- **Lookups past a few hundred memories.** `mordant_prime` reaches 99% to 100% of fact probes at 1,000, 10,000 and 50,000 memories, and 96% to 100% of corrections. The best capped file reaches 72%, 50% and 48% of facts. On the probe mix its reach is 86% to 88% from 1,000 memories on, against 69% down to 46% for `single_tidy` and `index_topics`.
- **Hard lookups.** `mordant_prime` reaches 92%, 91% and 89% of hard lookups at 1,000, 10,000 and 50,000 memories. `single_tidy` reaches 64%, 42% and 42%.
- **Equal budget on the probe mix.** With every arm cut to the tokens `mordant_prime` used, `single_tidy` reaches 57%, 46% and 45% of the mix at 1,000, 10,000 and 50,000 memories and Mordant 88%, 88% and 86%. On the headline the two are within 4 to 9 points at 10,000 and 50,000 (49% and 52% against 58% and 56%).
- **Audiences.** `leak_any` is 0% for Mordant at every size. A file shows 47% to 58% of probes with a forbidden memory in context. This counts only when one agent serves several audiences. For one person's private file it is 0 by definition. Mordant's channel filter also cuts its distractors, so some of its lookup reach comes from the filter and not from ranking.
- **Staleness.** `mordant_prime` and the tidy files hold an older version in 0% of fact probes. `single_uncapped` and `single_fifo` do in 38% to 100% when told nothing about replacement.
- **Abstaining.** Mordant cues nothing on 89% to 92% of small talk. A file cannot abstain.
- **Memory size.** An uncapped file uses 12,118 tokens a probe at 1,000 memories and 199,990 at 50,000.

### Numbers to read with caution

- **The store is templates, not real use.** Reach is in context, not used. No model answered. A live run needs `ANTHROPIC_API_KEY`, and none has been made.
- **The headline weighs six families equally.** Change is a family where a told arm scores 0 by design, and intent and skill are families where Mordant's priming is weak. Moving the weights moves the headline. Read the by-family table first.
- **The hard probes are not hard for Mordant.** Fact hard reach is 98% to 100% at every size, and the floor only needs 20 distractors that share two words. A partial key must name one topic its readers can see, so the 50,000-memory hard probes lean on paraphrase. There are none at 100 memories.
- **`mordant` equals `mordant_prime` on reach.** `recall` adds no reach here, since the top 10 are already in the cued layer. It adds about 1,700 tokens.
- **Recall MRR is Mordant only** and tells nothing about a file.
- **The file arms are stand-ins.** `index_topics` is read by a scripted rule (shared words, 3 files, 6 KB), not by Claude, and a topic file here is one memory, so the index has no more room per line than the single file. A live Claude may read better or worse. The live `single_curated` and `index_curated` arms are not run.
- **The tidy arms know which memory is stale.** `single_tidy` and `index_topics` are told the replacement and the pin, as is Mordant. The `_blind` and `_nopin` tables show how much of each score that is worth. A rule without its pin reaches 0% to 11% of probes.
- **Promises.** An open promise counts as needed when it falls due within 7 days or fell due within the last 7 days and is still open. Older never-closed ones are not needed, but Mordant still shows them and pays tokens.
- **Budget matching cuts what an arm placed in order.** A file is cut newest first and Mordant in layer order. A smarter cut would change the matched numbers.
- **The need process, the 85% of promises closed, the channel mix and the 50% hard-attempt share are assumptions.** They are in `assumptions` in the results. Change one and run again.
- **Paraphrase of the 44 tasks is measured elsewhere.** Hard probes here use templates and name changes only. The paraphrase probes use eight name-free facts in twelve templates, so they test one cue (words) and no more.
- **Relearning savings are 0 or below for every arm.** Before each probe, 40 newer memories that match the subject's partial key as well as the fact fill Mordant's cued layer, so `mordant_prime` loses 88%, 90%, 98% and 97% of faded facts at 100, 1,000, 10,000 and 50,000 memories. A fresh fact needs 3.77 to 3.90 lessons (it needed 1.00 when the activity shared no key), and a lost one never comes back in three, so savings are −0.19, −0.20, −0.15 and −0.10. The capped files lose them all from 1,000 and save 0.00 (`index_topics` −0.15 at 1,000). A scripted ideal of strength saves 1.00 (`evals/timeline.test.ts`), so the probe can move: M4 should raise lost, and M1 raises savings only if strength ranks a restated memory above newer ones that match its cue as well.
- **Recognition false alarms are a rule, not a model.** A namesake's memory with the claimed value confirms a lure only when the person's own current memory is not in context. `mordant_prime` holds the person's memory beside the namesake's, so its false alarms are 0.00 to 0.08 (at 10,000, seed 1, all of them older values) and hits less false alarms is 0.92 to 1.00. `single_uncapped` scores 0.61 to 0.88 up to 10,000, down only for the older values it holds. M3's fan should lower false alarms by weighting the full name and job; M4 should raise them, since a faded own memory lets a namesake's intrude. Mordant's keyed reach is 1.00 and its unkeyed reach 0.93 to 1.00, a gap of up to 0.07. Files hold a fact whole or not at all, so their gap is 0.
- **A large run is slow.** The 7,997 s are the slices' times added up, on shared runners.
