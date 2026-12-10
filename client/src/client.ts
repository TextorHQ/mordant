import type {
  Priming, PrimeInput, Channel, ChannelInput, Decision, ForgetInput, Forgotten, GrantDetails, GrantInput, IssuedGrant, KeptInMind, LedgerCheck,
  MindItem, MindMemory, MindOf, MindQuery, MindSummary, Minds, Person, PrincipalInput, Recall, RecallInput, RememberInput, Remembered, Self,
  Share, Skills,
} from "./types.js";

/** Any answer that is not a success. `code` is the server's `error` field, such as `not_found` or `unauthorized`. */
export class MordantError extends Error {
  override readonly name = "MordantError";
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The parsed body, when the server sent JSON. For a `bad_request`, `issues` lists what was wrong. */
    readonly body: unknown = undefined,
  ) {
    super(message);
  }
}

export type MordantOptions = {
  /** The server's address, such as `https://memory.example.com` or the `url` of the child's ready line. */
  url: string;
  /**
   * An agent token (`mdt_agent_…`) or a person's session token (`mdt_session_…`). Leave it out only to call
   * `auth.bootstrap`, which needs none. Which calls a token may make is the server's rule.
   */
  token?: string;
  /** Defaults to the global `fetch`. */
  fetch?: typeof fetch;
};

type Query = Record<string, string | number | boolean | readonly string[] | undefined>;
type Call = { query?: Query; body?: unknown; as?: "json" | "text" | "none" };

export function createMordant(options: MordantOptions) {
  const base = options.url.replace(/\/+$/, "");
  const doFetch = options.fetch ?? ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => globalThis.fetch(input, init));

  async function call<T>(method: string, path: string, { query, body, as = "json" }: Call = {}): Promise<T> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v === undefined) continue;
      params.set(k, typeof v === "object" ? v.join(",") : String(v));
    }
    const qs = params.size ? `?${params}` : "";
    const headers: Record<string, string> = { accept: "application/json" };
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await doFetch(`${base}${path}${qs}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok) throw await failure(res);
    if (as === "none") return undefined as T;
    if (as === "text") return (await res.text()) as T;
    return (await res.json()) as T;
  }

  const id = encodeURIComponent;

  return {
    auth: {
      /** Trade a child process's `MORDANT_BOOTSTRAP_SECRET` for the owner's session token. Needs no token. */
      bootstrap: (secret: string) => call<{ token: string }>("POST", "/v1/auth/bootstrap", { body: { secret } }),
      /** A one-use code, good for a minute, that a frame trades for a session of its own. Needs a session token. */
      handoff: () => call<{ code: string }>("POST", "/v1/auth/handoff"),
    },

    /** Who the session token belongs to. */
    me: () => call<Person>("GET", "/v1/me"),

    principals: {
      /** Makes a person, an agent or a role. Needs a session token. */
      create: (input: PrincipalInput) => call<{ id: string }>("POST", "/v1/principals", { body: input }),
      /** Stops an agent for good: its grants are revoked, its memories stay. */
      retire: (agentId: string) => call<void>("POST", `/v1/principals/${id(agentId)}/retire`, { as: "none" }),
    },

    grants: {
      /** The answer holds the agent's token, shown once. Set `authorization_details.minds` to limit whose memories it reads. */
      issue: (input: GrantInput) => call<IssuedGrant>("POST", "/v1/grants", { body: input }),
      /** Change whose memories a grant reads. The token stays the same. */
      setMinds: (grantId: string, minds: Minds) =>
        call<{ authorization_details: GrantDetails }>("PUT", `/v1/grants/${id(grantId)}/minds`, { body: { minds } }),
      revoke: (grantId: string) => call<void>("DELETE", `/v1/grants/${id(grantId)}`, { as: "none" }),
    },

    channels: {
      /** An agent token lists the channels of its person that it may use. */
      list: () => call<Channel[]>("GET", "/v1/channels"),
      create: (input: ChannelInput) => call<{ id: string }>("POST", "/v1/channels", { body: input }),
    },

    memories: {
      remember: (input: RememberInput) => call<Remembered>("POST", "/v1/memories", { body: input }),
      recall: (input: RecallInput = {}) => call<Recall>("POST", "/v1/recall", { body: input }),
      /** The memory for one model turn, in three layers. See docs/agents.md in the server's repository. */
      prime: (input: PrimeInput) => call<Priming>("POST", "/v1/prime", { body: input }),
      /** Deletes a memory and everything derived from it. Needs `forget` in the grant. */
      forget: (memoryId: string, input: ForgetInput = {}) => call<Forgotten>("DELETE", `/v1/memories/${id(memoryId)}`, { query: input }),
    },

    /** The calling agent's traits, adaptations and narrative. An agent token only. */
    self: (input: { channel_id?: string } = {}) => call<Self>("GET", "/v1/self", { query: input }),

    skills: {
      list: (input: { channel_id?: string; query?: string } = {}) => call<Skills>("GET", "/v1/skills", { query: input }),
      /** One skill as the text of its `SKILL.md`. */
      read: (name: string, input: { channel_id?: string } = {}) =>
        call<string>("GET", `/v1/skills/${id(name)}/SKILL.md`, { query: input, as: "text" }),
    },

    /** A person reading their own memory. Session token only. */
    mind: {
      /** `agent` picks one mind: an agent's id, or `"person"` for what the person wrote. */
      list: (input: MindQuery = {}) => call<MindMemory[]>("GET", "/v1/mind", { query: { ...input } }),
      summary: (input: { agent?: MindOf } = {}) => call<MindSummary>("GET", "/v1/mind/summary", { query: input }),
      /** One memory with its versions, sources and ledger events. */
      item: (memoryId: string) => call<MindItem>("GET", `/v1/mind/${id(memoryId)}`),
      /** Keep one of your active facts in mind, so it stands in every priming. */
      keepInMind: (memoryId: string) => call<KeptInMind>("PUT", `/v1/mind/${id(memoryId)}/kept-in-mind`),
      letGo: (memoryId: string) => call<KeptInMind>("DELETE", `/v1/mind/${id(memoryId)}/kept-in-mind`),
      /** Share one memory of yours with one agent. */
      share: (memoryId: string, agentId: string) => call<Share>("PUT", `/v1/mind/${id(memoryId)}/shares/${id(agentId)}`),
      unshare: (memoryId: string, agentId: string) => call<Share>("DELETE", `/v1/mind/${id(memoryId)}/shares/${id(agentId)}`),
    },

    /** Owner and admin reads. Session token only. */
    ledger: {
      /** Every recall and priming, newest first, with who asked and which memories passed the check. */
      decisions: (input: { limit?: number } = {}) => call<Decision[]>("GET", "/v1/admin/decisions", { query: input }),
      /** Checks the hash chain of the ledger. */
      verify: () => call<LedgerCheck>("GET", "/v1/admin/ledger/verify"),
    },
  };
}

export type Mordant = ReturnType<typeof createMordant>;

async function failure(res: Response): Promise<MordantError> {
  const text = await res.text().catch(() => "");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  const o = body !== null && typeof body === "object" ? (body as { error?: unknown; message?: unknown }) : {};
  const code = typeof o.error === "string" ? o.error : `http_${res.status}`;
  const message = typeof o.message === "string" ? o.message : code;
  return new MordantError(res.status, code, message, body);
}
