/**
 * Nightly reconciliation:
 *  1. Runs left in 'running' long past any plausible duration are marked failed
 *     (a crashed worker cannot leave a source looking busy forever).
 *  2. Sources whose last success is older than 3× their scheduled interval are
 *     marked 'degraded' (stale), so the public register stops looking fresh.
 *  3. Record statistics are recomputed from stored election outcomes.
 * Nothing here deletes data.
 */
import type postgres from "postgres";
import { recomputeAggregates } from "@/ingestion/jobs/importElectionResults";

/** Scheduled interval per automatically synced source (manual imports are not judged stale). */
export const SOURCE_INTERVAL_HOURS: Record<string, number> = { "congress-api": 6 };
export const STALLED_AFTER_HOURS = 6;

export async function nightlyReconcile(sql: postgres.Sql, now = new Date()) {
  const stalledBefore = new Date(now.getTime() - STALLED_AFTER_HOURS * 3_600_000);
  const stalled = await sql<{ id: number }[]>`
    update ingestion_runs set status = 'failed', finished_at = ${now},
      error = coalesce(error, '') || ${`Marked stalled by nightly reconciliation (running over ${STALLED_AFTER_HOURS} h).`}
    where status = 'running' and started_at < ${stalledBefore} returning id`;

  const degraded: string[] = [];
  for (const [id, hours] of Object.entries(SOURCE_INTERVAL_HOURS)) {
    const cutoff = new Date(now.getTime() - 3 * hours * 3_600_000);
    const rows = await sql<{ id: string }[]>`
      update sources set state = 'degraded'
      where id = ${id} and state = 'active' and (last_succeeded_at is null or last_succeeded_at < ${cutoff}) returning id`;
    degraded.push(...rows.map((r) => r.id));
  }

  const aggregates = await recomputeAggregates(sql);
  const detail = { stalledRuns: stalled.map((r) => r.id), degradedSources: degraded, aggregates };
  await sql`insert into audit_events (actor, action, target, detail) values (null, 'reconcile.nightly', 'portal', ${sql.json(detail as never)})`;
  return detail;
}
