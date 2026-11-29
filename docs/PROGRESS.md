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
