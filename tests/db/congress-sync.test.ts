import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { ADMIN_URL, freshDatabase } from "./helpers";
import { congressFake, fakeBill, noSleep, type FakeBill, type FakeOptions } from "../support/congressFake";
import { CongressClient } from "@/ingestion/connectors/congress/client";
import { syncCongressBills, SyncLockedError } from "@/ingestion/jobs/syncCongressBills";
import { nightlyReconcile } from "@/ingestion/jobs/nightlyReconcile";

const NOW = new Date("2026-11-29T15:00:00Z");

describe.skipIf(!ADMIN_URL)("Congress.gov bill sync", () => {
  let sql: postgres.Sql; let drop: () => Promise<void>;
  beforeAll(async () => { ({ sql, drop } = await freshDatabase()); });
  afterAll(async () => { await drop?.(); });

  const n = async (q: string) => (await sql.unsafe(q))[0].n as number;
  const run = (bills: FakeBill[], o: { budget?: number; now?: Date; fake?: FakeOptions } = {}) => {
    const f = congressFake(bills, o.fake);
    const client = new CongressClient({ apiKey: "test", fetch: f.fetch, sleep: noSleep, budget: o.budget ?? 10_000 });
    return { calls: f.calls, out: syncCongressBills(sql, { client, congresses: [119], now: o.now ?? NOW }) };
  };

  // 300 bills (> one 250-row page): 296 labor policy area, 2 keyword-only, 2 irrelevant.
  const bills: FakeBill[] = Array.from({ length: 300 }, (_, i) => fakeBill(i + 1));
  bills[10] = fakeBill(11, { policyArea: "Taxation", title: "To amend the National Labor Relations Act regarding elections" });
  bills[11] = fakeBill(12, { policyArea: null, title: "Overtime Clarity Act" });
  bills[12] = fakeBill(13, { policyArea: "Taxation", title: "Small Business Tax Act" });
  bills[13] = fakeBill(14, { policyArea: "Agriculture and Food", title: "Crop Insurance Act" });
  bills[20] = fakeBill(21, { laws: [{ type: "Public Law", number: "119-77" }], texts: [
    { type: "Introduced in House", date: "2026-02-03T05:00:00Z" }, { type: "Enrolled Bill", date: "2026-06-01T04:00:00Z" }] });

  it("missing key: skipped, no run recorded, source marked inactive", async () => {
    const prev = process.env.CONGRESS_API_KEY; delete process.env.CONGRESS_API_KEY;
    const r = await syncCongressBills(sql, { congresses: [119], now: NOW });
    if (prev !== undefined) process.env.CONGRESS_API_KEY = prev;
    expect(r.status).toBe("skipped");
    expect(await n("select count(*)::int n from ingestion_runs")).toBe(0);
    expect((await sql`select state from sources where id = 'congress-api'`)[0].state).toBe("inactive_no_credentials");
  });

  it("bootstraps all pages, publishes policy-area bills, queues keyword matches", async () => {
    const { out } = run(bills);
    const r = await out;
    expect(r.status).toBe("succeeded");
    expect(r.partitions[0]).toMatchObject({ listed: 300, seen: 300, included: 298, inserted: 298, queuedForReview: 2, complete: true });
    expect(await n("select count(*)::int n from legal_items where source_id = 'congress-api'")).toBe(298);
    expect(await n("select count(*)::int n from legal_items where published")).toBe(296);
    expect(await n("select count(*)::int n from review_items where kind = 'legal_item_relevance'")).toBe(2);
    const [law] = await sql`select status, citations, official_text_url from legal_items where id = 'us-hr-119-21'`;
    expect(law).toMatchObject({ status: "Became Public Law 119-77", citations: ["Public Law 119-77"], official_text_url: "https://www.congress.gov/bill/119th-congress/house-bill/21" });
    const v = await sql`select label, is_current from legal_versions where legal_item_id = 'us-hr-119-21' order by version_date`;
    expect(v.map((x) => [x.label, x.is_current])).toEqual([["Introduced in House", false], ["Enrolled Bill", true]]);
    const [src] = await sql`select state, last_succeeded_at from sources where id = 'congress-api'`;
    expect(src.state).toBe("active");
    const [cp] = await sql`select cursor from connector_checkpoints where source_id = 'congress-api' and partition = '119'`;
    expect(cp.cursor).toMatchObject({ offset: 0, completedThrough: "2026-11-29T15:00:00Z" });
  });

  it("replaying adds nothing and the next window overlaps the previous one", async () => {
    const before = await n("select count(*)::int n from legal_versions");
    const { out, calls } = run(bills, { now: new Date("2026-11-29T16:00:00Z") });
    const r = await out;
    expect(r.partitions[0].window.from).toBe("2026-11-29T13:00:00Z");
    expect(calls[0].url).toContain("fromDateTime=2026-11-29T13%3A00%3A00Z");
    expect(calls[0].url).toContain("sort=updateDate+asc");
    expect(r.partitions[0].inserted).toBe(0);
    expect(await n("select count(*)::int n from legal_items")).toBe(298);
    expect(await n("select count(*)::int n from legal_versions")).toBe(before);
  });

  it("an empty incremental window changes and deletes nothing", async () => {
    const { out } = run([], { now: new Date("2026-11-29T17:00:00Z") });
    const r = await out;
    expect(r.status).toBe("succeeded");
    expect(await n("select count(*)::int n from legal_items")).toBe(298);
    expect(await n("select count(*)::int n from legal_items where published")).toBe(296);
  });

  it("source updates refresh facts but never overwrite editor-locked fields", async () => {
    await sql`update legal_items set title = 'Editor-corrected title', locked_fields = '{title}' where id = 'us-hr-119-5'`;
    const t = "2026-11-29T17:30:00Z";
    const changed = bills.map((b) => (b.number === "5" ? { ...b, updateDate: t, title: "Upstream New Title", latestAction: { actionDate: "2026-11-28", text: "Passed House." } } : b));
    const r = await run(changed, { now: new Date("2026-11-29T18:00:00Z") }).out;
    expect(r.partitions[0]).toMatchObject({ updated: 1 });
    const [row] = await sql`select title, latest_action from legal_items where id = 'us-hr-119-5'`;
    expect(row.title).toBe("Editor-corrected title");
    expect(row.latest_action).toEqual({ date: "2026-11-28", text: "Passed House." });
    expect(await n("select count(*)::int n from audit_events where action = 'legal_item.source_update'")).toBe(1);
  });

  it("a bill that stops matching is kept, still published, and flagged", async () => {
    const t = "2026-11-29T18:30:00Z";
    const changed = bills.map((b) => (b.number === "6" ? { ...b, updateDate: t, policyArea: "Taxation", title: "Tax Thing Act" } : b));
    const r = await run(changed, { now: new Date("2026-11-29T19:00:00Z") }).out;
    expect(r.partitions[0].noLongerMatching).toBe(1);
    expect((await sql`select published from legal_items where id = 'us-hr-119-6'`)[0].published).toBe(true);
    expect(await n("select count(*)::int n from review_items where ref = 'us-hr-119-6'")).toBe(1);
  });

  it("schema drift fails the run, writes nothing, keeps the checkpoint and data", async () => {
    const [cpBefore] = await sql`select cursor from connector_checkpoints where partition = '119'`;
    const drifted = [fakeBill(900, { updateDate: "2026-11-29T19:30:00Z" })];
    const r = await run(drifted, { now: new Date("2026-11-29T20:00:00Z"), fake: { mutateList: (b) => ({ ...b, bills: undefined, results: b.bills }) } }).out;
    expect(r.status).toBe("failed");
    expect(r.error).toMatch(/schema drift/i);
    expect(await n("select count(*)::int n from legal_items where id = 'us-hr-119-900'")).toBe(0);
    expect(await n("select count(*)::int n from legal_items")).toBe(298);
    expect((await sql`select cursor from connector_checkpoints where partition = '119'`)[0].cursor).toEqual(cpBefore.cursor);
    expect((await sql`select state from sources where id = 'congress-api'`)[0].state).toBe("failing");
  });

  it("budget exhaustion stops cleanly; the next run resumes the window without duplicates", async () => {
    const t0 = new Date("2026-11-29T21:00:00Z");
    const newer = Array.from({ length: 280 }, (_, i) => fakeBill(1000 + i, { updateDate: `2026-11-29T20:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z` }));
    const all = [...bills, ...newer];
    const r1 = await run(all, { now: t0, budget: 400 }).out;
    expect(r1.status).toBe("partial");
    expect(r1.partitions[0].complete).toBe(false);
    const [cp] = await sql`select cursor from connector_checkpoints where partition = '119'`;
    expect(cp.cursor.offset).toBeGreaterThan(0);
    const r2 = await run(all, { now: new Date("2026-11-29T22:00:00Z") }).out;
    expect(r2.status).toBe("succeeded");
    expect(r2.partitions[0].window.to).toBe(cp.cursor.to); // resumed the same window
    expect(await n("select count(*)::int n from legal_items where id like 'us-hr-119-1%' and length(id) = 14")).toBe(280);
    expect(await n("select count(*)::int n from legal_items")).toBe(298 + 280);
  });

  it("a page failing after retries keeps earlier pages and the checkpoint at the failed page", async () => {
    const more = Array.from({ length: 300 }, (_, i) => fakeBill(3000 + i, { updateDate: `2026-11-29T22:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z` }));
    const r = await run([...bills, ...more], {
      now: new Date("2026-11-29T23:00:00Z"),
      fake: { failOn: (u) => (u.pathname === "/v3/bill/119" && Number(u.searchParams.get("offset")) > 0 ? { status: 503 } : null) },
    }).out;
    expect(r.status).toBe("failed");
    expect(await n("select count(*)::int n from legal_items where id like 'us-hr-119-3%' and length(id) = 14")).toBeGreaterThan(200);
    const [cp] = await sql`select cursor from connector_checkpoints where partition = '119'`;
    expect(cp.cursor.offset).toBe(250);
    const r2 = await run([...bills, ...more], { now: new Date("2026-11-30T00:00:00Z") }).out;
    expect(r2.status).toBe("succeeded");
    expect(await n("select count(*)::int n from legal_items where id like 'us-hr-119-3%' and length(id) = 14")).toBe(300);
  });

  it("defers a bill that keeps failing, finishes the run, and recovers it next run", async () => {
    const extra = [fakeBill(5000, { updateDate: "2026-11-30T00:30:00Z" }), fakeBill(5001, { updateDate: "2026-11-30T00:31:00Z" })];
    const all = [...bills, ...extra];
    const flaky = (u: URL) => (u.pathname === "/v3/bill/119/hr/5000" ? { status: 503 } : null);
    const r1 = await run(all, { now: new Date("2026-11-30T01:30:00Z"), fake: { failOn: flaky } }).out;
    expect(r1.status).toBe("succeeded");
    expect(r1.partitions[0].deferred).toBe(1);
    expect(await n("select count(*)::int n from legal_items where id = 'us-hr-119-5000'")).toBe(0);
    expect(await n("select count(*)::int n from legal_items where id = 'us-hr-119-5001'")).toBe(1);
    let [cp] = await sql`select cursor from connector_checkpoints where partition = '119'`;
    expect(cp.cursor.deferred).toEqual(["bill/119/hr/5000"]);
    const r2 = await run(all, { now: new Date("2026-11-30T02:30:00Z") }).out;
    expect(r2.partitions[0].deferredRecovered).toBe(1);
    expect(await n("select count(*)::int n from legal_items where id = 'us-hr-119-5000'")).toBe(1);
    [cp] = await sql`select cursor from connector_checkpoints where partition = '119'`;
    expect(cp.cursor.deferred).toEqual([]);
  });

  it("fails the run (keeping committed work) when too many bills fail transiently", async () => {
    const many = Array.from({ length: 40 }, (_, i) => fakeBill(6000 + i, { updateDate: `2026-11-30T03:${String(i).padStart(2, "0")}:00Z` }));
    const r = await run([...bills, ...many], {
      now: new Date("2026-11-30T04:00:00Z"),
      fake: { failOn: (u) => (/\/v3\/bill\/119\/hr\/60[1-3]\d$/.test(u.pathname) ? { status: 500 } : null) },
    }).out;
    expect(r.status).toBe("failed");
    expect(r.error).toMatch(/More than 25/);
    expect(r.partitions[0].seen).toBeGreaterThan(0); // report survives the failure
    expect(await n("select count(*)::int n from legal_items where id between 'us-hr-119-6000' and 'us-hr-119-6009'")).toBe(10);
    const [cp] = await sql`select cursor from connector_checkpoints where partition = '119'`;
    expect(cp.cursor.offset).toBeGreaterThan(0);
    expect(cp.cursor.deferred.length).toBe(26);
  });

  it("fetches with bounded concurrency and checkpoints every batch within a page", async () => {
    await sql`delete from connector_checkpoints where partition = '119'`; // fresh window, independent of earlier tests
    const many = Array.from({ length: 120 }, (_, i) => fakeBill(7000 + i, { updateDate: `2026-11-30T05:${String(Math.floor(i / 2)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z` }));
    const f = congressFake([...bills, ...many]);
    let inFlight = 0, maxInFlight = 0;
    const client = new CongressClient({ apiKey: "t", sleep: noSleep, budget: 1 + 60, fetch: async (u, i) => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      try { return await f.fetch(u, i); } finally { inFlight--; }
    } });
    const r = await syncCongressBills(sql, { client, congresses: [119], now: new Date("2026-11-30T06:30:00Z") });
    expect(r.status).toBe("partial");
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(5);
    // The budget ran out inside the first 250-bill page: the finished prefix was still saved.
    const [cp] = await sql`select cursor from connector_checkpoints where partition = '119'`;
    expect(cp.cursor.offset).toBeGreaterThan(0);
    expect(cp.cursor.offset).toBeLessThan(250);
    expect(cp.cursor.offset).toBe(r.partitions[0].seen);
  });

  it("drops a deferred bill that no longer exists at the source instead of failing every run", async () => {
    await sql`update connector_checkpoints set cursor = jsonb_set(cursor, '{deferred}', '["bill/119/hr/99999"]') where partition = '119'`;
    const r = await run(bills, { now: new Date("2026-11-30T07:30:00Z") }).out;
    expect(r.status).not.toBe("failed");
    expect(r.partitions[0].warnings.join(" ")).toMatch(/Dropped deferred bill\/119\/hr\/99999/);
    const [cp] = await sql`select cursor from connector_checkpoints where partition = '119'`;
    expect(cp.cursor.deferred ?? []).not.toContain("bill/119/hr/99999");
  });

  it("refuses an empty bootstrap", async () => {
    const r = await syncCongressBills(sql, { client: new CongressClient({ apiKey: "t", fetch: congressFake([]).fetch, sleep: noSleep }), congresses: [118], now: NOW });
    expect(r.status).toBe("failed");
    expect(r.error).toMatch(/0 bills/);
  });

  it("prevents overlapping runs", async () => {
    const slow = congressFake(bills);
    const gate = new Promise<void>((res) => setTimeout(res, 300));
    const client = new CongressClient({ apiKey: "t", sleep: noSleep, fetch: async (u, i) => { await gate; return slow.fetch(u, i); } });
    const first = syncCongressBills(sql, { client, congresses: [119], now: new Date("2026-11-30T01:00:00Z") });
    await new Promise((r) => setTimeout(r, 100));
    await expect(syncCongressBills(sql, { client: new CongressClient({ apiKey: "t", fetch: slow.fetch, sleep: noSleep }), congresses: [119] })).rejects.toBeInstanceOf(SyncLockedError);
    await first;
  });

  it("guests see only published bills (RLS)", async () => {
    const { as } = await import("./helpers");
    const rows = await as(sql, "anon", null, (tx) => tx`select count(*)::int n from legal_items`);
    expect(rows[0].n).toBe(await n("select count(*)::int n from legal_items where published"));
    await expect(as(sql, "anon", null, (tx) => tx`select * from connector_checkpoints`)).rejects.toThrow();
  });

  it("nightly reconcile marks stalled runs failed and stale sources degraded", async () => {
    await sql`update sources set state = 'active' where id = 'congress-api'`; // independent of earlier tests
    await sql`insert into ingestion_runs (source_id, kind, status, started_at) values ('congress-api', 'scheduled', 'running', '2026-11-28T00:00:00Z')`;
    const r = await nightlyReconcile(sql, new Date("2026-12-05T00:00:00Z"));
    expect(r.stalledRuns.length).toBe(1);
    expect(r.degradedSources).toEqual(["congress-api"]);
    expect((await sql`select state from sources where id = 'congress-api'`)[0].state).toBe("degraded");
    expect(await n("select count(*)::int n from ingestion_runs where status = 'running'")).toBe(0);
  });
});
