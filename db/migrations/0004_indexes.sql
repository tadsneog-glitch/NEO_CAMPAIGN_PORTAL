-- Indexes for public list sorting/filtering at national scale.
create index if not exists cases_employer_lower_idx on cases (lower(employer_legal_name));
create index if not exists cases_location_lower_idx on cases (lower(state || ' ' || coalesce(city, '')));
create index if not exists cases_election_date_idx on cases (election_date) where status = 'open';
create index if not exists cases_latest_activity_idx on cases (latest_activity desc);
create index if not exists rep_assign_case_idx on representation_assignments (case_number);
create index if not exists review_items_open_idx on review_items (kind, created_at) where status = 'open';
create index if not exists record_aggregates_year_idx on record_aggregates (year, subject_kind);
