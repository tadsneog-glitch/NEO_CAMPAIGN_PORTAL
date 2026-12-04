import { describe, expect, it } from "vitest";
import { CASES, ARTICLES, LEGAL_ITEMS } from "@/lib/data/fixtures";
import { articleCard, caseCard, legalCard } from "@/lib/og/content";
import { clip } from "@/lib/og/card";
import type { NlrbCase } from "@/lib/domain/types";

const rc = CASES.find((c) => c.category === "representation")!;
const counsel = (firm: string): NlrbCase["representatives"][number] => ({
  attorneyId: "a", attorneyName: "Doe, Jane", firm: { id: "f", name: firm, kind: "law_firm" }, partyRole: "employer",
  appearedOn: "2026-11-01", withdrewOn: null, verified: true, source: "NLRB case page",
});

describe("social preview card content", () => {
  it("shortens at a word boundary with an ellipsis", () => {
    expect(clip("International Brotherhood of Boilermakers, Iron Ship Builders", 40)).toBe("International Brotherhood of…");
    expect(clip("Short", 40)).toBe("Short");
  });
  it("case card: public facts, status chip, filing date in the footer", () => {
    const card = caseCard({ ...rc, isDemo: false, status: "open", representatives: [counsel("Example & Partners LLP")] }, 42);
    expect(card.title).toBe(rc.employer.legalName ?? rc.name);
    expect(card.eyebrow).toContain(rc.caseNumber);
    expect(card.chip).toEqual({ text: "Open", priority: false });
    expect(card.lines).toContain("Employer counsel: Example & Partners LLP");
    expect(card.lines?.some((l) => l.startsWith("42 employees in proposed unit"))).toBe(true);
    expect(card.footer).toMatch(/^Filed /);
  });
  it("labels in-house counsel instead of repeating the employer's name", () => {
    const c = { ...rc, employer: { ...rc.employer, legalName: "Student Transportation of America, Inc." }, representatives: [counsel("Student Transportation of America d/b/a STF, Inc.")] };
    expect(caseCard(c, null).lines).toContain("Employer counsel: in-house");
  });
  it("leaves out withdrawn, unverified and union-side counsel", () => {
    const reps = [{ ...counsel("Gone LLP"), withdrewOn: "2026-11-20" }, { ...counsel("Unchecked LLP"), verified: false }, { ...counsel("Union Side PC"), partyRole: "union" as const }];
    expect(caseCard({ ...rc, representatives: reps }, null).lines?.some((l) => l.startsWith("Employer counsel"))).toBe(false);
  });
  it("unfair labor practice cards say allegations are not findings and show no unit size", () => {
    const ulp = CASES.find((c) => c.category === "ulp")!;
    const card = caseCard(ulp, 99);
    expect(card.footer).toContain("allegations are not findings");
    expect(card.lines?.join(" ")).not.toContain("proposed unit");
  });
  it("demo data is always flagged", () => {
    expect(caseCard({ ...rc, isDemo: true }, null).chip).toEqual({ text: "Demo data", priority: true });
    expect(articleCard({ ...ARTICLES[0], isDemo: true }).chip?.text).toBe("Demo");
    expect(legalCard({ ...LEGAL_ITEMS[0], isDemo: true }).chip?.text).toBe("Demo");
  });
  it("a bill card says what it is and its status", () => {
    const bill = LEGAL_ITEMS.find((l) => l.kind === "bill")!;
    const card = legalCard(bill);
    expect(card.eyebrow).toMatch(/^Bill \(proposed — not law\)/);
    expect(card.lines?.[0]).toBe(`Status: ${bill.status}`);
  });
});
