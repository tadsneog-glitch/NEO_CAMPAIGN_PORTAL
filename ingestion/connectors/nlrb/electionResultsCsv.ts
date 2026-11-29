/**
 * Connector: NLRB "Election Results" CSV export (nlrb.gov advanced search).
 *
 * Contract verified against a real export downloaded 2026-11-29 (35,589 rows).
 * Retrieved files are untrusted data: cells are parsed as text only.
 *
 * Classification is conservative. A result counts as certified only when the
 * official close reason, the "Union to Certify" field and the vote majority
 * agree. Everything else is held as `needs_review` with a reason. See
 * docs/SOURCES/nlrb-election-results.md.
 */
import { parse } from "csv-parse/sync";
import { createHash } from "node:crypto";
import type { ElectionResult, Organization, ResultType, UnionParty } from "@/lib/domain/types";

export const EXPECTED_COLUMNS = [
  "Region", "Case Number", "Case Name", "Status", "Date Filed", "Date Closed", "Reason Closed", "City",
  "States & Territories", "Unit ID", "Ballot Type", "Tally Type", "Tally Date", "No of Eligible Voters", "Void Ballots",
  "Labor Union1", "Votes for Labor Union1", "Labor Union2", "Votes for Labor Union2", "Labor Union3", "Votes for Labor Union3",
  "Votes Against", "Total Ballots Counted", "Runoff Required", "Challenged Ballots", "Challenges are Determinative",
  "Union to Certify", "Voting Unit (Unit A)", "Voting Unit (Unit B)", "Voting Unit (Unit C)", "Voting Unit (Unit D)",
] as const;
type Col = (typeof EXPECTED_COLUMNS)[number];
export type RawRow = Record<Col, string>;

export class SchemaDriftError extends Error {
  constructor(public missing: string[], public unexpected: string[]) {
    super(`NLRB election CSV schema drift. Missing: [${missing.join(", ")}] Unexpected: [${unexpected.join(", ")}]`);
  }
}

export const REASON = {
  REP: "Certific. of Representative",
  RESULTS: "Certification of Results",
  AMENDED: "Amended Certification",
} as const;

export type ReviewReason =
  | "multi_unit_case_level_reason"
  | "signals_disagree"
  | "certified_union_not_on_ballot"
  | "conflicting_duplicate_rows"
  | "tally_after_close"
  | "amended_certification"
  | "missing_tally_date"
  | "invalid_date";

export interface NormalizedElection extends ElectionResult {
  raw: RawRow;
  rowHash: string;
  reviewReason: ReviewReason | null;
  region: string;
  caseName: string;
  caseStatus: "open" | "closed" | "unknown";
  reasonClosed: string | null;
  dateFiled: string | null;
  dateClosed: string | null;
  city: string | null;
  state: string | null;
  tallyType: string | null;
  eligibleVoters: number | null;
  unitDescription: string | null;
  votes: { union: (number | null)[]; against: number | null; counted: number | null; challenged: number | null; challengesDeterminative: boolean | null };
}

export interface ParseReport {
  rows: number;
  identicalDuplicatesDropped: number;
  conflictingDuplicateGroups: number;
  caseUnits: number;
  byResultType: Partial<Record<ResultType, number>>;
  byReviewReason: Partial<Record<ReviewReason, number>>;
  dateBasis: string;
}

/** Strict column check: any missing or unexpected column aborts the import (schema drift). */
export function checkColumns(header: string[]) {
  const missing = EXPECTED_COLUMNS.filter((c) => !header.includes(c));
  const unexpected = header.filter((c) => !(EXPECTED_COLUMNS as readonly string[]).includes(c));
  if (missing.length || unexpected.length) throw new SchemaDriftError(missing, unexpected);
}

