#!/usr/bin/env node
import { parseArgs } from "node:util";
import { createContext } from "./context.js";
import { verifyLedger } from "./services/ledger.js";

const usage = `mordant <command>

  migrate                         Apply database migrations and exit
  verify-ledger <tenant-id>       Check a tenant's hash-chained event log
  tenants                         List tenants and their plans

Environment: DATABASE_URL or DATA_DIR (see README).`;

const { positionals } = parseArgs({ allowPositionals: true, options: {} });
const [cmd, arg] = positionals;
if (!cmd || cmd === "help") {
  console.log(usage);
  process.exit(0);
}

const ctx = await createContext();
try {
  switch (cmd) {
    case "migrate":
      console.log("migrations applied");
      break;
    case "verify-ledger": {
      if (!arg) throw new Error("tenant id required");
      const broken = await verifyLedger(ctx.db, arg);
      console.log(broken === null ? "ledger intact" : `ledger broken at seq ${broken}`);
      process.exitCode = broken === null ? 0 : 2;
      break;
    }
    case "tenants":
      console.table(await ctx.db.query("select id, name, plan, created_at from tenant order by created_at"));
      break;
    default:
      console.error(usage);
      process.exitCode = 1;
  }
} finally {
  await ctx.db.close();
}
