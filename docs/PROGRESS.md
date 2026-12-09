# Progress log

## 2026-11-29 — Step 1 (public experience on demo data)
**Done and tested locally**
- Dashboard with scoped and timestamped counts, new filings, upcoming elections, latest activity, news and legislation highlights.
- Active Cases: the eight spec columns, sortable headers (unknown values sort last), filters (case-type group with RC as the default, official status including "status unknown", state, record year), server-side paging, mobile cards showing all eight fields, CSV export.
- Case detail at `/cases/[case-number]`: eight-field overview, dates and freshness, unit details, dated counsel appearances (employer and union kept separate), election outcomes (provisional and superseded results labeled), docket timeline (allegations labeled), related news kept separate from the docket, share tools, print view, correction link. The back link rebuilds only validated public filters.
- Record drilldowns at `/records/{local|parent|attorney|firm}/[id]?year=`: wins, losses, denominator, rate, contributing cases, exclusions.
- News, legislation (bill, law, regulation, guidance and decision kept distinct; versions; status events) and Methodology & Sources (connector state register).
- Embeddable widget at `/embed/cases`. Framing is denied everywhere else.
- 23 unit tests covering the record method, filters and CSV safety. Typecheck, lint and production build pass. axe WCAG 2.2 AA scans of 11 pages (desktop) and of the case list (mobile) found 0 violations. Keyboard skip link and back navigation were checked in Chromium.

**Blockers**
- GitHub repo not created or attached yet (owner must create `NEO_CAMPAIGN_PORTAL` and grant the Claude GitHub App access).
- No NLRB CSV sample yet, so the case connector's column mapping is unconfirmed.
- No Supabase project or Congress.gov key yet.

**Next**
- Step 3: SQL migrations (entities from the spec, RLS), Supabase Auth, profile completion, photo upload, saved searches and bookmarks, admin role bootstrap.
- Step 4: NLRB connector plus admin CSV import, worker and scheduler, reconciliation, audited record recomputation.

## 2026-11-29 — NLRB Election Results connector
**Done and tested**
- Verified the real export format from an owner-supplied file (35,589 rows). Its contract and profile are in `docs/SOURCES/nlrb-election-results.md`.
- Connector `ingestion/connectors/nlrb/electionResultsCsv.ts`:
  - Strict schema-drift check.
  - Multi-line CSV parsing.
  - Raw values kept next to normalized ones.
  - Stable row-hash IDs, so re-running an import doesn't create duplicates.
  - Exact duplicates removed; conflicting duplicates flagged.
  - Reruns and runoffs supersede earlier tallies.
  - Conservative certified-outcome classification, with a review queue and reasons.
  - Union local/parent derived from names and marked unverified, merged only through an approved alias map, with a duplicate-candidate report.
- 10 new tests (33 total). A dry run on the full file completes, and its counts are in the source doc.

**Findings that need owner awareness**
- The export has no certification date, no attorney/firm data and no proposed unit size. Lawyer records need another source.
- 259 likely duplicate union-name pairs, such as several Teamsters variants. Union records shouldn't be published until an admin reviews aliases.

**Next**
- Step 3: database tables (results with audit history, organization aliases, review items), then the admin CSV import (preview, then commit) using this connector.

