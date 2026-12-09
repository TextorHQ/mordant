import { loadConfig, type Config } from "./config.js";
import { openDb, type Db } from "./db/index.js";
import { Accounts } from "./services/accounts.js";
import { Billing } from "./services/billing.js";
import { Memories } from "./services/memory.js";
import { OAuth } from "./services/oauth.js";
import { Reflection } from "./services/reflect.js";
import { claudeThinker, type Thinker } from "./services/thinker.js";

export type Ctx = { config: Config; db: Db; accounts: Accounts; memories: Memories; reflection: Reflection; billing: Billing; oauth: OAuth };

export async function createContext(opts: { config?: Config; inMemory?: boolean; thinker?: Thinker | null } = {}): Promise<Ctx> {
  const config = opts.config ?? loadConfig();
  const db = await openDb({ databaseUrl: config.databaseUrl, dataDir: config.dataDir, inMemory: opts.inMemory });
  const accounts = new Accounts(db, config);
  const memories = new Memories(db);
  // A thinker is opt-in: nothing a person says leaves the server unless the operator names a model.
  const thinker = opts.thinker !== undefined ? opts.thinker : config.thinkerModel ? claudeThinker(config.thinkerModel) : null;
  return {
    config,
    db,
    accounts,
    memories,
    reflection: new Reflection(memories, thinker),
    billing: new Billing(db, config),
    oauth: new OAuth(db, config, accounts),
  };
}
