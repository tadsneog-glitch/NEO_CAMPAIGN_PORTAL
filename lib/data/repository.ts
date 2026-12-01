/**
 * Public data repository. Today it serves development fixtures; the Postgres
 * implementation (db/) plugs in behind the same functions. When fixtures are
 * served, `dataMode()` returns "demo" and every page shows a DEMO banner.
 */
import "server-only";
import type { Article, ElectionResult, LegalItem, NlrbCase, RepresentationAssignment } from "@/lib/domain/types";
import { ARTICLES, CASES, ELECTIONS, LEGAL_ITEMS } from "@/lib/data/fixtures";
import { CaseQuery, compareNullable, matchesFilters, SortKey } from "@/lib/data/query";
import { coversElection, counselRecord, currentRecordYear, RecordSummary, unionRecord } from "@/lib/records/methodology";

import { hasDatabase } from "@/lib/db/client";
import * as pg from "@/lib/data/pgRepository";
import { connection } from "next/server";

/**
 * True when reading from Postgres. It also marks the page as rendered per
 * request: database pages are never pre-rendered at build time, when the
 * schema may not exist yet (first deploy) and any data would be frozen stale.
 */
async function live(): Promise<boolean> {
  if (!hasDatabase()) return false;
  await connection();
  return true;
}

export type DataMode = "demo" | "database";
/** "database" whenever DATABASE_URL is set; fixtures are only served without one. */
export function dataMode(): DataMode {
  return hasDatabase() ? "database" : "demo";
}

export interface CaseRow {
  c: NlrbCase;
  /** Union records keyed by party index: separate local and parent. */
  unionRecords: { local: RecordSummary | null; parent: RecordSummary | null }[];
  /** Employer-side counsel records for counsel of record (current appearances). */
  counselRecords: { assignment: RepresentationAssignment; attorney: RecordSummary | null; firm: RecordSummary | null }[];
  totalProposed: number | null;
}

const casesByNumber = () => new Map(CASES.map((c) => [c.caseNumber, c]));

export function currentEmployerCounsel(c: NlrbCase): RepresentationAssignment[] {
  return c.representatives.filter((r) => r.partyRole === "employer" && r.verified && r.withdrewOn === null);
}

function buildRow(c: NlrbCase, year: number, results: ElectionResult[], map: Map<string, NlrbCase>): CaseRow {
  const unionRecords = c.unions.map((u) => ({
    local: u.local ? unionRecord(u.local.id, u.local.name, "local", results, year) : null,
    parent: u.parent ? unionRecord(u.parent.id, u.parent.name, "parent", results, year) : null,
  }));
  const counselRecords = currentEmployerCounsel(c).map((a) => ({
    assignment: a,
    attorney: a.attorneyId ? counselRecord({ kind: "attorney", id: a.attorneyId, label: a.attorneyName ?? "" }, results, map, year) : null,
    firm: a.firm ? counselRecord({ kind: "firm", id: a.firm.id, label: a.firm.name }, results, map, year) : null,
  }));
  // The petitioned unit (case search export) is the proposed bargaining unit; election
  // voting units (A–D) carry eligible voters, not a proposed count.
  const petition = c.units.find((u) => u.id === "petition");
  const counts = c.units.map((u) => u.proposedCount);
  const totalProposed = petition ? petition.proposedCount
    : counts.length && counts.every((n) => n !== null) ? (counts as number[]).reduce((a, b) => a + b, 0) : null;
  return { c, unionRecords, counselRecords, totalProposed };
}

function sortValue(r: CaseRow, key: SortKey): string | number | null {
  const c = r.c;
  switch (key) {
    case "employer": return c.employer.legalName?.toLowerCase() ?? null;
    case "union": return c.unions[0]?.local?.name.toLowerCase() ?? c.unions[0]?.parent?.name.toLowerCase() ?? null;
    case "employees": return r.totalProposed;
    case "location": return c.locations[0] ? `${c.locations[0].state ?? ""} ${c.locations[0].city ?? ""}`.toLowerCase() : null;
    case "counsel": return r.counselRecords[0]?.assignment.firm?.name.toLowerCase() ?? null;
    case "unionRecord": { const s = r.unionRecords[0]?.local ?? r.unionRecords[0]?.parent; return s && s.denominator ? s.winPct : null; }
    case "counselRecord": { const s = r.counselRecords[0]?.attorney; return s && s.denominator ? s.winPct : null; }
    case "filed": return c.filingDate;
  }
}

export interface CasePage { rows: CaseRow[]; total: number; page: number; pageSize: number; pages: number; year: number; asOf: string | null }

export async function listCases(q: CaseQuery): Promise<CasePage> {
  if (await live()) return pg.pgListCases(q);
  const year = q.year ?? currentRecordYear();
  const map = casesByNumber();
  const rows = CASES.filter((c) => matchesFilters(c, q)).map((c) => buildRow(c, year, ELECTIONS, map));
  rows.sort((a, b) => compareNullable(sortValue(a, q.sort), sortValue(b, q.sort), q.dir) || a.c.caseNumber.localeCompare(b.c.caseNumber));
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / q.pageSize));
  const page = Math.min(q.page, pages);
  return { rows: rows.slice((page - 1) * q.pageSize, page * q.pageSize), total, page, pageSize: q.pageSize, pages, year, asOf: latestVerified(CASES) };
}

