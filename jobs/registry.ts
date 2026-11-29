/**
 * Scheduled jobs. Only jobs whose connector exists are listed; a job whose
 * prerequisites are missing is reported as inactive and never scheduled, so
 * nothing pretends to ingest. Cadence lives in the job_schedules table
 * (America/New_York cron, DST-aware) so admins can tune it without a deploy.
 */
import type postgres from "postgres";
import { syncCongressBills, SyncLockedError } from "@/ingestion/jobs/syncCongressBills";
import { nightlyReconcile } from "@/ingestion/jobs/nightlyReconcile";

export interface JobContext { sql: postgres.Sql; jobId: string; kind: "scheduled" | "manual" }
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
];

/** Not yet runnable; listed so the gap is visible rather than silent. */
export const PLANNED_JOBS = [
  { name: "nlrb-case-discovery", cadence: "every 60 minutes", reason: "Needs a confirmed NLRB case-search export format (sample export)" },
  { name: "news-discovery", cadence: "every 2 hours", reason: "No news/social connector or credentials configured" },
];

export const jobByName = (n: string) => JOBS.find((j) => j.name === n);
