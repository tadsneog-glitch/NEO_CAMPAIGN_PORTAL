/**
 * Scheduled jobs. Only jobs whose connector exists are listed; a job whose
 * prerequisites are missing is reported as inactive and never scheduled, so
 * nothing pretends to ingest. Cadence lives in the job_schedules table
 * (America/New_York cron, DST-aware) so admins can tune it without a deploy.
 */
import type postgres from "postgres";
import { syncCongressBills, SyncLockedError } from "@/ingestion/jobs/syncCongressBills";
import { nightlyReconcile } from "@/ingestion/jobs/nightlyReconcile";
import { importElectionResults, recomputeAggregates } from "@/ingestion/jobs/importElectionResults";
import { reprocessStoredResults } from "@/ingestion/jobs/reprocess";
import { importRecentFilings, RF_SOURCE_ID } from "@/ingestion/jobs/importRecentFilings";
import { CasePagesLockedError, syncCasePages } from "@/ingestion/jobs/syncCasePages";
import { discoverFilings, DiscoveryLockedError } from "@/ingestion/jobs/discoverFilings";
import { NewsLockedError, syncNews } from "@/ingestion/jobs/syncNews";
import { sendMessageAlerts } from "@/ingestion/jobs/messageEmails";
import { exportTimeFromFileName } from "@/ingestion/connectors/nlrb/recentFilingsCsv";

export interface JobContext { sql: postgres.Sql; jobId: string; kind: "scheduled" | "manual"; data?: Record<string, unknown> }
export interface JobDef {
  name: string;
  description: string;
  /** Null when runnable; otherwise why the job is inactive (shown to admins). */
  inactiveReason: () => string | null;
  expireInSeconds: number;
  run: (ctx: JobContext) => Promise<unknown>;
}

/** Thrown for outcomes that must not be retried (e.g. another run holds the lock). */
export class NonRetryable extends Error {}

export const JOBS: JobDef[] = [
  {
    name: "congress-bills",
    description: "Congress.gov: labor-related federal bills, incremental by update date",
    inactiveReason: () => (process.env.CONGRESS_API_KEY ? null : "CONGRESS_API_KEY is not set"),
    expireInSeconds: 3 * 3600,
    run: async ({ sql, jobId, kind }) => {
      try {
        const r = await syncCongressBills(sql, { jobId, kind });
        if (r.status === "failed") throw new Error(r.error ?? "Congress.gov sync failed");
        return { status: r.status, runId: r.runId, requests: r.requests };
      } catch (e) {
        if (e instanceof SyncLockedError) throw new NonRetryable(e.message);
        throw e;
      }
    },
  },
  {
    name: "nightly-reconcile",
    description: "Stalled-run and stale-source checks; record statistics recalculation",
    inactiveReason: () => null,
    expireInSeconds: 3600,
    run: async ({ sql }) => nightlyReconcile(sql),
  },
  {
    name: "nlrb-case-pages",
    description: "NLRB case pages: participants, unions on petitions, counsel (dated by first observation), latest docket",
    inactiveReason: () => null,
    expireInSeconds: 1800,
    run: async ({ sql }) => {
      try {
        const r = await syncCasePages(sql, { budget: Number(process.env.CASE_PAGES_PER_RUN ?? 80), ulpBudget: Number(process.env.CASE_PAGES_ULP_PER_RUN ?? 0) });
        if (r.status === "failed") throw new Error(r.error ?? "Case-page crawl failed");
        return { runId: r.runId, ...r.report };
      } catch (e) {
        if (e instanceof CasePagesLockedError) throw new NonRetryable(e.message);
        throw e;
      }
    },
  },
  {
    name: "nlrb-recent-filings",
    description: "New NLRB petitions and charges from the Recent Filings page (last 14 days); adds new cases and updates open/closed status",
    inactiveReason: () => null,
    expireInSeconds: 1500,
    run: async ({ sql }) => {
      try {
        const kinds = process.env.RECENT_FILINGS_INCLUDE_ULP === "0" ? (["R"] as const) : (["R", "C"] as const);
        const r = await discoverFilings(sql, { kinds: [...kinds], lookbackDays: Number(process.env.RECENT_FILINGS_LOOKBACK_DAYS ?? 14) });
        if (r.status === "failed") throw new Error(r.error ?? "New-filing discovery failed");
        const { insertedCases, ...summary } = r.report;
        return { runId: r.runId, status: r.status, note: r.error, ...summary, insertedSample: insertedCases.slice(0, 20) };
      } catch (e) {
        if (e instanceof DiscoveryLockedError) throw new NonRetryable(e.message);
        throw e;
      }
    },
  },
  {
    name: "news-sync",
    description: "Official news: NLRB RSS (press, announcements, Board/ALJ/appellate decisions, GC memos) and Federal Register rules",
    inactiveReason: () => null,
    expireInSeconds: 900,
    run: async ({ sql }) => {
      try {
        const r = await syncNews(sql);
        // A blocked or failing source is recorded per source; only fail (retry) if every source failed.
        if (r.results.every((x) => !x.ok)) throw new Error(r.results.map((x) => `${x.sourceId}: ${x.error}`).join("; "));
        return r.results;
      } catch (e) {
        if (e instanceof NewsLockedError) throw new NonRetryable(e.message);
        throw e;
      }
    },
  },
  {
    name: "message-email-alerts",
    description: "Opt-in 'you have new messages' emails (no message content)",
    inactiveReason: () => (process.env.SMTP_URL && process.env.MAIL_FROM ? null : "SMTP_URL and MAIL_FROM are not set (outgoing email not configured)"),
    expireInSeconds: 600,
    run: async ({ sql }) => sendMessageAlerts(sql),
  },
  // On-demand only (no job_schedules row): heavy work moved off the web instance.
  {
    name: "import-election-file",
    description: "Import an uploaded NLRB Election Results file, then recalculate records",
    inactiveReason: () => null,
    expireInSeconds: 3600,
    run: async ({ sql, data }) => importUploaded(sql, Number(data?.uploadId)),
  },
  {
    name: "recompute-records",
    description: "Recalculate union and counsel win/loss records from stored election results",
    inactiveReason: () => null,
    expireInSeconds: 1800,
    run: async ({ sql }) => ({ aggregates: await recomputeAggregates(sql) }),
  },
  {
    name: "reprocess-elections",
    description: "Re-run classification over stored election rows (after approving union aliases), then recalculate records",
    inactiveReason: () => null,
    expireInSeconds: 3600,
    run: async ({ sql }) => {
      const r = await reprocessStoredResults(sql, null);
      if (r.status === "failed") throw new Error(r.error ?? "Reprocess failed");
      return { status: r.status, runId: r.runId };
    },
  },
];

