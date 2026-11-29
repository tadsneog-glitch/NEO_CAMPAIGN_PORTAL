import { describe, expect, it } from "vitest";
import type { ElectionResult, Organization, RepresentationAssignment, UnionParty } from "@/lib/domain/types";
import { counselRecord, effectiveResults, formatRecord, unionRecord, yearInTz } from "@/lib/records/methodology";

const org = (id: string, kind: Organization["kind"]): Organization => ({ id, name: id, kind });
const L1 = org("local-1", "union_local");
const L2 = org("local-2", "union_local");
const P1 = org("parent-1", "union_parent");
const P2 = org("parent-2", "union_parent");
const U1: UnionParty = { local: L1, parent: P1, verified: true };
const U2: UnionParty = { local: L2, parent: P1, verified: true }; // same parent as U1
const U3: UnionParty = { local: null, parent: P2, verified: true };

let n = 0;
function res(p: Partial<ElectionResult>): ElectionResult {
  n++;
  return {
    resultId: `r${n}`, electionKey: `k${n}`, caseNumber: `00-RC-${String(n).padStart(6, "0")}`, caseType: "RC",
    unitId: "u1", electionDate: "2026-03-01", certificationDate: "2026-03-10T15:00:00Z",
    resultType: "certified_representative", unionsOnBallot: [U1],
    certifiedUnionLocalId: "local-1", certifiedUnionParentId: "parent-1",
    supersedesResultId: null, recordedAt: "2026-03-10T15:00:00Z", sourceUrl: null, identityDisputed: false, ...p,
  };
}

describe("union records", () => {
  it("counts wins and losses for certified outcomes", () => {
    const rs = [res({}), res({ resultType: "certified_no_representative", certifiedUnionLocalId: null, certifiedUnionParentId: null })];
    const r = unionRecord("local-1", "L1", "local", rs, 2026);
    expect([r.wins, r.losses, r.denominator]).toEqual([1, 1, 2]);
    expect(r.winPct).toBe(0.5);
  });

  it("excludes withdrawals, dismissals and provisional tallies from wins/losses", () => {
    const rs = [
      res({ resultType: "withdrawn", certificationDate: null, electionDate: null, recordedAt: "2026-02-01T00:00:00Z" }),
      res({ resultType: "dismissed", certificationDate: null }),
      res({ resultType: "provisional_tally", certificationDate: null }),
    ];
    const r = unionRecord("local-1", "L1", "local", rs, 2026);
    expect(r.denominator).toBe(0);
    expect(r.excluded.withdrawn).toHaveLength(1);
    expect(r.excluded.dismissed).toHaveLength(1);
    expect(r.excluded.provisional_tally).toHaveLength(1);
  });

  it("zero denominator gives null pct and N/A-style display", () => {
    const r = unionRecord("local-1", "L1", "local", [], 2026);
    expect(r.winPct).toBeNull();
    expect(formatRecord(r)).toBe("Insufficient verified data");
  });

  it("handles multi-union ballots: winner wins, other union loses", () => {
    const rs = [res({ unionsOnBallot: [U1, U3], certifiedUnionLocalId: "local-1", certifiedUnionParentId: "parent-1" })];
    expect(unionRecord("local-1", "L1", "local", rs, 2026).wins).toBe(1);
    const p2 = unionRecord("parent-2", "P2", "parent", rs, 2026);
    expect([p2.wins, p2.losses]).toEqual([0, 1]);
  });

  it("keeps local and parent records separate and counts a parent once per election", () => {
    const rs = [res({ unionsOnBallot: [U1, U2], certifiedUnionLocalId: "local-2", certifiedUnionParentId: "parent-1" })];
    expect(unionRecord("local-1", "L1", "local", rs, 2026).losses).toBe(1);
    expect(unionRecord("local-2", "L2", "local", rs, 2026).wins).toBe(1);
    const parent = unionRecord("parent-1", "P1", "parent", rs, 2026);
    expect([parent.wins, parent.denominator]).toEqual([1, 1]);
  });

  it("amended / superseding outcome replaces the earlier one", () => {
    const a = res({ electionKey: "E1", resultType: "certified_representative" });
    const b = res({ electionKey: "E1", resultType: "certified_no_representative", certifiedUnionLocalId: null,
      certifiedUnionParentId: null, supersedesResultId: a.resultId, recordedAt: "2026-04-01T00:00:00Z", certificationDate: "2026-04-01T00:00:00Z" });
    expect(effectiveResults([a, b]).map((x) => x.resultId)).toEqual([b.resultId]);
    const r = unionRecord("local-1", "L1", "local", [a, b], 2026);
    expect([r.wins, r.losses]).toEqual([0, 1]);
  });

  it("uses America/New_York year boundaries", () => {
    // 2027-01-01T03:00Z is still 2026-12-31 in New York.
    expect(yearInTz("2027-01-01T03:00:00Z")).toBe(2026);
    expect(yearInTz("2027-01-01T06:00:00Z")).toBe(2027);
    const r = res({ certificationDate: "2027-01-01T03:00:00Z" });
    expect(unionRecord("local-1", "L1", "local", [r], 2026).denominator).toBe(1);
    expect(unionRecord("local-1", "L1", "local", [r], 2027).denominator).toBe(0);
  });

  it("excludes non-RC case types and disputed identities", () => {
    const r = unionRecord("local-1", "L1", "local", [res({ caseType: "RD" }), res({ identityDisputed: true })], 2026);
    expect(r.denominator).toBe(0);
    expect(r.excluded.non_rc_case_type).toHaveLength(1);
    expect(r.excluded.identity_disputed).toHaveLength(1);
  });
});