export function parseCsvText(text: string): RawRow[] {
  const records: string[][] = parse(text.replace(/^﻿/, ""), { relax_column_count: false, skip_empty_lines: true });
  if (!records.length) return [];
  const [header, ...body] = records;
  checkColumns(header);
  return body.map((cells) => Object.fromEntries(header.map((h, i) => [h, (cells[i] ?? "").trim()])) as RawRow);
}

/** MM/DD/YYYY → YYYY-MM-DD, or null. Throws on malformed non-empty input. */
export function usDate(s: string): string | null {
  if (!s) return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (!m) throw new Error(`bad date ${s}`);
  return `${m[3]}-${m[1]}-${m[2]}`;
}
const int = (s: string) => (s === "" ? null : Number.isFinite(Number(s)) ? Number(s) : null);

/* ---------- Union identity (derived from name text; flagged unverified) ---------- */

/** Normalized alias name → canonical name. Populated only from admin-approved review items. */
export type AliasMap = Record<string, string>;

const AFFIL = /,?\s*(AFL[\s-]*CIO(,?\s*CLC)?|CLC|CTW(,?\s*CLC)?|IND\.?|INDEPENDENT)\s*$/i;
const LOCAL = /,?\s*\b(LOCAL(\s+UNION)?|LODGE|DISTRICT\s+LODGE|DISTRICT\s+COUNCIL|COUNCIL|DISTRICT)\s*(NO\.?\s*)?#?\s*([0-9]+[A-Z]?(-[0-9A-Z]+)?)\b/i;

export function normName(s: string): string {
  return s.normalize("NFKC").replace(/\s+/g, " ").replace(/\s*,\s*/g, ", ").trim().replace(/[.,;\s]+$/, "").toUpperCase();
}
export function slug(s: string): string {
  return normName(s).replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 120);
}

/**
 * Split a union name into local and parent. If a local/lodge/council number is
 * present, local = full name and parent = name with that part removed. Otherwise
 * the name is treated as the parent-level organization. Always unverified.
 */
export function unionFromName(name: string, aliases: AliasMap = {}): UnionParty {
  // Display keeps the source's casing; identity (id) uses the normalized form.
  const full = name.normalize("NFKC").replace(/\s+/g, " ").replace(/\s*,\s*/g, ", ").trim().replace(/[.,;\s]+$/, "").replace(AFFIL, "").trim();
  const m = LOCAL.exec(full);
  const org = (n: string, kind: Organization["kind"]): Organization => {
    const canonical = aliases[normName(n)] ?? n; // only admin-approved aliases merge identities
    return { id: `nlrb-union:${slug(canonical)}`, name: canonical === n ? n : canonical, kind };
  };
  if (m) {
    const parentName = full.replace(m[0], "").replace(/\(\s*\)/g, "").replace(/^[\s,-]+|[\s,-]+$/g, "").replace(/\s{2,}/g, " ").trim();
    return { local: org(full, "union_local"), parent: parentName ? org(parentName, "union_parent") : null, verified: false };
  }
  return { local: null, parent: org(full, "union_parent"), verified: false };
}

/* ---------- Classification ---------- */

function majority(votes: (number | null)[], counted: number | null): { index: number; won: boolean } | null {
  if (counted === null || counted === 0 || votes.every((v) => v === null)) return null;
  const vals = votes.map((v) => v ?? 0);
  const max = Math.max(...vals);
  return { index: vals.indexOf(max), won: max * 2 > counted };
}

