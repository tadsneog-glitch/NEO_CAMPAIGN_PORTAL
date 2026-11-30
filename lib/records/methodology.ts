/**
 * Win/loss record calculation. Pure functions; see docs/METHODOLOGY.md.
 *
 * Basis (default): certified RC election outcomes whose certification date
 * falls in the selected calendar year in America/New_York.
 */
import type { ElectionResult, NlrbCase, RepresentationAssignment, ResultType } from "@/lib/domain/types";

export const RECORD_TZ = "America/New_York";
export const RECORD_CASE_TYPES = new Set(["RC"]);
export const CERTIFIED: ReadonlySet<ResultType> = new Set(["certified_representative", "certified_no_representative"]);

export interface RecordEntry {
  electionKey: string;
  caseNumber: string;
  outcome: "win" | "loss";
  certificationDate: string;
}

export interface RecordSummary {
  subjectId: string;
  subjectLabel: string;
  year: number;
  basis: string;
  wins: number;
  losses: number;
  /** wins + losses */
  denominator: number;
  /** null when denominator is 0 (display "N/A"). */
  winPct: number | null;
  entries: RecordEntry[];
  /** Results for this subject that were excluded, by category. */
  excluded: Partial<Record<ResultType | "identity_disputed" | "non_rc_case_type", string[]>>;
  /** Only for attorney records: totals overlap with co-counsel and must not be summed. */
  overlapNote: string | null;
}

export const BASIS_LABEL = (year: number) =>
  `Certified RC election outcomes with a certification date in calendar ${year} (America/New_York)`;

// Intl.DateTimeFormat instances are expensive and hold native (off-heap) memory;
// creating one per call grew a 35k-result recompute past 1 GB. Reuse one per zone.
const yearFormatters = new Map<string, Intl.DateTimeFormat>();

