import type { Ctx } from "../context.js";

/** Owner review: every memory in the account, including candidates waiting for promotion. */
export async function listForOwner(ctx: Pick<Ctx, "db">, tenantId: string, opts: { status?: string; limit?: number; offset?: number }) {
  return ctx.db.query(
    `select m.id, m.kind, m.status, m.content_text as content, m.classification, m.source_type, m.source_trust,
            m.recorded_at, m.valid_to, m.agent_id, m.owner_id, m.audience_id, m.source_refs, m.recall_count,
            a.kind as audience_kind,
            (select array_agg(am.principal_id) from audience_member am where am.audience_id = m.audience_id) as audience_member_ids
     from memory_record m join audience a on a.id = m.audience_id
     where m.tenant_id = $1 and ($2::text is null or m.status = $2) and m.status <> 'tombstoned'
     order by m.recorded_at desc limit $3 offset $4`,
    [tenantId, opts.status ?? null, opts.limit ?? 50, opts.offset ?? 0],
  );
}

export async function decisions(ctx: Pick<Ctx, "db">, tenantId: string, limit = 50) {
  return ctx.db.query(
    `select id, at, grant_id, subject_id, actor_id, channel_id, viewer_ids, query, admitted_ids, policy_version, context_hash
     from access_decision where tenant_id = $1 order by at desc limit $2`,
    [tenantId, limit],
  );
}

/** Full export of an account's live memories, for portability. No lock-in. */
export async function exportAll(ctx: Pick<Ctx, "db">, tenantId: string) {
  return ctx.db.query(
    `select m.id, m.kind, m.status, m.content_text as content, m.payload, m.owner_id, m.agent_id, m.writer_id,
            m.valid_from, m.valid_to, m.recorded_at, m.superseded_by, m.source_type, m.source_trust,
            m.subject_ids, m.source_refs, m.classification, m.confidence, m.derived_from, m.skill_name, m.kept_in_mind_at, m.mind_id,
            (select array_agg(am.principal_id) from audience_member am where am.audience_id = m.audience_id) as audience_member_ids,
            coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'modality', t.modality, 'fidelity', t.fidelity, 'origin', t.origin,
                'content', t.content_text, 'media', t.media, 'consent_ref', t.consent_ref, 'locator', t.locator, 'derived_by', t.derived_by, 'captured_at', t.captured_at, 'pinned', t.pinned, 'faded_at', t.faded_at) order by t.position)
              from memory_trace t where t.memory_id = m.id), '[]'::jsonb) as traces,
            coalesce((select jsonb_agg(jsonb_build_object('dimension', c.dimension, 'value', c.value, 'origin', c.origin) order by c.dimension, lower(c.value))
              from memory_cue c where c.memory_id = m.id), '[]'::jsonb) as cues,
            coalesce((select array_agg(x.to_id) from memory_association x where x.from_id = m.id), '{}') as associated_with
     from memory_record m where tenant_id = $1 and status <> 'tombstoned' order by recorded_at`,
    [tenantId],
  );
}
