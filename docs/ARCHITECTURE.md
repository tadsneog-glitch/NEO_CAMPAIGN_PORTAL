# Architecture plan & data-source assessment

## Stack (chosen 2026-11-29)
- **Next.js 16.4 (App Router, Turbopack) + React 19.3 + TypeScript.** Server-rendered public pages; filters live in the URL, so back navigation and sharing keep them.
- **PostgreSQL via Supabase** (planned, step 3) for the database, Auth (email/password, verification, reset, admin MFA) and Storage (profile photos), with row-level security on private tables. Supabase is chosen for portability: the database is plain Postgres and can be moved.
- **Background worker** (built in step 4; not deployed): `npm run worker`, a separate Node process on pg-boss 12 (Postgres-backed queue and cron, schema `pgboss`). It runs singleton queues, retries with backoff and jitter, keeps dead-letter queues, uses DST-aware America/New_York schedules from `job_schedules`, and writes heartbeats. It must run on a host that keeps it alive (Railway, Render or Fly.io). Vercel Cron alone is not durable enough. See docs/OPERATIONS.md.
- **Fonts** are self-hosted with @fontsource (Montserrat, Open Sans), so no third-party font requests are made.

## Data flow
`ingestion/connectors/*` → raw snapshot + hash → normalize → validate → identity resolution → classify → publish verified facts → recompute records → revalidate page caches.
Pages read through `lib/data/repository.ts`. It serves fixtures today and will query Postgres read models once `DATABASE_URL` is set.

## Source assessment (verified 2026-11-29)
| Source | Finding |
| --- | --- |
| nlrb.gov case search (`/search/case`) | Reachable. Server-rendered results with stable `/case/NN-XX-NNNNNN` links and case-type/status facets. |
| nlrb.gov CSV download | Present. The site's own download button calls `/nlrb-downloads/start-download/case_search/{cacheId}/{token}`, polls `/nlrb-downloads/progress/{id}`, then fetches the finished file. Up to 100,000 records per download. **Not exercised yet**: an automatic permission check blocked a test export from this environment. The column layout still needs a sample export. |
| NLRB public API | None documented. None is assumed. |
| api.congress.gov | Host allowed. Needs a free API key. |
| Federal Register, eCFR, GovInfo, OLMS, state legislatures, social platforms | Not yet checked. Recorded in `lib/data/sources.ts` as inactive. |

## Coverage matrix
See `/methodology#sources` (generated from `lib/data/sources.ts`) and the state matrix on `/legislation`. Current coverage of real data is **none**.