/** Calendar year of an ISO timestamp in America/New_York. */
export function yearInTz(iso: string, tz = RECORD_TZ): number {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid date: ${iso}`);
  let f = yearFormatters.get(tz);
  if (!f) { f = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric" }); yearFormatters.set(tz, f); }
  return Number(f.format(d));
}

/** Current calendar year in America/New_York. */
export function currentRecordYear(now = new Date()): number {
  return yearInTz(now.toISOString());
}

/**
 * Resolve the effective outcome per canonical election: drop any result that
 * a later result supersedes; among remaining results with the same key, keep
 * the most recently recorded (amended certifications). Audit history stays in
 * the source list — this only builds a view.
 */
export function effectiveResults(results: ElectionResult[]): ElectionResult[] {
  const superseded = new Set(results.map((r) => r.supersedesResultId).filter(Boolean) as string[]);
  const byKey = new Map<string, ElectionResult>();
  for (const r of results) {
    if (superseded.has(r.resultId)) continue;
    const prev = byKey.get(r.electionKey);
    if (!prev || r.recordedAt > prev.recordedAt) byKey.set(r.electionKey, r);
  }
  return [...byKey.values()];
}

function pct(w: number, l: number): number | null {
  const d = w + l;
  return d === 0 ? null : w / d;
}

function pushEx(ex: RecordSummary["excluded"], k: keyof RecordSummary["excluded"], caseNumber: string) {
  (ex[k] ??= []).push(caseNumber);
}

type Level = "local" | "parent";

/**
 * Union record for one organization at one level (local or parent kept separate).
 * Multi-union ballots: each union on the ballot gets a win only if it was the
 * certified union; a certified result for another union or "no representative"
 * is a loss for every other union on that ballot. A parent with two locals on
 * one ballot is counted once per election.
 */
export function unionRecord(
  orgId: string,
  orgLabel: string,
  level: Level,
  results: ElectionResult[],
  year: number,
): RecordSummary {
  const out: RecordSummary = {
    subjectId: orgId, subjectLabel: orgLabel, year, basis: BASIS_LABEL(year),
    wins: 0, losses: 0, denominator: 0, winPct: null, entries: [], excluded: {}, overlapNote: null,
  };
  for (const r of effectiveResults(results)) {
    const onBallot = r.unionsOnBallot.some((u) => (level === "local" ? u.local?.id : u.parent?.id) === orgId);
    if (!onBallot) continue;
    const dateForYear = r.certificationDate ?? r.electionDate ?? r.recordedAt;
    if (yearInTz(dateForYear) !== year) continue;
    if (!RECORD_CASE_TYPES.has(r.caseType)) { pushEx(out.excluded, "non_rc_case_type", r.caseNumber); continue; }
    if (r.identityDisputed) { pushEx(out.excluded, "identity_disputed", r.caseNumber); continue; }
    if (!CERTIFIED.has(r.resultType) || !r.certificationDate) { pushEx(out.excluded, r.resultType, r.caseNumber); continue; }
    const certifiedId = level === "local" ? r.certifiedUnionLocalId : r.certifiedUnionParentId;
    const won = r.resultType === "certified_representative" && certifiedId === orgId;
    out.entries.push({ electionKey: r.electionKey, caseNumber: r.caseNumber, outcome: won ? "win" : "loss", certificationDate: r.certificationDate });
  }
  finalize(out);
  return out;
}

/** True if the assignment is a verified employer-side appearance covering the election date. */
export function coversElection(a: RepresentationAssignment, electionDate: string | null): boolean {
  if (!a.verified || a.partyRole !== "employer" || !electionDate) return false;
  const d = electionDate.slice(0, 10);
  return a.appearedOn <= d && (a.withdrewOn === null || a.withdrewOn >= d);
}

/**
 * Employer-side record for an attorney or a firm. Employer win = certified
 * no-representative; employer loss = certified union representative.
 * Firm totals are deduplicated per election unit.
 */
export function counselRecord(
  subject: { kind: "attorney" | "firm"; id: string; label: string },
  results: ElectionResult[],
  casesByNumber: Map<string, Pick<NlrbCase, "representatives">>,
  year: number,
): RecordSummary {
  const out: RecordSummary = {
    subjectId: subject.id, subjectLabel: subject.label, year, basis: BASIS_LABEL(year),
    wins: 0, losses: 0, denominator: 0, winPct: null, entries: [], excluded: {},
    overlapNote: subject.kind === "attorney"
      ? "Attorney totals are appearance-based and overlap with co-counsel; do not add them together."
      : null,
  };
  const seen = new Set<string>();
  for (const r of effectiveResults(results)) {
    const c = casesByNumber.get(r.caseNumber);
    if (!c) continue;
    const attributed = c.representatives.some((a) =>
      (subject.kind === "attorney" ? a.attorneyId === subject.id : a.firm?.id === subject.id) && coversElection(a, r.electionDate),
    );
    if (!attributed) continue;
    const dateForYear = r.certificationDate ?? r.electionDate ?? r.recordedAt;
    if (yearInTz(dateForYear) !== year) continue;
    if (!RECORD_CASE_TYPES.has(r.caseType)) { pushEx(out.excluded, "non_rc_case_type", r.caseNumber); continue; }
    if (r.identityDisputed) { pushEx(out.excluded, "identity_disputed", r.caseNumber); continue; }
    if (!CERTIFIED.has(r.resultType) || !r.certificationDate) { pushEx(out.excluded, r.resultType, r.caseNumber); continue; }
    if (seen.has(r.electionKey)) continue;
    seen.add(r.electionKey);
    out.entries.push({
      electionKey: r.electionKey, caseNumber: r.caseNumber,
      outcome: r.resultType === "certified_no_representative" ? "win" : "loss",
      certificationDate: r.certificationDate,
    });
  }
  finalize(out);
  return out;
}

function finalize(s: RecordSummary) {
  s.entries.sort((a, b) => a.certificationDate.localeCompare(b.certificationDate));
  s.wins = s.entries.filter((e) => e.outcome === "win").length;
  s.losses = s.entries.length - s.wins;
  s.denominator = s.wins + s.losses;
  s.winPct = pct(s.wins, s.losses);
}

export function formatRecord(s: RecordSummary | null): string {
  if (!s || s.denominator === 0) return "Insufficient verified data";
  const p = s.winPct === null ? "N/A" : `${Math.round(s.winPct * 100)}%`;
  return `${s.wins}–${s.losses} of ${s.denominator} (${p})`;
}
