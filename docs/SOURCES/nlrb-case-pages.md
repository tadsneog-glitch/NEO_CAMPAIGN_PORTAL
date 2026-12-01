# Source contract: NLRB case pages (participants, counsel, docket)

**Origin:** `https://www.nlrb.gov/case/<case-number>`, public HTML.
- `robots.txt` (checked 2026-12-01) **allows** `/case/` pages and disallows `/search/`.
- The connector only requests `/case/<number>`.
- It identifies itself with a User-Agent: `NEO-Campaign-Portal/1.0 (+…/methodology)`.

**Connector:** `ingestion/connectors/nlrb/casePage.ts` · **Job:** `ingestion/jobs/syncCasePages.ts`, worker job `nlrb-case-pages`, hourly at :23 America/New_York.

## Page structure (verified on 20 real pages, Dec 2026)
- **Participants table** (`class='Participants …'`). Each row's first cell is `<b>Side</b><br/>Type<br/>Name<br/>[Firm]<br/>`; the address and phone cells follow.
  - Sides seen: Petitioner, Employer, Union, Intervenor.
  - Types seen: Legal Representative, Union, Employer, Additional Service.
- **Docket Activity table** (`docket-activity-table`): date, document, issued/filed by. Only the **latest 10** entries are shown without the page's AJAX paging.
- **Empty sections:** new filings show `<p>Docket Activity data is not available.</p>`, and sometimes the same for Participants. These parse as empty sections.
- **Layout check:** a missing section heading, or a section with neither its table nor the "not available" message, raises `CasePageDriftError`. That stops the run (source → `failing`) instead of being misread as "no counsel".

## What is stored
- **`case_participants`** (public): side, type, name, firm, and city/state only. **Street addresses are not stored, and this public table has no phone column.** Rows carry first and last seen dates; a participant no longer listed is marked `still_listed = false` and never deleted.
- **`employer_contacts`** (staff only; owner request 2026-12-01):
  - **What's kept:** the phone number NLRB lists for the employer side only, meaning the Employer, its "Additional Service" contacts and employer-side legal representatives. The employer side is worked out with the same side-role rule as counsel, so it covers RM cases where the employer is the petitioner.
  - **Never kept:** numbers for unions, union counsel or individual petitioners.
  - **Who can see them:** editors and admins only (RLS, tested). They appear in a staff-only box on the case page. They don't appear on public pages, CSV exports, embeds or link previews (checked against a production build).
  - **History:** each number has first and last seen dates. Numbers no longer listed are kept and marked as such.
  - **Coverage:** not every NLRB row lists a phone; for example, some Additional Service rows don't.
- **`representation_assignments`** (counsel):
  - **Which side.** A side's role comes from who is listed on it: the Employer means employer-side, a Union means union-side. Anything else is not attributed: an individual decertification petitioner, or a side listing both. A side listing neither falls back to its label only when the label is "Employer" or "Union". This matters because the "Petitioner" is the union in RC cases, the employer in RM cases and usually an employee in RD cases. Verified on RC, RM and RD pages.
  - **Appearance date.** `appeared_on` is the date the portal **first observed** the listing (owner decision 2026-12-01: strict, going forward).
  - **Withdrawals.** `withdrew_on` is set when a later check no longer lists the attorney.
  - **Identity.** Attorneys are keyed by name plus normalized firm. Firms are keyed by a normalized name (punctuation and suffixes such as LLP or P.C. removed). Variants that survive normalization, such as "Ogletree Deakins" and "Ogletree, Deakins, Nash, Smoak & Stewart", are reviewed on **Admin → Law firms**.
    - **How pairs are suggested:** one name is a shortened form of the other, the names differ by up to 2 characters, or the same attorney is listed under both.
    - **What a merge does** (migration 0013):
      - moves appearances, and rewrites attorney identities, to the kept firm;
      - sets `organizations.merged_into`, which the crawler follows for future spellings;
      - collapses identical appearances, deletes no firm, logs an audit event and queues a records recalculation.
    - **"Different firms"** is remembered, so the pair is never suggested again.
- **`case_unions`**: unions listed on the page are added **only to cases with no union yet**, mostly new petitions. Election-data unions stay authoritative. The local/parent split is derived from the name and marked unverified.
- **`docket_events`**: the latest docket rows, with a kind (procedural, tally or certification) and who filed them.

## Lawyer win/loss records (methodology)
An election counts for an attorney or firm only when that counsel's `appeared_on` (first observed) is **on or before** the election date and they hadn't withdrawn by then (`coversElection`).
- Past elections are therefore **not** attributed; they show "insufficient verified data".
- Records accrue as the crawler observes open cases before their elections.
- Attorney totals overlap with co-counsel; firm totals are deduplicated per election unit.

## Crawl policy (owner decision 2026-12-01)
- **Order:** open cases about daily (rechecked after 20 h), then **closed-case backfill** of cases never checked, newest filing first.
- **Pace:** 80 pages per hourly run (`CASE_PAGES_PER_RUN`), one request every 3 s. That's about 1,900 pages a day: roughly 900 open-case checks plus roughly 1,000 backfill. The full archive of about 58k cases takes roughly 2 months.
- **Unfair labor practice charges (C cases):** about 24,000 open, so they are **left out** of the order above and get their own allowance, `CASE_PAGES_ULP_PER_RUN` (default **0 = off**). When set, that many extra pages per run go to open charges: never-checked first, newest filing first, then the least recently checked. The allowance is added to the 80, so representation cases are never delayed. Checked on 3 real pages (2026-12-01): "Charged Party / Respondent" with an Employer is employer-side, a charged union is union-side, docket rows parse.
- **Failures:** 404 and other failures are recorded per case and remove nothing. After 5 consecutive failures an open case is skipped. On 429 or 5xx the crawler waits 5× longer.
- **Lease:** `sync:nlrb-case-pages`, one crawl at a time, checked before each write.

## Live check (2026-12-01, local database)
13 real cases parsed without errors:
- unions found on all of them;
- employer counsel listed on 12 of 12 recently elected RC cases, including Littler, Ogletree, Morgan Lewis, Fox Rothschild and Cozen O'Connor;
- RM and RD roles checked: Fisher & Phillips, Nilan Johnson Lewis and Davis Wright Tremaine come out employer-side.
