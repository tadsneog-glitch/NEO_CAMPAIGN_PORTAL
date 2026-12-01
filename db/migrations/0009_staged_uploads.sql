-- "Staged" uploads: an admin stores an NLRB export so it can be examined (column
-- profiling, building a connector for a new export type) WITHOUT importing it.
-- Workers only import rows in 'queued'/'processing', so staged files are never imported.
alter table import_uploads drop constraint import_uploads_status_check;
alter table import_uploads add constraint import_uploads_status_check
  check (status in ('queued', 'processing', 'done', 'failed', 'staged'));
alter table import_uploads add column file_name text;
