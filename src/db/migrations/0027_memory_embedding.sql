-- The meaning of a memory as a vector, for recall by meaning (docs/memory-model.md, M3). A side table, so the
-- 1.5 KB vector stays out of memory_record's rows, which admitted() reads for every candidate.
--   model         the exact model that made the vector (id, revision, precision). A query takes its own model from the
--                 query's embedding and reads only rows of that model, so vectors of two models never meet.
--   content_hash  sha256 of the model and the embedded text. A hit in the vector cache is a hash match.
-- A memory with no row, or a row of another model, has not been embedded yet. The embedding worker fills it in.
-- Forgetting a memory deletes its row. The vector is a function of the memory's words and must not outlive them.
create extension if not exists vector;

create table memory_embedding (
  memory_id uuid primary key references memory_record(id) on delete cascade,
  tenant_id uuid not null references tenant(id) on delete cascade,
  model text not null check (length(model) between 1 and 300),
  content_hash text not null,
  embedding vector(384) not null,
  embedded_at timestamptz not null default now()
);
create index memory_embedding_hnsw on memory_embedding using hnsw (embedding vector_cosine_ops);
create index memory_embedding_model on memory_embedding (model);
