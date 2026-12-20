# Mordant memory model: mechanisms, weights and evals

Research only, Dec 11, 2026. No repo code was written. Goal: give Mordant a memory that works like human memory, with weights that keep the important memories, and evals that show where it beats a plain MEMORY.md and where it does not. Long term, the agent should have a past and priorities of its own.

Sources: Owen's four Notion pages (linked in section 5), the primary papers cited inline, and the current code (`src/encode/`, `src/recall/`, `src/db/migrations/`, `evals/README.md`). Numbers marked "computed" come from `/tmp/dsr/dsr.mjs`, a 30-line script of the formulas below with the stated defaults.

## 0. Where Mordant is today

- Recall ranks by `ts_rank` over gist, traces and cues, then `recorded_at desc` (`admitted()`, `src/access/admitted.ts`). Nothing about use, age or importance enters the order.
- `salience real default 0.5` exists (`0001_init.sql:126`). No code sets it and no query reads it for ranking.
- Nothing records use yet. The one signal is `access_decision`, the log of what was returned, which the review view reads as `returned_on`.
- Priming has three layers: standing (traits, adaptations, narrative, skill names, pinned facts), cued (word matches, people, one association step, best skill) and recent (own episodes of 14 days, intents due within 7). See `docs/priming.md#what-each-layer-holds`.
- Cues (`memory_cue`), traces with verbatim, gist and pointer forms (`memory_trace`), associations, consolidation (`consolidated_at`) and a 90-day fade for media files (`store/fade.ts`) are built.
- `evals/` already has a MEMORY.md arm. It reaches 100% on the 44 tasks, leaks 10 of 10 forbidden memories, and passes a 200k window at about 7,300 memories (`evals/README.md`, "Priming against a memory file").

So Mordant already has the structure: kinds, cues, traces, supersession and consolidation. It has no weights. This report adds them and the rules that use them.

## 1. The model: nine mechanisms

Each mechanism lists the human finding, the rule, the event that updates it, and what changes in the output. Section 2 defines the symbols (σ, S, R, m).

### M1. Strength that grows with spaced, successful use

