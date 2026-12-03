import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { ADMIN_URL, freshDatabase } from "./helpers";
import { casePageHtml, type P } from "../support/casePageHtml";
import { selectDueCases, syncCasePages, type PageFetch } from "@/ingestion/jobs/syncCasePages";
import { csv, won } from "../support/nlrbCsv";
import { filing, rfCsv } from "../support/rfCsv";
import { importElectionResults, recomputeAggregates } from "@/ingestion/jobs/importElectionResults";
import { importRecentFilings } from "@/ingestion/jobs/importRecentFilings";

const noSleep = async () => {};
const site = (pages: Record<string, string | number>): { fetch: PageFetch; urls: string[] } => {
  const urls: string[] = [];
  return { urls, fetch: async (url) => {
    urls.push(url);
    const v = pages[url.split("/case/")[1]];
    return typeof v === "string" ? { status: 200, text: async () => v } : { status: (v as number) ?? 404, text: async () => "" };
  } };
};
const employerCounsel: P = { side: "Employer", type: "Legal Representative", name: "Doe, Jane", firm: "Example & Partners, LLP" };
const union: P = { side: "Petitioner", type: "Union", name: "Demo Workers Union, Local 77" };

describe.skipIf(!ADMIN_URL)("NLRB case-page crawl", () => {
  let sql: postgres.Sql; let drop: () => Promise<void>;
  beforeAll(async () => {
    ({ sql, drop } = await freshDatabase());
    // 00-RC-000001: election 2026-02-10 won by the union (closed). 00-RC-000002/3: open petitions, no election yet.
    await importElectionResults(sql, csv([won(1)]), { exportedAt: "2026-11-29T08:00:00Z" });
    await importRecentFilings(sql, rfCsv([filing(2), filing(3)]), { fileName: "x--20261130090000" });
  });
  afterAll(async () => { await drop?.(); });
  const at = (d: string) => () => new Date(`${d}T15:00:00Z`);

  it("selects open cases first, then closed cases never checked", async () => {
    expect(await selectDueCases(sql, 2, 20)).toEqual(expect.arrayContaining(["00-RC-000002", "00-RC-000003"]));
    expect((await selectDueCases(sql, 10, 20)).at(-1)).toBe("00-RC-000001");
  });

  it("leaves unfair labor practice charges out unless a ULP allowance is set, and never at the expense of RC cases", async () => {
    await importRecentFilings(sql, rfCsv([filing(9, { "Case Number": "00-CA-000009" })]), { fileName: "x--20261130100000" });
    expect(await selectDueCases(sql, 10, 20)).not.toContain("00-CA-000009");
    expect((await selectDueCases(sql, 10, 20, 5)).sort()).toEqual(["00-CA-000009", "00-RC-000001", "00-RC-000002", "00-RC-000003"]);
    expect((await selectDueCases(sql, 2, 20, 1)).length).toBe(3); // 2 RC + 1 ULP: the allowance is extra
    expect((await selectDueCases(sql, 2, 20, 1)).at(-1)).toBe("00-CA-000009");
  });

  it("records participants, counsel (first observed), unions for petitions, and docket rows", async () => {
    const s = site({
      "00-RC-000002": casePageHtml([union, employerCounsel, { side: "Employer", type: "Employer", name: "Demo Employer 2" }], [["11/02/2026", "Signed RC Petition*", "Petitioner"]]),
      "00-RC-000003": casePageHtml([{ side: "Employer", type: "Employer", name: "Demo Employer 3" }]),
      "00-RC-000001": casePageHtml([employerCounsel]),
    });
    const r = await syncCasePages(sql, { fetch: s.fetch, sleep: noSleep, now: at("2026-12-01") });
    expect(r.status).toBe("succeeded");
    expect(s.urls.every((u) => /^https:\/\/www\.nlrb\.gov\/case\/\d{2}-RC-\d{6}$/.test(u))).toBe(true);
    expect(r.report).toMatchObject({ checked: 3, ok: 3, newCounsel: 2, unionsAdded: 1, docketRows: 1 });
    const [a] = await sql`select attorney_name, firm_org_id, party_role::text, appeared_on::text, verified from representation_assignments where case_number = '00-RC-000002'`;
    expect(a).toEqual({ attorney_name: "Doe, Jane", firm_org_id: "firm-example-and-partners", party_role: "employer", appeared_on: "2026-12-01", verified: true });
    expect((await sql`select count(*)::int n from case_unions where case_number = '00-RC-000002'`)[0].n).toBe(1);
    // Case 1 already had its union from election data: not replaced.
    const u1 = await sql`select local_org_id from case_unions where case_number = '00-RC-000001'`;
    expect(u1.length).toBe(1);
  });

  it("strict attribution: counsel first seen AFTER an election is not credited for it", async () => {
    await recomputeAggregates(sql);
    const att = await sql`select * from record_aggregates where subject_kind in ('attorney', 'firm')`;
    expect(att.length).toBe(0); // case 1's election (Feb 2026) predates first observation (Dec 2026)
  });

  it("counsel seen before the election is credited once the election is certified", async () => {
    // Case 2 later holds an election (2026-12-15) that the union wins; counsel was first seen 2026-12-01.
    await importElectionResults(sql, csv([won(2, { "Tally Date": "12/15/2026", "Date Closed": "12/22/2026", "Date Filed": "11/02/2026" })]), { exportedAt: "2026-12-23T08:00:00Z", allowVolumeDrop: true });
    await recomputeAggregates(sql);
    const rows = await sql`select subject_kind, subject_id, wins, losses, denominator from record_aggregates where subject_kind in ('attorney', 'firm') and year = 2026 order by 1`;
    expect(rows.map((r) => [r.subject_kind, r.wins, r.losses])).toEqual([["attorney", 0, 1], ["firm", 0, 1]]); // employer-side loss
  });

  it("an NLRB side mix-up (union under the Employer heading) holds counsel for review instead of guessing", async () => {
    // As on 18-RC-400197: the union and a management firm's lawyer under "Employer", the employer under "Petitioner".
    await importRecentFilings(sql, rfCsv([filing(4)]), { fileName: "x--20261130110000", allowVolumeDrop: true });
    const mixed = casePageHtml([
      { side: "Employer", type: "Union", name: "Demo Teamsters Local 9" },
      { side: "Employer", type: "Legal Representative", name: "Roe, Sam", firm: "Mixup Partners LLP" },
      { side: "Petitioner", type: "Employer", name: "Demo Employer 4" },
    ]);
    const r = await syncCasePages(sql, { fetch: site({ "00-RC-000004": mixed }).fetch, sleep: noSleep, cases: ["00-RC-000004"], now: at("2026-12-02") });
    expect(r.status).toBe("succeeded");
    expect(await sql`select * from representation_assignments where case_number = '00-RC-000004'`).toHaveLength(0);
    const [it] = await sql`select reason, payload from review_items where kind = 'case_page_side_conflict' and ref = '00-RC-000004'`;
    expect(it.reason).toBe("side_heading_conflict");
    expect(it.payload.sides).toEqual(["Employer"]);
  });

  it("a replay changes nothing; a counsel no longer listed is closed, not deleted", async () => {
    const same = site({ "00-RC-000002": casePageHtml([union, employerCounsel, { side: "Employer", type: "Employer", name: "Demo Employer 2" }], [["11/02/2026", "Signed RC Petition*", "Petitioner"]]) });
    const r = await syncCasePages(sql, { fetch: same.fetch, sleep: noSleep, now: at("2026-12-02"), cases: ["00-RC-000002"] });
    expect(r.report).toMatchObject({ newCounsel: 0, withdrawn: 0, docketRows: 0, unionsAdded: 0 });
    const gone = site({ "00-RC-000002": casePageHtml([union]) });
    const r2 = await syncCasePages(sql, { fetch: gone.fetch, sleep: noSleep, now: at("2026-12-20"), cases: ["00-RC-000002"] });
    expect(r2.report.withdrawn).toBe(1);
    const [a] = await sql`select withdrew_on::text from representation_assignments where case_number = '00-RC-000002'`;
    expect(a.withdrew_on).toBe("2026-12-20");
    const [p] = await sql`select still_listed from case_participants where case_number = '00-RC-000002' and name = 'Doe, Jane'`;
    expect(p.still_listed).toBe(false);
  });

  it("404s are recorded per case and never remove data; layout drift fails the run", async () => {
    const r = await syncCasePages(sql, { fetch: site({ "00-RC-000003": 404 }).fetch, sleep: noSleep, cases: ["00-RC-000003"] });
    expect(r.report.notFound).toBe(1);
    expect((await sql`select count(*)::int n from cases where case_number = '00-RC-000003'`)[0].n).toBe(1);
    const drift = await syncCasePages(sql, { fetch: site({ "00-RC-000003": "<html>redesigned</html>" }).fetch, sleep: noSleep, cases: ["00-RC-000003"] });
    expect(drift.status).toBe("failed");
    expect(drift.error).toMatch(/layout drift/);
    expect((await sql`select state from sources where id = 'nlrb-case-pages'`)[0].state).toBe("failing");
  });

  it("keeps phone numbers for the employer side only, staff-only", async () => {
    // RD case: an individual employee petitions; their number must never be kept.
    const html = casePageHtml([
      { side: "Petitioner", type: "Individual", name: "Smith, Pat" },
      { side: "Petitioner", type: "Legal Representative", name: "Lee, Lou", firm: "Petitioner Counsel LLP" },
      { side: "Union", type: "Union", name: "Demo Workers Union, Local 77" },
      { side: "Union", type: "Legal Representative", name: "Roe, Rick", firm: "Union Side P.C." },
      { side: "Employer", type: "Employer", name: "Demo Employer 3" },
      { side: "Employer", type: "Additional Service", name: "Demo Employer 3" },
      employerCounsel,
    ]);
    await syncCasePages(sql, { fetch: site({ "00-RC-000003": html }).fetch, sleep: noSleep, cases: ["00-RC-000003"], now: at("2026-12-03") });
    const kept = await sql`select p.side, p.ptype, p.name, ec.phone from employer_contacts ec join case_participants p on p.id = ec.participant_id
      where ec.case_number = '00-RC-000003' order by p.ptype, p.name`;
    expect(kept.map((r) => [r.ptype, r.name])).toEqual([["Additional Service", "Demo Employer 3"], ["Employer", "Demo Employer 3"], ["Legal Representative", "Doe, Jane"]]);
    expect(kept.every((r) => r.phone === "(555) 555-0100")).toBe(true);
    // A number that disappears is kept, marked no longer listed.
    await syncCasePages(sql, { fetch: site({ "00-RC-000003": casePageHtml([{ side: "Employer", type: "Employer", name: "Demo Employer 3" }]) }).fetch, sleep: noSleep, cases: ["00-RC-000003"], now: at("2026-12-04") });
    const after = await sql`select count(*) filter (where still_listed)::int listed, count(*)::int total from employer_contacts where case_number = '00-RC-000003'`;
    expect(after[0]).toEqual({ listed: 1, total: 3 });
    // Guests and ordinary members can't read them; editors can.
    const { as } = await import("./helpers");
    await expect(as(sql, "anon", null, (tx) => tx`select * from employer_contacts`)).rejects.toThrow();
    const [member] = await sql`insert into auth.users (id, email) values (gen_random_uuid(), 'member@example.test') returning id`;
    expect((await as(sql, "authenticated", member.id as string, (tx) => tx`select * from employer_contacts`)).length).toBe(0);
    const [ed] = await sql`insert into auth.users (id, email) values (gen_random_uuid(), 'editor@example.test') returning id`;
    await sql`insert into user_roles (user_id, role) values (${ed.id}, 'editor')`;
    expect((await as(sql, "authenticated", ed.id as string, (tx) => tx`select * from employer_contacts where case_number = '00-RC-000003'`)).length).toBe(3);
    // The public participants table carries no phone column at all.
    const cols = await sql`select column_name from information_schema.columns where table_name = 'case_participants'`;
    expect(cols.map((c) => c.column_name)).not.toContain("phone");
  });
});
