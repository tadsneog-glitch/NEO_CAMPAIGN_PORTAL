import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { ADMIN_URL, freshDatabase } from "./helpers";
import { discoverFilings } from "@/ingestion/jobs/discoverFilings";
import type { PageFetch } from "@/ingestion/jobs/syncCasePages";
import { importRecentFilings } from "@/ingestion/jobs/importRecentFilings";
import { filing, rfCsv } from "../support/rfCsv";
import { pf, rfPageHtml, type PageFiling } from "../support/rfPageHtml";

const noSleep = async () => {};
const NOW = () => new Date("2026-12-09T16:00:00Z"); // cutoff 2026-11-25
type Pages = Partial<Record<"R" | "C", (PageFiling[] | number)[]>>;
const site = (pages: Pages, totals: Partial<Record<"R" | "C", number>> = {}): { fetch: PageFetch; urls: string[] } => {
  const urls: string[] = [];
  return { urls, fetch: async (url) => {
    urls.push(url);
    const kind = /case_type%3A([RC])/.exec(url)![1] as "R" | "C";
    const page = Number(/page=(\d+)/.exec(url)![1]);
    const v = pages[kind]?.[page];
    if (v === undefined || typeof v === "number") return { status: (v as number) ?? 500, text: async () => "" };
    const total = totals[kind] ?? (pages[kind]!.filter((x) => typeof x !== "number") as PageFiling[][]).flat().length;
    return { status: 200, text: async () => rfPageHtml(v, { from: page * 100 + 1, total }) };
  } };
};
const ulp = (n: number, filed: string): PageFiling => pf(n, filed, { num: `00-CA-${String(n).padStart(6, "0")}`, name: `Charging Party ${n}`, unit: undefined, employees: "400" });

