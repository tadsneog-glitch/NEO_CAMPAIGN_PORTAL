import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { PgBoss } from "pg-boss";
import { ADMIN_URL, freshDatabase } from "./helpers";
import { enqueueManualRun, startWorker, type WorkerHandle } from "@/jobs/worker";

const waitFor = async (fn: () => Promise<boolean>, ms = 20_000) => {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await fn()) return; await new Promise((r) => setTimeout(r, 200)); }
  throw new Error("timed out");
};

describe.skipIf(!ADMIN_URL)("background worker (pg-boss)", () => {
  let sql: postgres.Sql; let url: string; let drop: () => Promise<void>; let w: WorkerHandle | null = null;
  const prevKey = process.env.CONGRESS_API_KEY;
  beforeAll(async () => { delete process.env.CONGRESS_API_KEY; ({ sql, url, drop } = await freshDatabase()); });
  afterAll(async () => { await w?.stop(); if (prevKey !== undefined) process.env.CONGRESS_API_KEY = prevKey; await drop?.(); });

  it("starts, reports inactive jobs honestly, registers DST-aware schedules and heartbeats", async () => {
    w = await startWorker({ databaseUrl: url, log: () => {} });
    expect(w.active).toEqual(["nightly-reconcile", "nlrb-case-pages", "nlrb-recent-filings", "news-sync", "import-election-file", "recompute-records", "reprocess-elections"]);
    expect(w.inactive).toEqual([{ name: "congress-bills", reason: "CONGRESS_API_KEY is not set" },
      { name: "message-email-alerts", reason: "SMTP_URL and MAIL_FROM are not set (outgoing email not configured)" }]);
    const [hb] = await sql`select worker_id, jobs from worker_heartbeats`;
    expect(hb.jobs).toEqual(w.active);
    const boss = new PgBoss({ connectionString: url, schema: "pgboss", supervise: false, schedule: false, migrate: false, max: 1 });
    await boss.start();
    const s = await boss.getSchedules();
    await boss.stop({ graceful: false });
    expect(s.map((x) => [x.name, x.cron, x.options?.tz ?? (x as unknown as { tz?: string }).tz]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([["news-sync", "41 */2 * * *", "America/New_York"], ["nightly-reconcile", "17 3 * * *", "America/New_York"], ["nlrb-case-pages", "23 * * * *", "America/New_York"], ["nlrb-recent-filings", "53 * * * *", "America/New_York"]]);
  });

  it("executes a queued job in the worker process with no browser involved", async () => {
    const id = await enqueueManualRun(url, "nightly-reconcile", "test");
    expect(id).toBeTruthy();
    await waitFor(async () => (await sql`select 1 from audit_events where action = 'reconcile.nightly'`).length > 0);
  });

  it("removes its heartbeat on graceful stop", async () => {
    await w!.stop(); w = null;
    expect((await sql`select count(*)::int n from worker_heartbeats`)[0].n).toBe(0);
  });
});
