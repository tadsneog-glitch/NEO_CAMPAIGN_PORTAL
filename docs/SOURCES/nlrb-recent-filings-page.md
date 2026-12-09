# Source contract: NLRB "Recent Charges and Petitions Filings" page

**URL:** https://www.nlrb.gov/reports/graphs-data/recent-filings (public page; not disallowed by nlrb.gov/robots.txt).
**Connector:** `ingestion/connectors/nlrb/recentFilingsPage.ts`. **Job:** `ingestion/jobs/discoverFilings.ts` (`nlrb-recent-filings`, hourly at :53 Eastern).
**Verified:** 2026-12-09 against the live page, and by a live run into a local copy of the database (8 pages in 34 s; 74 representation filings and 653 charges filed 2026-11-25 to 2026-12-09; a replay added and changed nothing).

## Requests
- `?f[0]=case_type:R&number=100&page=N`: representation cases (RC, RD, RM, UC, UD, …). About 58,000 in total.
- `?f[0]=case_type:C&number=100&page=N`: unfair labor practice charges. About 465,000 in total.
- Newest filing first. The job reads pages until a page ends before the look-back cutoff (default 14 days, Eastern calendar), at most 5 representation and 15 charge pages, one request every 3 s, with the portal's identifying User-Agent.

## Fields per filing
Name (heading), Case Number, Date Filed, Status (`Open`, `Closed`, …), No Employees, Location (`City, ST`, split on the last comma), Region Assigned, Unit Sought (petitions only). The page has **no** closing date, reason closed, eligible voters or certified representative; those stay blank and are not invented. Rows are mapped onto the 13 Recent Filings export columns and go through the same normalizer, so the same review rules apply (invalid case number, date or count).

## What the job writes
- **New cases only** (`insert … on conflict do nothing`): name, type, category, status as of the run, filing date, city/state, region, and for petitions the petitioned unit (`unit_id = 'petition'`) with its size labelled 'NLRB Recent Filings page, "No Employees" (petitioned unit, as reported)'. For a charge, "No Employees" is the workforce stated on the charge: it stays in the raw row and is never stored as a unit.
- **Status of known cases** in the window, when the page differs: updated unless an editor locked it or a newer source set it; each change is written to `audit_events` (`case.status_changed`). Reopening clears the closing date unless it is locked.
- Nothing else about existing cases changes: the CSV export and the case-page crawl carry more detail. New open cases are picked up by the case-page crawl (never-checked open cases first) for unions and counsel.

## Safeguards
Lease (one run at a time) · layout drift (missing count line, unreadable blocks, missing case number, date or status) fails the run before any write · a failed page keeps what was read and records a partial read · a run that reads nothing fails and changes nothing · a total below half of the last successful run's is held · nothing is deleted · repeat-safe.

## Caveats
- The page is not a documented API; layout changes stop the job (shown in Admin as a failed run) until the parser is updated.
- Filings reach the page when NLRB publishes them; the portal's hourly cadence is a goal, not a claim about NLRB's publication speed.
- Closures of cases older than the window still come from the CSV export (Admin → Import CSV).
