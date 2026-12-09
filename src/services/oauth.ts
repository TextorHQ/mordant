import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/index.js";
import { ACTIONS, BadRequest, GrantDetails } from "../domain.js";
import { requireAdmin, type Accounts, type Person } from "./accounts.js";
import { fetchClientDocument } from "./client-document.js";
import { newToken, sha256 } from "./crypto.js";
import { appendEvent } from "./ledger.js";
import { inChannel } from "./roles.js";

/** An error the OAuth endpoints answer with, by its RFC 6749 code. */
export class OAuthError extends Error {
  constructor(
    public code: "invalid_request" | "invalid_client" | "invalid_grant" | "unsupported_grant_type" | "invalid_client_metadata" | "invalid_redirect_uri",
    message: string,
  ) {
    super(message);
  }
}

export const SCOPE = "memory";
const CODE_SECONDS = 60;
const ACCESS_SECONDS = 3600;
const DOCUMENT_CACHE_MS = 10 * 60 * 1000;

type Client = { id: string; name: string; redirectUris: string[] };

/** What a client sends to the authorization endpoint (OAuth 2.1: code flow with S256 PKCE only). */
export const AuthorizeRequest = z.object({
  response_type: z.literal("code"),
  client_id: z.string().min(1).max(2000),
  redirect_uri: z.string().url().max(2000),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
  code_challenge_method: z.literal("S256"),
  state: z.string().max(2000).optional(),
  scope: z.string().max(500).optional(),
  resource: z.string().max(2000).optional(),
});
export type AuthorizeRequest = z.infer<typeof AuthorizeRequest>;

export const Approval = z.object({
  request: AuthorizeRequest,
  /** An agent the person already has, or leave out to make a new one named `agent_name`. */
  agent_id: z.string().uuid().optional(),
  agent_name: z.string().trim().min(1).max(120).optional(),
  actions: z.array(z.enum(ACTIONS)).min(1).default(["recall", "remember"]),
});

const Registration = z.object({
  redirect_uris: z.array(z.string().url().max(2000)).min(1).max(10),
  client_name: z.string().trim().min(1).max(120).optional(),
});

const ClientDocument = z.object({
  client_id: z.string(),
  client_name: z.string().trim().min(1).max(120).optional(),
  redirect_uris: z.array(z.string().url().max(2000)).min(1).max(20),
});

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const isLoopback = (u: URL) => u.protocol === "http:" && LOOPBACK.has(u.hostname);

/** A redirect must be HTTPS, or plain HTTP to this same machine (native apps, RFC 8252). */
function usableRedirect(uri: string): boolean {
  const u = new URL(uri);
  return !u.hash && (u.protocol === "https:" || isLoopback(u));
}

