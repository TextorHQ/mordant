import type { Queryable } from "../../src/db/index.js";

/**
 * Whether `text` holds a word that a recall with `query` would match. It asks the database the question recall asks:
 * the query's words are stemmed, stop words are dropped, and any one word is enough.
 */
export async function sharesWord(db: Queryable, text: string, query: string): Promise<boolean> {
  const [row] = await db.query<{ hit: boolean | null }>(
    `select to_tsvector('english', $1) @@ (case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end) as hit
     from (select plainto_tsquery('english', $2) as q) words`,
    [text, query],
  );
  return row?.hit === true;
}
