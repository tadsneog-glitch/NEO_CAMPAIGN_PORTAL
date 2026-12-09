/**
 * New-filing discovery from NLRB's Recent Filings web page (hourly).
 *
 * Reads the newest representation petitions (and, unless turned off, charges)
 * page by page until it passes the look-back window (default 14 days, so runs
 * overlap), then:
 *  - adds cases the portal doesn't have yet (name, type, status, filing date,
 *    city/state, region, petitioned unit and its size as reported);
 *  - updates open/closed status of cases it already has when the page reports a
 *    different one, unless an editor locked the status or a newer source set it.
 *    The page has no closing date, so none is invented.
 * Everything else about existing cases is left to the CSV export and the
 * case-page crawler, which carry more detail. New cases are picked up by the
 * case-page crawler (never-checked open cases first) for unions and counsel.
 *
 * Safeguards: lease (one run at a time), polite delay between pages, layout
 * drift stops the run before any write, a failed page keeps what was read and
 * marks the run partial, a total that drops below half of the last run's is
 * held for review, nothing is ever deleted, and upserts are repeat-safe.
 */
import type postgres from "postgres";
import { acquireLease, LeaseHeldError, type Lease, type LeaseOptions } from "@/ingestion/jobs/lease";
import { normalizeRfRows, type NormalizedFiling, type RfRow } from "@/ingestion/connectors/nlrb/recentFilingsCsv";
import { parseRecentFilingsPage, recentFilingsPageUrl, RecentFilingsPageDriftError, type FilingKind } from "@/ingestion/connectors/nlrb/recentFilingsPage";
import { CATEGORY, writeReview } from "@/ingestion/jobs/importRecentFilings";
import type { PageFetch } from "@/ingestion/jobs/syncCasePages";

export const RFP_SOURCE_ID = "nlrb-recent-filings-page";
const LEASE = "sync:nlrb-recent-filings-page";
const USER_AGENT = "NEO-Campaign-Portal/1.0 (+https://neo-campaign-portal.onrender.com/methodology)";
export const PAGE_COUNT_SOURCE = 'NLRB Recent Filings page, "No Employees" (petitioned unit, as reported)';

export class DiscoveryLockedError extends Error { constructor() { super("NLRB new-filing discovery is already running."); } }

export interface DiscoveryOptions {
  kinds?: FilingKind[];        // default R and C
  lookbackDays?: number;       // default 14
  maxPages?: Partial<Record<FilingKind, number>>; // default R 5, C 15 (100 filings per page)
  delayMs?: number;            // between pages (default 3000)
  fetch?: PageFetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  lease?: LeaseOptions;
  allowVolumeDrop?: boolean;
}

export interface KindReport { pages: number; total: number | null; rowsRead: number; inWindow: number; complete: boolean; error: string | null }
export interface DiscoveryReport {
  window: { from: string; to: string };
  byKind: Partial<Record<FilingKind, KindReport>>;
  inserted: number; statusChanged: number; reviewItems: number;
  newByType: Record<string, number>;
  insertedCases: string[];
}

const defaultFetch: PageFetch = async (url) => {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 45_000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "text/html" }, signal: ac.signal, redirect: "error" });
    return { status: r.status, text: () => r.text() };
  } finally { clearTimeout(t); }
};

