-- One use signal. A returned memory is logged in access_decision, and the review view reads its days from there.
-- A running count says nothing about spacing, so the count and its timestamp go.
alter table memory_record drop column recall_count;
alter table memory_record drop column last_recalled_at;