export function normalize(text: string, now = new Date(), aliases: AliasMap = {}): { elections: NormalizedElection[]; report: ParseReport } {
  const raw = parseCsvText(text);
  const recordedAt = now.toISOString();

  // 1. Exact duplicates dropped; conflicting duplicates (same case/unit/tally) flagged.
  const seen = new Set<string>();
  const groups = new Map<string, RawRow[]>();
  let identical = 0;
  for (const r of raw) {
    const h = hashRow(r);
    if (seen.has(h)) { identical++; continue; }
    seen.add(h);
    const k = `${r["Case Number"]}|${r["Unit ID"]}|${r["Tally Type"]}|${r["Tally Date"]}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const conflicting = new Set([...groups.entries()].filter(([, v]) => v.length > 1).map(([k]) => k));

  // 2. Units per case (case-level close reason cannot be split across units).
  const unitsPerCase = new Map<string, Set<string>>();
  for (const r of raw) unitsPerCase.set(r["Case Number"], (unitsPerCase.get(r["Case Number"]) ?? new Set()).add(r["Unit ID"] || "A"));

  // 3. Order tallies per case/unit so later tallies supersede earlier ones.
  const byUnit = new Map<string, RawRow[]>();
  for (const rows of groups.values()) for (const r of rows) {
    const k = `${r["Case Number"]}:${r["Unit ID"] || "A"}`;
    byUnit.set(k, [...(byUnit.get(k) ?? []), r]);
  }

  const out: NormalizedElection[] = [];
  for (const [electionKey, rows] of byUnit) {
    rows.sort((a, b) => safeDate(a["Tally Date"]).localeCompare(safeDate(b["Tally Date"])));
    let prev: string | null = null;
    rows.forEach((r, i) => {
      const isLatest = i === rows.length - 1;
      const e = toElection(r, electionKey, isLatest, {
        conflicting: conflicting.has(`${r["Case Number"]}|${r["Unit ID"]}|${r["Tally Type"]}|${r["Tally Date"]}`),
        multiUnit: (unitsPerCase.get(r["Case Number"])?.size ?? 1) > 1,
      }, recordedAt, aliases);
      e.supersedesResultId = prev;
      prev = e.resultId;
      out.push(e);
    });
  }

  const report: ParseReport = {
    rows: raw.length, identicalDuplicatesDropped: identical, conflictingDuplicateGroups: conflicting.size, caseUnits: byUnit.size,
    byResultType: {}, byReviewReason: {},
    dateBasis: "Case closing date on a certification-type closing (the export has no certification-date column)",
  };
  for (const e of out) {
    report.byResultType[e.resultType] = (report.byResultType[e.resultType] ?? 0) + 1;
    if (e.reviewReason) report.byReviewReason[e.reviewReason] = (report.byReviewReason[e.reviewReason] ?? 0) + 1;
  }
  return { elections: out, report };
}

function safeDate(s: string) { try { return usDate(s) ?? ""; } catch { return ""; } }

function toElection(r: RawRow, electionKey: string, isLatest: boolean, flags: { conflicting: boolean; multiUnit: boolean }, recordedAt: string, aliases: AliasMap): NormalizedElection {
  const caseNumber = r["Case Number"];
  const caseType = caseNumber.split("-")[1] ?? "";
  const unitId = r["Unit ID"] || "A";
  const names = [r["Labor Union1"], r["Labor Union2"], r["Labor Union3"]];
  const ballot = names.filter(Boolean).map((n) => unionFromName(n, aliases));
  const votes = [r["Votes for Labor Union1"], r["Votes for Labor Union2"], r["Votes for Labor Union3"]].map(int);
  const counted = int(r["Total Ballots Counted"]);
  const reason = r["Reason Closed"] || null;
  const utc = r["Union to Certify"];

  let dateClosed: string | null = null, dateFiled: string | null = null, tallyDate: string | null = null, badDate = false;
  try { dateClosed = usDate(r["Date Closed"]); dateFiled = usDate(r["Date Filed"]); tallyDate = usDate(r["Tally Date"]); } catch { badDate = true; }

  let resultType: ResultType = "pending";
  let review: ReviewReason | null = null;
  let certified: UnionParty | null = null;

  const isCertReason = reason === REASON.REP || reason === REASON.RESULTS;
  if (!isLatest) resultType = "provisional_tally"; // superseded by a later tally (rerun/runoff)
  else if (badDate) review = "invalid_date";
  else if (flags.conflicting) review = "conflicting_duplicate_rows";
  else if (reason === REASON.AMENDED) review = "amended_certification";
  else if (r["Status"] === "Open" || !reason) resultType = tallyDate ? "provisional_tally" : "pending";
  else if (/^Withdrawal/.test(reason)) resultType = "withdrawn";
  else if (/^Dismissal/.test(reason)) resultType = "dismissed";
  else if (!isCertReason) resultType = "settled"; // administrative closing, compliance, unit clarification: not an election outcome
  else if (!tallyDate) review = "missing_tally_date";
  else if (dateClosed && tallyDate > dateClosed) review = "tally_after_close";
  else if (flags.multiUnit) review = "multi_unit_case_level_reason";
  else {
    const maj = majority(votes, counted);
    if (reason === REASON.REP && utc && maj?.won !== false) {
      const match = ballot.find((_, i) => normName(names[i]) === normName(utc));
      if (match) { resultType = "certified_representative"; certified = match; }
      else review = "certified_union_not_on_ballot";
    } else if (reason === REASON.RESULTS && !utc && maj?.won !== true) {
      resultType = "certified_no_representative";
    } else review = "signals_disagree";
  }
  if (review) resultType = "needs_review";

  const rowHash = hashRow(r);
  return {
    resultId: `nlrb-er:${rowHash.slice(0, 24)}`,
    electionKey,
    caseNumber, caseType, unitId,
    electionDate: tallyDate,
    // Date-only closing date pinned to 12:00 UTC so its New York calendar date is unchanged.
    certificationDate: resultType === "certified_representative" || resultType === "certified_no_representative" ? `${dateClosed}T12:00:00Z` : null,
    resultType,
    unionsOnBallot: ballot,
    certifiedUnionLocalId: certified?.local?.id ?? null,
    certifiedUnionParentId: certified?.parent?.id ?? null,
    supersedesResultId: null,
    recordedAt,
    sourceUrl: `https://www.nlrb.gov/case/${encodeURIComponent(caseNumber)}`,
    identityDisputed: false,
    raw: r, rowHash, reviewReason: review,
    region: r["Region"], caseName: r["Case Name"],
    caseStatus: r["Status"] === "Open" ? "open" : r["Status"] === "Closed" ? "closed" : "unknown",
    reasonClosed: reason, dateFiled, dateClosed, city: r["City"] || null, state: r["States & Territories"] || null,
    tallyType: r["Tally Type"] || null, eligibleVoters: int(r["No of Eligible Voters"]),
    unitDescription: r[`Voting Unit (Unit ${unitId})` as Col] || r["Voting Unit (Unit A)"] || null,
    votes: { union: votes, against: int(r["Votes Against"]), counted, challenged: int(r["Challenged Ballots"]),
      challengesDeterminative: r["Challenges are Determinative"] === "Y" ? true : r["Challenges are Determinative"] === "N" ? false : null },
  };
}

export function hashRow(r: RawRow): string {
  return createHash("sha256").update(EXPECTED_COLUMNS.map((c) => r[c]).join("\u001f")).digest("hex");
}

/**
 * Candidate duplicate parent organizations for admin review (never merged
 * automatically): names whose letters-only form contains another's.
 */
export function aliasCandidates(elections: NormalizedElection[], minUses = 5): { a: string; b: string }[] {
  const uses = new Map<string, number>();
  for (const e of elections) for (const u of e.unionsOnBallot) if (u.parent) uses.set(u.parent.name, (uses.get(u.parent.name) ?? 0) + 1);
  const names = [...uses].filter(([, n]) => n >= minUses).map(([n]) => n);
  const key = (n: string) => n.replace(/\([^)]*\)/g, "").replace(/[^A-Z]/g, "");
  const out: { a: string; b: string }[] = [];
  for (const a of names) for (const b of names) {
    const ka = key(a), kb = key(b);
    if (a < b && ka.length >= 8 && kb.length >= 8 && (ka.includes(kb) || kb.includes(ka))) out.push({ a, b });
  }
  return out;
}