/** America/New_York calendar date `days` before `now` (NLRB filing dates are Eastern calendar dates). */
export function cutoffDate(now: Date, days: number): string {
  const ny = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const d = new Date(`${ny}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Reads pages of one kind, newest first, until a page ends before the cutoff. Drift errors propagate. */
async function readKind(kind: FilingKind, cutoff: string, maxPages: number, doFetch: PageFetch, sleep: (ms: number) => Promise<void>, delay: number, first: boolean) {
  const rep: KindReport = { pages: 0, total: null, rowsRead: 0, inWindow: 0, complete: false, error: null };
  const rows: RfRow[] = [];
  for (let page = 0; page < maxPages; page++) {
    if (!(first && page === 0)) await sleep(delay);
    let status = 0, body = "";
    try { const r = await doFetch(recentFilingsPageUrl(kind, page)); status = r.status; body = status === 200 ? await r.text() : ""; }
    catch (e) { rep.error = `Page ${page}: ${(e as Error).message}`; break; }
    if (status !== 200) { rep.error = `Page ${page}: HTTP ${status}`; break; }
    const p = parseRecentFilingsPage(body);
    rep.pages++;
    rep.total ??= p.total;
    rep.rowsRead += p.rows.length;
    rows.push(...p.rows);
    const oldest = p.rows.map((r) => isoFromUs(r["Date Filed"])).filter(Boolean).sort()[0];
    if (p.rows.length === 0 || p.to >= p.total || (oldest && oldest < cutoff)) { rep.complete = true; break; }
  }
  if (!rep.complete && !rep.error) rep.error = `Stopped at the ${maxPages}-page limit before reaching ${cutoff}.`;
  return { rep, rows };
}

const isoFromUs = (s: string) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s.trim()); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };

export async function discoverFilings(sql: postgres.Sql, opts: DiscoveryOptions = {}): Promise<{ status: "succeeded" | "failed" | "held"; runId: number; report: DiscoveryReport; error: string | null }> {
  const kinds = opts.kinds ?? ["R", "C"];
  const now = (opts.now ?? (() => new Date()))();
  const doFetch = opts.fetch ?? defaultFetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const delay = opts.delayMs ?? 3000;
  const cutoff = cutoffDate(now, opts.lookbackDays ?? 14);
  const maxPages = { R: 5, C: 15, ...opts.maxPages };

  let lease: Lease;
  try { lease = await acquireLease(sql, LEASE, opts.lease); }
  catch (e) { if (e instanceof LeaseHeldError) throw new DiscoveryLockedError(); throw e; }

  const [{ id: runId }] = await sql<{ id: number }[]>`insert into ingestion_runs (source_id, kind, status) values (${RFP_SOURCE_ID}, 'scheduled', 'running') returning id`;
  await sql`update sources set last_attempted_at = ${now} where id = ${RFP_SOURCE_ID}`;
  const report: DiscoveryReport = { window: { from: cutoff, to: now.toISOString().slice(0, 10) }, byKind: {}, inserted: 0, statusChanged: 0, reviewItems: 0, newByType: {}, insertedCases: [] };
  let status: "succeeded" | "failed" | "held" = "succeeded", error: string | null = null;
  try {
    const all: RfRow[] = [];
    for (const [i, k] of kinds.entries()) {
      const { rep, rows } = await readKind(k, cutoff, maxPages[k] ?? 5, doFetch, sleep, delay, i === 0);
      report.byKind[k] = rep;
      all.push(...rows);
    }
    const errors = Object.entries(report.byKind).filter(([, r]) => r.error).map(([k, r]) => `${k}: ${r.error}`);
    if (!all.length) throw new Error(errors.join("; ") || "No filings were read: nothing was changed.");

    // Volume sanity: a total far below the last successful run's suggests a broken filter, not fewer filings.
    if (!opts.allowVolumeDrop) {
      const [prev] = await sql<{ report: DiscoveryReport }[]>`
        select report from ingestion_runs where source_id = ${RFP_SOURCE_ID} and status = 'succeeded' and report is not null order by id desc limit 1`;
      const drops = Object.entries(report.byKind).filter(([k, r]) => {
        const before = prev?.report?.byKind?.[k as FilingKind]?.total;
        return r.total !== null && before && r.total < before * 0.5;
      }).map(([k, r]) => `${k}: ${r.total} total vs ${prev!.report.byKind[k as FilingKind]!.total} last run`);
      if (drops.length) { status = "held"; error = `Volume drop (${drops.join("; ")}). Nothing was changed.`; return { status, runId, report, error }; }
    }

    const { cases, review } = normalizeRfRows(all, now.toISOString());
    const recent = cases.filter((c) => c.dateFiled && c.dateFiled >= cutoff);
    for (const k of kinds) if (report.byKind[k]) report.byKind[k]!.inWindow = recent.filter((c) => (CATEGORY(c.caseType) === "ulp") === (k === "C")).length;
    lease.assertHeld();
    await sql.begin(async (tx) => {
      const ins = await insertNew(tx, recent, runId, now);
      report.inserted = ins.length;
      report.insertedCases = ins.slice(0, 200);
      for (const n of ins) { const t = n.split("-")[1]; report.newByType[t] = (report.newByType[t] ?? 0) + 1; }
      report.statusChanged = await updateStatus(tx, recent.filter((c) => !ins.includes(c.caseNumber)), runId, now);
      report.reviewItems = await writeReview(tx, review);
    });
    await sql`update sources set state = 'active', last_succeeded_at = ${now}, data_as_of = ${now} where id = ${RFP_SOURCE_ID}`;
    if (errors.length) error = `Partial read (what was read is saved): ${errors.join("; ")}`;
  } catch (e) {
    status = "failed";
    error = e instanceof RecentFilingsPageDriftError ? `Page layout drift: ${e.message}` : (e as Error).message;
  } finally {
    await sql`update ingestion_runs set status = ${status}, finished_at = now(), rows_in = ${Object.values(report.byKind).reduce((a, r) => a + (r?.rowsRead ?? 0), 0)},
      inserted = ${report.inserted}, updated = ${report.statusChanged}, review_count = ${report.reviewItems},
      report = ${sql.json(report as never)}, error = ${error} where id = ${runId}`;
    await lease.release();
  }
  return { status, runId, report, error };
}

async function insertNew(tx: postgres.TransactionSql, cases: NormalizedFiling[], runId: number, now: Date): Promise<string[]> {
  if (!cases.length) return [];
  const rows = cases.map((x) => ({
    case_number: x.caseNumber, name: x.name, case_type: x.caseType, category: CATEGORY(x.caseType), status: x.status,
    status_detail: x.statusDetail || null, status_as_of: now, employer_legal_name: x.name,
    region_number: x.regionNumber, region_name: x.regionName, city: x.city, state: x.state,
    filing_date: x.dateFiled, latest_activity: x.dateFiled,
    source_url: `https://www.nlrb.gov/case/${encodeURIComponent(x.caseNumber)}`, source_verified_at: now, portal_refreshed_at: now,
    last_seen_run: runId, raw_case_search: tx.json(x.raw as never),
  }));
  const ins = (await tx<{ case_number: string }[]>`insert into cases ${tx(rows)} on conflict (case_number) do nothing returning case_number`).map((r) => r.case_number);
  const added = new Set(ins);
  const fresh = cases.filter((x) => added.has(x.caseNumber));
  const locs = fresh.filter((x) => x.city || x.state).map((x) => ({ case_number: x.caseNumber, facility: null, city: x.city, state: x.state }));
  if (locs.length) await tx`insert into case_locations ${tx(locs)} on conflict do nothing`;
  // A charge's "No Employees" is the workforce stated on the charge, not a unit (see chargeWorkers).
  const units = fresh.filter((x) => CATEGORY(x.caseType) !== "ulp" && (x.unitSought || x.employees !== null)).map((x) => ({
    case_number: x.caseNumber, unit_id: "petition", description: x.unitSought, proposed_count: x.employees,
    count_source: x.employees !== null ? PAGE_COUNT_SOURCE : null, count_as_of: x.employees !== null ? now.toISOString().slice(0, 10) : null,
    eligible_voters: null,
  }));
  if (units.length) await tx`insert into bargaining_units ${tx(units)} on conflict (case_number, unit_id) do nothing`;
  return ins;
}

