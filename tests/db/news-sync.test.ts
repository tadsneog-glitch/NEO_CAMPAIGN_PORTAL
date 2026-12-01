import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { ADMIN_URL, freshDatabase } from "./helpers";
import { filing, rfCsv } from "../support/rfCsv";
import { importRecentFilings } from "@/ingestion/jobs/importRecentFilings";
import { syncNews, type Fetcher } from "@/ingestion/jobs/syncNews";
import { frDoc, rss } from "../support/newsFixtures";

const noSleep = async () => {};
const boardRss = rss([
  { title: "NLRB Case 00-RC-000001", link: "https://apps.nlrb.gov/link/document.aspx/a1", desc: "NLRB Case 00-RC-000001 - Demo Employer 1", date: "Mon, 30 Nov 2026 17:43:06 -0500" },
  { title: "NLRB Case 00-RC-999999", link: "https://apps.nlrb.gov/link/document.aspx/a2", desc: "NLRB Case 00-RC-999999 - Unknown Co", date: "Mon, 30 Nov 2026 17:00:00 -0500" },
]);
const otherRss = rss([{ title: "Demo announcement", link: "https://www.nlrb.gov/news-outreach/news-story/demo", desc: "Something happened.", date: "Mon, 23 Nov 2026 19:31:32 +0000" }]);
const fr = { count: 1, results: [frDoc("2026-24000")] };
const web = (o: { frBlocked?: boolean; empty?: boolean } = {}): Fetcher => async (url) => {
  if (url.includes("federalregister.gov")) return o.frBlocked
    ? { status: 403, contentType: "text/html", text: async () => "Your IP address has been blocked" }
    : { status: 200, contentType: "application/json; charset=utf-8", text: async () => JSON.stringify(o.empty ? { count: 0, results: [] } : fr) };
  return { status: 200, contentType: "application/rss+xml", text: async () => (o.empty ? rss([]) : url.includes("BoardDecisions") ? boardRss : otherRss) };
};

describe.skipIf(!ADMIN_URL)("official news sync", () => {
  let sql: postgres.Sql; let drop: () => Promise<void>;
  beforeAll(async () => {
    ({ sql, drop } = await freshDatabase());
    await importRecentFilings(sql, rfCsv([filing(1)]), { fileName: "x--20261130090000" });
  });
  afterAll(async () => { await drop?.(); });
  const n = async (q: string) => (await sql.unsafe(q))[0].n as number;

  it("publishes official items from both sources, linking only cases the portal has", async () => {
    const r = await syncNews(sql, { fetch: web(), sleep: noSleep, now: new Date("2026-12-01T12:00:00Z") });
    expect(r.ok).toBe(true);
    expect(await n("select count(*)::int n from articles where published and verification = 'verified'")).toBe(4); // 2 board + 1 shared other-feed item + 1 FR
    const [d] = await sql`select related_case_numbers from articles where title like '%Demo Employer 1%'`;
    expect(d.related_case_numbers).toEqual(["00-RC-000001"]);
    const [u] = await sql`select related_case_numbers from articles where title like '%Unknown Co%'`;
    expect(u.related_case_numbers).toEqual([]); // case not in the portal: no dead link
    expect((await sql`select state from sources where id in ('nlrb-rss', 'federal-register') order by id`).map((x) => x.state)).toEqual(["active", "active"]);
  });

  it("a replay changes nothing", async () => {
    const r = await syncNews(sql, { fetch: web(), sleep: noSleep });
    expect(r.results.map((x) => [x.inserted, x.updated])).toEqual([[0, 0], [0, 0]]);
  });

  it("a blocked source fails alone; the other still updates; nothing is removed", async () => {
    const r = await syncNews(sql, { fetch: web({ frBlocked: true }), sleep: noSleep });
    expect(r.results.find((x) => x.sourceId === "nlrb-rss")?.ok).toBe(true);
    expect(r.results.find((x) => x.sourceId === "federal-register")?.error).toMatch(/HTTP 403 \(not JSON: Your IP address has been blocked/);
    expect((await sql`select state from sources where id = 'federal-register'`)[0].state).toBe("failing");
    expect(await n("select count(*)::int n from articles where source_id = 'federal-register' and published")).toBe(1);
  });

  it("an empty feed is a failure, not a removal", async () => {
    const r = await syncNews(sql, { fetch: web({ empty: true }), sleep: noSleep });
    expect(r.ok).toBe(false);
    expect(await n("select count(*)::int n from articles where published")).toBe(4);
  });
});
