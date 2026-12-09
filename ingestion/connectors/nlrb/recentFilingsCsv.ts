/**
 * Connector: NLRB "Recent Filings" CSV export (nlrb.gov case search, representation cases).
 *
 * Contract verified against a real export (recent_filings__all_dates_--20261130201333,
 * 58,053 rows, case types RC/RD/RM/UC/UD/WH/AC, filed 1984-05-07 … 2026-11-30).
 * See docs/SOURCES/nlrb-recent-filings.md. Retrieved files are untrusted data:
 * cells are parsed as text only.
 *
 * Adds what the election export lacks: cases with no election yet (new petitions),
 * the petitioned unit ("Unit Sought") and its size ("No. of Employees").
 */
import { parse } from "csv-parse/sync";
import { createHash } from "node:crypto";
import { usDate } from "@/ingestion/connectors/nlrb/electionResultsCsv";

export const RF_COLUMNS = [
  "Name", "Case Number", "City", "States & Territories", "Date Filed", "Region Assigned", "Status", "Date Closed",
  "Reason Closed", "No. of Eligible Voters", "No. of Employees", "Certified Representative", "Unit Sought",
] as const;
type Col = (typeof RF_COLUMNS)[number];
export type RfRow = Record<Col, string>;

export class RecentFilingsSchemaDriftError extends Error {
  constructor(public missing: string[], public unexpected: string[]) {
    super(`NLRB Recent Filings CSV schema drift. Missing: [${missing.join(", ")}] Unexpected: [${unexpected.join(", ")}]`);
  }
}

export type RfReviewReason = "conflicting_duplicate_rows" | "invalid_case_number" | "invalid_date" | "unknown_status" | "non_numeric_count";

export interface NormalizedFiling {
  caseNumber: string;
  caseType: string;
  name: string;
  status: "open" | "closed" | "unknown";
  statusDetail: string;               // source value, e.g. "Open - Blocked"
  dateFiled: string | null;
  dateClosed: string | null;
  reasonClosed: string | null;
  regionNumber: string | null;
  regionName: string | null;
  city: string | null;
  state: string | null;
  employees: number | null;           // "No. of Employees" (petitioned unit, as reported)
  eligibleVoters: number | null;
  certifiedRepresentative: string | null;
  unitSought: string | null;
  raw: RfRow;
  rowHash: string;
}

export interface RfReport {
  rows: number;
  cases: number;
  identicalDuplicatesDropped: number;
  conflictingDuplicateGroups: number;
  byCaseType: Record<string, number>;
  byStatus: Record<string, number>;
  open: number;
  withEmployees: number;
  byReviewReason: Partial<Record<RfReviewReason, number>>;
  exportedAt: string | null;
}

export interface RfReviewItem { ref: string; reason: RfReviewReason; payload: Record<string, unknown> }

export function isRecentFilingsHeader(header: string[]): boolean {
  return header.includes("Region Assigned") && header.includes("Unit Sought");
}

export function parseRecentFilings(text: string): RfRow[] {
  const records: string[][] = parse(text.replace(/^﻿/, ""), { relax_column_count: false, skip_empty_lines: true });
  if (!records.length) return [];
  const [header, ...body] = records;
  const missing = RF_COLUMNS.filter((c) => !header.includes(c));
  const unexpected = header.filter((c) => !(RF_COLUMNS as readonly string[]).includes(c));
  if (missing.length || unexpected.length) throw new RecentFilingsSchemaDriftError(missing, unexpected);
  return body.map((cells) => Object.fromEntries(header.map((h, i) => [h, (cells[i] ?? "").trim()])) as RfRow);
}

