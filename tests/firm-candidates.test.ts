import { describe, expect, it } from "vitest";
import { editDistance, firmMergeCandidates, pairRef } from "@/lib/firms/candidates";
import { firmId } from "@/ingestion/connectors/nlrb/casePage";

const F = (name: string, attorneys: string[] = []) => ({ id: firmId(name), name, attorneys });

describe("law-firm duplicate suggestions", () => {
  it("suggests shortened names, near-identical spellings and shared attorneys", () => {
    const c = firmMergeCandidates([
      F("Ogletree, Deakins, Nash, Smoak & Stewart, P.C."), F("Ogletree Deakins"),                       // prefix
      F("Kroll, Heineman, Ptasiewicz & Parsons"), F("Kroll, Heineman, Ptasiewiez & Parsons"),            // typo (NLRB)
      F("Smith Firm", ["Doe, Jane"]), F("Smith & Jones LLP", ["Doe, Jane"]),                             // shared attorney
      F("Littler Mendelson, P.C."), F("Fisher & Phillips LLP"),                                          // unrelated
    ]);
    const pairs = Object.fromEntries(c.map((x) => [`${x.a.name} | ${x.b.name}`, x.reasons]));
    expect(pairs["Ogletree, Deakins, Nash, Smoak & Stewart, P.C. | Ogletree Deakins"]).toEqual(["prefix"]);
    expect(pairs["Kroll, Heineman, Ptasiewicz & Parsons | Kroll, Heineman, Ptasiewiez & Parsons"]).toEqual(["typo"]);
    expect(pairs["Smith Firm | Smith & Jones LLP"]).toEqual(["shared_attorney"]);
    expect(c).toHaveLength(3);
  });

  it("doesn't pair firms that only share a first word or are short", () => {
    expect(firmMergeCandidates([F("Jackson Lewis P.C."), F("Jackson Walker LLP"), F("Fox Rothschild LLP"), F("Fox LLP")])).toEqual([]);
  });

  it("edit distance and pair references", () => {
    expect(editDistance("ptasiewicz", "ptasiewiez")).toBe(1);
    expect(editDistance("abc", "xyzabc", 2)).toBe(3);
    expect(pairRef("firm-b", "firm-a")).toBe("firm-a|firm-b");
  });
});