/** Import a file the web instance stored in import_uploads. The content is deleted once processed. */
export async function importUploaded(sql: postgres.Sql, uploadId: number) {
  if (!Number.isInteger(uploadId) || uploadId <= 0) throw new NonRetryable("Missing upload id.");
  const [u] = await sql<{ content: string; uploaded_by: string | null; allow_volume_drop: boolean; status: string; source_id: string; file_name: string | null }[]>`
    update import_uploads set status = 'processing' where id = ${uploadId} and status in ('queued', 'processing')
    returning content, uploaded_by, allow_volume_drop, status, source_id, file_name`;
  if (!u) throw new NonRetryable(`Upload ${uploadId} is not waiting to be imported.`);
  const common = { triggeredBy: u.uploaded_by, allowVolumeDrop: u.allow_volume_drop };
  const isFilings = u.source_id === RF_SOURCE_ID;
  const r = isFilings
    ? await importRecentFilings(sql, u.content, { ...common, fileName: u.file_name })
    : await importElectionResults(sql, u.content, { ...common, recompute: false, exportedAt: exportTimeFromFileName(u.file_name) });
  const ok = r.status === "succeeded";
  // Keep the file only if the import didn't complete (so it can be retried); never keep it once imported.
  await sql`update import_uploads set status = ${ok ? "done" : "failed"}, run_id = ${r.runId}, error = ${r.error},
    content = case when ${ok} then '' else content end where id = ${uploadId}`;
  if (ok && !isFilings) await recomputeAggregates(sql); // records come from election results only
  return { status: r.status, runId: r.runId, inserted: r.inserted, error: r.error };
}

/** Not yet runnable; listed so the gap is visible rather than silent. */
export const PLANNED_JOBS = [
  { name: "news-media-and-social", cadence: "every 2 hours", reason: "News media, law-firm alerts and social platforms need licensing or API credentials; official sources run in news-sync" },
];

export const jobByName = (n: string) => JOBS.find((j) => j.name === n);
