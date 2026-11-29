-- Source register rows (states are updated by the worker; nothing is "active" until it has succeeded).
insert into sources (id, name, url, state, cadence, coverage, setup_path) values
 ('nlrb-election-results', 'NLRB Election Results CSV', 'https://www.nlrb.gov/advanced-search', 'inactive_not_built',
  'Goal: nightly (manual import until automated download is verified)', 'Election tallies and closing reasons from 1994 onward', 'Admin → Import CSV'),
 ('nlrb-case-search', 'NLRB case search & CSV download', 'https://www.nlrb.gov/advanced-search', 'inactive_not_built',
  'Goal: every 60 min', 'Open and closed cases (all types)', 'Awaiting sample export to confirm columns'),
 ('congress-api', 'Congress.gov API', 'https://api.congress.gov/', 'inactive_no_credentials',
  'Goal: every 6 hours', 'Federal bills', 'Set CONGRESS_API_KEY')
on conflict (id) do nothing;
