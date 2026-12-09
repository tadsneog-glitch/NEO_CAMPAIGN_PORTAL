-- Hourly new-filing discovery from NLRB's Recent Filings web page (job nlrb-recent-filings).
insert into sources (id, name, url, state, cadence, coverage, setup_path) values
 ('nlrb-recent-filings-page', 'NLRB Recent Filings page (new petitions and charges)', 'https://www.nlrb.gov/reports/graphs-data/recent-filings', 'inactive_not_built',
  'Goal: every 60 minutes, reading the last 14 days of filings',
  'New representation petitions and unfair labor practice charges as listed by NLRB, newest first: name, case number, filing date, status, city and state, region, petitioned unit and its size as reported. Adds new cases and updates open/closed status of recent cases; the page has no closing date. Unions and counsel come from the case-page crawl.',
  'Runs on the worker (job nlrb-recent-filings)')
on conflict (id) do update set name = excluded.name, url = excluded.url, cadence = excluded.cadence, coverage = excluded.coverage, setup_path = excluded.setup_path;

insert into job_schedules (job, cron) values ('nlrb-recent-filings', '53 * * * *') on conflict (job) do nothing;
