-- Uploaded NLRB files waiting for the background worker to import them.
-- The web instance only stores the file; the worker parses and writes it
-- (the full import exceeds the web instance's memory). Staff-only.
create table import_uploads (
  id bigint generated always as identity primary key,
  source_id text not null references sources(id),
  file_sha256 text not null,
  content text not null,
  allow_volume_drop boolean not null default false,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  run_id bigint references ingestion_runs(id) on delete set null,
  status text not null default 'queued' check (status in ('queued', 'processing', 'done', 'failed')),
  error text
);
alter table import_uploads enable row level security;
alter table import_uploads force row level security;
create policy staff_read on import_uploads for select to authenticated using (has_role('editor'));
grant select on import_uploads to authenticated;
