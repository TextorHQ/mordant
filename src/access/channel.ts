import type { Queryable } from "../db/index.js";
import { BadRequest, Forbidden, NotFound, type Action, type Caller, type ChannelKind } from "../domain.js";

/**
 * `subjectIds` are the channel's members as stored: people and roles. They are what an audience freezes.
 * `viewerIds` are the people who will read an answer there now: its person members, and everyone who holds a member role.
 */
export type Channel = { id: string; kind: ChannelKind; subjectIds: string[]; viewerIds: string[] };

/** A signed-in person, looking at their own mind: not an agent, and not acting in a channel. */
export type Viewer = { id: string; tenantId: string };

/** An agent, or a person acting in a channel: every viewer of the channel must be able to see what is returned. */
export type ChannelReader = { via: "channel"; caller: Caller; channel: Channel };
/** A person alone, reading their own mind. */
export type OwnerReader = { via: "owner"; person: Viewer };
/** Who a read is for. `admitted()` is the one place that decides what each may see. */
export type Reader = ChannelReader | OwnerReader;

/**
 * Resolves the channel a call runs in and who will see the answer there.
 * Viewers come from channel membership on the server, never from the request body.
 */
export async function channelFor(q: Queryable, caller: Caller, channelId: string | undefined): Promise<Channel> {
  const id = channelId ?? caller.defaultChannelId;
  if (!id) throw new BadRequest("channel_id is required: no default channel on this grant");
  const rows = await q.query<{ id: string; kind: ChannelKind; subject_ids: string[]; viewer_ids: string[] }>(
    `select c.id, c.kind,
            coalesce((select array_agg(m.principal_id) from channel_member m where m.channel_id = c.id), '{}') as subject_ids,
            coalesce((select array_agg(v.pid) from (
              select m.principal_id as pid from channel_member m join principal p on p.id = m.principal_id
                where m.channel_id = c.id and p.kind = 'person'
              union
              select h.principal_id from channel_member m join role_holder h on h.role_id = m.principal_id
                where m.channel_id = c.id) v), '{}') as viewer_ids
     from channel c where c.id = $1 and c.tenant_id = $2`,
    [id, caller.tenantId],
  );
  const c = rows[0];
  // The same "not found" for a channel that doesn't exist and one the caller isn't in, directly or through a role.
  if (!c || !c.viewer_ids.includes(caller.personId)) throw new NotFound();
  if (!caller.details.channel_kinds.includes(c.kind)) throw new NotFound();
  return { id: c.id, kind: c.kind, subjectIds: c.subject_ids, viewerIds: c.viewer_ids };
}

export function requireAction(caller: Caller, a: Action) {
  if (!caller.details.actions.includes(a)) throw new Forbidden(`this grant does not allow ${a}`);
}
