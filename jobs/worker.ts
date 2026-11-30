/**
 * Durable background worker (separate long-running Node process; see
 * docs/OPERATIONS.md). Runs independently of any browser session.
 *
 * pg-boss stores jobs and cron schedules in Postgres (schema `pgboss`):
 *  - `singleton` queues: one active run per job, never overlapping.
 *  - Retries with exponential backoff and jitter, capped; then a dead-letter queue.
 *  - Cron evaluated in America/New_York (DST-aware); timestamps stored in UTC.
 *  - Schedules are re-read from job_schedules every few minutes.
 *  - A heartbeat row lets the portal show whether updates are really running.
 */
import os from "node:os";
import postgres from "postgres";
import { PgBoss } from "pg-boss";
import { JOBS, NonRetryable, type JobDef } from "@/jobs/registry";

export const dlq = (name: string) => `${name}-dead`;

export interface WorkerHandle { stop: () => Promise<void>; workerId: string; active: string[]; inactive: { name: string; reason: string }[] }

export async function startWorker(opts: { databaseUrl: string; heartbeatMs?: number; scheduleRefreshMs?: number; log?: (m: string, d?: object) => void }): Promise<WorkerHandle> {
  const log = opts.log ?? ((m, d) => console.log(JSON.stringify({ t: new Date().toISOString(), msg: m, ...d })));
  // Connection budget: Supabase's session pooler caps ALL clients at its pool size (15 on
  // the smallest plan). Worker = 3 (jobs; imports hold a lock session + a transaction)
  // + 3 (pg-boss). See docs/OPERATIONS.md "Database connections".
  const sql = postgres(opts.databaseUrl, { max: 3, onnotice: () => {}, prepare: process.env.DATABASE_PREPARE !== "false" });
  const boss = new PgBoss({ connectionString: opts.databaseUrl, schema: "pgboss", application_name: "neo-worker", max: 3 });
  boss.on("error", (e: Error) => log("pgboss.error", { error: e.message }));
  await boss.start();

  const workerId = `${os.hostname()}:${process.pid}`;
  const active: JobDef[] = [], inactive: { name: string; reason: string }[] = [];
  for (const j of JOBS) {
    const reason = j.inactiveReason();
    if (reason) { inactive.push({ name: j.name, reason }); continue; }
    await ensureQueues(boss, j);
    await boss.work<Record<string, unknown>>(j.name, { batchSize: 1 }, async ([job]) => {
      const kind = job.data?.manual ? "manual" : "scheduled";
      const t = Date.now();
      log("job.start", { job: j.name, id: job.id, kind });
      try {
        const out = await j.run({ sql, jobId: job.id, kind, data: job.data ?? {} });
        log("job.done", { job: j.name, id: job.id, ms: Date.now() - t });
        return out;
      } catch (e) {
        if (e instanceof NonRetryable) { log("job.skipped", { job: j.name, id: job.id, reason: e.message }); return { skipped: e.message }; }
        log("job.failed", { job: j.name, id: job.id, error: (e as Error).message });
        throw e; // pg-boss retries with backoff, then dead-letters
      }
    });
    active.push(j);
  }
  for (const i of inactive) log("job.inactive", i);

  const refreshSchedules = async () => {
    const rows = await sql<{ job: string; cron: string; tz: string; enabled: boolean }[]>`select job, cron, tz, enabled from job_schedules`;
    for (const j of active) {
      const s = rows.find((r) => r.job === j.name);
      if (s?.enabled) await boss.schedule(j.name, s.cron, {}, { tz: s.tz });
      else await boss.unschedule(j.name);
    }
  };
  await refreshSchedules();

  const beat = async () => {
    await sql`insert into worker_heartbeats (worker_id, started_at, last_beat_at, version, jobs)
      values (${workerId}, ${startedAt}, now(), ${process.env.npm_package_version ?? null}, ${active.map((j) => j.name)})
      on conflict (worker_id) do update set last_beat_at = now(), jobs = excluded.jobs`;
  };
  const startedAt = new Date();
  await beat();
  const hb = setInterval(() => beat().catch((e) => log("heartbeat.error", { error: (e as Error).message })), opts.heartbeatMs ?? 60_000);
  const sr = setInterval(() => refreshSchedules().catch((e) => log("schedule.error", { error: (e as Error).message })), opts.scheduleRefreshMs ?? 300_000);
  log("worker.started", { workerId, active: active.map((j) => j.name), inactive });

  return {
    workerId, active: active.map((j) => j.name), inactive,
    stop: async () => {
      clearInterval(hb); clearInterval(sr);
      await boss.stop({ graceful: true, timeout: 20_000 }); // within the host's SIGTERM→SIGKILL window
      await sql`delete from worker_heartbeats where worker_id = ${workerId}`;
      await sql.end();
      log("worker.stopped", { workerId });
    },
  };
}

export async function ensureQueues(boss: PgBoss, j: JobDef) {
  const existing = new Set((await boss.getQueues()).map((q) => q.name));
  if (!existing.has(dlq(j.name))) await boss.createQueue(dlq(j.name), { retentionSeconds: 30 * 86400 });
  if (!existing.has(j.name)) {
    await boss.createQueue(j.name, {
      policy: "singleton", retryLimit: 4, retryDelay: 60, retryBackoff: true, retryDelayMax: 1800,
      expireInSeconds: j.expireInSeconds, deadLetter: dlq(j.name),
    });
  }
}

/** Enqueue a one-off run (admin "Run now"). Uses a non-supervising client; the worker executes it. */
export async function enqueueManualRun(databaseUrl: string, name: string, actor: string, data: Record<string, unknown> = {}, opts: { unique?: boolean } = {}): Promise<string | null> {
  const boss = new PgBoss({ connectionString: databaseUrl, schema: "pgboss", supervise: false, schedule: false, migrate: false, max: 1 });
  await boss.start();
  try {
    // "Run now" clicks within 5 minutes collapse into one job; uploads are always distinct.
    return await boss.send(name, { manual: true, actor, ...data }, opts.unique ? {} : { singletonKey: "manual", singletonSeconds: 300 });
  } finally { await boss.stop({ graceful: false }); }
}
