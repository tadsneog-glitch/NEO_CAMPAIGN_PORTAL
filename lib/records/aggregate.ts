/**
 * Single-pass computation of every union (local/parent) and counsel
 * (attorney/firm) record for every year. Semantics are identical to
 * unionRecord()/counselRecord() in methodology.ts; tests assert equivalence.
 */
import type { ElectionResult, RepresentationAssignment } from "@/lib/domain/types";
import {
  BASIS_LABEL, CERTIFIED, coversElection, effectiveResults, RECORD_CASE_TYPES, RecordEntry, RecordSummary, yearInTz,
} from "@/lib/records/methodology";

export type SubjectKind = "local" | "parent" | "attorney" | "firm";
export interface Aggregate extends RecordSummary { kind: SubjectKind }

const ATTORNEY_NOTE = "Attorney totals are appearance-based and overlap with co-counsel; do not add them together.";

export function computeAllRecords(
  results: ElectionResult[],
  representativesByCase: Map<string, RepresentationAssignment[]> = new Map(),
): Aggregate[] {
  const out = new Map<string, Aggregate>();
  const get = (kind: SubjectKind, id: string, label: string, year: number) => {
    const k = `${kind}|${id}|${year}`;
    let a = out.get(k);
    if (!a) {
      a = { kind, subjectId: id, subjectLabel: label, year, basis: BASIS_LABEL(year), wins: 0, losses: 0, denominator: 0,
        winPct: null, entries: [], excluded: {}, overlapNote: kind === "attorney" ? ATTORNEY_NOTE : null };
      out.set(k, a);
    }
    return a;
  };
  const seenFirm = new Set<string>();

  for (const r of effectiveResults(results)) {
    const year = yearInTz(r.certificationDate ?? r.electionDate ?? r.recordedAt);
    let exclusion: keyof RecordSummary["excluded"] | null = null;
    if (!RECORD_CASE_TYPES.has(r.caseType)) exclusion = "non_rc_case_type";
    else if (r.identityDisputed) exclusion = "identity_disputed";
    else if (!CERTIFIED.has(r.resultType) || !r.certificationDate) exclusion = r.resultType;

    // Unions on the ballot (each subject once per election).
    const subjects = new Map<string, { kind: SubjectKind; id: string; label: string; won: boolean }>();
    for (const u of r.unionsOnBallot) {
      if (u.local) subjects.set(`local|${u.local.id}`, { kind: "local", id: u.local.id, label: u.local.name,
        won: r.resultType === "certified_representative" && r.certifiedUnionLocalId === u.local.id });
      if (u.parent) subjects.set(`parent|${u.parent.id}`, { kind: "parent", id: u.parent.id, label: u.parent.name,
        won: r.resultType === "certified_representative" && r.certifiedUnionParentId === u.parent.id });
    }
    // Employer-side counsel of record on the election date.
    for (const a of representativesByCase.get(r.caseNumber) ?? []) {
      if (!coversElection(a, r.electionDate)) continue;
      const employerWon = r.resultType === "certified_no_representative";
      if (a.attorneyId) subjects.set(`attorney|${a.attorneyId}`, { kind: "attorney", id: a.attorneyId, label: a.attorneyName ?? a.attorneyId, won: employerWon });
      if (a.firm) subjects.set(`firm|${a.firm.id}`, { kind: "firm", id: a.firm.id, label: a.firm.name, won: employerWon });
    }

    for (const s of subjects.values()) {
      const agg = get(s.kind, s.id, s.label, year);
      if (exclusion) { (agg.excluded[exclusion] ??= []).push(r.caseNumber); continue; }
      if (s.kind === "firm") {
        const k = `${s.id}|${r.electionKey}`;
        if (seenFirm.has(k)) continue;
        seenFirm.add(k);
      }
      const e: RecordEntry = { electionKey: r.electionKey, caseNumber: r.caseNumber, outcome: s.won ? "win" : "loss", certificationDate: r.certificationDate! };
      agg.entries.push(e);
    }
  }

  for (const a of out.values()) {
    a.entries.sort((x, y) => x.certificationDate.localeCompare(y.certificationDate));
    a.wins = a.entries.filter((e) => e.outcome === "win").length;
    a.losses = a.entries.length - a.wins;
    a.denominator = a.wins + a.losses;
    a.winPct = a.denominator ? a.wins / a.denominator : null;
  }
  return [...out.values()];
}
