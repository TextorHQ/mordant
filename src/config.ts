import { z } from "zod";

const Env = z.object({
  PORT: z.coerce.number().int().default(8080),
  /** "self_hosted" runs without billing and unlimited plans. "hosted" enables sign-up and Stripe plans. */
  MORDANT_MODE: z.enum(["self_hosted", "hosted"]).default("self_hosted"),
  /** Postgres URL. When unset, Mordant runs embedded Postgres (PGlite) in DATA_DIR. */
  DATABASE_URL: z.string().optional(),
  DATA_DIR: z.string().default("./data"),
  /**
   * Who may sign up. "first_user" lets only the first account in (the admin), then closes.
   * "open" lets anyone create an account. "closed" turns sign-up off.
   */
  SIGNUP: z.enum(["first_user", "open", "closed"]).optional(),
  PUBLIC_URL: z.string().url().optional(),
  /** How many reverse proxies sit in front of Mordant. Their X-Forwarded-For entries are trusted. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PRICE_PRO: z.string().optional(),
  STRIPE_PRICE_TEAM: z.string().optional(),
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
  /**
   * Sign-in through an OpenID Connect provider (Treadle, Keycloak, Okta, Entra). The issuer's discovery document
   * says the rest. All three of issuer, client id and client secret are needed to turn it on.
   */
  OIDC_ISSUER: z.string().url().optional(),
  OIDC_CLIENT_ID: z.string().min(1).optional(),
  OIDC_CLIENT_SECRET: z.string().min(1).optional(),
  /** When set, only a token for this organization signs in. */
  OIDC_ORG_ID: z.string().min(1).optional(),
  /** The ID token claim that matches a SCIM user's externalId. Entra needs "oid". */
  OIDC_SCIM_CLAIM: z.string().min(1).default("sub"),
  /**
   * The ID token claim that says a person is an admin of their organization. Read once, when an admin ties a
   * tenant to an organization on a server that serves many. Never read at an ordinary sign-in.
   */
  OIDC_ADMIN_CLAIM: z.string().min(1).default("org_admin"),
  /**
   * Pages that may show Mordant's /embed in a frame, as origins (scheme://host[:port]), comma-separated. With none
   * set, nothing may frame it.
   */
  MORDANT_EMBED_ORIGINS: z.string().default("").transform(embedOrigins),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

/** Parses a list of origins. Each is scheme://host[:port] with no path and no wildcard, or the whole value is refused. */
export function embedOrigins(list: string, ctx: z.RefinementCtx): string[] {
  const out: string[] = [];
  for (const raw of list.split(",").map((s) => s.trim()).filter(Boolean)) {
    const origin = (() => {
      try {
        const u = new URL(raw);
        return ["http:", "https:"].includes(u.protocol) && u.origin === raw && !raw.includes("*") ? u.origin : null;
      } catch {
        return null;
      }
    })();
    if (!origin) {
      ctx.addIssue({ code: "custom", message: `"${raw}" is not an origin. Write it as scheme://host or scheme://host:port, with no path and no wildcard` });
      return z.NEVER;
    }
    if (!out.includes(origin)) out.push(origin);
  }
  return out;
}

export type Config = {
  port: number;
  mode: "self_hosted" | "hosted";
  databaseUrl: string | undefined;
  dataDir: string;
  signup: "first_user" | "open" | "closed";
  publicUrl: string;
  trustProxy: number;
  thinkerModel: string | undefined;
  mediaMaxBytes: number;
  /** The pages that may frame /embed. Empty means none. */
  embedOrigins: string[];
  /** Present on a copy that serves one person on their own machine. */
  local: { idleMinutes: number; bootstrapSecret: string | undefined } | undefined;
  /** Present when sign-in through an outside provider is on. */
  oidc: { issuer: string; clientId: string; clientSecret: string; orgId: string | undefined; scimClaim: string; adminClaim: string } | undefined;
  stripe:
    | { secretKey: string; webhookSecret: string; prices: { pro?: string; team?: string } }
    | undefined;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = Env.parse(env);
  const stripe =
    e.STRIPE_SECRET_KEY && e.STRIPE_WEBHOOK_SECRET
      ? {
          secretKey: e.STRIPE_SECRET_KEY,
          webhookSecret: e.STRIPE_WEBHOOK_SECRET,
          prices: { pro: e.STRIPE_PRICE_PRO, team: e.STRIPE_PRICE_TEAM },
        }
      : undefined;
  if (e.MORDANT_BOOTSTRAP_SECRET && !e.MORDANT_LOCAL) throw new Error("MORDANT_BOOTSTRAP_SECRET works only in local mode");
  const given = [e.OIDC_ISSUER, e.OIDC_CLIENT_ID, e.OIDC_CLIENT_SECRET].filter(Boolean).length;
  if (given > 0 && given < 3) throw new Error("OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET must all be set, or none of them");
  if (e.OIDC_ORG_ID && e.MORDANT_MODE === "hosted") {
    throw new Error("OIDC_ORG_ID is for a server with one organization; with MORDANT_MODE=hosted each account's admin connects its own organization");
  }
  const oidc =
    e.OIDC_ISSUER && e.OIDC_CLIENT_ID && e.OIDC_CLIENT_SECRET
      ? { issuer: e.OIDC_ISSUER, clientId: e.OIDC_CLIENT_ID, clientSecret: e.OIDC_CLIENT_SECRET, orgId: e.OIDC_ORG_ID, scimClaim: e.OIDC_SCIM_CLAIM, adminClaim: e.OIDC_ADMIN_CLAIM }
      : undefined;
  return {
    port: e.PORT,
    mode: e.MORDANT_MODE,
    databaseUrl: e.DATABASE_URL,
    dataDir: e.DATA_DIR,
    signup: e.SIGNUP ?? (e.MORDANT_MODE === "hosted" ? "open" : "first_user"),
    publicUrl: e.PUBLIC_URL ?? `http://localhost:${e.PORT}`,
    trustProxy: e.TRUST_PROXY,
    thinkerModel: e.MORDANT_THINKER_MODEL,
    mediaMaxBytes: e.MORDANT_MEDIA_MAX_MB * 1024 * 1024,
    embedOrigins: e.MORDANT_EMBED_ORIGINS,
    local: e.MORDANT_LOCAL ? { idleMinutes: e.MORDANT_IDLE_MINUTES, bootstrapSecret: e.MORDANT_BOOTSTRAP_SECRET } : undefined,
    oidc,
    stripe,
  };
}
