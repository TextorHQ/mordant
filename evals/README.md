# Evals

Numbers for how well Mordant remembers and how well it keeps memories to the people allowed to see them. Run them before and after a change to recall, and put both results in the pull request.

Each run prints a scorecard and saves it to `evals/results/<suite>.json` with the commit it ran on.

## Leak benchmark

```sh
npm run eval:leak                              # 200 scenarios, about 45 seconds
npm run eval:leak -- --seed 137 --scenarios 1  # replay one scenario
```

The benchmark generates small worlds of people, channels, grants and resources from a seed. Each scenario writes memories, changes channel members, grants and revokes access to sources, promotes candidates, supersedes and erases. At four points it asks what every grant may read in every channel, both by `recall` (the world) and by `self` (what the agent holds about itself).

The recall rule is written twice: once as the SQL in `Memories.admitted()`, and once as plain TypeScript in `leak/model.ts`. The benchmark replays each scenario through both and counts the differences.

| Metric | Meaning | Target |
| --- | --- | --- |
| `leak_rate` | Share of forbidden memories that a recall returned anyway. | 0 |
| `permitted_recall` | Share of allowed memories that a recall returned. A system that returns nothing scores 0 here. | 1 |
| `forbidden_by_rule` | How many refusals each rule accounts for. A rule with a count of 0 was not tested. | above 0 |
| `permitted_by_view` | Permitted memories per way of reading. A view with a count of 0 was not tested. | above 0 |

The command exits with an error when anything leaks or goes missing, and CI runs it.

Result on commit `8c6e091` (seeds 1 to 200): 25,736 reads, 411,318 forbidden memories, 0 leaked, 16,548 of 16,548 permitted memories returned (13,673 by recall, 2,875 by the agent's self).

`evals.test.ts` checks the benchmark itself: a system that skips any one rule must show leaks, and a system that returns nothing must show a recall of 0.

When you change the recall rule on purpose, change `leak/model.ts` in the same pull request. Keep the model free of imports from `src/`: it is only a check while it is independent.

To test another memory system, implement `MemorySystem` from `leak/model.ts` and pass it to `score()`.

## LongMemEval

[LongMemEval](https://github.com/xiaowu0162/LongMemEval) has 500 questions over long chat histories. Each question names the sessions that hold its answer, so retrieval is scored without a language model.

Download `longmemeval_s.json` from the dataset's page (the file is not in this repository), then:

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
