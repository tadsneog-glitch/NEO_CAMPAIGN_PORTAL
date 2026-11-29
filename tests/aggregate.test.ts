import { describe, expect, it } from "vitest";
import { computeAllRecords } from "@/lib/records/aggregate";
import { counselRecord, unionRecord } from "@/lib/records/methodology";
import { CASES, ELECTIONS } from "@/lib/data/fixtures";

describe("single-pass aggregator matches the reference record functions", () => {
  const reps = new Map(CASES.map((c) => [c.caseNumber, c.representatives]));
  const all = computeAllRecords(ELECTIONS, reps);
  const pick = (r: { wins: number; losses: number; entries: unknown[]; excluded: unknown }) =>
    ({ wins: r.wins, losses: r.losses, entries: r.entries, excluded: r.excluded });

  it("for every union subject and year", () => {
    const unions = all.filter((a) => a.kind === "local" || a.kind === "parent");
    expect(unions.length).toBeGreaterThan(3);
    for (const a of unions) {
      const ref = unionRecord(a.subjectId, a.subjectLabel, a.kind as "local" | "parent", ELECTIONS, a.year);
      expect(pick(a)).toEqual(pick(ref));
    }
  });

  it("for every attorney and firm and year", () => {
    const counsel = all.filter((a) => a.kind === "attorney" || a.kind === "firm");
    expect(counsel.length).toBeGreaterThan(2);
    for (const a of counsel) {
      const ref = counselRecord({ kind: a.kind as "attorney" | "firm", id: a.subjectId, label: a.subjectLabel }, ELECTIONS, new Map(CASES.map((c) => [c.caseNumber, c])), a.year);
      expect(pick(a)).toEqual(pick(ref));
    }
  });
});
