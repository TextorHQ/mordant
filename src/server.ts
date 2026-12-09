import { startServer } from "./serve.js";

const running = await startServer();
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => void running?.close().finally(() => process.exit(0)));
}
