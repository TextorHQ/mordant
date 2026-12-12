import type { Db } from "../db/index.js";
import { BadRequest, Forbidden, NotFound, type MemoryKind } from "../domain.js";
import { requireAdmin, type Person } from "../services/accounts.js";
import { appendEvent } from "../services/ledger.js";
import {
  checkFolder, contestedGroups, fileName, MEMORY_FORMAT, PublishFilesInput, ReadFilesInput, refusalWords, renderMemoryFile, whyNotPublish,
  type FileKind, type PublishRefusal,
} from "../services/memory-files.js";
import { audienceCovers } from "../services/roles.js";
import { admitted } from "../access/admitted.js";
import { supersede } from "../revise/supersede.js";
import { dayOf } from "../prime/render.js";

/**
 * A project mind's memories as files for its repository: those active, not in the folder yet (`have`), and fit to
 * leave Mordant. Each one that is not fit is refused, with why, and stops nothing else. A person asks, never an agent.
 * Writes nothing but a ledger event: the person writes the files, and commits them if they choose.
 */
export async function publishFiles(db: Db, person: Person, mindId: string, raw: PublishFilesInput) {
  const { have } = PublishFilesInput.parse(raw);
  return db.tx(async (q) => {
    const [mind] = await q.query<{ kind: string; read_only: boolean }>(
      `select sm.kind, sm.read_only from shared_mind sm where sm.id = $1 and sm.tenant_id = $2 and ${audienceCovers("sm.audience_id", "$3::uuid")}`,
      [mindId, person.tenantId, person.id],
    );
    if (!mind) throw new NotFound();
    if (mind.kind !== "project") throw new BadRequest("only a project's mind goes in a repository");
    if (mind.read_only) throw new BadRequest("this mind was read from a repository's files, so its memories are there already");
    const seen = await admitted(q, { via: "owner", person: { id: person.id, tenantId: person.tenantId } }, { mind: mindId });
    const rows = await q.query<{
      id: string; kind: MemoryKind; status: string; content: string; subject_ids: string[]; source_refs: unknown[];
      classification: string; recorded_at: string; superseded_by: string | null; writer: string;
    }>(
      `select m.id, m.kind, m.status, m.content_text as content, m.subject_ids, m.source_refs, m.classification, m.recorded_at,
              m.superseded_by, p.display_name as writer
       from memory_record m join principal p on p.id = m.owner_id
       where m.tenant_id = $1 and m.id = any($2::uuid[])
       order by m.recorded_at, m.id`,
      [person.tenantId, seen.map((s) => s.id)],
    );
    const held = new Set(have);
    const olderOf = new Map(rows.flatMap((r) => (r.superseded_by ? [[r.superseded_by, r.id] as const] : [])));
    // The newest older version that is in the folder: a version never published is passed over.
    const supersedes = (id: string) => {
      for (let o = olderOf.get(id); o; o = olderOf.get(o)) if (held.has(o)) return o;
      return undefined;
    };
    const files: { id: string; name: string; text: string }[] = [];
    const refused: { id: string; kind: string; reason: PublishRefusal; why: string }[] = [];
    for (const r of rows) {
      if (r.status !== "active" || held.has(r.id)) continue;
      const reason = whyNotPublish(r);
      if (reason) {
        refused.push({ id: r.id, kind: r.kind, reason, why: refusalWords(reason) });
        continue;
      }
      const older = supersedes(r.id);
      const text = renderMemoryFile({
        format: MEMORY_FORMAT, id: r.id, kind: r.kind as FileKind, written_by: r.writer.trim(), recorded: dayOf(r.recorded_at),
        ...(older ? { supersedes: older } : {}), content: r.content,
      });
      files.push({ id: r.id, name: fileName(r.id), text });
    }
    if (files.length || refused.length) {
      await appendEvent(q, {
        tenantId: person.tenantId, actorId: person.id, op: "mind_published",
        detail: { mind_id: mindId, written: files.map((f) => f.id), refused: refused.map(({ id, reason }) => ({ id, reason })) },
      });
    }
    return { files, refused };
  });
}

