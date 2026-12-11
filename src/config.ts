import { z } from "zod";

const Env = z.object({
  PORT: z.coerce.number().int().default(8080),
  DATA_DIR: z.string().default("./data"),
  /**
   * Who may make an account. "first_user" lets only the first account in (the owner), then closes.
   * "open" lets anyone create one, which only tests need. "closed" turns it off.
   */
  SIGNUP: z.enum(["first_user", "open", "closed"]).default("first_user"),
  /**
   * The Claude model that pulls ideas out of a ramble right away, such as "claude-opus-5-5". Unset, no ramble
   * leaves the server and a connected agent consolidates. The key is read from ANTHROPIC_API_KEY.
   */
  MORDANT_THINKER_MODEL: z.string().min(1).optional(),
  /** The largest file a memory can hold, in megabytes. Files are kept in DATA_DIR/media. */
  MORDANT_MEDIA_MAX_MB: z.coerce.number().int().min(1).max(1024).default(25),
  /**
   * Set by the `mordant` command for a copy on a person's own machine. It listens on this machine only,
   * makes its owner by itself, and keeps a record of the running server in DATA_DIR.
   */
  MORDANT_LOCAL: z.literal("1").optional(),
  /** A local copy stops after this many minutes with no request. 0 keeps it running. */
  MORDANT_IDLE_MINUTES: z.coerce.number().min(0).default(30),
  /**
   * For an app that starts a local copy as its child. It trades this secret for an owner session at
   * POST /v1/auth/bootstrap. Local mode only, and at least 32 characters. See docs/child-process.md.
   */
  MORDANT_BOOTSTRAP_SECRET: z.string().min(32, "MORDANT_BOOTSTRAP_SECRET must be at least 32 characters").optional(),
});

export type Config = {
  port: number;
  dataDir: string;
  signup: "first_user" | "open" | "closed";
  thinkerModel: string | undefined;
  mediaMaxBytes: number;
  /** Present on a copy that serves one person on their own machine. */
  local: { idleMinutes: number; bootstrapSecret: string | undefined } | undefined;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = Env.parse(env);
  if (e.MORDANT_BOOTSTRAP_SECRET && !e.MORDANT_LOCAL) throw new Error("MORDANT_BOOTSTRAP_SECRET works only in local mode");
  return {
    port: e.PORT,
    dataDir: e.DATA_DIR,
    signup: e.SIGNUP,
    thinkerModel: e.MORDANT_THINKER_MODEL,
    mediaMaxBytes: e.MORDANT_MEDIA_MAX_MB * 1024 * 1024,
    local: e.MORDANT_LOCAL ? { idleMinutes: e.MORDANT_IDLE_MINUTES, bootstrapSecret: e.MORDANT_BOOTSTRAP_SECRET } : undefined,
  };
}