export async function getCase(caseNumber: string, year?: number) {
  if (await live()) return pg.pgGetCase(caseNumber, year);
  const c = CASES.find((x) => x.caseNumber === caseNumber);
  if (!c) return null;
  const y = year ?? currentRecordYear();
  const results = ELECTIONS.filter((e) => e.caseNumber === caseNumber);
  const row = buildRow(c, y, ELECTIONS, casesByNumber());
  const unionCounsel = c.representatives.filter((r) => r.partyRole === "union");
  const employerCounselHistory = c.representatives.filter((r) => r.partyRole === "employer");
  const related = ARTICLES.filter((a) => a.relatedCaseNumbers.includes(caseNumber) || c.relatedArticleIds.includes(a.id));
  return { row, results, unionCounsel, employerCounselHistory, related, year: y, counselAtElection: (d: string | null) => employerCounselHistory.filter((a) => coversElection(a, d)) };
}


export async function dashboardStats() {
  if (await live()) return pg.pgDashboardStats();
  const open = CASES.filter((c) => c.status === "open");
  const today = new Date().toISOString().slice(0, 10);
  return {
    openRc: open.filter((c) => c.caseType === "RC").length,
    openRepresentation: open.filter((c) => c.category === "representation").length,
    openUlp: open.filter((c) => c.category === "ulp").length,
    statusUnknown: CASES.filter((c) => c.status === "unknown").length,
    newFilings30d: CASES.filter((c) => c.filingDate && daysBetween(c.filingDate, today) <= 30 && daysBetween(c.filingDate, today) >= 0),
    upcomingElections: CASES.filter((c) => c.electionDate && c.electionDate >= today).sort((a, b) => a.electionDate!.localeCompare(b.electionDate!)),
    latestChanges: [...CASES].filter((c) => c.latestActivity).sort((a, b) => b.latestActivity!.localeCompare(a.latestActivity!)).slice(0, 5),
    asOf: latestVerified(CASES),
  };
}

export async function listArticles(search = "", category?: string): Promise<Article[]> {
  if (await live()) return pg.pgListArticles(search, category);
  const s = search.toLowerCase();
  return ARTICLES.filter((a) => (!category || a.category === category) && (!s || `${a.title} ${a.summary}`.toLowerCase().includes(s)))
    .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
}
export async function getArticle(id: string) { if (await live()) return pg.pgGetArticle(id); return ARTICLES.find((a) => a.id === id) ?? null; }

export async function listLegal(search = "", kind?: string, jurisdiction?: string): Promise<LegalItem[]> {
  if (await live()) return pg.pgListLegal(search, kind, jurisdiction);
  const s = search.toLowerCase();
  return LEGAL_ITEMS.filter((l) => (!kind || l.kind === kind) && (!jurisdiction || l.jurisdiction === jurisdiction)
    && (!s || `${l.officialId} ${l.title} ${l.subjects.join(" ")}`.toLowerCase().includes(s)));
}
export async function getLegal(id: string) { if (await live()) return pg.pgGetLegal(id); return LEGAL_ITEMS.find((l) => l.id === id) ?? null; }

export async function recordDrilldown(kind: "local" | "parent" | "attorney" | "firm", id: string, year: number): Promise<RecordSummary | null> {
  if (await live()) return pg.pgRecordDrilldown(kind, id, year);
  const map = casesByNumber();
  if (kind === "local" || kind === "parent") {
    const u = CASES.flatMap((c) => c.unions).find((u) => (kind === "local" ? u.local?.id : u.parent?.id) === id);
    const org = kind === "local" ? u?.local : u?.parent;
    return org ? unionRecord(org.id, org.name, kind, ELECTIONS, year) : null;
  }
  const a = CASES.flatMap((c) => c.representatives).find((r) => (kind === "attorney" ? r.attorneyId : r.firm?.id) === id && r.partyRole === "employer");
  if (!a) return null;
  return kind === "attorney"
    ? counselRecord({ kind, id, label: a.attorneyName ?? id }, ELECTIONS, map, year)
    : counselRecord({ kind, id, label: a.firm!.name }, ELECTIONS, map, year);
}

function latestVerified(cs: NlrbCase[]): string | null {
  return cs.map((c) => c.sourceVerifiedAt).filter(Boolean).sort().at(-1) ?? null;
}
function daysBetween(a: string, b: string) { return (Date.parse(b) - Date.parse(a)) / 86_400_000; }

export interface UpdateStatus {
  sources: import("@/lib/domain/types").SourceHealth[];
  /** Most recent worker heartbeat, or null if no worker has ever checked in. */
  workerLastBeat: string | null;
  /** True only if a worker checked in within the last 5 minutes. */
  workerRunning: boolean;
}

/** Source register overlaid with the database's recorded states and times (never invented). */
export async function updateStatus(): Promise<UpdateStatus> {
  const { SOURCES } = await import("@/lib/data/sources");
  if (!(await live())) return { sources: SOURCES, workerLastBeat: null, workerRunning: false };
  return pg.pgUpdateStatus(SOURCES);
}
