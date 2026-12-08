import { serve } from "@hono/node-server";
import { createContext } from "./context.js";
import { createApp } from "./http/app.js";
import { VERSION } from "./version.js";

const ctx = await createContext();
const app = createApp(ctx);
const server = serve({ fetch: app.fetch, port: ctx.config.port, hostname: "0.0.0.0" }, (info) => {
  const db = ctx.config.databaseUrl ? "postgres" : `embedded (${ctx.config.dataDir})`;
  console.log(`mordant ${VERSION} listening on :${info.port} mode=${ctx.config.mode} db=${db} signup=${ctx.config.signup}`);
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close();
    void ctx.db.close().finally(() => process.exit(0));
  });
}
