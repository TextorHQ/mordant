-- Forgetting follows lineage both ways, to the memories built from one (derived_from, indexed in 0001) and to the
-- older versions it replaced (superseded_by). Without an index on superseded_by, each step of the cascade read every
-- memory in the store.
create index memory_superseded_by on memory_record (superseded_by) where superseded_by is not null;