async function updateStatus(tx: postgres.TransactionSql, cases: NormalizedFiling[], runId: number, now: Date): Promise<number> {
  const known = cases.filter((c) => c.status !== "unknown");
  if (!known.length) return 0;
  const changed = await tx<{ case_number: string; old: string; new: string }[]>`
    with src as (select * from unnest(${known.map((c) => c.caseNumber)}::text[], ${known.map((c) => c.status)}::case_status[], ${known.map((c) => c.statusDetail)}::text[]) as s(case_number, status, detail)),
    prev as (select c.case_number, c.status as before from cases c join src using (case_number)
            where c.status is distinct from src.status and not ('status' = any(c.locked_fields))
              and (c.status_as_of is null or c.status_as_of < ${now}))
    update cases c set status = src.status, status_detail = src.detail, status_as_of = ${now},
      closed_date = case when src.status = 'open' and not ('closed_date' = any(c.locked_fields)) then null else c.closed_date end,
      reason_closed = case when src.status = 'open' then null else c.reason_closed end,
      last_seen_run = ${runId}, source_verified_at = ${now}, portal_refreshed_at = ${now}
    from src join prev using (case_number) where c.case_number = src.case_number
    returning c.case_number, prev.before as old, c.status as new`;
  if (changed.length) {
    await tx`insert into audit_events ${tx(changed.map((r) => ({ actor: null, action: "case.status_changed", target: `case:${r.case_number}`,
      detail: tx.json({ source: RFP_SOURCE_ID, from: r.old, to: r.new, run: runId } as never) })))}`;
  }
  return changed.length;
}
