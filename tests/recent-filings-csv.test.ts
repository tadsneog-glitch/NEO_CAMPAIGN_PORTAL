import { describe, expect, it } from "vitest";
import { exportTimeFromFileName, normalizeRecentFilings, RecentFilingsSchemaDriftError, RF_COLUMNS } from "@/ingestion/connectors/nlrb/recentFilingsCsv";
import { filing, rfCsv } from "./support/rfCsv";

describe("NLRB Recent Filings CSV connector", () => {
  it("aborts on any missing or extra column", () => {
    expect(() => normalizeRecentFilings(rfCsv([filing(1)], RF_COLUMNS.slice(0, -1)))).toThrow(RecentFilingsSchemaDriftError);
    expect(() => normalizeRecentFilings(rfCsv([filing(1)], [...RF_COLUMNS, "Extra"]))).toThrow(/schema drift/);
  });

  it("normalizes status, region, counts and the petitioned unit", () => {
    const { cases, report } = normalizeRecentFilings(rfCsv([
      filing(1),
      filing(2, { Status: "Open - Blocked" }),
      filing(3, { Status: "Closed", "Date Closed": "11/20/2026", "Reason Closed": "Withdrawal Non-adjusted", "No. of Eligible Voters": "22" }),
      filing(4, { "Case Number": "00-RD-000004", "Unit Sought": "Included:\n\nExcluded:", "No. of Employees": "" }),
    ]));
    const by = Object.fromEntries(cases.map((c) => [c.caseNumber, c]));
    expect(by["00-RC-000001"]).toMatchObject({ status: "open", caseType: "RC", regionNumber: "00", regionName: "Demo City, Ohio", employees: 25, dateFiled: "2026-11-02" });
    expect(by["00-RC-000002"]).toMatchObject({ status: "open", statusDetail: "Open - Blocked" });
    expect(by["00-RC-000003"]).toMatchObject({ status: "closed", dateClosed: "2026-11-20", reasonClosed: "Withdrawal Non-adjusted", eligibleVoters: 22 });
    expect(by["00-RD-000004"]).toMatchObject({ caseType: "RD", unitSought: null, employees: null });
    expect(report).toMatchObject({ rows: 4, cases: 4, open: 3, withEmployees: 3, byCaseType: { RC: 3, RD: 1 } });
  });

  it("drops identical duplicates and holds conflicting ones for review", () => {
    const { cases, review, report } = normalizeRecentFilings(rfCsv([filing(1), filing(1), filing(2), filing(2, { Status: "Closed" })]));
    expect(cases.map((c) => c.caseNumber)).toEqual(["00-RC-000001"]);
    expect(report).toMatchObject({ identicalDuplicatesDropped: 1, conflictingDuplicateGroups: 1 });
    expect(review).toEqual([expect.objectContaining({ ref: "00-RC-000002", reason: "conflicting_duplicate_rows" })]);
  });

  it("never shows a negative or non-numeric count; flags it for review", () => {
    const { cases, review } = normalizeRecentFilings(rfCsv([filing(1, { "No. of Employees": "-80" })]));
    expect(cases[0].employees).toBeNull();
    expect(review[0]).toMatchObject({ reason: "non_numeric_count" });
  });

  it("holds bad case numbers and dates for review instead of importing them", () => {
    const { cases, review } = normalizeRecentFilings(rfCsv([filing(1, { "Case Number": "bogus" }), filing(2, { "Date Filed": "2026-11-02" })]));
    expect(cases).toEqual([]);
    expect(review.map((r) => r.reason).sort()).toEqual(["invalid_case_number", "invalid_date"]);
  });

  it("reads NLRB's export time from the file name in Eastern time (DST-aware)", () => {
    expect(exportTimeFromFileName("recent_filings__all_dates_--20261130201333.csv")).toBe("2026-12-01T01:13:33.000Z"); // EST, UTC-5
    expect(exportTimeFromFileName("x--20260715093000")).toBe("2026-07-15T13:30:00.000Z"); // EDT, UTC-4
    expect(exportTimeFromFileName("no-stamp.csv")).toBeNull();
    expect(exportTimeFromFileName(null)).toBeNull();
  });
});
