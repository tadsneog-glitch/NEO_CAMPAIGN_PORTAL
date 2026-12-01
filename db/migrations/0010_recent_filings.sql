-- NLRB Recent Filings (case search) import.
-- status_as_of: export time of the file that last set cases.status, so importing an
--   older file later cannot roll a newer status back (e.g. re-open a closed case).
-- status_detail: the source's own status text (e.g. "Open - Blocked").
-- raw_case_search: the case-search row, kept beside the election export's raw row.
alter table cases add column status_as_of timestamptz;
alter table cases add column status_detail text;
alter table cases add column raw_case_search jsonb;
alter table cases add column certified_representative text; -- source text, unverified; display only

update sources set state = 'inactive_not_built', name = 'NLRB Recent Filings (case search CSV)',
  coverage = 'Representation cases (RC, RD, RM, UC, UD, AC, WH) of all dates: status, dates, region, petitioned unit and its size. No union named on open petitions.',
  setup_path = 'Admin → Import CSV (Recent Filings export); automated download not yet verified'
  where id = 'nlrb-case-search';
