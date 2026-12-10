/**
 * The role rule, written once as SQL. A role is a principal of kind 'role' that a channel or an audience
 * can name in place of a person. A row of channel_member or audience_member reaches person `pid` when it
 * names them, or names a role they hold now. Holding is read here, at the moment of the question,
 * so a holder who leaves stops reaching what the role knows and a holder who joins starts.
 * `member` is the alias of the member row, `pid` a SQL expression for the person.
 */
const reaches = (member: string, pid: string) =>
  `(${member}.principal_id = ${pid}
    or exists (select 1 from role_holder rh where rh.role_id = ${member}.principal_id and rh.principal_id = ${pid}))`;

/**
 * The audience `audience` (an id expression) covers person `pid`: it holds them, or a role they hold. A `tenant`
 * audience, a shared mind's for every person of the account, covers each active person of that account, now.
 */
export const audienceCovers = (audience: string, pid: string) =>
  `(exists (select 1 from audience_member am where am.audience_id = ${audience} and ${reaches("am", pid)})
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = ${audience} and ta.kind = 'tenant' and tp.id = ${pid} and tp.kind = 'person' and tp.active))`;

/** Person `pid` is in channel `channel` (an id expression): as a member, or through a role. */
export const inChannel = (channel: string, pid: string) =>
  `exists (select 1 from channel_member cm where cm.channel_id = ${channel} and ${reaches("cm", pid)})`;

/**
 * Person `pid` holds, now, a role that audience `audience` names. Holding such a role is what lets a successor
 * replace what a former holder wrote. Being named as a person in the audience is not enough.
 */
export const holdsRoleOf = (audience: string, pid: string) =>
  `exists (select 1 from audience_member am join role_holder rh on rh.role_id = am.principal_id
           where am.audience_id = ${audience} and rh.principal_id = ${pid})`;
