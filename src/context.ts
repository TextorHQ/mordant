import { loadConfig, type Config } from "./config.js";
import { openDb, type Db } from "./db/index.js";
import { Accounts } from "./services/accounts.js";
import { join } from "node:path";
import { fileMediaStore, memoryMediaStore, type MediaStore } from "./services/media.js";
import { Memories } from "./services/memory.js";
import { SharedMinds } from "./services/minds.js";
import { claudeThinker, type Thinker } from "./services/thinker.js";

export type Ctx = { config: Config; db: Db; media: MediaStore; accounts: Accounts; thinker: Thinker | null; memories: Memories; minds: SharedMinds };

export async function createContext(opts: { config?: Config; inMemory?: boolean; thinker?: Thinker | null; media?: MediaStore } = {}): Promise<Ctx> {
  const config = opts.config ?? loadConfig();
  const db = await openDb({ dataDir: config.dataDir, inMemory: opts.inMemory });
  const accounts = new Accounts(db);
  // Files sit beside the database. A server that keeps nothing on disk keeps them in memory too.
  const store = opts.media ?? (opts.inMemory ? memoryMediaStore() : fileMediaStore(join(config.dataDir, "media")));
  const memories = new Memories(db, { store, maxBytes: config.mediaMaxBytes });
  // A thinker is opt-in: nothing a person says leaves the server unless the operator names a model.
  const thinker = opts.thinker !== undefined ? opts.thinker : config.thinkerModel ? claudeThinker(config.thinkerModel) : null;
  return {
    config,
    db,
    media: store,
    accounts,
    thinker,
    memories,
    minds: new SharedMinds(db),
  };
}