describe("counsel records", () => {
  const firm = org("firm-1", "law_firm");
  const appear = (p: Partial<RepresentationAssignment>): RepresentationAssignment => ({
    attorneyId: "att-1", attorneyName: "A", firm, partyRole: "employer", appearedOn: "2026-01-01",
    withdrewOn: null, verified: true, source: "fixture", ...p,
  });

  it("employer win = certified no-rep; loss = certified union", () => {
    const r1 = res({ resultType: "certified_no_representative", certifiedUnionLocalId: null, certifiedUnionParentId: null });
    const r2 = res({});
    const cases = new Map([[r1.caseNumber, { representatives: [appear({})] }], [r2.caseNumber, { representatives: [appear({})] }]]);
    const r = counselRecord({ kind: "attorney", id: "att-1", label: "A" }, [r1, r2], cases, 2026);
    expect([r.wins, r.losses]).toEqual([1, 1]);
    expect(r.overlapNote).toMatch(/overlap/);
  });

  it("change of counsel: new counsel is not credited with earlier election", () => {
    const r1 = res({ electionDate: "2026-02-01" });
    const cases = new Map([[r1.caseNumber, { representatives: [
      appear({ attorneyId: "old", appearedOn: "2026-01-01", withdrewOn: "2026-02-15" }),
      appear({ attorneyId: "new", appearedOn: "2026-02-16" }),
    ] }]]);
    expect(counselRecord({ kind: "attorney", id: "old", label: "old" }, [r1], cases, 2026).denominator).toBe(1);
    expect(counselRecord({ kind: "attorney", id: "new", label: "new" }, [r1], cases, 2026).denominator).toBe(0);
  });

  it("ignores union-side and unverified counsel", () => {
    const r1 = res({});
    const cases = new Map([[r1.caseNumber, { representatives: [appear({ partyRole: "union" }), appear({ verified: false })] }]]);
    expect(counselRecord({ kind: "attorney", id: "att-1", label: "A" }, [r1], cases, 2026).denominator).toBe(0);
  });

  it("firm totals are deduplicated per election unit", () => {
    const r1 = res({});
    const cases = new Map([[r1.caseNumber, { representatives: [appear({ attorneyId: "a" }), appear({ attorneyId: "b" })] }]]);
    const f = counselRecord({ kind: "firm", id: "firm-1", label: "F" }, [r1], cases, 2026);
    expect(f.denominator).toBe(1);
    expect(f.overlapNote).toBeNull();
  });

  it("multi-unit case counts each unit's election separately", () => {
    const a = res({ caseNumber: "00-RC-999999", electionKey: "X-u1", unitId: "u1" });
    const b = res({ caseNumber: "00-RC-999999", electionKey: "X-u2", unitId: "u2", resultType: "certified_no_representative" });
    const cases = new Map([["00-RC-999999", { representatives: [appear({})] }]]);
    const f = counselRecord({ kind: "firm", id: "firm-1", label: "F" }, [a, b], cases, 2026);
    expect([f.wins, f.losses]).toEqual([1, 1]);
  });
});
