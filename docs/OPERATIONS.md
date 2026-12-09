# Operations runbook: scheduled updates

## What runs
`npm run worker` (`scripts/worker.mts` → `jobs/worker.ts`) is a long-running Node process. It keeps its queue and schedules in Postgres through pg-boss, schema `pgboss`, created on first start.

| Job | Default schedule (America/New_York) | What it does |
| --- | --- | --- |
| `congress-bills` | `7 */6 * * *` (every 6 h, minute 7) | Incremental Congress.gov bill sync. Inactive unless `CONGRESS_API_KEY` is set. |
| `nightly-reconcile` | `17 3 * * *` (03:17 daily) | Marks stalled runs failed, marks stale sources `degraded`, recomputes record statistics. |
| `news-sync` | `41 */2 * * *` (every 2 h) | Official news: NLRB RSS feeds and Federal Register rules and proposed rules. One source failing doesn't stop the other. See docs/SOURCES/official-news.md. |
| `message-email-alerts` | `*/10 * * * *` | Opt-in "you have new messages" emails (no content). Inactive until `SMTP_URL` and `MAIL_FROM` are set on the worker. See docs/MESSAGING.md. |
| `nlrb-case-pages` | `23 * * * *` (hourly) | Reads up to 80 NLRB case pages (one every 3 s): open cases about daily, then closed-case backfill. Records participants, counsel (dated by first observation), unions on petitions and the latest docket rows. Unfair labor practice charges only when `CASE_PAGES_ULP_PER_RUN` is set (extra pages per run, default 0 = off). See docs/SOURCES/nlrb-case-pages.md. Optional env: `CASE_PAGES_PER_RUN`, `CASE_PAGES_ULP_PER_RUN`. |
| `nlrb-recent-filings` | `53 * * * *` (hourly) | New-filing discovery from NLRB's Recent Filings page: reads the last 14 days of petitions and charges (newest first, 100 per page, one page every 3 s; about 8 pages, 35 s), adds cases the portal doesn't have and updates open/closed status of recent cases. A total that drops below half of the last run's is held. See docs/SOURCES/nlrb-recent-filings-page.md. Optional env: `RECENT_FILINGS_LOOKBACK_DAYS` (default 14), `RECENT_FILINGS_INCLUDE_ULP=0` to skip charges. |
| `news-discovery` (every 2 h) | not scheduled | News media and social sources: not built. Listed as "Not built" in Admin. |

- Cron is evaluated in each schedule's time zone by pg-boss, so DST is handled; timestamps are stored in UTC.
- Admins change a cadence by updating `job_schedules`. The worker picks up changes within 5 minutes.
- Queue behaviour:
  - Each queue is `singleton`: one active run, never overlapping. Each job also takes its own advisory lock.
  - Failed jobs retry 4 times with exponential backoff and jitter (60 s base, capped at 30 min), then go to `<job>-dead`.
- The worker writes `worker_heartbeats` every 60 s. Admin and Methodology say "Scheduled updates are running" only when a heartbeat is under 5 minutes old.

## Environment on the worker host
```
DATABASE_URL=postgres://…            # Supabase Session pooler string (port 5432), not the transaction pooler
CONGRESS_API_KEY=…                   # from api.congress.gov/sign-up
# optional
CONGRESS_REQUESTS_PER_HOUR=4500
CONGRESS_RUN_BUDGET=1500
```
pg-boss needs a session connection. On Render use the Supabase Session pooler (IPv4). The direct host is IPv6-only without the IPv4 add-on. Never use port 6543.

## Hosting (chosen: Render; not deployed yet)
- The worker is the `neo-campaign-portal-worker` background worker in `render.yaml`. Setup steps are in docs/DEPLOYMENT.md §5.
- Run **one** worker instance. More are safe (singleton queues plus advisory locks), but they add nothing.
- On SIGTERM the worker stops gracefully within 20 s and removes its heartbeat.
- Logs are on Render's **Logs** tab: one JSON line per event, with no personal data or secrets.
- For one-off commands such as the bootstrap or `npm run job`, use the worker's **Shell** tab.

## Manual operations
- **Run a job once in-process:**

```bash
npm run job -- congress-bills --congress 119 --budget 200
```

- **Run nightly reconciliation by hand:**

```bash
npm run job -- nightly-reconcile
```

- **Admin → Scheduled jobs → Run now** queues a run that the worker executes. Without a running worker it waits, and the page says so.
- **Pause a job:**

```sql
update job_schedules set enabled = false where job = 'congress-bills';
```

## Failure handling
- A run that fails (schema drift, auth error, page failure after retries) marks the source `failing` and keeps the last verified data and checkpoint. Check Admin → Recent ingestion runs for the error.
- `API_KEY_INVALID` means the key is wrong or revoked. Replace `CONGRESS_API_KEY` and restart the worker.
- Inspect dead-lettered jobs:

```sql
select * from pgboss.job where name like '%-dead';
```

## Verification done
Done on 2026-11-29, locally, against Postgres 16 (not on a deployed host):
- The worker process started from the CLI with no browser and executed `nightly-reconcile` from its cron schedule.
- The worker tests cover queued execution, schedule registration in America/New_York, honest inactive-job reporting, and heartbeat cleanup.
- A live `congress-bills` run against the real API (budget 120) validated all response shapes and saved a resumable checkpoint.

## Database connections
Supabase's **session pooler** limits all clients together to its pool size: 15 on the smallest compute, shown in Supabase under Database → Settings → Connection pooling. Going over gives `EMAXCONNSESSION max clients reached in session mode` (seen in production on 2026-11-30).

| Process | Connections |
| --- | --- |
| Website (`DATABASE_POOL_MAX`, default 3) | 3 |
| Worker: jobs + pg-boss | 3 + 3 |
| One-off job (`npm run job`) | 3 |
| Admin "Run now" / import enqueue (short-lived) | 1 |
| Migration (pre-deploy, short-lived) | 1 |

That's about 14 at most, and around 9–12 normally. A deploy briefly runs the old and new instances side by side, which can overlap for a moment. pg-boss retries in that case. If you add instances or run several one-off jobs at once, raise Supabase's pool size (paid compute) or lower these numbers.

## Memory (512 MB instances)
Measured on 2026-11-30 with a 35,600-row export:
- the idle website uses about 145 MB;
- a worker importing the file and recalculating records peaks at about 330 MB.

Heavy work (imports, record recalculation, reprocess) runs only on the worker; the website just stores the upload and queues the job. The start commands cap the V8 heap (website 320 MB, worker and jobs 256 MB) so garbage is collected before the container limit is reached.
