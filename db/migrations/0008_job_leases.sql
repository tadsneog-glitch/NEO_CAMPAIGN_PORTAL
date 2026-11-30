-- Expiring job leases replace session-level advisory locks for long jobs.
-- Through Supabase's session pooler, a killed job's server session (and any
-- advisory lock it held) can outlive the client; on 2026-11-30 a cancelled
-- bootstrap job left the Congress sync lock held until the session was ended
-- by hand. A lease that is not renewed simply expires. Staff-only.
create table job_leases (
  name text primary key,
  holder text not null,
  acquired_at timestamptz not null default now(),
  renewed_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table job_leases enable row level security;
alter table job_leases force row level security;
create policy staff_read on job_leases for select to authenticated using (has_role('editor'));
grant select on job_leases to authenticated;
