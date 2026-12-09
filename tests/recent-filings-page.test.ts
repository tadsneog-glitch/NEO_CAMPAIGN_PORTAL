import { describe, expect, it } from "vitest";
import { pageText, parseRecentFilingsPage, recentFilingsPageUrl, RecentFilingsPageDriftError, splitLocation } from "@/ingestion/connectors/nlrb/recentFilingsPage";
import { normalizeRfRows } from "@/ingestion/connectors/nlrb/recentFilingsCsv";
import { cutoffDate } from "@/ingestion/jobs/discoverFilings";
import { pf, rfPageHtml } from "./support/rfPageHtml";

describe("NLRB Recent Filings page connector", () => {
  it("builds only nlrb.gov Recent Filings URLs", () => {
    expect(recentFilingsPageUrl("R", 0)).toBe("https://www.nlrb.gov/reports/graphs-data/recent-filings?f%5B0%5D=case_type%3AR&number=100&page=0");
    expect(recentFilingsPageUrl("C", 3)).toContain("case_type%3AC&number=100&page=3");
    expect(() => recentFilingsPageUrl("R", -1)).toThrow();
  });

  it("reads each filing into the export's columns, leaving fields the page lacks blank", () => {
    const p = parseRecentFilingsPage(rfPageHtml([pf(1, "12/08/2026", { name: "Smith &amp; Sons d/b/a S&#39;s Diner", location: "Winston-Salem, NC" })], { total: 58119 }));
    expect(p).toMatchObject({ total: 58119, from: 1, to: 1 });
    expect(p.rows[0]).toEqual({
      Name: "Smith & Sons d/b/a S's Diner", "Case Number": "00-RC-000001", City: "Winston-Salem", "States & Territories": "NC",
      "Date Filed": "12/08/2026", "Region Assigned": "Region 00, Demo City, Ohio", Status: "Open",
      "Date Closed": "", "Reason Closed": "", "No. of Eligible Voters": "", "No. of Employees": "25", "Certified Representative": "",
      "Unit Sought": "Included: All drivers.\n\nExcluded: Guards and supervisors.",
    });
    const n = normalizeRfRows(p.rows, null).cases[0];
    expect(n).toMatchObject({ caseType: "RC", status: "open", dateFiled: "2026-12-08", regionNumber: "00", employees: 25, eligibleVoters: null });
  });

  it("strips markup from untrusted page text", () => {
    expect(pageText("<script>alert(1)</script>Acme <b>Inc</b>")).toBe("alert(1)Acme Inc");
    expect(pageText("A&#x26;B &lt;x&gt; &bogus;")).toBe("A&B <x> &bogus;");
  });

  it("splits locations on the last comma", () => {
    expect(splitLocation("St. Paul, MN")).toEqual({ city: "St. Paul", state: "MN" });
    expect(splitLocation("Washington, D.C., DC")).toEqual({ city: "Washington, D.C.", state: "DC" });
    expect(splitLocation("")).toEqual({ city: "", state: "" });
  });

  it("stops on layout drift instead of guessing", () => {
    expect(() => parseRecentFilingsPage("<html>No results</html>")).toThrow(RecentFilingsPageDriftError);
    const missing = rfPageHtml([pf(1, "12/08/2026")]).replace(/<b>Date Filed<\/b>/, "<b>Filed</b>");
    expect(() => parseRecentFilingsPage(missing)).toThrow(/filing date/);
    const none = rfPageHtml([pf(1, "12/08/2026")]).replace("<div class='rer-content'>", "<div class='new-layout'>");
    expect(() => parseRecentFilingsPage(none)).toThrow(/none could be read/);
  });

  it("computes the look-back cutoff on the Eastern calendar", () => {
    expect(cutoffDate(new Date("2026-12-09T03:00:00Z"), 14)).toBe("2026-11-24"); // still Dec 8 in New York
    expect(cutoffDate(new Date("2026-12-09T16:00:00Z"), 14)).toBe("2026-11-25");
  });
});
