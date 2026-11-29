-- NEO CAMPAIGN PORTAL — initial schema (Supabase / PostgreSQL 15+).
--
-- Three zones, separated by row-level security:
--   1. Public read models  (cases, elections, articles, legal items, aggregates): anyone may SELECT.
--   2. Private member data (profiles, bookmarks, saved searches, prefs): only the owner.
--   3. Staff/admin data    (ingestion runs, review queue, corrections, audit): editor/admin only.
-- The server-side ingestion worker connects with a privileged role that bypasses RLS.
-- Raw source values are kept beside normalized values (raw jsonb). Rows are never
-- deleted because a source stopped listing them.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- roles
create type app_role as enum ('member', 'editor', 'admin');

create table user_roles (
  user_id uuid not null references auth.users(id) on delete cascade,
  role app_role not null,
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

-- SECURITY DEFINER so policies can check roles without exposing user_roles.
create or replace function public.has_role(r app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles where user_id = auth.uid()
                 and (role = r or role = 'admin'));
$$;
revoke all on function public.has_role(app_role) from public;
grant execute on function public.has_role(app_role) to anon, authenticated;

-- ---------------------------------------------------------------- organizations
create type org_kind as enum ('employer', 'union_local', 'union_parent', 'law_firm');

create table organizations (
  id text primary key,                 -- e.g. nlrb-union:<slug>
  kind org_kind not null,
  name text not null,
  verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index organizations_name_idx on organizations using gin (to_tsvector('simple', name));

create type alias_status as enum ('proposed', 'approved', 'rejected');
create table organization_aliases (
  alias_norm text primary key,         -- normalized name as it appears in sources
  org_id text not null references organizations(id),
  status alias_status not null default 'proposed',
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  note text
);

-- ---------------------------------------------------------------- cases
create type case_status as enum ('open', 'closed', 'unknown');
create type case_category as enum ('representation', 'ulp', 'other');

create table cases (
  case_number text primary key check (case_number ~ '^\d{2}-[A-Z]{2}-\d{4,7}$'),
  name text not null,
  case_type text not null,
  category case_category not null,
  status case_status not null default 'unknown',
  employer_org_id text references organizations(id),
  employer_legal_name text,
  employer_dba text,
  region_number text,
  region_name text,
  city text,
  state text,
  filing_date date,
  closed_date date,
  reason_closed text,
  election_date date,
  latest_activity date,
  source_url text,
  source_verified_at timestamptz,
  portal_refreshed_at timestamptz not null default now(),
  summary text,
  is_demo boolean not null default false,
  -- Fields an editor corrected; source refreshes must not overwrite them.
  locked_fields text[] not null default '{}',
  last_seen_run bigint,
  raw jsonb
);
create index cases_type_status_filed_idx on cases (case_type, status, filing_date desc);
create index cases_state_idx on cases (state);
create index cases_search_idx on cases using gin (to_tsvector('simple', coalesce(name,'') || ' ' || coalesce(employer_legal_name,'') || ' ' || case_number));

create table case_locations (
  id bigint generated always as identity primary key,
  case_number text not null references cases(case_number) on delete cascade,
  facility text, city text, state text,
  unique nulls not distinct (case_number, facility, city, state)
);

create table bargaining_units (
  case_number text not null references cases(case_number) on delete cascade,
  unit_id text not null,
  description text,
  proposed_count integer check (proposed_count >= 0),
  count_source text,
  count_as_of date,
  eligible_voters integer check (eligible_voters >= 0),
  primary key (case_number, unit_id)
);

create table case_unions (
  case_number text not null references cases(case_number) on delete cascade,
  position smallint not null,
  local_org_id text references organizations(id),
  parent_org_id text references organizations(id),
  verified boolean not null default false,
  primary key (case_number, position)
);

create type party_role as enum ('employer', 'union', 'petitioner', 'other');
create table representation_assignments (
  id bigint generated always as identity primary key,
  case_number text not null references cases(case_number) on delete cascade,
  attorney_id text,
  attorney_name text,
  firm_org_id text references organizations(id),
  party_role party_role not null,
  appeared_on date not null,
  withdrew_on date,
  verified boolean not null default false,
  source text not null,
  check (withdrew_on is null or withdrew_on >= appeared_on)
);
create index rep_assign_attorney_idx on representation_assignments (attorney_id);
create index rep_assign_firm_idx on representation_assignments (firm_org_id);

create table docket_events (
  id bigint generated always as identity primary key,
  case_number text not null references cases(case_number) on delete cascade,
  event_date date not null,
  kind text not null check (kind in ('procedural','allegation','ruling','tally','certification')),
  description text not null,
  source_url text
);

create table documents (
  id bigint generated always as identity primary key,
  case_number text not null references cases(case_number) on delete cascade,
  title text not null, doc_date date, url text not null
);

-- ---------------------------------------------------------------- elections
create type result_type as enum (
  'certified_representative', 'certified_no_representative', 'provisional_tally', 'challenged',
  'rerun_ordered', 'runoff_ordered', 'withdrawn', 'dismissed', 'settled', 'pending', 'needs_review');

create table election_results (
  result_id text primary key,                 -- stable hash of the source row
  election_key text not null,                 -- case:unit
  case_number text not null references cases(case_number),
  case_type text not null,
  unit_id text not null,
  election_date date,
  certification_date timestamptz,
  result_type result_type not null,
  review_reason text,
  unions_on_ballot jsonb not null default '[]',
  certified_local_org_id text references organizations(id),
  certified_parent_org_id text references organizations(id),
  supersedes_result_id text references election_results(result_id) deferrable initially deferred,
  identity_disputed boolean not null default false,
  tally_type text,
  votes jsonb,
  row_hash text not null,
  source_url text,
  recorded_at timestamptz not null default now(),
  first_seen_run bigint,
  last_seen_run bigint,
  raw jsonb not null
);
create index election_results_key_idx on election_results (election_key);
create index election_results_case_idx on election_results (case_number);
create index election_results_cert_idx on election_results (certification_date) where certification_date is not null;

-- Cached public aggregates (recomputed after each import; see lib/records/methodology.ts).
create table record_aggregates (
  subject_kind text not null check (subject_kind in ('local','parent','attorney','firm')),
  subject_id text not null,
  year integer not null,
  subject_label text not null,
  wins integer not null,
  losses integer not null,
  denominator integer not null,
  win_pct numeric,
  entries jsonb not null,
  excluded jsonb not null,
  basis text not null,
  computed_at timestamptz not null default now(),
  primary key (subject_kind, subject_id, year)
);

-- ---------------------------------------------------------------- news & legal
create table articles (
  id text primary key,
  title text not null, summary text not null, category text not null, jurisdiction text not null,
  event_date date, published_at date, verified_at timestamptz,
  sources jsonb not null default '[]', relevance text not null default '',
  related_case_numbers text[] not null default '{}',
  verification text not null check (verification in ('verified','unverified','analysis','social_claim','in_review')),
  published boolean not null default false,     -- critical/disputed items need editorial approval
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table legal_items (
  id text primary key,
  kind text not null check (kind in ('bill','enacted_law','regulation','agency_guidance','decision')),
  official_id text not null, title text not null, jurisdiction text not null,
  subjects text[] not null default '{}', sponsor text,
  introduced_on date, enacted_on date, effective_on date,
  status text not null, latest_action jsonb, official_text_url text,
  citations text[] not null default '{}', audiences text[] not null default '{}',
  impact text, related text[] not null default '{}', status_events jsonb not null default '[]',
  verified_at timestamptz, published boolean not null default false, is_demo boolean not null default false
);
create table legal_versions (
  id bigint generated always as identity primary key,
  legal_item_id text not null references legal_items(id) on delete cascade,
  label text not null, version_date date not null, url text not null, is_current boolean not null default false
);

-- ---------------------------------------------------------------- ingestion & review (staff)
create table sources (
  id text primary key, name text not null, url text,
  state text not null default 'inactive_not_built',
  last_attempted_at timestamptz, last_succeeded_at timestamptz, data_as_of timestamptz,
  cadence text, coverage text, setup_path text
);

create table ingestion_runs (
  id bigint generated always as identity primary key,
  source_id text not null references sources(id),
  kind text not null,                       -- 'csv_import' | 'scheduled' | 'reconcile'
  status text not null check (status in ('running','succeeded','failed','held')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  file_sha256 text,
  rows_in integer, inserted integer, updated integer, unchanged integer, review_count integer,
  report jsonb, error text,
  triggered_by uuid references auth.users(id) on delete set null
);

create table review_items (
  id bigint generated always as identity primary key,
  kind text not null,                       -- 'election_result' | 'alias_candidate' | 'correction_report'
  ref text not null,
  reason text not null,
  payload jsonb not null default '{}',
  status text not null default 'open' check (status in ('open','resolved','dismissed')),
  created_at timestamptz not null default now(),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  resolution_note text,
  unique (kind, ref)
);

create table corrections (
  id bigint generated always as identity primary key,
  item_type text not null, item_id text not null, field text not null,
  old_value jsonb, new_value jsonb, reason text not null check (length(reason) >= 5),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Public correction reports (spam-limited in the app; no account needed).
create table correction_reports (
  id bigint generated always as identity primary key,
  item text not null check (item ~ '^(case|news|legal):[A-Za-z0-9-]{1,40}$'),
  message text not null check (length(message) between 10 and 4000),
  contact_email text check (contact_email is null or contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  client_hash text,                         -- salted hash for rate limiting; never the raw IP
  status text not null default 'new' check (status in ('new','reviewed','dismissed')),
  created_at timestamptz not null default now()
);

create table audit_events (
  id bigint generated always as identity primary key,
  actor uuid references auth.users(id) on delete set null,
  action text not null, target text, detail jsonb, at timestamptz not null default now()
);

-- ---------------------------------------------------------------- members (private)
create table profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text check (length(full_name) between 1 and 120),
  job_role text check (job_role in ('employer','hr','labor_attorney','executive','consultant','academic','journalist','other')),
  organization text check (length(organization) <= 160),
  independent boolean not null default false,
  state text check (state ~ '^[A-Z]{2}$'),
  country text check (country ~ '^[A-Z]{2}$'),
  interests text[] not null default '{}',
  title text check (length(title) <= 120),
  website text check (website is null or website ~ '^https://'),
  bio text check (length(bio) <= 1000),
  photo_path text,
  public_opt_in boolean not null default false,  -- profiles are private by default
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.profile_is_complete(p profiles) returns boolean language sql immutable as $$
  select p.full_name is not null and p.job_role is not null
     and (p.organization is not null or p.independent)
     and p.country is not null and (p.country <> 'US' or p.state is not null)
     and cardinality(p.interests) > 0
$$;

create table notification_prefs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  case_alerts boolean not null default false,     -- optional alerts: opt-in
  marketing boolean not null default false,       -- marketing: opt-in, never required
  updated_at timestamptz not null default now()
);

create table bookmarks (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  item_type text not null check (item_type in ('case','news','legal')),
  item_id text not null check (length(item_id) <= 60),
  created_at timestamptz not null default now(),
  unique (user_id, item_type, item_id)
);

create table saved_searches (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  query text not null check (length(query) <= 500),   -- public filter query string only
  created_at timestamptz not null default now()
);
create index saved_searches_user_idx on saved_searches (user_id);

-- ---------------------------------------------------------------- RLS
do $$
declare t text;
begin
  foreach t in array array['organizations','organization_aliases','cases','case_locations','bargaining_units','case_unions',
    'representation_assignments','docket_events','documents','election_results','record_aggregates','articles',
    'legal_items','legal_versions','sources','ingestion_runs','review_items','corrections','correction_reports',
    'audit_events','profiles','notification_prefs','bookmarks','saved_searches','user_roles']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

-- 1. Public read models: readable by everyone; writable by editors/admins.
do $$
declare t text;
begin
  foreach t in array array['organizations','cases','case_locations','bargaining_units','case_unions',
    'representation_assignments','docket_events','documents','election_results','record_aggregates','legal_versions','sources']
  loop
    execute format('create policy public_read on %I for select to anon, authenticated using (true)', t);
    execute format('create policy staff_write on %I for all to authenticated using (has_role(''editor'')) with check (has_role(''editor''))', t);
    execute format('grant select on %I to anon, authenticated', t);
    execute format('grant insert, update, delete on %I to authenticated', t);
  end loop;
end $$;

-- Articles and legal items: only published rows are public.
create policy public_read on articles for select to anon, authenticated using (published or has_role('editor'));
create policy staff_write on articles for all to authenticated using (has_role('editor')) with check (has_role('editor'));
create policy public_read on legal_items for select to anon, authenticated using (published or has_role('editor'));
create policy staff_write on legal_items for all to authenticated using (has_role('editor')) with check (has_role('editor'));
grant select on articles, legal_items to anon, authenticated;
grant insert, update, delete on articles, legal_items to authenticated;

-- 2. Staff-only tables.
do $$
declare t text;
begin
  foreach t in array array['organization_aliases','ingestion_runs','review_items','corrections','audit_events']
  loop
    execute format('create policy staff_all on %I for all to authenticated using (has_role(''editor'')) with check (has_role(''editor''))', t);
    execute format('grant select, insert, update on %I to authenticated', t);
  end loop;
end $$;

-- Correction reports: anyone may submit; only staff may read.
create policy submit on correction_reports for insert to anon, authenticated with check (status = 'new');
create policy staff_read on correction_reports for select to authenticated using (has_role('editor'));
create policy staff_update on correction_reports for update to authenticated using (has_role('editor')) with check (has_role('editor'));
grant insert on correction_reports to anon, authenticated;
grant select, update on correction_reports to authenticated;

-- Roles: users can see their own roles; only admins grant or revoke. No self-escalation.
create policy own_roles on user_roles for select to authenticated using (user_id = auth.uid() or has_role('admin'));
create policy admin_manage on user_roles for all to authenticated using (has_role('admin')) with check (has_role('admin'));
grant select, insert, delete on user_roles to authenticated;

-- 3. Private member data: owner only. Staff get no access (no member directory).
do $$
declare t text;
begin
  foreach t in array array['profiles','notification_prefs','bookmarks','saved_searches']
  loop
    execute format('create policy owner_all on %I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;
-- Identity columns need sequence usage for inserts by authenticated users.
grant usage on all sequences in schema public to authenticated, anon;

-- Keep updated_at honest.
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger profiles_touch before update on profiles for each row execute function touch_updated_at();
create trigger organizations_touch before update on organizations for each row execute function touch_updated_at();

-- Members cannot set completed_at themselves to bypass required fields.
create or replace function public.profiles_set_completed() returns trigger language plpgsql as $$
begin
  new.completed_at = case when profile_is_complete(new) then coalesce(old.completed_at, now()) else null end;
  return new;
end $$;
create trigger profiles_completed before insert or update on profiles for each row execute function profiles_set_completed();
