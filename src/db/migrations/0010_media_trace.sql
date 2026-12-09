-- A trace can now be a picture, a sound, a video, a screen or a document file: the thing itself, not words about it.
-- The bytes are kept in the media store under the trace's id. This row says what they are.
--   media        {mime, bytes, sha256}
--   consent_ref  what shows a person handed the file over. An agent never records one on its own.
-- A media trace is the original: verbatim and perceived. The memory's gist says in words what it shows.
alter table memory_trace drop constraint memory_trace_modality_check;
alter table memory_trace add constraint memory_trace_modality_check
  check (modality in ('text', 'document', 'image', 'audio', 'video', 'screen'));
alter table memory_trace add column media jsonb;
alter table memory_trace add column consent_ref text;
-- A trace holds one thing: words, a file, or a pointer to where the thing is.
alter table memory_trace drop constraint memory_trace_check1;
alter table memory_trace add constraint memory_trace_holds_one
  check ((content_text is null) = (fidelity = 'pointer' or media is not null));
alter table memory_trace add constraint memory_trace_media_check
  check (media is null or (fidelity = 'verbatim' and origin = 'perceived' and consent_ref is not null and locator is null));
