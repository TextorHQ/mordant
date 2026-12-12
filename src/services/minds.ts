import { z } from "zod";
import type { Db } from "../db/index.js";
import { BadRequest, NotFound, SHARED_MIND_KINDS, type Caller, type SharedMindKind } from "../domain.js";
import { requireAdmin, type Person } from "./accounts.js";
import { appendEvent } from "./ledger.js";
import { audienceFor } from "../access/audience.js";
import { audienceCovers } from "./roles.js";

export const SharedMindInput = z.object({
  kind: z.enum(SHARED_MIND_KINDS),
  name: z.string().trim().min(1).max(200),
  repo_url: z.string().url().max(500).optional().describe("A project's repository."),
  role_id: z.string().uuid().optional().describe("The role whose holders read it. Leave it out for every person of the account."),
  read_only: z.boolean().default(false).describe("Holds only what a person reads from the repository's memory files (docs/memory-files.md)."),
}).strict()
  .refine((m) => m.kind === "project" || m.repo_url === undefined, "only a project has a repo_url")
  .refine((m) => !m.read_only || m.repo_url !== undefined, "a read-only mind is read from a repository: give its repo_url");
export type SharedMindInput = z.input<typeof SharedMindInput>;

export type SharedMind = {
  id: string;
  kind: SharedMindKind;
  name: string;
  repo_url: string | null;
  /** Whose holders read it. Null: every active person of the account. */
  role_id: string | null;
  created_by: string;
  created_at: string;
  /** An archived mind takes no new memories. What it holds stays as it was. */
  archived_at: string | null;
  /** It takes memories only from its repository's files, when a person reads them. */
  read_only: boolean;
};

const COLUMNS = "sm.id, sm.kind, sm.name, sm.repo_url, sm.role_id, sm.created_by, sm.created_at, sm.archived_at, sm.read_only";

/**
 * Shared minds: what a project knows, and what the organization knows. Each is read by the holders of one role, or by
 * every person of the account, and that is fixed when it is made. An owner or admin makes and archives them.
 */
export class SharedMinds {
  constructor(private db: Db) {}

  async create(actor: Person, raw: unknown): Promise<SharedMind> {
    requireAdmin(actor);
    const input = SharedMindInput.parse(raw);
    return this.db.tx(async (q) => {
      if (input.role_id) {
        const [r] = await q.query("select 1 from principal where id = $1 and tenant_id = $2 and kind = 'role'", [input.role_id, actor.tenantId]);
        if (!r) throw new BadRequest("role_id must be a role of this account");
      }
      if (input.kind === "organization") {
        const [taken] = await q.query("select 1 from shared_mind where tenant_id = $1 and kind = 'organization' and archived_at is null", [actor.tenantId]);
        if (taken) throw new BadRequest("this account already has an organization mind");
      }
      if (input.read_only) {
        const [taken] = await q.query("select 1 from shared_mind where tenant_id = $1 and read_only and repo_url = $2 and archived_at is null", [actor.tenantId, input.repo_url]);
        if (taken) throw new BadRequest("this account already reads that repository into a mind");
      }
      const audienceId = input.role_id
        ? await audienceFor(q, actor.tenantId, "mind", [input.role_id])
        : await audienceFor(q, actor.tenantId, "tenant", []);
      const [m] = await q.query<SharedMind>(
        `insert into shared_mind as sm (tenant_id, kind, name, repo_url, role_id, audience_id, created_by, read_only)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning ${COLUMNS}`,
        [actor.tenantId, input.kind, input.name, input.repo_url ?? null, input.role_id ?? null, audienceId, actor.id, input.read_only],
      );
      await appendEvent(q, {
        tenantId: actor.tenantId, actorId: actor.id, op: "mind_created",
        detail: { mind_id: m!.id, kind: m!.kind, name: m!.name, repo_url: m!.repo_url, role_id: m!.role_id, ...(m!.read_only ? { read_only: true } : {}) },
      });
      return m!;
    });
  }

  /** The shared minds a person reads. An owner or admin sees every one, to manage them. */
  async list(actor: Person): Promise<SharedMind[]> {
    return this.db.query<SharedMind>(
      `select ${COLUMNS} from shared_mind sm
       where sm.tenant_id = $1 and ($3 or ${audienceCovers("sm.audience_id", "$2::uuid")})
       order by sm.created_at, sm.id`,
      [actor.tenantId, actor.id, actor.role !== "member"],
    );
  }

  /** The shared minds a caller may name: those its person reads, and, for an agent, those its grant reads. */
  async forCaller(caller: Caller): Promise<SharedMind[]> {
    const named = caller.details.minds === "all" ? null : caller.details.minds.map((e) => e.mind);
    return this.db.query<SharedMind>(
      `select ${COLUMNS} from shared_mind sm
       where sm.tenant_id = $1 and ${audienceCovers("sm.audience_id", "$2::uuid")} and ($3::text[] is null or sm.id::text = any($3::text[]))
       order by sm.created_at, sm.id`,
      [caller.tenantId, caller.personId, named],
    );
  }

  /** Archives a shared mind. Archiving twice changes nothing. */
  async archive(actor: Person, id: string): Promise<SharedMind> {
    requireAdmin(actor);
    return this.db.tx(async (q) => {
      const [m] = await q.query<SharedMind>(`select ${COLUMNS} from shared_mind sm where sm.id = $1 and sm.tenant_id = $2 for update`, [id, actor.tenantId]);
      if (!m) throw new NotFound();
      if (m.archived_at) return m;
      const [done] = await q.query<SharedMind>(`update shared_mind sm set archived_at = now() where sm.id = $1 returning ${COLUMNS}`, [id]);
      await appendEvent(q, { tenantId: actor.tenantId, actorId: actor.id, op: "mind_archived", detail: { mind_id: id } });
      return done!;
    });
  }
}
