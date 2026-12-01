import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { ADMIN_URL, freshDatabase } from "./helpers";
import { casePageHtml } from "../support/casePageHtml";
import { filing, rfCsv } from "../support/rfCsv";
import { importRecentFilings } from "@/ingestion/jobs/importRecentFilings";
import { syncCasePages, type PageFetch } from "@/ingestion/jobs/syncCasePages";
import { FirmMergeError, loadFirmReview, mergeFirms, refreshFirmCandidates } from "@/ingestion/jobs/firms";
import { firmId } from "@/ingestion/connectors/nlrb/casePage";

const noSleep = async () => {};
const pages = (m: Record<string, string>): PageFetch => async (url) => ({ status: 200, text: async () => m[url.split("/case/")[1]] });
const employer = (n: number) => ({ side: "Employer", type: "Employer", name: `Demo Employer ${n}` });
const counsel = (name: string, firm: string) => ({ side: "Employer", type: "Legal Representative", name, firm });

describe.skipIf(!ADMIN_URL)("law-firm merges", () => {
  let sql: postgres.Sql; let drop: () => Promise<void>;
  const LONG = "Ogletree, Deakins, Nash, Smoak & Stewart, P.C.", SHORT = "Ogletree Deakins";
  beforeAll(async () => {
    ({ sql, drop } = await freshDatabase());
    await importRecentFilings(sql, rfCsv([filing(1), filing(2), filing(3), filing(4)]), { fileName: "x--20261130090000" });
    // The same attorney appears under both spellings on different cases (as on real NLRB pages).
    await syncCasePages(sql, { sleep: noSleep, now: () => new Date("2026-12-01T15:00:00Z"), cases: ["00-RC-000001", "00-RC-000002"], fetch: pages({
      "00-RC-000001": casePageHtml([employer(1), counsel("Engeman, Charles", LONG)]),
      "00-RC-000002": casePageHtml([employer(2), counsel("Engeman, Charles", SHORT), counsel("Robbins, James", SHORT)]),
    }) });
  });
  afterAll(async () => { await drop?.(); });
  const firmOf = async (caseNo: string) => sql`select attorney_id, firm_org_id from representation_assignments where case_number = ${caseNo} order by attorney_id`;

  it("suggests the pair once (the crawl refreshes suggestions when it finishes), with its reasons", async () => {
    expect((await sql`select count(*)::int n from review_items where kind = 'firm_merge'`)[0].n).toBe(1);
    const [it] = await sql`select reason, payload from review_items where kind = 'firm_merge'`;
    expect(it.reason).toBe("prefix,shared_attorney");
    expect(await refreshFirmCandidates(sql)).toBe(0); // not re-added
  });

  it("the Law firms page's data loads (every query the page runs), before and after a merge", async () => {
    const before = await loadFirmReview(sql);
    expect(before.open).toBe(1);
    expect(before.stats.get(firmId(SHORT))).toMatchObject({ appearances: 2, cases: 1 });
    expect(before.firms.length).toBe(2);
    expect(before.recent).toEqual([]);
  });

  it("merges: appearances and attorney identities move to the kept firm; nothing deleted", async () => {
    const r = await mergeFirms(sql, firmId(LONG), firmId(SHORT), null);
    expect(r).toMatchObject({ moved: 2, collapsed: 0 });
    for (const c of ["00-RC-000001", "00-RC-000002"]) expect((await firmOf(c)).every((x) => x.firm_org_id === firmId(LONG))).toBe(true);
    const ids = new Set((await sql`select distinct attorney_id from representation_assignments where attorney_name = 'Engeman, Charles'`).map((x) => x.attorney_id));
    expect(ids.size).toBe(1); // one attorney identity, so his record isn't split
    const [old] = await sql`select merged_into from organizations where id = ${firmId(SHORT)}`;
    expect(old.merged_into).toBe(firmId(LONG));
    expect((await sql`select status from review_items where kind = 'firm_merge'`)[0].status).toBe("resolved");
    expect((await sql`select count(*)::int n from audit_events where action = 'firm.merge'`)[0].n).toBe(1);
    const after = await loadFirmReview(sql);
    expect(after.open).toBe(0);
    expect(after.firms.map((f) => f.id)).toEqual([firmId(LONG)]);
    expect(after.recent[0].detail).toMatchObject({ kept: { name: LONG }, merged: { name: SHORT }, moved: 2 });
    expect(after.recent[0].at).toBeInstanceOf(Date);
  });

  it("future crawls file the merged spelling under the kept firm", async () => {
    await syncCasePages(sql, { sleep: noSleep, now: () => new Date("2026-12-02T15:00:00Z"), cases: ["00-RC-000003"], fetch: pages({
      "00-RC-000003": casePageHtml([employer(3), counsel("Engeman, Charles", SHORT)]) }) });
    const rows = await firmOf("00-RC-000003");
    expect(rows.map((x) => x.firm_org_id)).toEqual([firmId(LONG)]);
    expect(rows[0].attorney_id).toBe((await firmOf("00-RC-000001"))[0].attorney_id);
    expect(await refreshFirmCandidates(sql)).toBe(0); // merged firm is no longer suggested
  });

  it("refuses bad merges", async () => {
    await expect(mergeFirms(sql, firmId(LONG), firmId(LONG), null)).rejects.toBeInstanceOf(FirmMergeError);
    await expect(mergeFirms(sql, firmId(LONG), firmId(SHORT), null)).rejects.toThrow(/already merged/);
    await expect(mergeFirms(sql, firmId(LONG), "nlrb-union:something", null)).rejects.toThrow(/law firms/);
  });
});
