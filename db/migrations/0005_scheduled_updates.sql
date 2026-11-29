-- Step 4: scheduled updates (Congress.gov connector, worker heartbeats, checkpoints).

-- Legislation provenance. Raw values are kept beside normalized ones; editor
-- corrections lock fields against source refreshes, as for cases.
alter table legal_items
  add column source_id text references sources(id),
  add column source_url text,
  add column source_updated_at timestamptz,      -- upstream updateDate
  add column source_hash text,                   -- sha256 of the normalized source payload
  add column raw jsonb,
  add column inclusion_reason text,              -- why the connector considers it relevant
  add column locked_fields text[] not null default '{}',
  add column first_seen_at timestamptz not null default now(),
  add column last_seen_run bigint references ingestion_runs(id) on delete set null;
create index legal_items_source_idx on legal_items (source_id, source_updated_at);

-- Text versions are keyed so replaying a fetch never duplicates them.
alter table legal_versions add column source_type text;
create unique index legal_versions_identity on legal_versions (legal_item_id, label, version_date);

-- Durable per-connector checkpoints (one row per source and partition, e.g. a Congress).
create table connector_checkpoints (
  source_id text not null references sources(id),
  partition text not null default '',
  cursor jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by_run bigint references ingestion_runs(id) on delete set null,
  primary key (source_id, partition)
);

-- Worker liveness, so the portal can say whether scheduled updates are actually running.
create table worker_heartbeats (
  worker_id text primary key,
  started_at timestamptz not null,
  last_beat_at timestamptz not null,
  version text,
  jobs text[] not null default '{}'
);

-- Planned cadence (America/New_York cron) per job, editable by admins.
create table job_schedules (
  job text primary key,
  cron text not null,
  tz text not null default 'America/New_York',
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
insert into job_schedules (job, cron) values
  ('congress-bills', '7 */6 * * *'),
  ('nightly-reconcile', '17 3 * * *')
on conflict (job) do nothing;

alter table ingestion_runs add column job_id text;
alter table ingestion_runs add column partition text;

-- Staff-only tables.
do $$
declare t text;
begin
  foreach t in array array['connector_checkpoints','worker_heartbeats','job_schedules']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy staff_read on %I for select to authenticated using (has_role(''editor''))', t);
    execute format('grant select on %I to authenticated', t);
  end loop;
end $$;
create policy admin_write on job_schedules for update to authenticated using (has_role('admin')) with check (has_role('admin'));
grant update on job_schedules to authenticated;

update sources set setup_path = 'Set CONGRESS_API_KEY on the worker host and run the worker (npm run worker)'
  where id = 'congress-api';
