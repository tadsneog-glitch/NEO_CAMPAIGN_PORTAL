/**
 * Import an NLRB "Recent Filings" (case search) CSV into Postgres.
 *
 * Same guarantees as the election import: one import at a time (lease); schema
 * drift, empty or malformed files abort before any write; a large volume drop is
 * held for admin confirmation; idempotent upserts; nothing deleted because it's
 * absent; editor-locked fields kept; one transaction; audited.
 *
 * Case status is only replaced by a file exported at or after the one that set it
 * (cases.status_as_of), so re-importing an older export can't roll status back.
 */
import type postgres from "postgres";
import { acquireLease, LeaseHeldError, type Lease } from "@/ingestion/jobs/lease";
import { fileSha256, ImportLockedError } from "@/ingestion/jobs/importElectionResults";
import { normalizeRecentFilings, RecentFilingsSchemaDriftError, type NormalizedFiling, type RfReport, type RfReviewItem } from "@/ingestion/connectors/nlrb/recentFilingsCsv";

export const RF_SOURCE_ID = "nlrb-case-search";
const LEASE = "import:nlrb-recent-filings";
export const COUNT_SOURCE = 'NLRB case search export, "No. of Employees" (petitioned unit, as reported)';

export const CATEGORY = (t: string) => (/^(RC|RM|RD|UD|UC|AC)$/.test(t) ? "representation" : t.startsWith("C") ? "ulp" : "other");

/** Rows per category ("representation", "ulp", "other") in a report's byCaseType. */
export function rowsByCategory(byCaseType: Record<string, number> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [t, n] of Object.entries(byCaseType ?? {})) out[CATEGORY(t)] = (out[CATEGORY(t)] ?? 0) + n;
  return out;
}

export interface VolumeCheck { volumeDrop: boolean; previousRowsIn: number | null; detail: string | null }

/**
 * Compare each category in this file with the last successful import that contained
 * that category. Exports are scoped by case type (an open-ULP file and an all-RC file
 * are different downloads), so a ULP file isn't compared with an RC file, and the
 * next RC file is still compared with the last RC file. A category is flagged when
 * it has fewer than half the rows it had last time.
 */
export async function checkVolume(sql: postgres.Sql, report: RfReport): Promise<VolumeCheck> {
  const prevRuns = await sql<{ rows_in: number; by_type: Record<string, number> | null }[]>`
    select rows_in, report->'byCaseType' as by_type from ingestion_runs
    where source_id = ${RF_SOURCE_ID} and status = 'succeeded' order by id desc limit 200`;
  const now = rowsByCategory(report.byCaseType);
  const drops: string[] = [];
  let previousRowsIn: number | null = null;
  for (const [cat, n] of Object.entries(now)) {
    // Runs recorded before byCaseType existed held representation cases only.
    const prev = prevRuns.map((r) => (r.by_type ? rowsByCategory(r.by_type)[cat] ?? 0 : cat === "representation" ? r.rows_in : 0)).find((x) => x > 0);
    if (prev === undefined) continue;
    previousRowsIn = Math.max(previousRowsIn ?? 0, prev);
    if (n < prev * 0.5) drops.push(`${cat}: ${n} rows vs ${prev} in the last successful import with ${cat} cases`);
  }
  return { volumeDrop: drops.length > 0, previousRowsIn, detail: drops.length ? drops.join("; ") : null };
}

export interface RfImportOutcome {
  runId: number | null; status: "succeeded" | "failed" | "held"; rowsIn: number; inserted: number; updated: number;
  reviewItems: number; report: RfReport | null; error: string | null;
}

export async function previewRecentFilings(sql: postgres.Sql, text: string, fileName?: string | null) {
  const { cases, report } = normalizeRecentFilings(text, fileName);
  if (report.rows === 0) throw new Error("The file has no data rows.");
  const nums = cases.map((c) => c.caseNumber);
  const [{ existing }] = await sql<{ existing: number }[]>`select count(*)::int as existing from cases where case_number = any(${nums})`;
  const [{ newOpen }] = await sql<{ newOpen: number }[]>`
    select count(*)::int as "newOpen" from unnest(${cases.filter((c) => c.status === "open").map((c) => c.caseNumber)}::text[]) n
    where not exists (select 1 from cases where case_number = n)`;
  const v = await checkVolume(sql, report);
  return { kind: "recent_filings" as const, fileSha256: fileSha256(text), report, newCases: cases.length - existing, existingCases: existing, newOpenCases: newOpen,
    previousRowsIn: v.previousRowsIn, volumeDrop: v.volumeDrop, volumeDetail: v.detail };
}