/**
 * Reads a repository's memory files into its read-only project mind. Reading is the person's word that they trust the
 * repository, so a memory goes in active, but marked as from outside: source `imported`, trust `t4_untrusted`.
 * Reading again changes nothing. A file that names an older one in `supersedes` replaces it; nothing is deleted.
 * A file that fails the check is refused and stops nothing else.
 */
export async function readFiles(db: Db, person: Person, mindId: string, raw: ReadFilesInput) {
  requireAdmin(person);
  const { files: entries } = ReadFilesInput.parse(raw);
  const { files: checked, problems } = checkFolder(entries);
  const files = checked.sort((a, b) => a.recorded.localeCompare(b.recorded) || a.id.localeCompare(b.id));
  return db.tx(async (q) => {
    const [mind] = await q.query<{ audience_id: string; read_only: boolean; archived: boolean }>(
      `select sm.audience_id, sm.read_only, sm.archived_at is not null as archived from shared_mind sm
       where sm.id = $1 and sm.tenant_id = $2 and ${audienceCovers("sm.audience_id", "$3::uuid")} for update`,
      [mindId, person.tenantId, person.id],
    );
    if (!mind) throw new NotFound();
    if (!mind.read_only) throw new BadRequest("only a read-only project mind takes a repository's files");
    if (mind.archived) throw new Forbidden("this mind is archived: it takes no new memories");
    const stored = async () => new Map((await q.query<{ id: string; file_id: string; status: string; contested: boolean }>(
      `select id, file_id, status, payload->'memory_file' ? 'contested' as contested
       from memory_record where tenant_id = $1 and mind_id = $2 and file_id is not null`,
      [person.tenantId, mindId],
    )).map((r) => [r.file_id, r]));
    let known = await stored();
    const fresh = files.filter((f) => !known.has(f.id));
    const added: { file: string; id: string }[] = [];
    for (const f of fresh) {
      const { content, kind, format: _, ...memoryFile } = f;
      const [m] = await q.query<{ id: string }>(
        `insert into memory_record (
           tenant_id, owner_id, agent_id, writer_id, kind, status, content_text, payload, source_type, source_trust,
           audience_id, subject_ids, source_refs, classification, derived_from, mind_id, file_id)
         values ($1, $2, null, $2, $3, 'active', $4, $5, 'imported', 't4_untrusted', $6, '{}', '[]', 'internal', '{}', $7, $8)
         returning id`,
        [person.tenantId, person.id, kind, content, JSON.stringify({ memory_file: memoryFile }), mind.audience_id, mindId, f.id],
      );
      await appendEvent(q, {
        tenantId: person.tenantId, actorId: person.id, op: "remember", recordId: m!.id,
        detail: { person_id: person.id, kind, status: "active", audience_id: mind.audience_id, mind: mindId, file_id: f.id, classification: "internal" },
      });
      added.push({ file: fileName(f.id), id: m!.id });
    }
    known = await stored();
    let superseded = 0;
    for (const f of files) {
      const older = f.supersedes && known.get(f.supersedes);
      const newer = known.get(f.id)!;
      if (older && newer.status !== "tombstoned" && (await supersede(q, person.tenantId, person.id, older.id, newer.id))) superseded++;
    }
    known = await stored();
    const groups = contestedGroups(files, (f) => known.get(f.id)?.status === "active");
    const contested = new Set(groups.flatMap((g) => g.files.map((f) => f.id)));
    for (const f of files) {
      const m = known.get(f.id)!;
      const want = contested.has(f.id);
      if (m.status === "tombstoned" || m.contested === want) continue;
      await q.query(
        `update memory_record set payload = case when $2 then jsonb_set(payload, '{memory_file,contested}', 'true') else payload #- '{memory_file,contested}' end
         where id = $1`,
        [m.id, want],
      );
      await appendEvent(q, { tenantId: person.tenantId, actorId: person.id, op: "mark_contested", recordId: m.id, detail: { contested: want } });
    }
    return {
      mind_id: mindId, added, unchanged: files.length - fresh.length, superseded,
      refused: problems.filter((p) => p.level === "error").map(({ file, message }) => ({ file, message })),
      contested: groups.map((g) => ({ supersedes: g.supersedes, files: g.files.map((f) => ({ file: fileName(f.id), written_by: f.written_by })) })),
    };
  });
}
