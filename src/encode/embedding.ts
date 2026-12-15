import type { Db, Queryable } from "../db/index.js";
import { DIMS, EmbeddingRuntimeUnavailable, contentHash, embeddingText, type Embedder, type Embedding as Vector } from "./embedder.js";

/** A vector as pgvector reads it. */
const literal = (v: Float32Array) => `[${v.join(",")}]`;

/** How many memories one pass embeds and writes. One transaction each, so a stop loses at most one batch. */
const BATCH = 32;

/** After a failed pass, the next one waits this long, so no network does not mean a retry on every commit. */
export const RETRY_AFTER_MS = 60_000;

const QUERY_FAILED = "the embedding model did not answer a query, so recall ranks by words alone for a minute.";

/**
 * Keeps `memory_embedding` current: every memory that is not erased has a vector of the embedder's model.
 * A memory with no row, or with a row of another model, is stale, and the stale ones are the queue. So a memory made
 * by any path is covered, a store from before this change fills in as the first pass, and changing the model re-embeds
 * everything, with no list kept anywhere that could fall out of step. A pass runs after the write commits, never
 * inside its transaction, so the write does not wait for the model.
 *
 * The first pass reads the whole store. After it, a pass reads only memories past a high-water mark on
 * `memory_record.seq`, the commit order, so the cost of a write does not grow with the store.
 */
export class Embedding {
  private pass: Promise<number> | undefined;
  private again = false;
  private closed = false;
  /** The close did not wait for the pass, so the pass must not touch the database it finds closed. */
  private abandoned = false;
  private watching = false;
  /**
   * This context keeps vectors: it started the pass or ran one. Only then does a query get a vector, so a test or an
   * eval that never asks for vectors recalls by words alone and never loads the model.
   */
  private keeping = false;
  /** Set while a failure streak lasts: when to try again, and that the streak has been reported. */
  private retryAt = 0;
  private failing = false;
  /** The runtime is missing: embeddings stay off for this run, as if the embedder were off. */
  private unavailable = false;
  /**
   * Every memory with a `seq` up to this one has a vector of the embedder's model or is erased, and erased is final.
   * It starts at 0, so the first pass of each run, and of each model, reads the whole store.
   */
  private through = "0";

  constructor(private db: Db, readonly embedder: Embedder | null, private report: (message: string) => void = (m) => console.error(m)) {}

  /**
   * Embeds what is stale now, and again after each commit that wrote a memory. Starting is the one scan for the
   * backfill of an older store: a read-only transaction never looks at the queue. The database waits for the batch
   * under way before it closes, but not for a model that is still loading.
   */
  start() {
    if (!this.embedder || this.watching) return;
    this.watching = true;
    this.db.watch({
      committed: (wroteMemory) => {
        if (wroteMemory) void this.drain();
      },
      closing: async () => {
        this.closed = true;
        // A first download cannot be stopped, so it must not hold the data folder. The pass ends alone and writes nothing.
        if (this.embedder?.loading) this.abandoned = true;
        else await this.pass;
      },
    });
    void this.drain();
    // With the weights on disk, the model loads now, so the first recall after a start ranks by meaning too.
    this.embedder.warm?.();
  }

  /**
   * Embeds every stale memory and resolves to how many it did. Calls that overlap share one pass, and a commit during
   * a pass makes it look once more. A failure, such as no network for the first download, ends the pass and is
   * reported once per streak. The next commit after a minute tries again, and what was written stays. A missing
   * runtime is reported once and turns embeddings off.
   */
  drain(): Promise<number> {
    if (!this.embedder || this.closed || this.unavailable) return Promise.resolve(0);
    this.keeping = true;
    if (this.pass) {
      this.again = true;
      return this.pass;
    }
    if (Date.now() < this.retryAt) return Promise.resolve(0);
    const run = async () => {
      let done = 0;
      try {
        do {
          this.again = false;
          // A short batch reached the end of the store. A memory committed since then has set `again`.
          let n: number;
          do {
            n = await this.embedBatch(this.embedder!);
            done += n;
          } while (n === BATCH && !this.closed);
        } while (this.again && !this.closed);
        this.failing = false;
        this.retryAt = 0;
      } catch (err) {
        this.fail(err, `embedding stopped, ${done} done. It tries again at a write after a minute.`);
      }
      return done;
    };
    this.pass = run().finally(() => (this.pass = undefined));
    return this.pass;
  }

  /** A failed pass or a failed query embedding: a missing runtime turns embeddings off, any other failure waits out the retry minute. */
  private fail(err: unknown, what: string) {
    if (this.abandoned) return;
    if (err instanceof EmbeddingRuntimeUnavailable) {
      this.unavailable = true;
      this.report(`Mordant: embeddings are off: the embedding runtime is not installed. ${err.message}. See docs/local.md to add it.`);
      return;
    }
    this.retryAt = Date.now() + RETRY_AFTER_MS;
    if (!this.failing) {
      this.failing = true;
      this.report(`Mordant: ${what} ${err instanceof Error ? err.message : err}`);
    }
  }

