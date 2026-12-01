import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { ADMIN_URL, freshDatabase } from "./helpers";
import { filing, rfCsv } from "../support/rfCsv";
import { csv, won } from "../support/nlrbCsv";
import { importRecentFilings, previewRecentFilings } from "@/ingestion/jobs/importRecentFilings";
import { fileSha256, importElectionResults } from "@/ingestion/jobs/importElectionResults";
import { importUploaded } from "@/jobs/registry";
import { chargeWorkers } from "@/lib/data/chargeWorkers";

describe.skipIf(!ADMIN_URL)("Recent Filings import", () => {
  let sql: postgres.Sql; let drop: () => Promise<void>;
  beforeAll(async () => { ({ sql, drop } = await freshDatabase()); });
  afterAll(async () => { await drop?.(); });
  const n = async (q: string) => (await sql.unsafe(q))[0].n as number;
  const NOV30 = "recent_filings__all_dates_--20261130201333.csv";

  // Case 1 already exists from an election import; cases 2–3 are new petitions.
  it("preview writes nothing and reports new open cases", async () => {
    await importElectionResults(sql, csv([won(1)]), { exportedAt: "2026-11-29T08:33:53.000Z" });
    const file = rfCsv([filing(1, { Status: "Closed", "Date Closed": "02/20/2026" }), filing(2), filing(3, { Status: "Open - Blocked" })]);
    const p = await previewRecentFilings(sql, file, NOV30);
    expect(p).toMatchObject({ kind: "recent_filings", newCases: 2, existingCases: 1, newOpenCases: 2 });
    expect(await n("select count(*)::int n from cases")).toBe(1);
  });

  it("imports new petitions with their unit size, and enriches existing cases", async () => {
    const file = rfCsv([filing(1, { Status: "Closed", "Date Closed": "02/20/2026", "No. of Employees": "40" }), filing(2), filing(3, { Status: "Open - Blocked" })]);
    const r = await importRecentFilings(sql, file, { fileName: NOV30 });
    expect(r).toMatchObject({ status: "succeeded", inserted: 2, updated: 1 }); // case 1 gains its case-search data
    const [c3] = await sql`select status::text, status_detail, raw_case_search->>'Name' nm, status_as_of from cases where case_number = '00-RC-000003'`;
    expect(c3).toMatchObject({ status: "open", status_detail: "Open - Blocked", nm: "Demo Employer 3" });
    expect((c3.status_as_of as Date).toISOString()).toBe("2026-12-01T01:13:33.000Z");
    const units = await sql`select unit_id, proposed_count, count_source, count_as_of::text from bargaining_units where case_number = '00-RC-000001' order by unit_id`;
    expect(units.map((u) => [u.unit_id, u.proposed_count])).toEqual([["A", null], ["petition", 40]]);
    expect(units[1].count_source).toMatch(/No\. of Employees/);
    expect(units[1].count_as_of).toBe("2026-12-01");
    expect(await n("select count(*)::int n from election_results")).toBe(1); // election data untouched
  });

  it("replaying the same file changes nothing", async () => {
    const before = await sql`select case_number, status::text, status_as_of from cases order by 1`;
    const file = rfCsv([filing(1, { Status: "Closed", "Date Closed": "02/20/2026", "No. of Employees": "40" }), filing(2), filing(3, { Status: "Open - Blocked" })]);
    const r = await importRecentFilings(sql, file, { fileName: NOV30 });
    expect(r).toMatchObject({ status: "succeeded", inserted: 0, updated: 0 });
    expect(await sql`select case_number, status::text, status_as_of from cases order by 1`).toEqual(before);
    expect(await n("select count(*)::int n from bargaining_units where unit_id = 'petition'")).toBe(3);
  });

  it("an older export cannot roll a newer status back", async () => {
    // Newer file closes case 2 …
    await importRecentFilings(sql, rfCsv([filing(2, { Status: "Closed", "Date Closed": "11/25/2026", "Reason Closed": "Withdrawal Non-adjusted" })]),
      { fileName: "recent_filings--20261201090000.csv", allowVolumeDrop: true });
    // … then someone re-imports an older export that still shows it open.
    await importRecentFilings(sql, rfCsv([filing(2)]), { fileName: "recent_filings--20261120090000.csv", allowVolumeDrop: true });
    const [c2] = await sql`select status::text, closed_date::text, reason_closed from cases where case_number = '00-RC-000002'`;
    expect(c2).toEqual({ status: "closed", closed_date: "2026-11-25", reason_closed: "Withdrawal Non-adjusted" });
    // An older election export can't re-open it either.
    await importElectionResults(sql, csv([won(2, { Status: "Open", "Date Closed": "", "Reason Closed": "" })]), { exportedAt: "2026-11-29T08:33:53.000Z", allowVolumeDrop: true });
    expect((await sql`select status::text from cases where case_number = '00-RC-000002'`)[0].status).toBe("closed");
  });

  it("an empty or drifted file fails without writing; nothing is deleted when cases are absent", async () => {
    const before = await n("select count(*)::int n from cases");
    expect((await importRecentFilings(sql, rfCsv([]))).status).toBe("failed");
    const drift = await importRecentFilings(sql, rfCsv([filing(9)], ["Name", "Case Number"]));
    expect(drift.error).toMatch(/schema drift/);
    await importRecentFilings(sql, rfCsv([filing(1, { Status: "Closed", "Date Closed": "02/20/2026", "No. of Employees": "40" })]), { fileName: "x--20261202090000", allowVolumeDrop: true });
    expect(await n("select count(*)::int n from cases")).toBe(before);
    expect((await sql`select status::text from cases where case_number = '00-RC-000003'`)[0].status).toBe("open");
  });

  it("holds a large volume drop for confirmation", async () => {
    const big = rfCsv(Array.from({ length: 10 }, (_, i) => filing(100 + i)));
    expect((await importRecentFilings(sql, big, { fileName: "x--20261203090000" })).status).toBe("succeeded");
    const r = await importRecentFilings(sql, rfCsv([filing(100)]), { fileName: "x--20261204090000" });
    expect(r.status).toBe("held");
  });

  it("compares a ULP-only export with earlier ULP rows, not with representation files", async () => {
    const ulp = (i: number) => filing(300 + i, { "Case Number": `00-CA-${String(300 + i).padStart(6, "0")}` });
    // Far smaller than the 10-row RC import above, but there is no earlier ULP import to compare with.
    const p = await previewRecentFilings(sql, rfCsv([ulp(0), ulp(1)]), "x--20261204100000");
    expect(p.volumeDrop).toBe(false);
    expect((await importRecentFilings(sql, rfCsv([ulp(0), ulp(1)]), { fileName: "x--20261204100000" })).status).toBe("succeeded");
    expect((await sql`select category::text from cases where case_number = '00-CA-000300'`)[0].category).toBe("ulp");
    // A charge's "No. of Employees" is the workforce stated on the charge: no bargaining unit is created.
    expect(await n("select count(*)::int n from bargaining_units where case_number = '00-CA-000300'")).toBe(0);
    const [row] = await sql`select * from cases where case_number = '00-CA-000300'`;
    expect(chargeWorkers(row)).toMatchObject({ value: 25, asOf: "2026-12-04" });
    expect(chargeWorkers({ ...row, category: "representation" })).toBeNull();
    // The next RC file is still compared with the last RC import (10 rows), not the 2-row ULP file.
    const rc = await importRecentFilings(sql, rfCsv([filing(100)]), { fileName: "x--20261204110000" });
    expect(rc.status).toBe("held");
    expect(rc.error).toMatch(/representation: 1 rows vs 10/);
  });

  it("the worker imports a stored Recent Filings upload with the case-search importer", async () => {
    const f = rfCsv([filing(200)]);
    const [up] = await sql`insert into import_uploads (source_id, file_sha256, content, file_name, allow_volume_drop)
      values ('nlrb-case-search', ${fileSha256(f)}, ${f}, 'recent_filings--20261205090000.csv', true) returning id`;
    const r = await importUploaded(sql, Number(up.id));
    expect(r.status).toBe("succeeded");
    expect(await n("select count(*)::int n from cases where case_number = '00-RC-000200'")).toBe(1);
    expect((await sql`select status, content from import_uploads where id = ${up.id}`)[0]).toEqual({ status: "done", content: "" });
  });
});