/** NLRB names exports "<search>--YYYYMMDDHHMMSS"; that stamp is the export time (Eastern). */
export function exportTimeFromFileName(name: string | null | undefined): string | null {
  const m = /--(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(name ?? "");
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
  // Interpret in America/New_York (NLRB's site); find the UTC instant whose NY wall time matches.
  const guess = new Date(`${iso}Z`);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  for (const offsetH of [5, 4]) {
    const t = new Date(guess.getTime() + offsetH * 3_600_000);
    const p = Object.fromEntries(fmt.formatToParts(t).map((x) => [x.type, x.value]));
    if (`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}` === iso) return t.toISOString();
  }
  return null;
}

const CASE_RE = /^(\d{2})-([A-Z]{2})-(\d{4,7})$/;
const intOrNull = (s: string) => (s === "" ? null : /^\d+$/.test(s) ? Number(s) : NaN);
const EMPTY_UNIT = /^\s*included:?\s*(excluded:?)?\s*$/i;

export function hashRfRow(r: RfRow): string {
  return createHash("sha256").update(JSON.stringify(RF_COLUMNS.map((c) => r[c]))).digest("hex").slice(0, 32);
}

export function normalizeRecentFilings(text: string, fileName?: string | null): { cases: NormalizedFiling[]; review: RfReviewItem[]; report: RfReport } {
  return normalizeRfRows(parseRecentFilings(text), exportTimeFromFileName(fileName));
}

/** Shared by the CSV export and the Recent Filings web page (same fields; the page lacks some, left blank). */
export function normalizeRfRows(rows: RfRow[], exportedAt: string | null): { cases: NormalizedFiling[]; review: RfReviewItem[]; report: RfReport } {
  const review: RfReviewItem[] = [];
  const byNumber = new Map<string, RfRow[]>();
  for (const r of rows) byNumber.set(r["Case Number"], [...(byNumber.get(r["Case Number"]) ?? []), r]);

  let identical = 0, conflicting = 0;
  const cases: NormalizedFiling[] = [];
  for (const [num, group] of byNumber) {
    const hashes = new Set(group.map(hashRfRow));
    if (hashes.size > 1) {
      conflicting++;
      review.push({ ref: num, reason: "conflicting_duplicate_rows", payload: { rows: group } });
      continue; // never pick one of two disagreeing official rows silently
    }
    identical += group.length - 1;
    const r = group[0];
    const m = CASE_RE.exec(num);
    if (!m) { review.push({ ref: num.slice(0, 40) || "(blank)", reason: "invalid_case_number", payload: { row: r } }); continue; }
    let dateFiled: string | null, dateClosed: string | null;
    try { dateFiled = usDate(r["Date Filed"]); dateClosed = usDate(r["Date Closed"]); }
    catch { review.push({ ref: num, reason: "invalid_date", payload: { row: r } }); continue; }
    const s = r.Status;
    const status = /^open\b/i.test(s) ? "open" : /^closed$/i.test(s) ? "closed" : "unknown";
    if (status === "unknown") review.push({ ref: num, reason: "unknown_status", payload: { status: s } });
    const employees = intOrNull(r["No. of Employees"]);
    const voters = intOrNull(r["No. of Eligible Voters"]);
    if (Number.isNaN(employees) || Number.isNaN(voters)) review.push({ ref: num, reason: "non_numeric_count", payload: { employees: r["No. of Employees"], voters: r["No. of Eligible Voters"] } });
    const reg = /^Region\s+(\d+)[,\s]*(.*)$/i.exec(r["Region Assigned"]);
    const unit = r["Unit Sought"];
    cases.push({
      caseNumber: num, caseType: m[2], name: r.Name, status, statusDetail: s,
      dateFiled, dateClosed, reasonClosed: r["Reason Closed"] || null,
      regionNumber: reg ? reg[1].padStart(2, "0") : null, regionName: reg ? reg[2] || null : r["Region Assigned"] || null,
      city: r.City || null, state: r["States & Territories"] || null,
      employees: Number.isNaN(employees) ? null : employees, eligibleVoters: Number.isNaN(voters) ? null : voters,
      certifiedRepresentative: r["Certified Representative"] || null,
      unitSought: unit && !EMPTY_UNIT.test(unit) ? unit : null,
      raw: r, rowHash: hashRfRow(r),
    });
  }

  const count = <K extends string>(xs: K[]) => xs.reduce<Record<string, number>>((a, k) => ((a[k] = (a[k] ?? 0) + 1), a), {});
  const report: RfReport = {
    rows: rows.length, cases: cases.length, identicalDuplicatesDropped: identical, conflictingDuplicateGroups: conflicting,
    byCaseType: count(cases.map((c) => c.caseType)), byStatus: count(cases.map((c) => c.statusDetail || "(blank)")),
    open: cases.filter((c) => c.status === "open").length, withEmployees: cases.filter((c) => c.employees !== null).length,
    byReviewReason: count(review.map((x) => x.reason)) as RfReport["byReviewReason"],
    exportedAt,
  };
  return { cases, review, report };
}