describe.skipIf(!ADMIN_URL)("New-filing discovery (Recent Filings page)", () => {
  let sql: postgres.Sql; let drop: () => Promise<void>;
  beforeAll(async () => {
    ({ sql, drop } = await freshDatabase());
    // Existing from the CSV export: case 1 (open, with eligible voters) and case 2 (open, editor-locked status).
    await importRecentFilings(sql, rfCsv([filing(1, { "Date Filed": "11/28/2026", "No. of Eligible Voters": "20" }), filing(2, { "Date Filed": "11/27/2026" })]), { fileName: "x--20261130090000" });
    await sql`update cases set locked_fields = array['status'] where case_number = '00-RC-000002'`;
  });
  afterAll(async () => { await drop?.(); });

  const pagesR = () => [[
    pf(10, "12/08/2026"), pf(11, "12/03/2026", { employees: "", unit: "Included: Excluded:" }),
    pf(1, "11/28/2026", { status: "Closed" }), pf(2, "11/27/2026", { status: "Closed" }),
  ], [pf(12, "11/26/2026"), pf(13, "11/20/2026")]];

  it("adds new petitions and charges inside the window, with units only for petitions", async () => {
    const s = site({ R: pagesR(), C: [[ulp(20, "12/09/2026"), ulp(21, "11/01/2026")]] }, { R: 58000, C: 465000 });
    const r = await discoverFilings(sql, { fetch: s.fetch, sleep: noSleep, now: NOW });
    expect(r.error).toBeNull();
    expect(r.status).toBe("succeeded");
    expect(s.urls.every((u) => u.startsWith("https://www.nlrb.gov/reports/graphs-data/recent-filings?"))).toBe(true);
    expect(s.urls.filter((u) => u.includes("%3AR")).length).toBe(2); // page 1 reached the cutoff, so it stopped there
    expect(r.report.inserted).toBe(4); // 10, 11, 12, CA-20; 13 and CA-21 are older than the window
    expect(r.report.newByType).toEqual({ RC: 3, CA: 1 });
    const c = await sql`select case_number, status, filing_date::text, category, city, state, region_number from cases where case_number = '00-RC-000010'`;
    expect(c[0]).toEqual({ case_number: "00-RC-000010", status: "open", filing_date: "2026-12-08", category: "representation", city: "Sampleton", state: "OH", region_number: "00" });
    const units = await sql`select case_number, proposed_count, description, count_source from bargaining_units where case_number in ('00-RC-000010','00-RC-000011','00-CA-000020') order by 1`;
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({ case_number: "00-RC-000010", proposed_count: 25, count_source: expect.stringContaining("Recent Filings page") });
    expect((await sql`select count(*)::int n from cases where case_number in ('00-RC-000013','00-CA-000021')`)[0].n).toBe(0);
  });

  it("updates status from the page but keeps the export's details, editor locks and the missing closing date", async () => {
    const [one] = await sql`select status, closed_date, raw_case_search->>'No. of Eligible Voters' as voters from cases where case_number = '00-RC-000001'`;
    expect(one).toEqual({ status: "closed", closed_date: null, voters: "20" });
    expect((await sql`select eligible_voters from bargaining_units where case_number = '00-RC-000001'`)[0].eligible_voters).toBe(20);
    expect((await sql`select status from cases where case_number = '00-RC-000002'`)[0].status).toBe("open"); // locked
    const [a] = await sql`select detail from audit_events where action = 'case.status_changed' and target = 'case:00-RC-000001'`;
    expect(a.detail).toMatchObject({ from: "open", to: "closed" });
  });

  it("is repeat-safe: replaying the same pages adds and changes nothing", async () => {
    const before = (await sql`select count(*)::int n from cases`)[0].n;
    const r = await discoverFilings(sql, { fetch: site({ R: pagesR(), C: [[ulp(20, "12/09/2026"), ulp(21, "11/01/2026")]] }, { R: 58000, C: 465000 }).fetch, sleep: noSleep, now: NOW });
    expect(r.report).toMatchObject({ inserted: 0, statusChanged: 0 });
    expect((await sql`select count(*)::int n from cases`)[0].n).toBe(before);
  });

  it("keeps what it read when a later page fails, and says so", async () => {
    const r = await discoverFilings(sql, { fetch: site({ R: [[pf(30, "12/09/2026")], 503], C: [[ulp(22, "12/09/2026"), ulp(23, "11/01/2026")]] }, { R: 58000, C: 465000 }).fetch, sleep: noSleep, now: NOW });
    expect(r.status).toBe("succeeded");
    expect(r.error).toMatch(/Partial read.*R: Page 1: HTTP 503/);
    expect(r.report.inserted).toBe(2);
  });

  it("changes nothing when the source fails, returns nothing or changes layout", async () => {
    const before = (await sql`select count(*)::int n from cases`)[0].n;
    const down = await discoverFilings(sql, { fetch: site({ R: [500], C: [500] }).fetch, sleep: noSleep, now: NOW });
    expect(down.status).toBe("failed");
    const drift: PageFetch = async () => ({ status: 200, text: async () => "<html>We have moved this report.</html>" });
    const d = await discoverFilings(sql, { fetch: drift, sleep: noSleep, now: NOW });
    expect(d.status).toBe("failed");
    expect(d.error).toMatch(/layout drift/);
    expect((await sql`select count(*)::int n from cases`)[0].n).toBe(before);
    expect((await sql`select state from sources where id = 'nlrb-recent-filings-page'`)[0].state).toBe("active"); // from earlier successes
  });

  it("holds the run when the source total collapses (a broken filter, not fewer filings)", async () => {
    const r = await discoverFilings(sql, { fetch: site({ R: [[pf(40, "12/09/2026")]], C: [[ulp(24, "12/09/2026"), ulp(25, "11/01/2026")]] }, { R: 1200, C: 465000 }).fetch, sleep: noSleep, now: NOW });
    expect(r.status).toBe("held");
    expect(r.error).toMatch(/Volume drop \(R: 1200 total vs 58000/);
    expect((await sql`select count(*)::int n from cases where case_number = '00-RC-000040'`)[0].n).toBe(0);
  });

  it("can leave charges out", async () => {
    const s = site({ R: [[pf(50, "12/09/2026"), pf(51, "11/01/2026")]] }, { R: 58000 });
    const r = await discoverFilings(sql, { kinds: ["R"], fetch: s.fetch, sleep: noSleep, now: NOW });
    expect(r.status).toBe("succeeded");
    expect(s.urls.some((u) => u.includes("%3AC"))).toBe(false);
  });
});