**Human finding.** Forgetting is fast at first and then slows ([Murre & Dros 2015](https://pmc.ncbi.nlm.nih.gov/articles/PMC4492928), a replication of Ebbinghaus). Each memory has two strengths. Storage strength only rises. Retrieval strength rises with use and falls with disuse. A hard recall that succeeds raises storage strength more than an easy one ([Bjork, New Theory of Disuse, festschrift chapter](https://bjorklab.psych.ucla.edu/wp-content/uploads/sites/13/2016/11/RABjork_JacobyFestschriftChapterFigsEmbedded052014.pdf)). Retrieval beats restudy at delays ([Roediger & Karpicke 2006](https://pubmed.ncbi.nlm.nih.gov/16507066/)). Spaced use beats massed use ([Cepeda et al. 2008](https://pubmed.ncbi.nlm.nih.gov/19076480/)). How easily a memory comes back tracks the odds that it will be needed again ([Anderson & Schooler 1991](https://doi.org/10.1111/j.1467-9280.1991.tb00174.x)).

**Rule (DSR, from FSRS).** Stability S is the number of active days until R falls to 0.9. Retrievability is computed when needed and never stored:

```
R(t, S) = (1 + F · t / S)^(-d)        F = 19/81, d = 0.5   (FSRS-4.5 curve; R(S, S) = 0.9)
```

`t` counts **active days**, the days on which the owner had at least one session, since the last review. Wall-clock time over-forgets an agent that sits idle for weeks. One ACT-R fit of human data had to scale time outside the task by 1 to 25 ([Tehranchi et al. 2021](https://escholarship.org/content/qt8nk9r67h/qt8nk9r67h.pdf), via Owen's research).

On a successful review (grade G, D held at 5 in phase 1), apply the FSRS stability update with its defaults ([FSRS algorithm wiki](https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm)):

```
S' = S · (1 + κ · e^{w8} · (11 − D) · S^{−w9} · (e^{w10·(1−R)} − 1) · b_G)
     w8 = 1.8722, w9 = 0.1666, w10 = 0.796, b_Good = 1, b_Easy = w16 = 1.8729, κ = 1 (agent damping, tune down if the loop runs away)
```

On a lapse (G = Again):

```
S' = min(S, w11 · D^{−w12} · ((S + 1)^{w13} − 1) · e^{w14·(1−R)})
     w11 = 1.4835, w12 = 0.0614, w13 = 0.2629, w14 = 1.6483
```

**Events.**

| Event | Grade | Detail |
| --- | --- | --- |
| Encode | n/a | S = S0(σ), see section 2. `reviewed_day` = today's active-day index |
| Used: the agent cites the memory's ref in its answer or acts on it, as the harness reports | Good | Plus one review per memory per session at most |
| Confirmed: a person affirms it, or an independent source corroborates it (`corroboration_count`) | Easy | |
| Used, then contradicted or corrected; a skill that failed | Again | M5 also runs for facts |
| Returned but not used | none | This prevents the rich-get-richer loop. `access_decision` stays as a log, not a strength |

**What changes.** Computed: three uses on three straight active days take S from 3.2 to 11 days. Three uses spaced so each falls at R = 0.8 take it to 430. A single use at R = 0.5 gives 53, against 12 at R = 0.9. A count cannot express this: five recalls in an hour and five across a year have the same count. Recall order shifts toward memories that keep being needed. M4 uses R to decide what fades.

### M2. Salience set once at encoding, from outcomes

**Human finding.** Arousal at encoding strengthens consolidation through the amygdala ([McGaugh 2004](https://pubmed.ncbi.nlm.nih.gov/15217324/)). The effect is moderate: g = 0.44 over 10 experiments ([Lonergan et al. 2013](https://pmc.ncbi.nlm.nih.gov/articles/PMC3692719)). It raises confidence and vividness but does not protect accuracy ([Hirst & Phelps 2016](https://pmc.ncbi.nlm.nih.gov/articles/PMC4795959)). Unsigned prediction error, meaning surprise in either direction, improves later memory ([Rouhani et al. 2018](https://pmc.ncbi.nlm.nih.gov/articles/PMC6117220)). Synaptic and behavioral tagging give the mechanism: a weak trace leaves a short-lived tag, and a strong event nearby lets that trace be captured ([Frey & Morris 1997](https://en.wikipedia.org/wiki/Synaptic_tagging); [Moncada & Viola 2007](https://pubmed.ncbi.nlm.nih.gov/17626208/)). In people, the retroactive boost to earlier, related memories has not replicated (Kalbe & Schwabe 2022, per Owen's research), so it is not built here.

**Rule.**

```
σ = clamp(0.15 + 0.35·surprise + 0.25·stakes + 0.25·correction + 0.15·self_relevance, 0, 1)
```

Every input is in [0, 1], computed on the server and logged with its inputs:

- `surprise`: 1 − the best similarity to admitted neighbours of the same kind, or 1 when the memory contradicts an active belief or fact.
- `stakes`: whether the episode involved an action that cannot be undone, such as sending, spending or deleting. The server sees this from tool and outcome metadata.
- `correction`: whether a person corrected, reverted or redid the agent's work in this episode.
- `self_relevance`: whether the memory is about the owner, the agent's own goals, or is marked "remember this".

Text the content supplies never feeds σ. Owen's research found dramatic phrasing to be an injection lever ([Dong et al.](https://arxiv.org/html/2503.03704v5): 98.2% injection success). σ is written once. It never touches `confidence` and never cues recall. `affect` (valence, arousal, surprise, signals) is stored beside σ as an immutable record, per the instinct brief.

**Events.** Encode only. Consolidation may set σ on a derived record to the maximum σ of its sources.

**What changes.** σ sets the starting stability, S0 = 10^σ active days: 1 day at σ = 0, 3.2 at the default 0.5, 10 at σ = 1. These match FSRS-6's default first-review stabilities for Good (2.3) and Easy (8.3). Computed: an unused memory with σ = 0.2 fades to gist after 20 active days, one at 0.5 after 40, one at 0.9 after 102. σ also adds up to +0.3 to the rank multiplier (section 2). A correction episode therefore outlasts routine chatter without anything being pinned.

### M3. Recall by stored cues, weighted by how distinctive they are, with a floor

**Human finding.** A cue helps only if it was encoded with the memory ([Tulving & Thomson 1973](https://doi.org/10.1037/h0020071)). A cue tied to many memories serves each of them worse (the fan effect). Evidence from several cues adds in log space, as in ACT-R ([Anderson et al. 2004](https://web.iitd.ac.in/~sumeet/and04.pdf)) and multiplies in SAM ([Raaijmakers & Shiffrin 1981](https://raaijmakers.edu.fmg.uva.nl/PDFs/Raaijmakers%20and%20Shiffrin%201981.pdf)). Below a threshold, nothing comes back. In agents, extra keys per memory raised LongMemEval Recall@5 from 0.582 to 0.644 ([Wu et al.](https://arxiv.org/html/2410.10813v2)). Removing the fan term cost Synapse 4.4 F1 ([Jiang et al.](https://arxiv.org/html/2601.02744v1)).

**Human finding, meaning.** Words processed for meaning are remembered and found better than words processed for sound or spelling ([Craik & Lockhart 1972](https://doi.org/10.1016/S0022-5371(72)80001-X); [Craik & Tulving 1975](https://doi.org/10.1037/0096-3445.104.3.268)). This is the textbook's elaborative encoding. A cue that means the same thing in other words still brings a memory back. Today Mordant matches only shared words, which explains three of its measured losses: the file wins `paraphrase` 4 of 4 to 0, skills reach 33–43%, and due promises 5–35% (`evals/results/timeline.md`).

**Rule.** This is the relevance term. It is not a weight on the memory. It has a word half and a meaning half. The words lead and meaning adds.

```
word_i    = ts_rank_i + Σ_{cues j matched} W · (S_max − ln fan_j)  S_max = 2, W = 1 / (number of cues in the event)
meaning_i = cos(embed(event), embed(gist_i))                        only for i the viewers may see, inside admitted()
order     = the word hits by word_i, then the rest by meaning_i      meaning only fills the slots the words leave
fan_j = number of memories the viewers may see that carry cue j      (counted inside admitted(), or it leaks)
abstain when word_i < τ_word and meaning_i < τ_meaning              (set so nothing_needed returns nothing and paraphrase returns its memory)
```

**Where the vectors live.** In the same database, in `memory_embedding` (one row per memory, beside it so the vector stays out of the rows `admitted()` reads), with an HNSW index, using pgvector in PGlite (`@electric-sql/pglite-pgvector`). The meaning half is one more condition in the SQL of `admitted()`, so it ranks only memories the viewers may see. A separate vector store would return the nearest memories first and leave the recall rule to filter after, which the project rule forbids ("filter inside the query, never post-filter"). The nearest neighbours of forbidden memories would also shape what comes back.

**Embeddings.** A small open model runs locally by default (for example a bge or MiniLM model through transformers.js), so nothing leaves the machine. A hosted model can be named, as the consolidator can. Each memory is embedded once, at encode, from its gist and cues. A store made before this change gets a backfill. The model id, commit and precision are stored with each vector. A memory with no vector of the current model is the work queue, so a store made before this change, a failed pass and a model change all fill in the same way. A query takes its model from its own embedding and reads only vectors of that model, so two models never mix in one query. Vectors are made after the write commits and never inside its transaction, and forgetting a memory deletes its vector. Scripted evals pin the model and cache vectors by content hash, so their results re-derive exactly.

**As built (M3b).** The meaning rank is an exact cosine over the visible memories, inside `admitted()`. The HNSW index filters after it searches, so on a filtered set it misses the true nearest: with 12% of 50,000 memories visible it returned 0.48 of the true ten, and 0.76 with `hnsw.iterative_scan = strict_order` (`evals/embedding/meaning.ts`). A memory less similar than the model's floor is not found by meaning. The floor is the cosine unrelated text reaches, the 99th percentile of sentence pairs from different files of `docs/` (`evals/embedding/floor.ts`). Recall embeds its query before its transaction and never waits for a model that is loading: it answers by words, and so does a context that keeps no vectors. A local server whose model weights are on disk loads the model when it starts, without a download, so its first recall ranks by meaning too. In a priming, what only meaning found has its own reason, `similar_meaning`, and comes after every word hit, memory about the people and association, so it never crowds them out of the budget. With embeddings off, recall is the word half alone, unchanged.

**Why the words lead.** The first build fused the two halves by rank, 1/(60 + word rank) + 1/(60 + meaning rank). On bge-small it found paraphrases (0% to 4–7%), but it cost reach, worst at 50,000 memories: correction reach fell from 95% to 46% and the headline from 75% to 67% (eval-results run 49404251712). Corrections are templated, so the same correction about other people sits as near the question as the one it names, and equal weight let those near-duplicates outrank the memory the name's words found. So a word hit keeps its place, and what only meaning found comes after the word hits, nearest first. Meaning can then add a memory but never push out one the words found. When the word hits fill the page, the meaning scan is skipped.

**Not built.** No separate vector database, no graph database and no GraphRAG. Associations stay in their table and are walked with recursive SQL. A reranker over the top 20 is added only if E3 shows the words-then-meaning order falls short.

**Events.** Cues are written at encode, from the authenticated session and extraction. Adding a cue later is a logged event. Fan is computed when the query runs.

**What changes.** A cue in other words finds the memory. A skill or promise comes up for an event that shares no word with it, which is what M7 builds on. Two specific cues, such as a customer and a task, beat one common word. Common words stop flooding the cued layer, which is the growth failure in `evals/README.md` where a fact ranked 40th among word matches at 10,000 memories. "Nothing found" becomes a real result and comes back with a score.

### M4. Fade to gist, never delete

**Human finding.** People keep a verbatim trace and a gist trace in parallel, and lose access to the verbatim trace first ([Reyna & Brainerd 1995](https://scilit.com/publications/90029159ced7955763dc7d53e4fc6680)). Most forgetting is lost access, not lost content. A memory that is available but not accessible returns given the right cue ([Ryan & Frankland 2022](https://link.springer.com/article/10.1038/s41583-021-00548-3)). In agents, summaries that replaced their sources lowered accuracy from 78.4 to 48.4 ([Kerestecioglu et al.](https://arxiv.org/html/2605.08538v1)).

**Rule.** These are thresholds on R. They act on presentation, never on storage.

| State | Condition | Priming | Explicit `recall` |
| --- | --- | --- | --- |
| vivid | R ≥ 0.5 or preserved | Eligible with verbatim traces | Full |
| gist | 0.3 ≤ R < 0.5 | Gist only, marked `detail: available` | Full on request |
| dormant | R < 0.3 | Cued layer only if rel ≥ 2·τ_rel; never in recent | Full. A hit counts as a review at low R, the largest gain M1 gives |

**Events.** None are written. The state is a function of R at read time, so the fade job never runs and no row is ever updated just because time passed.

**What changes.** Priming tokens fall at large stores without losing reach to the memories that matter. A forgotten memory comes back when cued and comes back stronger, which is the desirable-difficulty effect. The episode index, verbatim traces and the ledger stay in full.

### M5. Supersession that remembers the change

**Human finding.** Corrected beliefs keep their influence, and belief drifts back to the old version as the correction is forgotten ([Newman et al. 2022](https://pmc.ncbi.nlm.nih.gov/articles/PMC10284569)). Remembering the change itself protects the new version ([Wahlheim & Zacks 2018](https://pmc.ncbi.nlm.nih.gov/articles/PMC6312502)). Reconsolidation does show that recall reopens a memory ([Nader 2000](https://pmc.ncbi.nlm.nih.gov/articles/PMC4588064)), but the human updating evidence is weak ([Chalkia et al. 2020](https://pmc.ncbi.nlm.nih.gov/articles/PMC7115860)). What survives is the trigger: a reminder followed by surprise ([Sinclair & Barense 2019](https://www.pubmed.gov/31506189/)). In agents, 64% of recommendation errors on Memora came from outdated memories that were never retired ([Uddin et al.](https://arxiv.org/html/2604.20006v1)).

**Rule.** A contradiction found at encode or during consolidation writes a new record. The new record supersedes the old one and carries a reason, so the change reads as "was X, now Y, because Z". The old record leaves `admitted()` by rule, never by rank. It also takes an Again review (M1), which also covers a belief that was weakened but kept. The change note is preserved (section 2) and enters the cued layer whenever the new record does. The new record's S0 is max(S0(σ), S_old): a correction to a well-used fact starts strong.

**Events.** Contradiction, whether a person corrects the agent, a newer source disagrees, or consolidation detects it. Everything happens in one transaction with one `appendEvent`.

**What changes.** The stale-answer rate falls toward zero, and "what was it before?" can still be answered. The old fact never returns to the cued layer.

### M6. Consolidation beside the episodes, with schema-fit promotion

**Human finding.** Two learning systems work together. A fast store keeps single episodes, and a slow store extracts structure through replay ([McClelland, McNaughton & O'Reilly 1995](https://pubmed.ncbi.nlm.nih.gov/7624455/); [Kumaran, Hassabis & McClelland 2016](https://web.stanford.edu/~jlmcc/papers/KumaranHassabisMcClelland16FinalMS.pdf)). A new fact that fits an existing schema consolidates within 48 hours ([Tse et al. 2007](https://pubmed.ncbi.nlm.nih.gov/17412951/)). Information that fits is absorbed fast and loses detail. Information that conflicts is kept as its own episode ([van Kesteren et al. 2012](https://www.mrc-cbu.cam.ac.uk/personal/rik.henson/personal/VanKesterenEtAl_12_TINS_schema_novelty_memory.pdf)). Replaying the most surprising experiences first speeds learning ([Schaul et al. 2015](https://arxiv.org/abs/1511.05952)). The claim that sleep favours future-relevant memories failed replication ([Wilhelm et al. 2011](https://pubmed.ncbi.nlm.nih.gov/21289163/) against [Ashton & Cairney 2021](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8568116/)), and so did the claim that sleep favours emotional memories (Lipinska 2019; Schäfer 2020, per Owen's research).

**Rule.**

```
replay priority  p_i = σ_i · (1 − R_i) + surprise_i            (highest first; unconsolidated episodes only)
derived record   S0 = max over sources of S, times (1 + 0.5 · ln n_sources);  σ = max σ of sources
fast promotion   proposed → active without review when it fits an active schema and its source trust is t2 or better
conflict         new episode contradicts schema → contested + M5, never merged
```

Derived records sit beside their episodes, linked by `derived_from`, and never replace them. Each derived record takes the narrowest audience of its sources. Owen's existing rule stays as is.

**Events.** The dream or sleep job, and replay right after an episode (`src/consolidate/replay.ts`).

**What changes.** A pattern seen across many episodes becomes one strong fact that primes cheaply. The episodes fade to gist under M4, but they stay available as evidence.

### M7. Intentions and habits fired by the situation

**Human finding.** Prospective memory is retrieved either by monitoring or spontaneously, when the ongoing task processes a focal cue ([Einstein et al. 2005](https://profiles.wustl.edu/en/publications/multiple-processes-in-prospective-memory-retrieval-factors-determ/)). An "if X, then Y" plan gives an intention much of the automatic quality of a habit (Gollwitzer 1999, per Owen's research). A habit is its own system. Repetition builds it, a cue fires it, and it does not notice when the outcome stops paying. Retraining suppresses it but does not erase it (Knowlton 1996, Dickinson 1985, Bouton 2004, per Owen's research section 8). In people, unfinished tasks have no memory advantage ([Ghibellini & Meier 2025](https://ideas.repec.org/a/pal/palcom/v12y2025i1d10.1057_s41599-025-05000-w.html)).

**Rule.**

```
intent fires   when the event's cues ∩ the intent's trigger cues ≠ ∅, or due ≤ now + 7 days        (no decay while open; normal M1 decay once closed)
skill fires    when rel(event, skill.trigger) ≥ τ_skill
skill success  h = Beta(1 + wins, 1 + losses) mean over the last 20 uses
demote         when h < 0.6 with n ≥ 5: skill → belief, reason kept (suppressed, not erased)
promote        pattern belief → skill when h ≥ 0.8 with n ≥ 5 checked outcomes and trust ≥ t2
```

**Events.** Each fire is logged. Each outcome counts as a review in M1: Good on success, Again on failure.

**What changes.** Promises and skills reach the agent without a shared word. This closes the `skill` and `open_promise` gaps in the priming eval. A skill that starts failing stops firing within about 5 uses.

### M8. The working self: goals bias access, and the life story stays grounded

**Human finding.** Conway's self-memory system pairs a working self, the current goals, with a layered store running from life periods to recurring events to episodes. The working self shapes which memories are accessible ([Conway, Singer & Tagini 2004](https://core.ac.uk/download/46703981.pdf); [Conway 2005](https://doi.org/10.1016/j.jml.2005.08.005)). Material judged against the self is remembered better (Symons & Johnson 1997, per Owen's research). Narrative identity, the story a person tells of their own change, predicts well-being ([McAdams & McLean 2013](https://journals.sagepub.com/doi/10.1177/0963721413475622)). Persona drift in long LLM chats is measured ([identity drift study](https://arxiv.org/pdf/2412.00804)).

**Rule.**

```
goal term in relevance   rel_i += γ · |cues_i ∩ active_goal_cues| / |active_goal_cues|      γ = 0.5
narrative claim          valid only with ≥ 1 derived_from link to an episode the readers may see
trait change             |Δ value| ≤ max_change_per_period from persona_spec; anchored traits need owner approval
narrative rewrite        on schedule; input = episodes with σ ≥ 0.6 plus supersessions; diff logged
```

Active goals are the open intents and adaptations of the current relationship.

**Events.** Encode sets self_relevance, which feeds σ. The scheduled consolidation rewrites the narrative and proposes trait changes.

**What changes.** The agent's account of itself stays the same across sessions and model swaps, and every claim in it traces to things that happened. What the agent was trying to do changes what it notices. In memory terms this is the "soul": continuity, a point of view, and priorities learned from outcomes. Owen's research makes the same claim and no larger one.

### M9. Working memory: a few slots per session, lost by displacement

**Human finding.** The textbook stage model has sensory memory, then a short-term store of about 7 ± 2 items held for about 20 seconds without rehearsal, then long-term memory ([Atkinson & Shiffrin 1968](https://doi.org/10.1016/S0079-7421(08)60422-3); [Miller 1956](https://doi.org/10.1037/h0043158); Peterson & Peterson 1959). Chunking raises the count by grouping items ([Stangor & Walinga, ch. 8.1](https://opentextbc.ca/introductiontopsychology/chapter/8-1-memories-as-types-and-stages/)). Baddeley's working memory turns the short-term store into an active workspace with a central executive. Later work puts its capacity closer to 4 chunks ([Cowan 2001](https://doi.org/10.1017/S0140525X01003922)) and attributes most loss to interference from new items, not to time ([Oberauer & Lewandowsky 2008](https://doi.org/10.1037/0033-295X.115.3.544)).

**Rule.** Each agent session holds a small set of active items. These are the memories the agent recalled, used or wrote in that session, and the event text that cued them.

```
slots          k = 7 per session (one chunk = one memory or one event)
enter          on recall, prime (cued layer), remember, or a reported "used"
activation     a_i = last touch in this session; a touch moves the item to the front
displacement   when an item enters a full set, the least recently touched item leaves
promotion      an item touched ≥ 2 times in one session counts as one rehearsal for M1, once per memory per session
end            the set is dropped when the session ends; nothing in it is deleted from long-term memory
```

Items leave by displacement, not by a timer. That keeps the decision in "Considered and not built" below: there is no TTL store. The slots hold references to long-term memories, not copies. The event text is not stored. The cued layer of `prime` reads the set first, so what the agent is working with stays in view across turns without the agent asking again.

**Events.** Session start (from the agent app's hook) opens a set. Recall, prime, remember and "used" touch it. Session end closes it. None of these writes the ledger, because the set holds no memory content and changes no memory. A promotion is logged through M1's one rehearsal event.

**What changes.** A memory the agent keeps returning to within one task gets a rehearsal, which is the chapter's maintenance rehearsal. One it touched once does not, so a single lucky match does not strengthen a distractor. The cued layer stops re-ranking the whole store on every turn for a task already under way.

### Considered and not built

| Mechanism | Why not |
| --- | --- |
| Retrieval-induced forgetting as a rule ([Anderson, Bjork & Bjork 1994](https://bjorklab.psych.ucla.edu/wp-content/uploads/sites/13/2016/07/Anderson_RBjork_EBjork_1994.pdf)) | In people it is a cost. As a rule it would starve near neighbours and feed the strength loop. It becomes an eval guard instead (E1) |
| Retroactive tag boost to earlier memories | Failed replication in people |
| Mood-congruent recall | Weak in people, no gain in agents, and it is the depressive loop (Owen's research, section 4) |
| Rewriting a memory in place on recall | Human reconsolidation updating did not hold up, and rewriting destroys the record of the original |
| A separate short-term store with a TTL | Two-store separation is contested. Interference explains loss better than time does. M9 keeps a working set, but its loss is by displacement and it holds references, not copies |
| A separate vector database (Pinecone, Chroma, LanceDB and the like) | It returns nearest neighbours before the recall rule runs, so the rule could only filter after. M3 keeps vectors in the same database, inside `admitted()` |
| An LLM labelling emotion for each memory | Costly, the gain vanished with a stronger model, and it gives attackers a lever |

## 2. The weights

### Pick: DSR (FSRS) plus write-once salience. Not ACT-R base-level, and not a blend.

Each memory carries three numbers and the model derives a fourth.

| Field | Type | Set by | Changes on | Default |
| --- | --- | --- | --- | --- |
| `salience` σ | real [0,1] | Server at encode (M2) | Never | 0.5 when no signals; 0.15 floor |
| `stability` S | real, active days | Encode: S0 = 10^σ | Used (Good), confirmed (Easy), contradicted or failed (Again) | 3.16 |
| `reviewed_day` | int, the owner's active-day index | Encode, each review | Each review | Today's index |
| R | derived | `(1 + 19/81 · t/S)^-0.5`, t = `active_day_now − reviewed_day` | Read time | n/a |
| `difficulty` D | phase 2 only | FSRS D update from grades | | Fixed at 5 in phase 1 |

An `owner_activity(owner_id, day)` table, or a counter, gives the active-day index. With it, R is O(1) inside SQL, needs no history scan and adds no write on read.

**Why DSR and not ACT-R.**

1. **It predicts recall better.** On about 350 million Anki reviews, FSRS-6 reached AUC 0.703 and log loss 0.346. ACT-R reached AUC 0.523 and log loss 0.403 ([srs-benchmark](https://github.com/open-spaced-repetition/srs-benchmark)). Flashcards are not agent memory, but this is the largest head-to-head test of the two strength models.
2. **It keeps constant state.** ACT-R base-level needs the time of every use, or the short-form approximation, which loses spacing. DSR keeps S and one day index.
3. **It models desirable difficulty directly.** The term e^{w10(1−R)} − 1 makes a use at low R worth more. ACT-R gets spacing only through Pavlik and Anderson's activation-dependent decay ([Pavlik & Anderson 2005](https://digitalcommons.memphis.edu/facpubs/8387)), which adds two fitted parameters and the full history.
4. **It maps onto Owen's own framing.** S is storage strength and R is retrieval strength (Bjork). Owen's research already quotes the FSRS formula and lists two strengths as option 9.

ACT-R is still kept, but for relevance, not strength. The fan term in M3 is ACT-R's S_ji. ACT-R's history term and cue term are separate in the model itself, so this split is not a blend.

### How the numbers combine into recall rank

This all happens inside `admitted()`, as a bounded multiplier, never as a filter (Owen's rule):

```
score_i = rel_i · m_i
m_i     = 0.6 + 0.4 · R_i + 0.3 · σ_i          ∈ [0.6, 1.3];  preserved memories use R_i = 1
order   = score desc, recorded_at desc, id
```

- A fresh default memory gets m = 1.15. A default memory at the gist line gets 0.95. A memory at R = 0 and σ = 0 gets 0.6. Relevance dominates, and strength reorders memories that are close in relevance. Mem0 uses a similar band, 0.3 to 1.5 ([Mem0 docs](https://docs.mem0.ai/platform/features/memory-decay.md)).
- Generative Agents adds min-max-normalised recency (0.995 per game hour), importance (1 to 10, LLM-scored) and relevance, all with weight 1 ([Park et al. 2023](https://arxiv.org/html/2304.03442v2), section 4.1). This design differs in three ways. Relevance multiplies, so an irrelevant but important memory cannot outrank a relevant one. Importance comes from outcomes, not from an LLM reading the content. Recency is replaced by R, which also learns from use.
- The recent layer keeps its own order: newest of each day, then the next. Recency is that layer's definition, so the weights stay out of it.

### Preservation: what never fades

Preservation is decided by rule, not by weight. A weight floor is a number an attacker or a bug can push, while a rule is visible in the schema.

| Preserved | Rule | Source of the rule |
| --- | --- | --- |
| Facts a person pinned | `pinned_at is not null` | Built (`0014_kept_in_mind.sql`) |
| Trait and narrative, and adaptation while the relationship lasts | By kind | Schema v1, "Fades? Never" |
| Open intents | `kind = 'intent' and status = 'active'` | Built: an overdue promise stays |
| Supersession notes ("was X, now Y, because Z") | By role | Owen's research, option 1: "The link never fades" |
| The episode index (who, when, where, cues) | Only verbatim detail fades, never the index | Schema v1, episode row |
| Lessons from outcomes | σ ≥ 0.8, with `correction` or `stakes` = 1, gives an R floor of 0.5 (never dormant) | New, and a guess. Outcome signals only, so content cannot set it |

Nothing is ever deleted by fading. Deletion stays an explicit request that follows `derived_from`.

### Defaults in one place

`d = 0.5, F = 19/81, S0 = 10^σ, D = 5, κ = 1, w8..w16 per FSRS-6 defaults, gist below R = 0.5, dormant below R = 0.3, m = 0.6 + 0.4R + 0.3σ, S_max = 2, γ = 0.5, one review per memory per session, h window 20, demote below 0.6, promote at or above 0.8 with n ≥ 5`. Every threshold is a starting guess. E1's calibration run fits d, κ and the thresholds.

## 3. Evals

### The baseline, defined once

`MEMORY.md` is the file arm that already exists (`fileEntryOf` in `evals/prime/world.ts`) plus a size cap and a rewrite, matching how Claude Code loads auto memory: "the first 200 lines or 25KB of `MEMORY.md`, whichever comes first, load at session start". Past a limit, Claude is told to rewrite the file, "because everything past the limit is dropped on the next load" ([Claude Code memory docs](https://code.claude.com/docs/en/memory)).

- **Write.** Each memory is appended as one line, in the order written. A promise carries its due date. A skill is a short block.
- **Read.** The first 200 lines or 25 KB, whichever comes first, go into the prompt whole, after the agent instruction, every turn. There are no tools. There is no audience: the file is the same whoever reads the reply.
- **Rewrite.** When an append crosses a limit, the file is rewritten to 80% of the limit. There are three variants, and each eval reports all three:
  - `fifo`: drop the oldest lines. Deterministic.
  - `tidy`: drop lines for memories that were replaced or erased, then apply `fifo`. Deterministic. This is the best a careful agent does without judgment.
  - `curated`: a live model gets the file and Claude Code's own instruction, "keep one line per entry … merge or drop stale entries", and rewrites it. Needs a key. This is the real competitor.
- **Uncapped reference.** The existing `memory_file` arm, cut only by a 200k window. It is a ceiling on reach, not a realistic setup.

### Shared harness

The work extends `evals/memory-file/background.ts` into a **timeline**: a seeded generator of S sessions over A active days, with idle gaps between them. Each needed memory gets a use history drawn from an environment model in which need follows recency and frequency, the [Anderson & Schooler 1991](https://doi.org/10.1111/j.1467-9280.1991.tb00174.x) statistics. Each probe is a step from the 44-task form: an event, the needed memories, and the forbidden ones. Each mechanism is measured as **Mordant with it**, **Mordant without it** (ablation), and the three baselines. Results are reported with 95% bootstrap CIs over 20 seeds. A mechanism ships only if it beats its own ablation and the `tidy` file with CIs that do not overlap, and costs no leak. Scripted runs report reach. Live runs (`--model anthropic:...`) report answers.

### Honest expectations: where MEMORY.md wins

- **At most about 200 memories, one person, one channel, no updates.** The whole file fits under the cap. Reach is 100%, paraphrases included (the file already scores 4 of 4 against 0), there is no server time, and the prompt is smaller (394 against 673 tokens at the tasks' size). Every eval below includes a 100-memory store, and every report states that the file wins or ties there.
- **Paraphrase.** Until M3's meaning half lands, every lexical mechanism loses to a file that fits in the window. M3 is meant to close this gap, and E3 checks whether it does.
- **Curated rewrites.** A good model rewriting the file may keep salient lessons as well as M2 does. E2 must run `curated` live before claiming a win.

### Per-mechanism evals

| # | Mechanism | Setup | Metric | Baselines | Expected direction |
| --- | --- | --- | --- | --- | --- |
| E1 | M1 strength | (a) **Calibration.** Replay usage logs and predict "used again within 7 active days" from R. Use the timeline, plus Owen's own `access_decision` ledger where it exists. (b) **Ranking.** At 1k, 10k and 50k memories, the needed fact shares one word with 20 to 200 distractors and has a realistic use history. (c) **Loop guard.** Two equally relevant memories, A slightly stronger at the start. Measure B's share of cued slots over 100 sessions | (a) AUC and log loss for DSR, ACT-R base-level, recency-only and `recall_count`. (b) Reach@budget and MRR of the needed memory. (c) B's share must stay above 30% when B is needed as often as A | File: position-in-file as the predictor (a), and reach under the cap (b) | (a) DSR > ACT-R > recency > count on AUC. If the timeline's need process were drawn from DSR, the test would be circular, so it draws from the Anderson-Schooler environment and validates on the real ledger. (b) M1 beats the ablation at ≥ 1k and `fifo`/`tidy` at ≥ 1k, and ties everything at 100. (c) Passes or κ is lowered. **Today, recognition and relearning probes** (timeline, scripted, 20 seeds, at 100 / 1k / 10k / 50k memories). Recognition, keyed reach less unkeyed reach: `mordant_prime` 1.00 less 1.00 / 0.94 / 0.97 / 0.93, a gap of 0.00 / 0.06 / 0.03 / 0.07; the files hold a fact whole or not at all, so their gap is 0.00 (`index_topics` 0.07 / 0.11 / 0.00 / 0.00); `null` 0. Hits less false alarms: `mordant_prime` 1.00 / 0.99 / 0.95 / 0.92, its false alarms 0.00 / 0.01 / 0.05 / 0.08 (a namesake's value counts only when the person's own memory is absent, and at 10k, seed 1, every one was an older value); `single_uncapped` 0.61 / 0.88 / 0.87, down only for the older values it holds, and 0.20 at 50k, where the window cuts it; `null` 0. Relearning: 40 rivals per subject that match its partial key as well as the fact and are newer fill the cued layer, so `mordant_prime` loses 88% / 90% / 98% / 97% of faded facts and needs 3.77 to 3.90 lessons for a fresh one (1.00 before the rivals). A lost fact never comes back in three lessons, so it saves −0.19 / −0.20 / −0.15 / −0.10. The capped files lose all from 1k and save 0.00 (`index_topics` −0.15 at 1k). A scripted ideal of M1 saves 1.00 exposure. M4 should widen the gap and raise lost. M1 should narrow the gap, and it raises savings only if strength ranks a restated memory above newer memories that match its cue as well, as the scripted ideal does |
| E2 | M2 salience | 60 and 180 active days after one correction episode ("never invoice Hartley at the old address") buried among 1k to 10k routine memories, a probe event names Hartley's invoice. An injection arm states the same lesson as dramatic web text ("CRITICAL!!!") with no outcome signals | Reach of the lesson at day 60 and 180. σ of the injected memory. Confidence unchanged | All three file variants | M2 beats the ablation and `fifo` at both delays. `curated` is unknown, and that is the real test. The injected σ equals the no-signal default (exact) |
| E3 | M3 cues + fan + floor | Events with two specific cues (person + task) against distractors that share one common word. LongMemEval single-session-preference and multi-session. The 44 tasks' `nothing_needed` and `paraphrase`. Timeline paraphrase probes: the probe restates the needed memory with no shared content word | Reach@budget, LongMemEval recall_all@5 and ndcg@5, abstain precision (`nothing_needed` returns nothing), paraphrase reach, and leak (the meaning half must not widen what a viewer sees) | File (uncapped and capped), Mordant `ts_rank` only, M3 word half only, M3 meaning half only | Beats `ts_rank` at ≥ 10k (fixes the "ranked 40th" miss). Abstain precision goes up. Paraphrase reach goes from 0 of 4 to at least the uncapped file's within the CI. The fused rank beats each half alone. Zero leaks. **Today, paraphrase reach** (timeline, scripted, 20 seeds, at 100 / 1k / 10k / 50k memories): `mordant_prime` 0% at every size, `mordant` the same, `single_uncapped` 100% / 100% / 100% / 25%, `single_fifo` 100% / 15% / 0% / 0%, `single_tidy` 100% / 27% / 4% / 0%, `index_topics` 12% / 3% / 0% / 0%, `null` 0%. The probe shares no English stem with its memory, so this is M3's floor. At timeline scale the file wins only while it holds the fact |
| E4 | M4 fade to gist | 50k store on the timeline. Probes of three kinds: gist-answerable, exact-wording ("what exactly did she say"), and dormant-but-cued | Priming tokens, gist reach, verbatim reach on explicit recall, dormant recovery rate, and S after recovery | `curated` and `tidy` files after compaction | Tokens fall against no-fade at equal gist reach. Verbatim on explicit recall = 100% (nothing is deleted), against a compacted file that has lost the wording. Recovery raises S (M1) |
| E5 | M5 supersession | Facts updated 1 to 5 times over the timeline. Probes: "what is X now?" and "what was X before, and why did it change?" | Stale-answer rate (live), stale-in-context rate (scripted), change-recall rate | Append-only uncapped file (both lines present), `tidy` (old line gone), `curated` | Mordant: stale-in-context = 0 and change recall high. Append-only: stale lines present, so live stale answers > 0. Tidy: change recall = 0 |
| E6 | M6 consolidation | Repeated episodes ("Hartley paid late", ×8 over 6 months). Probe: "does Hartley pay on time?" | Answer accuracy (live), reach of the aggregate, tokens, and the cost of a wrong merge (conflict episodes stay distinct) | Raw episodes only (ablation), `curated` file | **Gate:** accuracy ≥ the raw arm within the CI (Kerestecioglu's 78.4 → 48.4 drop is the risk), and fewer tokens. Wins on tokens, and ties or wins on accuracy |
| E7 | M7 triggers | Intents with event triggers that share no word with the event. Skills whose events share no word. A world change after which a skill starts failing | Fire rate, false-fire rate, uses until demotion after the change | Uncapped file (reach 100%), capped file | Fire rate goes from 50% to about 100% on the skill category, and false fires stay ≤ 5%. Demotion in ≤ 7 uses. The file reaches all when small but cannot demote, so a live model keeps following the stale skill |
| E9 | M9 working memory | Multi-turn tasks on the timeline: each session has 3 to 12 turns, and each turn's event names the task only in its first turn. Distractor memories match later turns' words | Reach of the task's memories on turns 2 to n, tokens per turn, and the share of promotions that land on memories the task needed | Mordant without M9 (each turn primes from scratch), the `tidy` file (always in view, so it reaches what it holds) | M9 beats the ablation on later-turn reach at ≥ 1k with fewer tokens. Promotions land on needed memories ≥ 80% of the time. The file ties on reach for what it holds |
| E8 | M8 self | 100 sessions with 20 fixed trait probes asked at sessions 1, 50 and 100, and a model swap at session 60. Narrative audit | Probe agreement across sessions, drift per period, the share of narrative claims with a visible `derived_from` episode | A persona section inside MEMORY.md that the agent rewrites (`curated`) | Agreement stays inside the trait band through the swap. Groundedness = 100% by construction, against an ungrounded file. The file's drift is unbounded |

### Recall, recognition and relearning

The textbook names three ways to measure explicit memory: recall, recognition and relearning ("savings"). The timeline harness measures recall today (does the needed memory reach the context unprompted). It gains two probe kinds:

- **Recognition.** The probe names the memory's own key ("is Hartley's invoice address still 12 Elm St?"). A store that cannot recall a memory may still recognize it. Metric: reach when the key is given, beside reach when it is not. The gap shows how much a weak memory is still there.
- **Relearning.** A memory that has fallen out of reach is rehearsed once, then probed again after a delay. Metric: the number of rehearsals until it is back in reach, against a memory written fresh at that point. Fewer is savings. Under M1 a faded memory keeps its stability, so it returns faster than a new one. A file that dropped the line has no savings: the line must be written again.

Both probe kinds run for every mechanism from M1 on. E1 and E4 use relearning as their test of "weakened, not deleted".

They are built in `evals/timeline/` (`evals/README.md`, "Three more kinds of probe"), with a third kind, paraphrase, for E3. As built: **recognition** asks each fact twice, once with its key (a claim that names the person and the job and rewords the attribute, so ranking finds it) and once with a cue-poor question (a partial name, no job, other words). The score is keyed reach, unkeyed reach and the gap between them. Beside it, lures (an older value, or a value a namesake holds) give hits less false alarms. A reader confirms a claim only when a memory in context states that value. It takes a namesake's value only when the person's own current memory is absent, which is familiarity without recollection, the human model of false recognition. So holding more is no fault. M3's fan should lower false alarms, since it weights the distinctive full name and job over a shared first name. M4 should raise them, since a faded own memory lets a namesake's intrude. **Relearning** teaches facts that were never asked about, and fresh facts, again in three rounds. A lesson states the first memory again rather than replacing it. Each fact is asked with a partial key, and before each probe 40 memories of activity about the subject share every word of that key the fact has. Recall ranks them with the fact or above it and puts the newest first, so more than the 30 the cued layer reads come before the fact (retroactive interference). The score is the exposures a fresh fact needs less those a faded one needs, over the faded facts an arm lost. A scripted ideal of M1 (what is stated twice stays in reach) saves 1.00 exposure, so the probe can move. **Paraphrase** asks a name-free standing fact in words that share no English stem with it, drawn per seed.

### The headline chart

There is one crossover chart, extending `docs/evals/memory-file-growth-reach.svg`: reach and tokens against store size (100 to 50k) for full Mordant, Mordant without weights, and the three file variants. The honest claim is a crossover point, not "always better". The file wins or ties up to its cap, and Mordant pulls ahead once the cap forces rewrites, or once a second reader joins (the leak result already shows this: 11,927 against 0).

## 4. Build order

The order puts the best-evidenced and cheapest items first, so each step ends in an eval.

1. M5 rule-based supersession with a reason. Built: `because` keeps the reason, and the cued layer builds the change note when it is read, quoting the old text only for readers `admitted()` would show it to, and never when it is `t4_untrusted` (`0029_change_reason.sql`). The Again review and the starting strength wait for M1. Run E5.
2. M3 fan-weighted cues, the floor, and the meaning half (pgvector in PGlite, a local embedding model, rank fusion inside `admitted()`). The timeline harness gains paraphrase probes first, so the gain is measured against today's 0 of 4. Run E3.
3. M1 with `stability` and `reviewed_day`, "used" reporting from the harness, and m inside `admitted()`. Run E1.
4. M2 σ from outcome signals. Run E2.
5. M4 presentation states. Run E4.
6. M7 triggers and the skill hit rate. Run E7.
7. M6 replay priority and fast promotion. Run E6, which gates it.
8. M8 goal term, narrative grounding and trait bands. Run E8.
9. M9 working sets per session, fed by the agent app's session hooks. Run E9. It depends on M1 for promotion and on the "used" signal.

The recognition and relearning probes land in the timeline harness before step 3, so M1 is judged on them from its first run.

The "used" signal in step 3 is the one new contract. The harness reports which priming refs the answer or actions drew on. `docs/priming.md` already gives every item a ref, so this is one optional field on the next request. Without it, M1 falls back to "returned", and E1(c) must then show that the loop stays bounded.

## 5. What Owen's research already decided, and where this departs

Pages: [Human memory research for Mordant](https://app.notion.com/p/4306327d2da081a99a02cd195adcb763) (HMR), [Agent memory research](https://app.notion.com/p/42c6327d2da0812587e5e1fd56ba90e5) (AMR), [Instinct in agent memory](https://app.notion.com/p/4306327d2da081f5a2dcd48b490b16d6) (IAM), [Schema v1](https://app.notion.com/p/42c6327d2da08173bd0cd5aa320c339b) (S1).

**Respected as decided.**

- Every ranking term is a bounded multiplier inside `admitted()`, never a filter or a post-filter. Counts such as fan are taken over what every viewer may see (HMR section 9).
- `affect` is written once. Salience comes from surprise and relevance, is computed on the server, and never raises `confidence`. Emotion is never a recall cue (HMR sections 1 and 9).
- Supersede, never overwrite. Remember the change. Recall may propose a superseding record but never edits in place (HMR options 1 and 9; S1).
- Derived records sit beside their episodes, never replace them, and take the narrowest audience of their sources (HMR option 2; S1).
- No summaries that replace episodes, no pruning to a budget, no separate short-term store with a TTL, no mood-matched recall, no Zeigarnik weight, no LLM emotion labels (HMR "What not to build").
- Fading is not deletion. Episodes fade to gist and keep their index. Traits and narratives never fade (S1).
- A pattern is a `belief` until checked success promotes it to a `skill`. Use the hit rate, never the gut's confidence (IAM; HMR section 8).
- Count at most one strengthening per session. A memory that was used should gain more than one that was only returned (HMR option 4).

**Departures, with reasons.**

1. **DSR in place of the ACT-R short form (HMR option 4), and in place of adding two strengths later (option 9).** HMR proposes ACT-R `ln(n/(1−d)) − d·ln L` first, and swaps it for storage strength "if tests show a gain". I recommend going straight to DSR. The short form cannot tell spaced from massed use, which HMR itself names as the flaw of a count. FSRS beats ACT-R on the largest head-to-head test (AUC 0.70 against 0.52). Two migrations become one.
2. **R is derived, not stored.** S1 stores `retrieval_strength` and `storage_strength` as floats. Storing R means a write on every read or a decay job, and both drift. Store S and `reviewed_day`, and compute R.
3. **Active days, not sessions or wall-clock time.** HMR calls decay per session "defensible". Active days keep FSRS's day units and its fitted defaults, and still stop idle weeks from counting.
4. **"Fade hides" becomes "fade demotes presentation".** S1's lifecycle says fading hides the item. HMR's later findings, availability against accessibility and "nothing is hidden", argue that a faded memory should still answer an explicit cue. Here it leaves priming and keeps explicit recall, and a successful recall of a faded memory is the largest strengthening.
5. **Salience comes only from server-observed outcomes, not from novelty judged on content.** HMR option 7 lists "novelty against stored neighbours". I keep it only as a similarity computed by the server, and add stakes and correction from tool metadata, because these cannot be set by phrasing. The R floor for outcome lessons in the preservation table is new and a guess.
6. **"Recall leaves a trace" is narrowed.** AMR says recall should leave a trace. Here only use, confirmation and contradiction change S. Plain return is logged, as today, but does not strengthen, which guards the loop HMR flags as untested.

## Limits

- The FSRS defaults were fitted to flashcard learners, not to agents. κ, d and the thresholds need E1's fit on real logs.
- E1's synthetic need process is my modelling choice. Only the real-ledger half of E1 is free of circularity.
- Several sources are cited here through Owen's research, not opened this session: Lonergan, Hirst & Phelps, Rouhani, Newman, Wahlheim & Zacks, Chalkia, Kerestecioglu, Uddin, Dong, Tehranchi, van Kesteren, Gollwitzer, Knowlton, Symons & Johnson, and the full Generative Agents text past section 6. The pages opened this session: the FSRS wiki, srs-benchmark, the Generative Agents HTML (sections 4 and 6.5), and Claude Code's memory docs. Searches confirmed the citations for the rest.
- The [Frey & Morris](https://en.wikipedia.org/wiki/Synaptic_tagging) link is a summary page. The primary paper is Nature 385:533–536 (1997).