  /**
   * The vector of a recall's query, or null when recall should rank by words alone: no embedder, a runtime that is
   * missing, a context that keeps no vectors, a failure in the last minute, no words, or a model that has not loaded. A recall never waits for a load,
   * so the first one starts it in the background and answers at once.
   */
  async forQuery(text: string): Promise<Vector | null> {
    const embedder = this.embedder;
    if (!embedder || !this.keeping || this.closed || this.unavailable || Date.now() < this.retryAt || !text.trim()) return null;
    if (embedder.loaded === false) {
      if (!embedder.loading) embedder.embed([text]).catch((err) => this.fail(err, QUERY_FAILED));
      return null;
    }
    try {
      const [vector] = await embedder.embed([text]);
      return { model: embedder.model, vector: vector!, floor: embedder.floor };
    } catch (err) {
      this.fail(err, QUERY_FAILED);
      return null;
    }
  }

  /** How many memories have no vector of this embedder's model. */
  async pending(q: Queryable = this.db): Promise<number> {
    if (!this.embedder || this.unavailable) return 0;
    const [r] = await q.query<{ n: number }>(
      `select count(*)::int as n from memory_record m
       where m.status <> 'erased' and not exists (select 1 from memory_embedding e where e.memory_id = m.id and e.model = $1)`,
      [this.embedder.model],
    );
    return r!.n;
  }

  private async embedBatch(embedder: Embedder): Promise<number> {
    // Read before the batch. Queries run one at a time and a transaction never interleaves, so every memory up to
    // `top` is visible to the batch query. A memory committed between the two has a larger seq and stays past the mark.
    const top = (await this.db.query<{ top: string }>("select coalesce(max(seq), 0)::text as top from memory_record"))[0]!.top;
    const rows = await this.db.query<{ id: string; seq: string; tenant_id: string; gist: string; cues: string[] }>(
      `select m.id, m.seq::text as seq, m.tenant_id, m.content_text as gist,
              coalesce((select array_agg(c.value order by c.value) from memory_cue c where c.memory_id = m.id and c.origin <> 'observed'), '{}') as cues
       from memory_record m
       where m.seq > $3 and m.status <> 'erased' and not exists (select 1 from memory_embedding e where e.memory_id = m.id and e.model = $1)
       order by m.seq limit $2`,
      [embedder.model, BATCH, this.through],
    );
    // A short batch holds every stale memory up to `top`, so once it is written nothing at or below `top` is stale.
    const through = rows.length < BATCH ? top : rows.at(-1)!.seq;
    if (!rows.length) {
      this.through = through;
      return 0;
    }
    const texts = rows.map((r) => embeddingText(r.gist, r.cues));
    const vectors = await embedder.embed(texts);
    if (this.abandoned) return 0;
    // Erased while the model ran: the join drops it, so a forgotten memory never gets a vector back.
    await this.db.tx((q) =>
      q.query(
        `insert into memory_embedding (memory_id, tenant_id, model, content_hash, embedding)
         select m.id, m.tenant_id, $2, i.hash, i.v::vector
         from unnest($1::uuid[], $3::text[], $4::text[]) as i(id, hash, v)
         join memory_record m on m.id = i.id and m.status <> 'erased'
         on conflict (memory_id) do update
           set model = excluded.model, content_hash = excluded.content_hash, embedding = excluded.embedding, embedded_at = now()`,
        [rows.map((r) => r.id), embedder.model, texts.map((t) => contentHash(embedder.model, t)), vectors.map(literal)],
      ),
    );
    this.through = through;
    return rows.length;
  }
}

/**
 * The memories nearest to a query, among `ids`, by cosine distance. The model comes from the query's own embedding,
 * and only vectors of that model are read, so vectors of two models never meet in one query.
 *
 * The HNSW index filters after it searches, so with a long `ids` it can return fewer than `limit` rows, or none. Do
 * not call with an admitted id set larger than ef_search; M3b must use iterative_scan=strict_order or exact cosine
 * over the admitted set.
 */
export async function nearest(q: Queryable, query: Vector, ids: string[], limit: number) {
  if (query.vector.length !== DIMS) throw new Error(`a query vector has ${DIMS} numbers, not ${query.vector.length}`);
  return await q.query<{ id: string; distance: number }>(
    `select memory_id as id, embedding <=> $1::vector as distance from memory_embedding
     where model = $2 and memory_id = any($3::uuid[]) order by distance limit $4`,
    [literal(query.vector), query.model, ids, limit],
  );
}