export async function importRecentFilings(sql: postgres.Sql, text: string, opts: { triggeredBy?: string | null; allowVolumeDrop?: boolean; fileName?: string | null; now?: Date } = {}): Promise<RfImportOutcome> {
  const now = opts.now ?? new Date();
  let lease: Lease;
  try { lease = await acquireLease(sql, LEASE); }
  catch (e) { if (e instanceof LeaseHeldError) throw new ImportLockedError(); throw e; }

  const [{ id: runId }] = await sql<{ id: number }[]>`
    insert into ingestion_runs (source_id, kind, status, triggered_by) values (${RF_SOURCE_ID}, 'csv_import', 'running', ${opts.triggeredBy ?? null}) returning id`;
  await sql`update sources set last_attempted_at = ${now} where id = ${RF_SOURCE_ID}`;
  const finish = async (o: Omit<RfImportOutcome, "runId">): Promise<RfImportOutcome> => {
    await sql`update ingestion_runs set status = ${o.status}, finished_at = now(), rows_in = ${o.rowsIn}, inserted = ${o.inserted},
      updated = ${o.updated}, unchanged = ${Math.max(0, (o.report?.cases ?? 0) - o.inserted - o.updated)}, review_count = ${o.reviewItems},
      report = ${o.report ? sql.json(o.report as never) : null}, error = ${o.error} where id = ${runId}`;
    await sql`insert into audit_events (actor, action, target, detail) values (${opts.triggeredBy ?? null}, ${`import.${o.status}`},
      ${`ingestion_run:${runId}`}, ${sql.json({ source: RF_SOURCE_ID, rowsIn: o.rowsIn, inserted: o.inserted, updated: o.updated, error: o.error } as never)})`;
    return { runId, ...o };
  };

  try {
    let parsed;
    try { parsed = normalizeRecentFilings(text, opts.fileName); }
    catch (e) {
      const msg = e instanceof RecentFilingsSchemaDriftError ? e.message : `Could not parse file: ${(e as Error).message}`;
      return await finish({ status: "failed", rowsIn: 0, inserted: 0, updated: 0, reviewItems: 0, report: null, error: msg });
    }
    const { cases, review, report } = parsed;
    if (report.rows === 0) return await finish({ status: "failed", rowsIn: 0, inserted: 0, updated: 0, reviewItems: 0, report, error: "Empty file: nothing was changed." });
    const v = await checkVolume(sql, report);
    if (v.volumeDrop && !opts.allowVolumeDrop) {
      return await finish({ status: "held", rowsIn: report.rows, inserted: 0, updated: 0, reviewItems: 0, report,
        error: `Volume drop (${v.detail}). Held for admin confirmation.` });
    }
    const asOf = report.exportedAt ?? now.toISOString();
    let inserted = 0, updated = 0, reviewItems = 0;
    await sql.begin(async (tx) => {
      ({ inserted, updated } = await writeCases(tx, cases, runId, now, asOf));
      await writeUnits(tx, cases, asOf);
      reviewItems = await writeReview(tx, review);
    });
    await sql`update sources set state = 'active', last_succeeded_at = ${now}, data_as_of = ${asOf} where id = ${RF_SOURCE_ID}`;
    return await finish({ status: "succeeded", rowsIn: report.rows, inserted, updated, reviewItems, report, error: null });
  } catch (e) {
    return await finish({ status: "failed", rowsIn: 0, inserted: 0, updated: 0, reviewItems: 0, report: null, error: (e as Error).message });
  } finally {
    await lease.release();
  }
}