/** Exact match, except a loopback redirect may use any port (RFC 8252 section 7.3). */
function sameRedirect(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  const a = new URL(registered);
  const b = new URL(asked);
  return isLoopback(a) && isLoopback(b) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

/** A client that names itself by URL: HTTPS, with a path, nothing hidden in it. */
function isDocumentUrl(clientId: string): boolean {
  try {
    const u = new URL(clientId);
    return u.protocol === "https:" && u.pathname !== "/" && !u.hash && !u.username && !u.password;
  } catch {
    return false;
  }
}

export class OAuth {
  private documents = new Map<string, { client: Client; until: number }>();

  constructor(
    private db: Db,
    private config: Config,
    private accounts: Accounts,
    private fetchDocument: (url: string) => Promise<unknown> = fetchClientDocument,
  ) {}

  get issuer() {
    return this.config.publicUrl.replace(/\/+$/, "");
  }
  /** The MCP server's own name. Tokens are only ever good here. */
  get resource() {
    return `${this.issuer}/mcp`;
  }
  get resourceMetadataUrl() {
    return `${this.issuer}/.well-known/oauth-protected-resource/mcp`;
  }

  /** RFC 9728: tells a client which server signs people in for /mcp. */
  resourceMetadata() {
    return {
      resource: this.resource,
      authorization_servers: [this.issuer],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ["header"],
      resource_name: "Mordant",
    };
  }

  /** RFC 8414: where and how to sign in. */
  serverMetadata() {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}/oauth/authorize`,
      token_endpoint: `${this.issuer}/oauth/token`,
      registration_endpoint: `${this.issuer}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [SCOPE],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    };
  }

  /** Dynamic Client Registration (RFC 7591), for clients that can't name themselves by URL. Public clients only. */
  async register(raw: unknown) {
    const parsed = Registration.safeParse(raw);
    if (!parsed.success) throw new OAuthError("invalid_client_metadata", "redirect_uris is required");
    if (!parsed.data.redirect_uris.every(usableRedirect)) {
      throw new OAuthError("invalid_redirect_uri", "redirect URIs must use https, or http on localhost");
    }
    const id = newToken("mdt_client").token;
    const name = parsed.data.client_name ?? "Unnamed client";
    await this.db.query("insert into oauth_client (id, name, redirect_uris) values ($1, $2, $3)", [
      id, name, JSON.stringify(parsed.data.redirect_uris),
    ]);
    return {
      client_id: id,
      client_name: name,
      redirect_uris: parsed.data.redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  private async client(clientId: string): Promise<Client> {
    if (!isDocumentUrl(clientId)) {
      const [row] = await this.db.query<{ id: string; name: string; redirect_uris: string[] }>(
        "select id, name, redirect_uris from oauth_client where id = $1",
        [clientId],
      );
      if (!row) throw new OAuthError("invalid_client", "unknown client");
      return { id: row.id, name: row.name, redirectUris: row.redirect_uris };
    }
    const cached = this.documents.get(clientId);
    if (cached && cached.until > Date.now()) return cached.client;
    let doc: z.infer<typeof ClientDocument>;
    try {
      doc = ClientDocument.parse(await this.fetchDocument(clientId));
    } catch (e) {
      throw new OAuthError("invalid_client", `could not read the client metadata document: ${e instanceof Error ? e.message : "error"}`);
    }
    if (doc.client_id !== clientId) throw new OAuthError("invalid_client", "the client metadata document names a different client_id");
    const client = { id: clientId, name: doc.client_name ?? new URL(clientId).hostname, redirectUris: doc.redirect_uris.filter(usableRedirect) };
    if (this.documents.size >= 500) this.documents.clear();
    this.documents.set(clientId, { client, until: Date.now() + DOCUMENT_CACHE_MS });
    return client;
  }

  /**
   * Checks an authorization request and says who is asking. Nothing is ever sent to a
   * redirect URI until the client and that URI have passed this check.
   */
  async describe(raw: unknown) {
    const parsed = AuthorizeRequest.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequest(`this sign-in link is not valid: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
    }
    const request = parsed.data;
    let client: Client;
    try {
      client = await this.client(request.client_id);
    } catch (e) {
      if (e instanceof OAuthError) throw new BadRequest(e.message);
      throw e;
    }
    if (!client.redirectUris.some((r) => sameRedirect(r, request.redirect_uri))) {
      throw new BadRequest("this app did not register the address it wants to send you back to");
    }
    if (request.resource !== undefined && !this.isOurResource(request.resource)) {
      throw new BadRequest("this sign-in is for a different server");
    }
    const redirect = new URL(request.redirect_uri);
    return {
      request,
      client: { id: client.id, name: client.name, registered_by_url: isDocumentUrl(client.id) },
      redirect_host: redirect.host,
      redirect_is_this_computer: isLoopback(redirect),
    };
  }

  private isOurResource(resource: string) {
    const r = resource.replace(/\/+$/, "");
    return r === this.resource || r === this.issuer;
  }

  private back(request: AuthorizeRequest, params: Record<string, string>) {
    const u = new URL(request.redirect_uri);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    if (request.state !== undefined) u.searchParams.set("state", request.state);
    u.searchParams.set("iss", this.issuer);
    return u.toString();
  }

  /** The person said no. */
  async deny(raw: unknown) {
    const { request } = await this.describe(raw);
    return { redirect: this.back(request, { error: "access_denied" }) };
  }

  /**
   * The person said yes: which agent this app is, and what it may do. Returns where to send
   * the browser, with a one-time code the app trades for its tokens.
   */
  async approve(person: Person, raw: unknown) {
    requireAdmin(person);
    const input = Approval.parse(raw);
    const { request, client } = await this.describe(input.request);
    const [own] = await this.db.query<{ id: string }>(
      `select c.id from channel c
       where c.tenant_id = $1 and c.kind = 'owner_only' and ${inChannel("c.id", "$2::uuid")} order by c.created_at limit 1`,
      [person.tenantId, person.id],
    );
    let agentId = input.agent_id;
    if (agentId) {
      const [a] = await this.db.query("select 1 from principal where id = $1 and tenant_id = $2 and kind = 'agent' and active", [agentId, person.tenantId]);
      if (!a) throw new BadRequest("agent_id must be one of your agents, and not retired");
    } else {
      agentId = await this.accounts.createPrincipal(person, { kind: "agent", displayName: input.agent_name ?? client.name });
    }
    const code = newToken("mdt_code");
    await this.db.query("delete from oauth_code where expires_at < now()");
    await this.db.query(
      `insert into oauth_code (code_hash, tenant_id, person_id, agent_id, client_id, client_name, redirect_uri, code_challenge, details, default_channel_id, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() + make_interval(secs => $11))`,
      [
        code.hash, person.tenantId, person.id, agentId, client.id, client.name, request.redirect_uri, request.code_challenge,
        JSON.stringify(GrantDetails.parse({ actions: input.actions })), own?.id ?? null, CODE_SECONDS,
      ],
    );
    return { redirect: this.back(request, { code: code.token }) };
  }

  /** The token endpoint: trade a code for tokens, or a refresh token for new ones. */
  async token(form: Record<string, string | undefined>) {
    if (form.resource !== undefined && !this.isOurResource(form.resource)) {
      throw new OAuthError("invalid_request", "resource names a different server");
    }
    if (form.grant_type === "authorization_code") return this.exchangeCode(form);
    if (form.grant_type === "refresh_token") return this.refresh(form);
    throw new OAuthError("unsupported_grant_type", "use authorization_code or refresh_token");
  }

  private tokens() {
    const access = newToken("mdt_agent");
    const refresh = newToken("mdt_refresh");
    return {
      access,
      refresh,
      body: { access_token: access.token, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh.token, scope: SCOPE },
    };
  }

  private async exchangeCode(form: Record<string, string | undefined>) {
    const { code, code_verifier: verifier, client_id: clientId, redirect_uri: redirectUri } = form;
    if (!code || !verifier || !clientId) throw new OAuthError("invalid_request", "code, code_verifier and client_id are required");
    const t = this.tokens();
    return this.db.tx(async (q) => {
      // Deleting first makes the code single-use, even for two requests at once.
      const [c] = await q.query<{
        tenant_id: string; person_id: string; agent_id: string; client_id: string; client_name: string; redirect_uri: string;
        code_challenge: string; details: unknown; default_channel_id: string | null;
      }>("delete from oauth_code where code_hash = $1 and expires_at > now() returning *", [sha256(code)]);
      if (!c) throw new OAuthError("invalid_grant", "the code is wrong, used or expired");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const pkceOk = challenge.length === c.code_challenge.length && timingSafeEqual(Buffer.from(challenge), Buffer.from(c.code_challenge));
      if (c.client_id !== clientId || !pkceOk || (redirectUri !== undefined && redirectUri !== c.redirect_uri)) {
        throw new OAuthError("invalid_grant", "the code was not issued for this request");
      }
      const details = GrantDetails.parse(c.details);
      const [g] = await q.query<{ id: string }>(
        `insert into agent_grant (tenant_id, person_id, agent_id, details, default_channel_id, token_hash, token_prefix,
                                  refresh_hash, token_expires_at, client_id, client_name)
         values ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(secs => $9), $10, $11) returning id`,
        [
          c.tenant_id, c.person_id, c.agent_id, JSON.stringify(details), c.default_channel_id, t.access.hash, t.access.display,
          t.refresh.hash, ACCESS_SECONDS, c.client_id, c.client_name,
        ],
      );
      await appendEvent(q, {
        tenantId: c.tenant_id, actorId: c.person_id, op: "grant_issued", recordId: null,
        detail: { grant_id: g!.id, agent_id: c.agent_id, person_id: c.person_id, details, via: "oauth", client_id: c.client_id, client_name: c.client_name },
      });
      return t.body;
    });
  }

  /** Refresh tokens rotate: each one works once and comes back with its replacement. */
  private async refresh(form: Record<string, string | undefined>) {
    const { refresh_token: old, client_id: clientId } = form;
    if (!old || !clientId) throw new OAuthError("invalid_request", "refresh_token and client_id are required");
    const t = this.tokens();
    const rows = await this.db.query(
      `update agent_grant set token_hash = $1, token_prefix = $2, refresh_hash = $3, token_expires_at = now() + make_interval(secs => $4)
       where refresh_hash = $5 and client_id = $6 and revoked_at is null and (expires_at is null or expires_at > now())
       returning id`,
      [t.access.hash, t.access.display, t.refresh.hash, ACCESS_SECONDS, sha256(old), clientId],
    );
    if (!rows.length) throw new OAuthError("invalid_grant", "the refresh token is wrong, used or revoked");
    return t.body;
  }
}
