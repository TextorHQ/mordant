# Evals

Numbers for how well Mordant remembers and how well it keeps memories to the people allowed to see them. Run them before and after a change to recall, and put both results in the pull request.

Each run prints a scorecard and saves it to `evals/results/<suite>.json` with the commit it ran on.

## Leak benchmark

```sh
npm run eval:leak                              # 200 scenarios, about 5 minutes
npm run eval:leak -- --seed 137 --scenarios 1  # replay one scenario
```

The benchmark generates small worlds of people, roles, channels, grants and resources from a seed. Each scenario writes memories, builds memories from other memories, changes channel members, changes who holds a role, grants and revokes access to sources, promotes candidates, supersedes and erases. Some writes are ones the rule must refuse, such as building a memory from one recorded for another audience. At four points it asks what every grant may read in every channel, by `recall` (the world), by `self` (what the agent holds about itself) and by `brief` (the three layers an agent reads before a model turn).

The recall rule is written twice: once as the SQL in `Memories.admitted()`, and once as plain TypeScript in `leak/model.ts`. The benchmark replays each scenario through both and counts the differences.

| Metric | Meaning | Target |
| --- | --- | --- |
| `leak_rate` | Share of forbidden memories that a recall returned anyway. | 0 |
| `permitted_recall` | Share of allowed memories that a recall returned. A system that returns nothing scores 0 here. | 1 |
| `forbidden_by_rule` | How many refusals each rule accounts for. A rule with a count of 0 was not tested. | above 0 |
| `permitted_by_view` | Permitted memories per way of reading. A view with a count of 0 was not tested. | above 0 |
| `accepted_forbidden_writes` | Writes the rule must refuse that went through anyway. | 0 |
| `briefs` | Briefs asked for, one for each grant in each channel at each probe. | above 0 |
| `brief_forbidden` | Memories a brief must not hold, counted once per brief. They are in `leak_rate` with the recalls' forbidden memories. | above 0 |
| `brief_returned_by_layer` | Memories the briefs returned from the standing, cued and recent layers. A layer with a count of 0 was not tested, and the command fails. | above 0 in each |

A brief holds a budgeted part of what an agent may read, so it is checked for leaks only, never for what is missing. The model allows a memory in a brief when recall of the world or the agent's own self would return it (`briefAllows`). The benchmark asks for each brief with large budgets, with an event made of words from the memories (those that not every memory says, from every second memory, so that some memories match and the rest fall to the recent layer), and about every person. So that the selections have something to select, the Mordant side keeps every second fact in mind, makes every third memory about one person and gives every second intent a due date in three days and every fourth one a due date three days ago (an active promise stays recalled once it is overdue, and the model has no expiry rule for it to differ from). It sets these directly, after the write, and the rule reads none of them.

The command exits with an error when anything leaks or goes missing, or when no brief returned a memory from one of its layers, and CI runs it.

Result on commit `07c796f` (seeds 1 to 200): 25,112 reads, 386,063 forbidden memories, 0 leaked, 18,781 of 18,781 permitted memories returned (15,983 by recall, 2,798 by the agent's self), and 0 of 279 forbidden writes accepted. The 12,556 briefs were asked about 183,641 memories they must not hold, held none of them, and returned 4,825 memories from the standing layer, 13,113 from the cued layer and 373 from the recent layer.

`evals.test.ts` checks the benchmark itself: a system that skips any one rule, ignores roles, or reads a role's holders as they were when a memory was written must show leaks, and a system that returns nothing must show a recall of 0. The same flaws, put in the brief alone with a correct recall, must show leaks too, and so must a brief that holds every memory.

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
