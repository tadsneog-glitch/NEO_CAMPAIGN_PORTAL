import { describe, expect, it } from "vitest";
import { compareNullable, DEFAULT_QUERY, matchesFilters, parseCaseQuery, toSearchParams } from "@/lib/data/query";
import { csvCell, csvRow } from "@/lib/format";
import { CASES } from "@/lib/data/fixtures";

describe("case query parsing", () => {
  it("defaults to open RC cases sorted by filing date", () => {
    const q = parseCaseQuery({});
    expect([q.group, q.status, q.sort, q.dir]).toEqual(["RC", "open", "filed", "desc"]);
  });
  it("drops invalid and non-public parameters", () => {
    const q = parseCaseQuery({ type: "<script>", status: "deleted", state: "Ohio", sort: "secret", size: "9999", userId: "x" });
    expect(q).toMatchObject({ group: "RC", status: "open", state: null, sort: "filed", pageSize: DEFAULT_QUERY.pageSize });
    expect(toSearchParams(q).toString()).toBe("");
  });
  it("round-trips public filters", () => {
    const q = parseCaseQuery({ type: "ULP", status: "all", state: "oh", sort: "employer", dir: "asc", page: "2", year: "2025" });
    expect(parseCaseQuery(Object.fromEntries(toSearchParams(q)))).toEqual(q);
  });
});

describe("filtering", () => {
  it("RC default includes older open filings and excludes other types", () => {
    const q = parseCaseQuery({});
    const hits = CASES.filter((c) => matchesFilters(c, q)).map((c) => c.caseNumber);
    expect(hits).toContain("00-RC-900103"); // filed 2024, still open
    expect(hits.every((n) => n.includes("-RC-"))).toBe(true);
  });
  it("all-type / all-status includes closed and status-unknown cases", () => {
    const hits = CASES.filter((c) => matchesFilters(c, parseCaseQuery({ type: "ALL", status: "all" })));
    expect(hits).toHaveLength(CASES.length);
    expect(CASES.filter((c) => matchesFilters(c, parseCaseQuery({ type: "ALL", status: "unknown" }))).map((c) => c.caseNumber)).toEqual(["00-RD-900301"]);
  });
  it("search matches counsel and union names, and returns nothing for no match", () => {
    expect(CASES.filter((c) => matchesFilters(c, parseCaseQuery({ q: "morgan example", type: "ALL", status: "all" })))).toHaveLength(2);
    expect(CASES.filter((c) => matchesFilters(c, parseCaseQuery({ q: "zzzz-none" })))).toHaveLength(0);
  });
  it("unknown values sort last in both directions (missing is not zero)", () => {
    expect([3, null, 1].sort((a, b) => compareNullable(a, b, "asc"))).toEqual([1, 3, null]);
    expect([3, null, 1].sort((a, b) => compareNullable(a, b, "desc"))).toEqual([3, 1, null]);
  });
});

describe("CSV safety", () => {
  it("neutralizes formula injection", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-2")).toBe("'-2");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
  });
  it("quotes commas, quotes and newlines; nulls become empty", () => {
    expect(csvRow(["a,b", 'say "hi"', "l1\nl2", null])).toBe(`"a,b","say ""hi""","l1\nl2",`);
  });
});

describe("fixtures", () => {
  it("are all flagged demo and use the non-existent region 00", () => {
    expect(CASES.every((c) => c.isDemo && c.caseNumber.startsWith("00-") && c.region?.number === "00")).toBe(true);
  });
});
