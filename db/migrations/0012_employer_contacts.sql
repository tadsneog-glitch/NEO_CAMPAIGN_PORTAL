-- Phone numbers NLRB lists on case pages for the EMPLOYER side only: the employer,
-- its "Additional Service" contacts and employer-side legal representatives.
-- Staff-only (editors/admins): not exposed to the public site, exports, embeds or
-- previews. Never collected for unions, union counsel or individual petitioners.
create table employer_contacts (
  id bigint generated always as identity primary key,
  case_number text not null references cases(case_number) on delete cascade,
  participant_id bigint not null references case_participants(id) on delete cascade,
  phone text not null,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  still_listed boolean not null default true,
  unique (participant_id, phone)
);
create index employer_contacts_case_idx on employer_contacts (case_number);
alter table employer_contacts enable row level security;
alter table employer_contacts force row level security;
create policy staff_read on employer_contacts for select to authenticated using (has_role('editor'));
grant select on employer_contacts to authenticated;
