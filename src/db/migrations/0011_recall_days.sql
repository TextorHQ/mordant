-- The mind view shows the days a memory was recalled, read from the log of what agents were handed.
-- This index finds the log rows that name one memory.
create index access_decision_admitted on access_decision using gin (admitted_ids);
