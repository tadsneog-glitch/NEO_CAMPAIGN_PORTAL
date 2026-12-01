import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { ADMIN_URL, freshDatabase } from "./helpers";
import { csv, lost, won } from "../support/nlrbCsv";
import { EXPECTED_COLUMNS } from "@/ingestion/connectors/nlrb/electionResultsCsv";
import { fileSha256, importElectionResults, ImportLockedError, previewImport } from "@/ingestion/jobs/importElectionResults";
import { importUploaded } from "@/jobs/registry";
import { acquireLease } from "@/ingestion/jobs/lease";

describe.skipIf(!ADMIN_URL)("election results import job", () => {
  let sql: postgres.Sql; let drop: () => Promise<void>;
  const file = csv([won(1), won(2), lost(3), lost(4, { "Union to Certify": "Demo Workers Union, Local 12, AFL-CIO" })]);
  beforeAll(async () => { ({ sql, drop } = await freshDatabase()); });
  afterAll(async () => { await drop?.(); });
  const count = async (t: string) => (await sql.unsafe(`select count(*)::int as n from ${t}`))[0].n as number;

  it("preview writes nothing", async () => {
    const p = await previewImport(sql, file);
    expect(p.newRows).toBe(4);
    expect(await count("election_results")).toBe(0);
    expect(await count("ingestion_runs")).toBe(0);
  });

  it("imports, records the run, queues review items and computes aggregates", async () => {
    const r = await importElectionResults(sql, file);
    expect(r).toMatchObject({ status: "succeeded", rowsIn: 4, inserted: 4, unchanged: 0 });
    expect(await count("cases")).toBe(4);
    expect(await count("review_items")).toBe(1); // signals disagree on case 4
    const [agg] = await sql`select wins, losses, denominator from record_aggregates where subject_kind = 'local' and year = 2026`;
    expect(agg).toMatchObject({ wins: 2, losses: 1, denominator: 3 });
    const [run] = await sql`select status, inserted from ingestion_runs order by id desc limit 1`;
    expect(run).toMatchObject({ status: "succeeded", inserted: 4 });
    expect(await count("audit_events")).toBe(1);
  });

  it("replaying the same file inserts nothing new", async () => {
    const r = await importElectionResults(sql, file);
    expect(r).toMatchObject({ status: "succeeded", inserted: 0, unchanged: 4, reviewItems: 0 });
    expect(await count("election_results")).toBe(4);
    expect(await count("cases")).toBe(4);
  });

  it("an empty file or schema drift fails without touching data", async () => {
    expect((await importElectionResults(sql, csv([]))).status).toBe("failed");
    const drift = await importElectionResults(sql, csv([won(9)], [...EXPECTED_COLUMNS.slice(0, -1), "New Column"]));
    expect(drift.status).toBe("failed");
    expect(drift.error).toMatch(/schema drift/i);
    expect(await count("election_results")).toBe(4);
  });

  it("a big volume drop is held for confirmation, and cases are never deleted", async () => {
    const r = await importElectionResults(sql, csv([won(1)]));
    expect(r.status).toBe("held");
    expect(await count("cases")).toBe(4);
    const forced = await importElectionResults(sql, csv([won(1)]), { allowVolumeDrop: true });
    expect(forced.status).toBe("succeeded");
    expect(await count("cases")).toBe(4); // absent cases are kept, not closed
  });

  it("editor-locked fields survive source refreshes", async () => {
    await sql`update cases set name = 'Corrected Name LLC', locked_fields = '{name}' where case_number = '00-RC-000001'`;
    await importElectionResults(sql, file);
    const [c] = await sql`select name, employer_legal_name from cases where case_number = '00-RC-000001'`;
    expect(c.name).toBe("Corrected Name LLC");
  });

  it("refuses to run two imports at once", async () => {
    const other = await acquireLease(sql, "import:nlrb-election-results", { ttlSeconds: 60 });
    await expect(importElectionResults(sql, file)).rejects.toBeInstanceOf(ImportLockedError);
    await other.release();
  });

  it("imports a stored upload on the worker path, clears the file and recomputes records", async () => {
    const f = csv([won(201), won(202), lost(203)]);
    const [up] = await sql`insert into import_uploads (source_id, file_sha256, content) values ('nlrb-election-results', ${fileSha256(f)}, ${f}) returning id`;
    await sql`delete from record_aggregates`;
    const r = await importUploaded(sql, Number(up.id));
    expect(r.status).toBe("succeeded");
    const [row] = await sql`select status, content, run_id from import_uploads where id = ${up.id}`;
    expect(row).toMatchObject({ status: "done", content: "" });
    expect(row.run_id).not.toBeNull();
    expect(await count("record_aggregates")).toBeGreaterThan(0);
    await expect(importUploaded(sql, Number(up.id))).rejects.toThrow(/not waiting/);
  });

  it("a staged upload is stored but never imported by the worker", async () => {
    const f = "Name,Case Number,Region Assigned\nExample,00-RC-999999,Region 00\n";
    const [up] = await sql`insert into import_uploads (source_id, file_sha256, content, status, file_name)
      values ('nlrb-case-search', ${fileSha256(f)}, ${f}, 'staged', 'recent_filings.csv') returning id`;
    await expect(importUploaded(sql, Number(up.id))).rejects.toThrow(/not waiting/);
    const [row] = await sql`select status, length(content) n from import_uploads where id = ${up.id}`;
    expect(row).toMatchObject({ status: "staged", n: f.length });
  });
});
