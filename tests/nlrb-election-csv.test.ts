import { describe, expect, it } from "vitest";
import { EXPECTED_COLUMNS, normalize, SchemaDriftError, unionFromName } from "@/ingestion/connectors/nlrb/electionResultsCsv";

// Synthetic rows in the verified export format. Case numbers use fictional region 00.
type Row = Partial<Record<(typeof EXPECTED_COLUMNS)[number], string>>;
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
function csv(rows: Row[], header: readonly string[] = EXPECTED_COLUMNS) {
  return [header.map(q).join(","), ...rows.map((r) => header.map((h) => q((r as Record<string, string>)[h] ?? "")).join(","))].join("\n");
}
const base: Row = {
  Region: "Region 00, Demo", "Case Name": "Demo Co", Status: "Closed", "Date Filed": "01/05/2026", City: "Sampleton",
  "States & Territories": "OH", "Unit ID": "A", "Ballot Type": "Single Labor Organization", "Tally Type": "Initial",
  "Tally Date": "02/10/2026", "No of Eligible Voters": "20", "Labor Union1": "Demo Workers Union, Local 12, AFL-CIO",
  "Voting Unit (Unit A)": "All production employees",
};
const won: Row = { ...base, "Case Number": "00-RC-000001", "Date Closed": "02/20/2026", "Reason Closed": "Certific. of Representative",
  "Votes for Labor Union1": "12", "Votes Against": "6", "Total Ballots Counted": "18", "Union to Certify": "Demo Workers Union, Local 12, AFL-CIO" };
const lost: Row = { ...base, "Case Number": "00-RC-000002", "Date Closed": "02/20/2026", "Reason Closed": "Certification of Results",
  "Votes for Labor Union1": "5", "Votes Against": "13", "Total Ballots Counted": "18" };

describe("NLRB election results connector", () => {
  it("rejects schema drift", () => {
    expect(() => normalize(csv([won], [...EXPECTED_COLUMNS.slice(0, -1), "Surprise"]))).toThrow(SchemaDriftError);
  });

  it("classifies agreeing signals as certified, with closing date basis", () => {
    const { elections } = normalize(csv([won, lost]));
    const [a, b] = elections;
    expect(a.resultType).toBe("certified_representative");
    expect(a.certificationDate).toBe("2026-02-20T12:00:00Z");
    expect(a.certifiedUnionLocalId).toBe(a.unionsOnBallot[0].local!.id);
    expect(b.resultType).toBe("certified_no_representative");
    expect(b.raw["Case Number"]).toBe("00-RC-000002"); // raw value preserved
  });

  it("holds disagreeing signals for review instead of guessing", () => {
    const odd = { ...lost, "Case Number": "00-RC-000003", "Union to Certify": "Demo Workers Union, Local 12, AFL-CIO" };
    const notOnBallot = { ...won, "Case Number": "00-RC-000004", "Union to Certify": "Some Other Union" };
    const late = { ...won, "Case Number": "00-RC-000005", "Tally Date": "03/01/2026" };
    const r = normalize(csv([odd, notOnBallot, late])).elections.map((e) => e.reviewReason);
    expect(r).toEqual(["signals_disagree", "certified_union_not_on_ballot", "tally_after_close"]);
  });

  it("does not count open cases, withdrawals or multi-unit case-level reasons", () => {
    const open = { ...won, "Case Number": "00-RC-000006", Status: "Open", "Date Closed": "", "Reason Closed": "" };
    const wd = { ...base, "Case Number": "00-RC-000007", "Date Closed": "02/01/2026", "Reason Closed": "Withdrawal Non-adjusted" };
    const u1 = { ...won, "Case Number": "00-RC-000008" };
    const u2 = { ...won, "Case Number": "00-RC-000008", "Unit ID": "B" };
    const types = normalize(csv([open, wd, u1, u2])).elections.map((e) => e.resultType);
    expect(types).toEqual(["provisional_tally", "withdrawn", "needs_review", "needs_review"]);
  });

  it("drops identical duplicates, flags conflicting ones, and is replay-safe", () => {
    const conflict = { ...won, "Votes Against": "7" };
    const text = csv([won, won, conflict]);
    const a = normalize(text, new Date("2026-01-01"));
    expect(a.report.identicalDuplicatesDropped).toBe(1);
    expect(a.report.conflictingDuplicateGroups).toBe(1);
    expect(a.elections.at(-1)!.reviewReason).toBe("conflicting_duplicate_rows");
    const b = normalize(text, new Date("2026-06-01"));
    expect(b.elections.map((e) => e.resultId)).toEqual(a.elections.map((e) => e.resultId)); // stable IDs → idempotent upserts
  });

  it("later tally (rerun) supersedes the initial tally", () => {
    const initial = { ...won, "Case Number": "00-RC-000009", "Tally Date": "01/20/2026", "Reason Closed": "Certific. of Representative" };
    const rerun = { ...won, "Case Number": "00-RC-000009", "Tally Type": "Rerun", "Tally Date": "02/15/2026" };
    const [first, second] = normalize(csv([rerun, initial])).elections;
    expect(first.resultType).toBe("provisional_tally");
    expect(second.supersedesResultId).toBe(first.resultId);
    expect(second.resultType).toBe("certified_representative");
  });

  it("derives local/parent from union names and marks them unverified", () => {
    const u = unionFromName("International Brotherhood of Teamsters (IBT), Local 135");
    expect(u.local?.name).toBe("International Brotherhood of Teamsters (IBT), Local 135");
    expect(u.parent?.name).toBe("International Brotherhood of Teamsters (IBT)");
    expect(u.parent?.id).toBe(unionFromName("INTERNATIONAL BROTHERHOOD OF TEAMSTERS (IBT), LOCAL 9").parent?.id);
    expect(u.verified).toBe(false);
    const p = unionFromName("Workers United, AFL-CIO");
    expect([p.local, p.parent?.name]).toEqual([null, "Workers United"]);
  });

  it("parses quoted multi-line unit descriptions", () => {
    const r = { ...won, "Voting Unit (Unit A)": "Included: all staff.\n\nExcluded: \"guards\", supervisors." };
    expect(normalize(csv([r])).elections[0].unitDescription).toContain('"guards"');
  });
});

describe("union identity", () => {
  it("strips leading punctuation when the local comes first", () => {
    expect(unionFromName("Teamsters Local 727, International Brotherhood of Teamsters").parent?.name).toBe("Teamsters, International Brotherhood of Teamsters");
  });
  it("merges only through approved aliases", () => {
    const aliases = { "TEAMSTERS": "INTERNATIONAL BROTHERHOOD OF TEAMSTERS" };
    expect(unionFromName("Teamsters", aliases).parent?.id).toBe(unionFromName("International Brotherhood of Teamsters").parent?.id);
    expect(unionFromName("Teamsters").parent?.id).not.toBe(unionFromName("International Brotherhood of Teamsters").parent?.id);
  });
});