## 2026-11-29 — Step 3: database, accounts, admin
**Done and tested locally** (Postgres 16 with a stand-in for Supabase's auth and storage schemas; no Supabase project exists yet)
- Migrations `db/migrations/0001–0004`: every entity in the spec, foreign keys, raw source values kept, indexes. Row-level security splits the data into public read models, private member data (owner-only) and staff data (editor/admin). The database computes whether a profile is complete. Profile photos go in a private storage bucket with owner-only policies. `scripts/migrate.mts` records applied migrations.
- The election import job writes to Postgres. It takes a lock so two imports can't overlap, and it aborts on empty files or schema drift, so a bad file can't overwrite the last good data. Large volume drops are held for an admin to confirm. Replaying a file adds nothing. Nothing is deleted because it's absent from a file. Editor corrections are locked against source refreshes. It writes an audit trail and recomputes cached records. Real file: 35,589 rows in about 15 s; replay inserts 0.
- The public site reads from Postgres whenever `DATABASE_URL` is set: SQL filtering, sorting and paging, plus cached records. Verified with real NLRB data (303 open RC cases, 33,195 total cases).
- Accounts built on Supabase Auth:
  - sign-up with email verification, sign-in, sign-out, and password reset
  - the required profile, enforced by the database
  - optional photo upload: content checks, a pixel-count limit, re-encoding to WebP, EXIF stripped, a thumbnail made, replaced files cleaned up
  - preferences (alerts and marketing are separate and opt-in), saved searches, bookmarks, data export, and account deletion (files first, then the user, with all rows cascading)
  - TOTP two-factor, required for admins
- Admin workspace (server-side role checks, audited): source health and runs, CSV preview → import, the review queue (held elections and union-name merges), reprocessing after merges, recomputing records, case corrections that lock fields, and correction reports.
- Public correction-report form with a honeypot, a minimum fill time, rate limiting and a hashed client key.
- Tests: 62 passing, including 17 against real Postgres: RLS isolation between members, no self-granting of roles, editors can't see profiles, owner-only photo storage, import idempotency, failure safety and the lock. Typecheck, lint and build pass.

**Not tested (needs a real Supabase project):** actual email delivery and verification links, real sign-in sessions, TOTP enrollment, storage uploads and the account-deletion API.

**Next (step 4):** NLRB case-search connector (needs a sample export), scheduled worker, Congress.gov connector (needs an API key), and the counsel data source.

## 2026-11-29 — Step 4 (part 1): Congress.gov connector and scheduled-update worker
**Done and tested**
- **Congress.gov key verified live.** The first saved key was rejected (`403 API_KEY_INVALID`). After the owner re-saved it, `GET /v3/bill/119` returned 200, showing 20,228 bills and a 20,000 requests/hour limit for this key. Response shapes, the `Labor and Employment` policy area (H.R. 20 / S. 852) and the `laws` array (H.R. 1 → Public Law 119-21) were confirmed against live responses. Contract: `docs/SOURCES/congress-api.md`.
- **Connector** (`ingestion/connectors/congress/`):
  - Client: header key, an allowlist that blocks requests to other hosts (SSRF), a client-side hourly rate limit, a per-run request budget, timeouts, and retries on 429/5xx with backoff, jitter and Retry-After.
  - Normalizer: validates responses with zod, so missing fields fail the run as schema drift.
  - Official identifiers and congress.gov links.
  - Law status only from the official `laws` field.
  - Text versions limited to congress.gov URLs.
  - Relevance: policy area publishes automatically; keyword-only matches stay unpublished and go to review.
- **Sync job** (`ingestion/jobs/syncCongressBills.ts`):
  - Per-Congress checkpoints with overlapping windows and page overlap.
  - Idempotent upserts; editor-locked fields are honoured.
  - An audit event when source facts change.
  - Bills are never deleted or unpublished because they are absent.
  - A failed page or schema drift keeps the earlier data and the checkpoint; an empty bootstrap is refused.
  - Overlapping runs are prevented with an advisory lock.
- **Live smoke run** (budget 120) against the real API into a local database: 119 bills validated with no drift, a clean budget stop, and a resumable checkpoint. None of those 119 earliest-updated bills was labor-related, so the local database holds no published bills yet.
- **Worker** (`jobs/`, `npm run worker`, pg-boss 12):
  - `congress-bills` every 6 h and `nightly-reconcile` at 03:17, both America/New_York, held in the admin-tunable `job_schedules` table.
  - Singleton queues, retries with backoff and jitter, dead-letter queues, heartbeats.
  - Jobs that can't run (missing key, connector not built) are reported, never simulated.
  - Verified locally: a CLI-started worker ran `nightly-reconcile` from its cron schedule with no browser, and SIGTERM stopped it gracefully.
- **Nightly reconcile:** marks stalled runs failed, marks stale sources `degraded`, recomputes record statistics.
- **Pages:**
  - Admin has a "Scheduled jobs" panel: worker liveness, schedules, inactive reasons, and "Run now", which queues the job and is audited.
  - Methodology shows the source states recorded in the database, and says "Scheduled updates are running" only when a worker heartbeat is under 5 minutes old.
- Migration `0005_scheduled_updates.sql`. Tests: 92 passing (33 against real Postgres), including 14 connector unit tests, 13 sync tests and 3 worker tests. Typecheck, lint and build pass.

**Not done / blockers**
- Nothing is deployed. There's no worker host, no Supabase project, and no production `CONGRESS_API_KEY` on a server. The owner must choose a worker host (see docs/OPERATIONS.md).
- Full bootstrap not run: about 40k detail requests for the 119th and 118th Congresses. Run the one-time bootstrap commands in docs/SOURCES/congress-api.md on the worker host.
- NLRB case-search connector still needs a sample export. News/social connectors have no credentials. Counsel data source still open. These jobs are listed as "Not built" in Admin.

**Next**
- Deploy the worker and run the Congress bootstrap.
- Federal Register / eCFR connectors (verify endpoints first).
- NLRB case-search connector once a sample export exists.

## 2026-11-29 — Hosting decision: Render for website and worker
- `render.yaml` Blueprint: a web service (build, pre-deploy migrate, start, `/api/health`) and a background worker in Ohio, both on the smallest always-on paid instance (about $14/month total; confirm current pricing).
- New `/api/health` endpoint. It returns 200 with the database state; tested with the database up and down.
- Migrations take an advisory lock, so the web and worker pre-deploy steps can run concurrently (tested on a fresh database).
- Node 22 pinned (`.node-version`, `engines`). `tsx` moved to runtime dependencies for the worker. Worker shutdown fits Render's SIGTERM window.
- **Owner actions:** merge this branch into `main`, create the Supabase project (Ohio, Session pooler string), apply the Blueprint and enter its secrets, then run the Congress bootstrap. Steps are in docs/DEPLOYMENT.md §5.
- **Not done:** no Render or Supabase account exists from this environment, so nothing is deployed. The Render settings above were checked through web search only (render.com couldn't be opened here).

## 2026-11-30 — First production deployment, data load and hardening
**Deployed and running** (Render: website + worker, Ohio; Supabase: us-east-2)
- **Owner setup:**
  - Supabase project, with sign-in URLs, email templates and two-factor configured.
  - Render Blueprint applied.
  - Owner account verified, made admin, and two-factor enrolled.
- **Claude's access:**
  - a Supabase management token scoped to one project (database read/write, auth config read/write, project/advisor/log read);
  - a Render API key limited to services, deploys and monitoring, with no access to environment variables.
  - Both expire after 7 days.
- **Data loaded:**
  - NLRB Election Results: 35,547 results, 33,194 cases (291 open RC), 15,085 organizations.
  - 29,874 union records (local and parent).
  - About 4,670 review items waiting for an admin.
- **Congress.gov:**
  - The scheduled worker has run every 6 h since 2026-11-29.
  - The 119th Congress bootstrap is running as a one-off Render job (offset 10,569 of 20,228 at 22:40 UTC).
  - 240 labor bills published so far, 11 keyword matches held for review.

**Production problems found and fixed** (each with tests; PRs #2–#7)
| Problem (evidence) | Fix |
| --- | --- |
| Website build pre-rendered pages from an empty database (`relation "cases" does not exist`) | Database pages render per request (`connection()`) |
| Unclear `28P01` login failures | Migration prints a password-free `database target:` line. Cause was the unsaved `[YOUR-PASSWORD]` placeholder in Render. |
| One Congress bill timing out failed whole runs (runs #4, #5) | Bills that keep failing are deferred and retried next run. More than 25 per run fails as an outage; a deferred bill now returning 404 is dropped. |
| Two-factor page broke on reload (duplicate factor name) | Unverified factors are cleared before enrolling |
| NLRB file had no `.csv` extension, and uploads over 10 MB were truncated by the proxy body limit (Render log) | No extension filter (contents still schema-checked); `proxyClientMaxBodySize` 120 MB |
| Website killed for running out of memory at 512 MB during import (Render events) | `Intl.DateTimeFormat` per call leaked more than 1 GB: now one formatter per zone. Import, recompute and reprocess run on the worker (`import_uploads`, migration 0007). Heap caps in the start commands. Measured worker peak about 330 MB for a full import. |
| `EMAXCONNSESSION`: Supabase session pooler limited to 15 clients | Pools: web 3, worker 3 + pg-boss 3, jobs 3 (docs/OPERATIONS.md) |
| Congress.gov at 12–17 s per request stalled the bootstrap | 5 concurrent fetches, checkpoint every 25 bills |
| A cancelled job's pooled session kept its advisory lock for 70 min (ended by hand) | Expiring job leases (migration 0008, `ingestion/jobs/lease.ts`); migrations wait at most 2 min for their lock, then fail with instructions |
| Security advisor: mutable `search_path` | Migration 0006 |

**Tests:** 110 passing (12 files, including database tests against Postgres 16). Typecheck, lint and production build pass.

**Open items**
- **Owner:**
  - Review `/admin/review`, especially union-name merges, before relying on union records.
  - Optionally enable leaked-password protection in Supabase (may need the Pro plan).
  - Revoke the Supabase and Render API keys when setup work ends (they also expire on their own).
- **Congress:** finish the 119th bootstrap, then the 118th (`npm run job -- congress-bills --congress 118 --budget 18000` as a one-off Render job).
- **Not built:** NLRB case-search connector (needs a sample export), news/social connectors, Federal Register/eCFR/state legislation, counsel (attorney/firm) data source.
- **Still to measure in production:** Render one-off job memory (Render metrics weren't read), and whether the scheduled worker runs the 03:17 ET nightly reconcile cleanly on the new code.

## 2026-12-01 — NLRB Recent Filings (case search) connector
- The owner staged the real export (58,053 rows) through the new "Stage for review" upload (PR #9). Profile and contract are in docs/SOURCES/nlrb-recent-filings.md.
- New connector and import job, with the election import's safeguards: strict columns, lease, volume-drop hold, idempotent upserts, no deletions, review queue. Status changes are guarded by export time (`status_as_of`, migration 0010), so neither importer can roll a newer status back with an older file.
- The admin importer detects the export type. The worker imports either one.
- **Column 3 (employees)** now shows the petitioned unit's size from "No. of Employees", labelled with source and date. The case page shows the petitioned unit, its description and the NLRB status detail (e.g. "Open - Blocked").
- **Verified locally with the real file:**
  - 58,050 cases (885 open, 30 blocked), 57,640 with a unit size, 4 negative counts held for review;
  - about 7 s through the worker, peak about 310 MB;
  - a replay inserts and updates nothing.
- **Tests:** 124 passing (connector unit tests; database tests for import, replay, the status as-of guard across both importers, drift, volume drop and worker dispatch).
- **Expected effect in production:** about 24,857 new cases, including 578 open (353 RC) new petitions not yet in the portal.
- **Gaps:**
  - no union named on open petitions;
  - unfair labor practice (C) cases need their own export;
  - automated download not verified.

## 2026-12-01 — NLRB case-page connector (counsel, unions on petitions, docket)
- **Checked first:** NLRB's `robots.txt` allows `/case/` pages, and 20 real pages were profiled.
- **Contract:** docs/SOURCES/nlrb-case-pages.md.
- **Owner decisions:**
  - lawyer records are strict and accrue going forward: counsel is credited only for elections after we first observed them listed;
  - the crawl does open cases daily, then a slow backfill of about 1,000 closed cases a day.
- **Built:**
  - page parser with layout-drift detection, treating NLRB's "data is not available" as an empty section;
  - hourly worker job with a lease;
  - migration 0011: `case_participants` (public; city/state only, no addresses or phones), `case_page_checks` (staff), repeat-safe keys for counsel and docket rows.
- **Fills:**
  - union names on new petitions;
  - the legal representative column (employer counsel with "listed since" date);
  - recent docket entries.
- **Lawyer-record column:** still "insufficient verified data" until observed counsel reaches an election.
- **Bug caught in the live check and fixed:**
  - the "Petitioner" side is the employer in RM cases and usually an individual in RD cases, so a side's role now comes from who is listed on it;
  - verified on real RC, RM and RD pages.
- **Tests:** 135 passing, including strict attribution (counsel seen after an election isn't credited; counsel seen before it is), withdrawals, unions only filled when missing, 404s, layout drift and the RM/RD side rules.
- **Employer phone numbers (owner request).** The crawler keeps the phone number NLRB lists for the employer, its additional-service contacts and employer-side counsel, in the staff-only `employer_contacts` table (migration 0012), shown in a staff-only box on the case page.
  - Union, union-counsel and individual-petitioner numbers are never stored.
  - Verified on live RC, RM and RD pages, with no numbers in anonymous pages or the CSV export.
- **Date bug found and fixed (live on the site until this deploy).** Postgres `date` columns came back as UTC-midnight JS Dates, so every calendar date showed one day early in Eastern time (filed Nov 25 → "Nov 24"). It also broke the counsel-versus-election date comparison on case pages.
  - The site's DB client now returns `date` as `YYYY-MM-DD` text.
  - Stored win/loss records were not affected (computed with `::text` dates).
- **Tests:** 138 passing.

## 2026-12-01 — Law-firm duplicate review (Admin → Law firms)
- **Live:** the first production crawl read 80/80 pages: 82 employer-counsel and 45 union-counsel listings, 149 employer phones, 85 unions added to petitions, 135 docket rows.
- **New review screen** listing suggested duplicate firms with evidence (appearances, attorneys, offices). The owner picks the name to keep and merges, or marks the pair different (remembered). There's also a manual merge for unsuggested pairs.
- **A merge:**
  - moves counsel appearances and attorney identities to the kept firm, so records aren't split;
  - sets `merged_into` (migration 0013), which the crawler follows for future spellings;
  - collapses identical appearances and deletes no firm;
  - is audited and queues a records recalculation.
- **Suggestions** are refreshed after each crawl. On production's 67 firms they flag Ogletree Deakins (short versus long name), a Wohlner Kaplon typo ("Culter" versus "Cutler"), and two related Providence in-house entities (owner judgment).
- **Review queue:** added tabs for case-search rows and legislation-relevance items, which were in the queue but not visible.
- **Tests:** 145 passing.

## 2026-12-01 — Labor Law & Current Events: official sources
- **Why the page was empty:** no news source was connected. Demo articles are never shown as real.
- **Built:** a connector and a 2-hourly worker job for 6 NLRB RSS feeds (press releases, announcements, Board, ALJ and appellate decisions, GC memos) and Federal Register **rules and proposed rules** from the NLRB, WHD, OLMS, OSHA and EEOC.
- **Migration 0014:** article source ids and repeat-safe keys; new categories "Agency announcements" and "Agency guidance (memos)".
- **Sources checked first:**
  - DOL's site blocks automated access (Akamai "Access Denied"), so it isn't used;
  - the Federal Register blocked this sandbox's IP once, then worked again.
  - Each source fails independently.
- **Fixes caught in testing:**
  - item dates use Eastern time (an evening-ET item had been dated the next day);
  - an item listed in two NLRB feeds no longer flips between versions on every run;
  - NLRB Privacy Act notices are excluded.
- **Live check:** 60 NLRB items and 5 Federal Register rules; Board decisions link to their cases.
- **Tests:** 155 passing.
- **Not done (needs owner decision or credentials):**
  - AI-written "why it matters" summaries (an AI service, with editorial review);
  - news-media and law-firm alerts (licensing);
  - social platforms (API access);
  - state sources (Ohio).

## 2026-12-01 — Member messaging
- **Owner decisions:**
  - who can talk: opt-in members plus the NEO team;
  - features: 1-to-1 and groups, attachments, live updates, opt-in email alerts.
- **Design:** see docs/MESSAGING.md.
- **Database (migration 0015):**
  - conversations, members, messages, attachments, blocks, reports and suspensions;
  - reads under row-level security; every write through checked functions (membership, opt-in, blocks, suspension, rate limits);
  - staff can't read member-to-member conversations;
  - a private storage bucket with membership rules;
  - Realtime publication.
- **Production checks** (Supabase): the function owner bypasses RLS, so the checked functions can write while members can't; the Realtime publication exists; storage owner columns noted.
- **App:**
  - `/messages` inbox (staff also get the NEO-team inbox), `/messages/new` with opt-in member search, and conversation pages with live updates;
  - attachments, checked by contents with image re-encoding and macros refused, downloaded through members-only signed links;
  - block, report, leave and delete;
  - Admin → Message reports for hide, suspend and dismiss;
  - profile setting "Let other members find and message me" (off by default) and an opt-in email alert preference;
  - a header link to Messages.
- **Email alerts job:** built and tested, but **inactive until SMTP is configured** (`SMTP_URL`, `MAIL_FROM` on the worker).
- **Tests:** 171 passing, including the privacy, safety, attachment and email-alert tests above.
- **Not verified end to end:** real sign-in sessions with Realtime and Storage uploads against Supabase. These need a test in the browser after deploy.
- **Live test (owner, 2026-12-01):** sign-in, sending, attachments and live updates worked in production.

## 2026-12-01 — Unfair labor practice cases
- **Source:** owner's NLRB case-search export of all open ULP cases (the all-ULP export is over 400,000 rows). It has the same 13 columns as Recent Filings, so the existing importer reads it. Profile: 24,441 open charges, mostly CA (18,865) and CB (5,536), filed 1991–2026. See docs/SOURCES/nlrb-recent-filings.md.
- **Fixes before import:**
  - the volume-drop check now compares each case category with its own previous import (a ULP file was being compared with the 58k-row RC file and would have been held, and the next RC file would have been compared with the ULP file);
  - a charge's "No. of Employees" (workers employed per the charge) is no longer stored as a bargaining unit; it is shown separately and labelled as the charging party's unverified figure;
  - ULP cases say why there is no union or unit;
  - the case-page crawler leaves ULP cases out unless `CASE_PAGES_ULP_PER_RUN` is set; otherwise 24k never-checked charges would have displaced the daily RC recheck and the closed-case backfill.
- **Tests:** 173 passing; lint and build pass.
- **Next:** owner imports the staged file after deploy; owner chooses a ULP crawl pace.

## 2026-12-03 — Tap-to-call and tap-to-email
- **Owner request:** every phone number and email opens the phone or mail app when tapped.
- **Shared builders** (`lib/contact/links.ts`, `components/ContactLinks.tsx`):
  - phone links dial with +1, and extensions dial after a pause (`tel:+17202215128,123`);
  - only validated digits and addresses become links.
- **Where:**
  - the Contact page and site footer (NEO's email and phone);
  - staff-only employer and counsel phone numbers on case pages;
  - the reporter's email on Admin → Reports;
  - phone numbers and emails typed in member messages are linked automatically (case numbers, IDs and dates are not).
- **Touch targets** are at least 44 px on touch screens, and numbers don't wrap.
- **Data note:** NLRB case pages list phone numbers but no emails, so the portal stores no employer or counsel emails.
- **Tests:** 182 passing; lint and build pass.

## 2026-12-03 — Phone numbers and counsel easier to find
- **Owner report:** "not seeing any phone numbers … nor a list of attorneys."
- **Findings (production):**
  - the data was there: 824 of 884 open RC cases have employer counsel and 874 have phone numbers;
  - the default list opens on the newest petitions, where employers often haven't listed counsel yet (9 of the first 25 had none);
  - phone numbers were only on each case's own page;
  - closed cases (1,981 of 56,996) and ULP charges (840 of 23,928) are still being read by the crawler.
- **Changes:**
  - **staff see tappable phone numbers in the Active Cases list:** employer numbers under Employer, and each lawyer's name and number under Legal representative, on desktop and in mobile cards. Loaded server-side only for editors and admins; never in public HTML, exports, embeds or previews (`lib/staff/contacts.ts`);
  - the counsel cell now says when the NLRB page was checked ("None listed yet: case page checked Dec 2…") or that it hasn't been read yet, instead of the ambiguous "or not yet checked";
  - **NLRB side mix-ups:** when a case page lists a union under the "Employer" heading (or the reverse), counsel on that side is held for review (Admin → Review → "NLRB side mix-ups") instead of being assigned, and nothing stored is marked withdrawn. The one existing case (18-RC-400197, Ford Harrison recorded as union counsel) was set to unverified, sent to review and audited.
- **Tests:** 183 passing; lint and build pass. Checked against a local copy of 25 production cases.

## 2026-12-04 — Website widget, Hostinger-ready
- **Owner request:** the website (to be hosted on Hostinger) is under construction; build the widget for it.
- **Built:**
  - `/widget` page: pick filters, number of cases and layout; live preview; two copy-paste snippets; step-by-step Hostinger Website Builder and WordPress instructions;
  - improved `/embed/cases`: scope and count, status badges, proposed unit size, location, detailed or compact layout, "Open the full portal" button, source and last-verified line;
  - `public/embed.js`: the auto-sizing loader;
  - the portal may frame its own widget (`'self'`) for the preview.
- **Docs:** docs/EMBED.md, including setting `EMBED_ALLOWED_ORIGINS` when the site launches.
- **Tests:** 187 passing; lint and build pass; cross-origin embed test on desktop and phone. Not yet tested inside a real Hostinger site.

## 2026-12-04 — Branded social preview images
- **Owner request:** share the portal on LinkedIn. LinkedIn can't run the widget, so links show a preview card instead; added branded images for those cards.
- **Built (`lib/og/`):**
  - 1200×630 PNG Open Graph and X cards, rendered on the server with next/og;
  - navy background, Montserrat and Open Sans, a text wordmark only (no invented logo);
  - **site-wide card**, used for the dashboard, the case list and other pages;
  - **case card:**
    - case type and number, a status chip, the employer;
    - the union, proposed unit size, place and region;
    - employer counsel firm (only current, verified, employer-side counsel; "in-house" when the listing names the employer itself);
    - the filing date;
    - charges say "allegations are not findings";
  - **news card:** category, verification label and source;
  - **legislation card:** kind ("Bill (proposed — not law)"), status, latest action and dates;
  - demo content is flagged in crimson;
  - only public page facts; no member, account or staff-only data.
- **Also:** `twitter:card summary_large_image`; legislation pages now set og:title and og:url; case descriptions use "Open"/"Closed".
- **Correction:** `EMBED_ALLOWED_ORIGINS` is already set in `render.yaml` to neoconsultinggroup.org (with and without www), so the widget may not appear in Hostinger's temporary preview address. docs/EMBED.md updated.
- **Tests:** 194 passing; lint and build pass. Cards were rendered from a local copy of production cases and from demo news and legislation, and checked visually. LinkedIn Post Inspector can only be used once deployed.

## 2026-12-04 — Widget allowed on neolaborconsultinggroup.com
- `EMBED_ALLOWED_ORIGINS` (render.yaml) now also lists https://neolaborconsultinggroup.com and its www form, so the public widget can be framed there. The header is fixed at build time, so a redeploy of the web service applies it.
- Found while checking the Hostinger site: it already runs a Next.js site (headless WordPress in `cms/`) deployed from an uploaded archive, so a static upload or a Git deploy would replace it. The portal page there is added through that site's own project or a WordPress page, not by overwriting it.

## 2026-12-09 — Automatic new-filing discovery (hourly)
- **Problem:** the newest case in the portal was filed 2026-11-30 because new filings only arrived through the owner's manual CSV export.
- **Built:** job `nlrb-recent-filings` (hourly at :53 Eastern) reads NLRB's Recent Filings page for the last 14 days of representation petitions and unfair labor practice charges, adds new cases and updates open/closed status of recent cases. Connector `ingestion/connectors/nlrb/recentFilingsPage.ts`, job `ingestion/jobs/discoverFilings.ts`, migration `0016_recent_filings_page.sql`, contract `docs/SOURCES/nlrb-recent-filings-page.md`. Replaces the "nlrb-case-discovery: not built" placeholder.
- **Tested:** 13 new tests (parser, drift, entities, Eastern cutoff, inserts, units only for petitions, status update with locks and audit, repeat-safety, partial pages, source failure, volume-drop hold, charges off). Full suite 207 passing; lint and typecheck clean. Live run into a local copy: 8 pages, 34 s, 74 petitions and 653 charges in the window; replay changed nothing.
- **Not yet:** closures of cases older than 14 days still need the CSV export or a future status crawl.