/** Key-order-independent JSON (jsonb reorders keys). */
const canon = (o: unknown) => JSON.stringify(o && typeof o === "object" ? Object.fromEntries(Object.entries(o as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : o);

function chunks<T>(xs: T[], n = 500): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

async function writeCases(tx: postgres.TransactionSql, cases: NormalizedFiling[], runId: number, now: Date, asOf: string) {
  let inserted = 0, updated = 0;
  for (const c of chunks(cases)) {
    // Count real changes (source row differs), not every re-verified row.
    const prev = new Map((await tx<{ case_number: string; raw_case_search: unknown }[]>`
      select case_number, raw_case_search from cases where case_number = any(${c.map((x) => x.caseNumber)})`).map((r) => [r.case_number, canon(r.raw_case_search)]));
    const rows = c.map((x) => ({
      case_number: x.caseNumber, name: x.name, case_type: x.caseType, category: CATEGORY(x.caseType), status: x.status,
      status_detail: x.statusDetail || null, status_as_of: asOf, employer_legal_name: x.name,
      region_number: x.regionNumber, region_name: x.regionName, city: x.city, state: x.state,
      filing_date: x.dateFiled, closed_date: x.dateClosed, reason_closed: x.reasonClosed,
      latest_activity: [x.dateClosed, x.dateFiled].filter(Boolean).sort().at(-1) ?? null,
      source_url: `https://www.nlrb.gov/case/${encodeURIComponent(x.caseNumber)}`, source_verified_at: now, portal_refreshed_at: now,
      last_seen_run: runId, raw_case_search: tx.json(x.raw as never), certified_representative: x.certifiedRepresentative,
    }));
    const res = await tx<{ inserted: boolean }[]>`
      insert into cases ${tx(rows)}
      on conflict (case_number) do update set
        name = case when 'name' = any(cases.locked_fields) then cases.name else excluded.name end,
        employer_legal_name = case when 'employer_legal_name' = any(cases.locked_fields) then cases.employer_legal_name else excluded.employer_legal_name end,
        status = case when 'status' = any(cases.locked_fields) or excluded.status_as_of < cases.status_as_of then cases.status else excluded.status end,
        status_detail = case when excluded.status_as_of < cases.status_as_of then cases.status_detail else excluded.status_detail end,
        closed_date = case when 'closed_date' = any(cases.locked_fields) or excluded.status_as_of < cases.status_as_of then cases.closed_date else excluded.closed_date end,
        reason_closed = case when excluded.status_as_of < cases.status_as_of then cases.reason_closed else excluded.reason_closed end,
        status_as_of = greatest(cases.status_as_of, excluded.status_as_of),
        region_number = coalesce(excluded.region_number, cases.region_number), region_name = coalesce(excluded.region_name, cases.region_name),
        city = coalesce(excluded.city, cases.city), state = coalesce(excluded.state, cases.state),
        filing_date = coalesce(excluded.filing_date, cases.filing_date),
        latest_activity = greatest(cases.latest_activity, excluded.latest_activity),
        source_url = excluded.source_url, source_verified_at = excluded.source_verified_at, portal_refreshed_at = excluded.portal_refreshed_at,
        last_seen_run = excluded.last_seen_run, raw_case_search = excluded.raw_case_search,
        certified_representative = excluded.certified_representative
      returning (xmax = 0) as inserted`;
    for (const r of res) if (r.inserted) inserted++;
    updated += c.filter((x) => prev.has(x.caseNumber) && prev.get(x.caseNumber) !== canon(x.raw)).length;
  }
  const locs = cases.filter((x) => x.city || x.state).map((x) => ({ case_number: x.caseNumber, facility: null, city: x.city, state: x.state }));
  for (const c of chunks(locs, 1000)) await tx`insert into case_locations ${tx(c)} on conflict do nothing`;
  return { inserted, updated };
}

/** The petitioned unit ('petition') carries the source's unit description and size. Election units (A–D) are untouched. */
async function writeUnits(tx: postgres.TransactionSql, cases: NormalizedFiling[], asOf: string) {
  // A charge's "No. of Employees" is the workforce stated on the charge, not a unit:
  // it stays in raw_case_search and is shown separately (chargeWorkersEmployed).
  const rows = cases.filter((x) => CATEGORY(x.caseType) !== "ulp" && (x.unitSought || x.employees !== null || x.eligibleVoters !== null)).map((x) => ({
    case_number: x.caseNumber, unit_id: "petition", description: x.unitSought, proposed_count: x.employees,
    count_source: x.employees !== null ? COUNT_SOURCE : null, count_as_of: x.employees !== null ? asOf.slice(0, 10) : null,
    eligible_voters: x.eligibleVoters,
  }));
  for (const c of chunks(rows, 1000)) {
    await tx`insert into bargaining_units ${tx(c)} on conflict (case_number, unit_id) do update set
      description = excluded.description, proposed_count = excluded.proposed_count, count_source = excluded.count_source,
      count_as_of = excluded.count_as_of, eligible_voters = excluded.eligible_voters`;
  }
}

export async function writeReview(tx: postgres.TransactionSql, items: RfReviewItem[]): Promise<number> {
  let n = 0;
  for (const c of chunks(items, 500)) {
    const r = await tx`insert into review_items ${tx(c.map((i) => ({ kind: "case_search_row", ref: i.ref, reason: i.reason, payload: tx.json(i.payload as never) })))}
      on conflict (kind, ref) do nothing returning 1`;
    n += r.length;
  }
  return n;
}
