import type { Ctx } from "../context.js";
import { fade } from "../store/fade.js";

/** The sleep job runs once a short while after start-up, then every six hours. */
const SLEEP_FIRST_MS = 60_000;
const SLEEP_EVERY_MS = 6 * 3_600_000;

/**
 * The scheduled job: it fades files nothing has touched for a long time. It deletes nothing. A failure is logged and
 * the server carries on. The timers are unref'd, so they never keep a local copy awake past its idle shutdown.
 * Returns the function that stops it.
 */
export function startSleeping(ctx: Pick<Ctx, "db">): () => void {
  let stopped = false;
  const sleep = () => stopped ? undefined : fade(ctx).then(
    (r) => { if (r.faded) console.log(`dreaming: faded ${r.faded} ${r.faded === 1 ? "file" : "files"}`); },
    (err) => console.error("dreaming failed:", err),
  );
  const timers = [setTimeout(sleep, SLEEP_FIRST_MS).unref(), setInterval(sleep, SLEEP_EVERY_MS).unref()];
  return () => {
    stopped = true;
    for (const t of timers) clearTimeout(t);
  };
}
