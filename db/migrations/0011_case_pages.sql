-- NLRB case-page connector (https://www.nlrb.gov/case/<number>; /case/ pages are allowed by robots.txt).
-- Participants as listed by NLRB. Public data; only city/state kept (no street address or phone).
create table case_participants (
  id bigint generated always as identity primary key,
  case_number text not null references cases(case_number) on delete cascade,
  side text not null,                 -- source label, e.g. 'Petitioner', 'Employer', 'Intervenor'
  ptype text not null,                -- e.g. 'Legal Representative', 'Union', 'Employer', 'Additional Service'
  name text not null,
  firm text not null default '',      -- firm line for legal representatives ('' if none)
  city text, state text,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  still_listed boolean not null default true,
  unique (case_number, side, ptype, name, firm)
);
create index case_participants_case_idx on case_participants (case_number);

-- Crawl bookkeeping (staff only).
create table case_page_checks (
  case_number text primary key references cases(case_number) on delete cascade,
  last_checked_at timestamptz,
  last_http_status integer,
  page_hash text,
  consecutive_failures integer not null default 0,
  last_error text
);
create index case_page_checks_due_idx on case_page_checks (last_checked_at nulls first);

-- Idempotency for counsel appearances and docket rows written by the crawler.
create unique index rep_assign_identity on representation_assignments
  (case_number, coalesce(attorney_id, ''), coalesce(firm_org_id, ''), party_role, appeared_on);
alter table docket_events add column filed_by text;
create unique index docket_events_identity on docket_events (case_number, event_date, description, coalesce(filed_by, ''));

do $$ begin
  execute 'alter table case_participants enable row level security';
  execute 'alter table case_participants force row level security';
  execute 'create policy public_read on case_participants for select to anon, authenticated using (true)';
  execute 'create policy staff_write on case_participants for all to authenticated using (has_role(''editor'')) with check (has_role(''editor''))';
  execute 'grant select on case_participants to anon, authenticated';
  execute 'alter table case_page_checks enable row level security';
  execute 'alter table case_page_checks force row level security';
  execute 'create policy staff_read on case_page_checks for select to authenticated using (has_role(''editor''))';
  execute 'grant select on case_page_checks to authenticated';
end $$;

insert into sources (id, name, url, state, cadence, coverage, setup_path) values
 ('nlrb-case-pages', 'NLRB case pages (participants, counsel, docket)', 'https://www.nlrb.gov/cases-decisions/cases', 'inactive_not_built',
  'Goal: open cases daily; closed-case backfill ~1,000/day (newest first)',
  'Participants as listed by NLRB (parties, unions, legal representatives with firm), latest docket entries. Counsel appearance dates are the date first observed by the portal.',
  'Runs on the worker (job nlrb-case-pages)')
on conflict (id) do nothing;

insert into job_schedules (job, cron) values ('nlrb-case-pages', '23 * * * *') on conflict (job) do nothing;
