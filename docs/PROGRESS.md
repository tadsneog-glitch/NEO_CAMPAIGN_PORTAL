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
