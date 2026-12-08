import { loadConfig, type Config } from "./config.js";
import { openDb, type Db } from "./db/index.js";
import { Accounts } from "./services/accounts.js";
import { Billing } from "./services/billing.js";
import { Memories } from "./services/memory.js";

export type Ctx = { config: Config; db: Db; accounts: Accounts; memories: Memories; billing: Billing };

export async function createContext(opts: { config?: Config; inMemory?: boolean } = {}): Promise<Ctx> {
  const config = opts.config ?? loadConfig();
  const db = await openDb({ databaseUrl: config.databaseUrl, dataDir: config.dataDir, inMemory: opts.inMemory });
  return {
    config,
    db,
    accounts: new Accounts(db, config),
    memories: new Memories(db),
    billing: new Billing(db, config),
  };
}
