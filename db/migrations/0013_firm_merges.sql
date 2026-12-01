-- Law-firm deduplication. A merged firm keeps its row (audit) and points at the
-- firm it was merged into; the case-page crawler follows this link, so any later
-- spelling that normalizes to the merged firm lands on the kept firm.
alter table organizations add column merged_into text references organizations(id);
alter table organizations add constraint organizations_not_self_merged check (merged_into is null or merged_into <> id);
create index organizations_merged_into_idx on organizations (merged_into) where merged_into is not null;
