import { describe, expect, it } from "vitest";
import { attorneyId, CasePageDriftError, firmId, normPhone, parseCasePage, sideRoles } from "@/ingestion/connectors/nlrb/casePage";
import { casePageHtml } from "./support/casePageHtml";

describe("NLRB case page parser", () => {
  const html = casePageHtml([
    { side: "Petitioner", type: "Union", name: "Demo Workers Union, Local 12" },
    { side: "Employer", type: "Legal Representative", name: "Doe, Jane", firm: "Example & Partners, LLP", city: "Cleveland", state: "OH" },
    { side: "Employer", type: "Legal Representative", name: "Doe, Jane", firm: "Example & Partners, LLP", city: "Cleveland", state: "OH" },
    { side: "Petitioner", type: "Legal Representative", name: "Roe, Rick", firm: "Union Side P.C." },
    { side: "Employer", type: "Employer", name: "Demo Co" },
  ], [["11/20/2026", "Tally of Ballots", "NLRB - GC"], ["11/02/2026", "Signed RC Petition*", "Petitioner"]]);

  it("reads participants (deduplicated), city/state only, and docket rows", () => {
    const p = parseCasePage(html, "00-RC-000001");
    expect(p.participants).toEqual([
      { side: "Petitioner", ptype: "Union", name: "Demo Workers Union, Local 12", firm: "", city: "Sampleton", state: "OH", phone: "(555) 555-0100" },
      { side: "Employer", ptype: "Legal Representative", name: "Doe, Jane", firm: "Example & Partners, LLP", city: "Cleveland", state: "OH", phone: "(555) 555-0100" },
      { side: "Petitioner", ptype: "Legal Representative", name: "Roe, Rick", firm: "Union Side P.C.", city: "Sampleton", state: "OH", phone: "(555) 555-0100" },
      { side: "Employer", ptype: "Employer", name: "Demo Co", firm: "", city: "Sampleton", state: "OH", phone: "(555) 555-0100" },
    ]);
    expect(JSON.stringify(p)).not.toMatch(/Main Street/); // no street address kept (phones are filtered to the employer side when stored)
    expect(p.docket).toEqual([{ date: "2026-11-20", document: "Tally of Ballots", filedBy: "NLRB - GC" }, { date: "2026-11-02", document: "Signed RC Petition", filedBy: "Petitioner" }]);
  });

  it("stops on a layout change instead of reading it as 'no counsel'", () => {
    expect(() => parseCasePage("<html><h2>Participants</h2><p>new design</p></html>", "00-RC-000001")).toThrow(CasePageDriftError);
    expect(() => parseCasePage(html.replace("docket-activity-table", "x"), "00-RC-000001")).toThrow(CasePageDriftError);
  });

  it("treats NLRB's 'data is not available' sections as empty, not as a layout change", () => {
    // Shape of a real new filing (18-RC-400197, checked 2026-12-01): no docket yet.
    const fresh = `<h2>Docket Activity</h2> <hr/> <form>…</form> <p>Docket Activity data is not available.</p> <h2>Related Documents</h2> <p>Related Documents data is not available.</p>
      <h2>Participants</h2> <hr/> <table class='Participants views-table'> <tbody> <tr> <td><b> Petitioner</b><br/>Union<br/> Demo Teamsters Local 9<br/> </td> <td> Sampleton, WI<br/> </td> <td></td> </tr> </tbody> </table> <h2>Related Cases</h2>`;
    const p = parseCasePage(fresh, "00-RC-000009");
    expect(p.docket).toEqual([]);
    expect(p.participants.map((x) => x.name)).toEqual(["Demo Teamsters Local 9"]);
    const none = `<h2>Docket Activity</h2><p>Docket Activity data is not available.</p><h2>Participants</h2><p>Participants data is not available.</p><h2>Related Cases</h2>`;
    expect(parseCasePage(none, "00-RC-000009")).toMatchObject({ participants: [], docket: [] });
  });

  it("normalizes phone numbers as listed", () => {
    expect(normPhone("(510)337-1001")).toBe("(510) 337-1001");
    expect(normPhone("510.337.1001 ext. 22")).toBe("(510) 337-1001 x22");
    expect(normPhone("")).toBeNull();
    expect(normPhone("n/a")).toBeNull();
  });

  it("normalizes firm identities and assigns counsel roles", () => {
    expect(firmId("Morgan, Lewis & Bockius, LLP")).toBe(firmId("Morgan Lewis & Bockius LLP"));
    expect(firmId("Littler Mendelson, P.C.")).toBe("firm-littler-mendelson");
    expect(attorneyId("Doe, Jane", "Example & Partners, LLP")).toBe("atty-doe-jane--example-and-partners");
  });

  it("decides each side's role from who is listed on it (RC, RM, RD)", () => {
    const L = (side: string, ptype: string, name = "x") => ({ side, ptype, name, firm: "", city: null, state: null, phone: null });
    // RC: the union petitions.
    expect(Object.fromEntries(sideRoles([L("Petitioner", "Union"), L("Petitioner", "Legal Representative"), L("Employer", "Employer"), L("Employer", "Legal Representative")])))
      .toEqual({ Petitioner: "union", Employer: "employer" });
    // RM: the employer petitions, so a 'Petitioner' lawyer is management-side.
    expect(Object.fromEntries(sideRoles([L("Petitioner", "Employer"), L("Petitioner", "Legal Representative"), L("Union", "Union")])))
      .toEqual({ Petitioner: "employer", Union: "union" });
    // RD: an individual petitions; their lawyer is neither side. A side listing both is ambiguous.
    expect(Object.fromEntries(sideRoles([L("Petitioner", "Individual"), L("Petitioner", "Legal Representative"), L("Employer", "Employer"), L("Union", "Union"), L("Mixed", "Union"), L("Mixed", "Employer")])))
      .toEqual({ Petitioner: "other", Employer: "employer", Union: "union", Mixed: "other" });
    // Only a lawyer listed: fall back to the label, but never for "Petitioner".
    expect(Object.fromEntries(sideRoles([L("Employer", "Legal Representative"), L("Petitioner", "Legal Representative")])))
      .toEqual({ Employer: "employer", Petitioner: "other" });
  });
});
