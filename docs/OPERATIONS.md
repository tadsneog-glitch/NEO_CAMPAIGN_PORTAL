# Operations runbook: scheduled updates

## What runs
`npm run worker` (`scripts/worker.mts` → `jobs/worker.ts`) is a long-running Node process. It keeps its queue and schedules in Postgres through pg-boss, schema `pgboss`, created on first start.

| Job | Default schedule (America/New_York) | What it does |
| --- | --- | --- |
| `congress-bills` | `7 */6 * * *` (every 6 h, minute 7) | Incremental Congress.gov bill sync. Inactive unless `CONGRESS_API_KEY` is set. |
| `nightly-reconcile` | `17 3 * * *` (03:17 daily) | Marks stalled runs failed, marks stale sources `degraded`, recomputes record statistics. |
| `nlrb-case-discovery` (every 60 min) and `news-discovery` (every 2 h) | not scheduled | Not built. Listed as "Not built" in Admin. |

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
