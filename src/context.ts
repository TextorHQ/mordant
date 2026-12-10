import { loadConfig, type Config } from "./config.js";
import { openDb, type Db } from "./db/index.js";
import { Accounts } from "./services/accounts.js";
import { Billing } from "./services/billing.js";
import { Directory } from "./services/directory.js";
import { Dreaming } from "./services/dreaming.js";
import { join } from "node:path";
import { fileMediaStore, memoryMediaStore, type MediaStore } from "./services/media.js";
import { Memories } from "./services/memory.js";
import { SharedMinds } from "./services/minds.js";
import { OAuth } from "./services/oauth.js";
import { Oidc } from "./services/oidc.js";
import { Reflection } from "./services/reflect.js";
import { claudeThinker, type Thinker } from "./services/thinker.js";

export type Ctx = { config: Config; db: Db; accounts: Accounts; memories: Memories; minds: SharedMinds; dreaming: Dreaming; reflection: Reflection; billing: Billing; oauth: OAuth; directory: Directory; oidc: Oidc | null };

export async function createContext(opts: { config?: Config; inMemory?: boolean; thinker?: Thinker | null; media?: MediaStore } = {}): Promise<Ctx> {
  const config = opts.config ?? loadConfig();
  const db = await openDb({ databaseUrl: config.databaseUrl, dataDir: config.dataDir, inMemory: opts.inMemory });
  const accounts = new Accounts(db, config);
  // Files sit beside the database. A server that keeps nothing on disk keeps them in memory too.
  const store = opts.media ?? (opts.inMemory ? memoryMediaStore() : fileMediaStore(join(config.dataDir, "media")));
  const memories = new Memories(db, { store, maxBytes: config.mediaMaxBytes });
  // A thinker is opt-in: nothing a person says leaves the server unless the operator names a model.
  const thinker = opts.thinker !== undefined ? opts.thinker : config.thinkerModel ? claudeThinker(config.thinkerModel) : null;
  return {
    config,
    db,
    accounts,
    memories,
    minds: new SharedMinds(db),
    dreaming: new Dreaming(db),
    reflection: new Reflection(memories, thinker),
    billing: new Billing(db, config),
    oauth: new OAuth(db, config, accounts),
    directory: new Directory(db, config),
    oidc: config.oidc ? new Oidc(db, config, accounts) : null,
  };
}
