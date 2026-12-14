import { loadConfig, type Config } from "./config.js";
import { openDb, type Db } from "./db/index.js";
import { Accounts } from "./services/accounts.js";
import { join } from "node:path";
import { fileMediaStore, memoryMediaStore, type MediaStore } from "./services/media.js";
import { SharedMinds } from "./services/minds.js";
import { embedderFor, type Embedder } from "./encode/embedder.js";
import { Embedding } from "./encode/embedding.js";
import { claudeConsolidator, type Consolidator } from "./services/consolidator.js";

export type Ctx = { config: Config; db: Db; media: MediaStore; accounts: Accounts; consolidator: Consolidator | null; minds: SharedMinds; embedding: Embedding };

export async function createContext(opts: { config?: Config; inMemory?: boolean; consolidator?: Consolidator | null; media?: MediaStore; embedder?: Embedder | null } = {}): Promise<Ctx> {
  const config = opts.config ?? loadConfig();
  const db = await openDb({ dataDir: config.dataDir, inMemory: opts.inMemory });
  const accounts = new Accounts(db);
  // Files sit beside the database. A server that keeps nothing on disk keeps them in memory too.
  const store = opts.media ?? (opts.inMemory ? memoryMediaStore() : fileMediaStore(join(config.dataDir, "media")));
  // A consolidator is opt-in: nothing a person says leaves the server unless the operator names a model.
  const consolidator = opts.consolidator !== undefined ? opts.consolidator : config.consolidatorModel ? claudeConsolidator(config.consolidatorModel) : null;
  const embedding = new Embedding(db, opts.embedder !== undefined ? opts.embedder : embedderFor(config.embedding));
  // The server of a person's own machine keeps vectors current. A context made by a test or an eval makes none unless asked.
  if (config.local) embedding.start();
  return {
    config,
    db,
    media: store,
    accounts,
    consolidator,
    minds: new SharedMinds(db),
    embedding,
  };
}
