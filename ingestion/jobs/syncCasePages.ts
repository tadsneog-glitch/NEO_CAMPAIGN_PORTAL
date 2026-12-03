/**
 * Crawl NLRB case pages for participants, counsel and recent docket entries.
 *
 * Selection per run (owner decision 2026-12-01): every open representation case
 * about daily, then closed representation cases never checked, newest filing first
 * (backfill), up to the run's page budget. Unfair labor practice (C) cases are far
 * more numerous (about 24,000 open), so they get their own separate allowance per
 * run (ulpBudget, CASE_PAGES_ULP_PER_RUN, default 0 = off): never-checked open
 * charges newest first, then the least recently checked. It is added to the
 * budget, so it never delays representation cases. Pages are requested one at a
 * time with a fixed delay.
 *
 * Counsel attribution (owner decision: strict, going forward): an attorney's
 * appearance date is the date the portal FIRST saw them listed on the case
 * page. The records engine only credits counsel whose appearance is on or before
 * the election date, so elections that happened before we first observed the
 * listing are never attributed. A listing that disappears gets a withdrawal
 * date; nothing is deleted.
 *
 * Safeguards: lease (one crawl at a time; checked before each write), page
 * layout drift stops the run, 404/5xx are recorded per case and never delete
 * data, unions are only added to cases that have none.
 */
import { createHash } from "node:crypto";
import type postgres from "postgres";
import { acquireLease, LeaseHeldError, type Lease, type LeaseOptions } from "@/ingestion/jobs/lease";
import { attorneyId, CasePageDriftError, conflictingSides, docketKind, firmId, parseCasePage, sideRoles, type ParsedCasePage } from "@/ingestion/connectors/nlrb/casePage";
import { unionFromName } from "@/ingestion/connectors/nlrb/electionResultsCsv";
import { mergedFirmTargets, refreshFirmCandidates } from "@/ingestion/jobs/firms";

export const CP_SOURCE_ID = "nlrb-case-pages";
const LEASE = "sync:nlrb-case-pages";
const ORIGIN = "https://www.nlrb.gov";
const USER_AGENT = "NEO-Campaign-Portal/1.0 (+https://neo-campaign-portal.onrender.com/methodology)";

export class CasePagesLockedError extends Error { constructor() { super("An NLRB case-page crawl is already running."); } }

export type PageFetch = (url: string) => Promise<{ status: number; text: () => Promise<string> }>;

export interface CrawlOptions {
  budget?: number;            // pages per run (default 80; hourly ⇒ ~1,900/day)
  delayMs?: number;           // between requests (default 3000)
  openRecheckHours?: number;  // default 20
  ulpBudget?: number;         // extra pages per run for open ULP charges (default 0 = off)
  fetch?: PageFetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  lease?: LeaseOptions;
  cases?: string[];           // explicit list (tests / manual)
}

export interface CrawlReport { checked: number; ok: number; notFound: number; failed: number; newCounsel: number; withdrawn: number; unionsAdded: number; docketRows: number; drift: string | null }

const defaultFetch: PageFetch = async (url) => {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 30_000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "text/html" }, signal: ac.signal, redirect: "error" });
    return { status: r.status, text: () => r.text() };
  } finally { clearTimeout(t); }
};

/** Only ever /case/<number> on www.nlrb.gov. */
export const caseUrl = (n: string) => {
  if (!/^\d{2}-[A-Z]{2}-\d{4,7}$/.test(n)) throw new Error(`Bad case number ${n}`);
  return `${ORIGIN}/case/${n}`;
};

/** Whose phone numbers may be kept: the employer, its additional-service contacts and employer-side counsel. */
export function isEmployerContact(p: { ptype: string }, role: "employer" | "union" | "other"): boolean {
  if (role !== "employer") return false;
  const t = p.ptype.toLowerCase();
  return t === "employer" || t === "additional service" || t.includes("legal");
}

export async function selectDueCases(sql: postgres.Sql, budget: number, openRecheckHours: number, ulpBudget = 0): Promise<string[]> {
  const open = await sql<{ case_number: string }[]>`
    select c.case_number from cases c left join case_page_checks k on k.case_number = c.case_number
    where c.status = 'open' and c.category <> 'ulp' and (k.last_checked_at is null or k.last_checked_at < now() - make_interval(hours => ${openRecheckHours}))
      and coalesce(k.consecutive_failures, 0) < 5
    order by k.last_checked_at nulls first, c.filing_date desc nulls last limit ${budget}`;
  const left = budget - open.length;
  const closed = left <= 0 ? [] : await sql<{ case_number: string }[]>`
    select c.case_number from cases c left join case_page_checks k on k.case_number = c.case_number
    where c.status <> 'open' and c.category <> 'ulp' and k.case_number is null
    order by c.filing_date desc nulls last, c.case_number desc limit ${left}`;
  const ulp = ulpBudget <= 0 ? [] : await sql<{ case_number: string }[]>`
    select c.case_number from cases c left join case_page_checks k on k.case_number = c.case_number
    where c.status = 'open' and c.category = 'ulp' and coalesce(k.consecutive_failures, 0) < 5
      and (k.last_checked_at is null or k.last_checked_at < now() - make_interval(hours => ${openRecheckHours}))
    order by k.last_checked_at nulls first, c.filing_date desc nulls last, c.case_number desc limit ${ulpBudget}`;
  return [...open, ...closed, ...ulp].map((r) => r.case_number);
}

export async function syncCasePages(sql: postgres.Sql, opts: CrawlOptions = {}): Promise<{ status: "succeeded" | "failed"; runId: number; report: CrawlReport; error: string | null }> {
  const budget = opts.budget ?? 80, delay = opts.delayMs ?? 3000;
  const doFetch = opts.fetch ?? defaultFetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? (() => new Date());
  let lease: Lease;
  try { lease = await acquireLease(sql, LEASE, opts.lease); }
  catch (e) { if (e instanceof LeaseHeldError) throw new CasePagesLockedError(); throw e; }

  const [{ id: runId }] = await sql<{ id: number }[]>`insert into ingestion_runs (source_id, kind, status) values (${CP_SOURCE_ID}, 'scheduled', 'running') returning id`;
  await sql`update sources set last_attempted_at = now() where id = ${CP_SOURCE_ID}`;
  const rep: CrawlReport = { checked: 0, ok: 0, notFound: 0, failed: 0, newCounsel: 0, withdrawn: 0, unionsAdded: 0, docketRows: 0, drift: null };
  let error: string | null = null;
  try {
    const due = opts.cases ?? await selectDueCases(sql, budget, opts.openRecheckHours ?? 20, opts.ulpBudget ?? 0);
    const merged = await mergedFirmTargets(sql); // owner-approved firm merges
    for (const [i, n] of due.entries()) {
      if (i > 0) await sleep(delay);
      lease.assertHeld();
      rep.checked++;
      let status = 0, body = "";
      try { const r = await doFetch(caseUrl(n)); status = r.status; if (status === 200) body = await r.text(); }
      catch (e) { status = 0; body = (e as Error).message; }
      if (status !== 200) {
        if (status === 404) rep.notFound++; else rep.failed++;
        await sql`insert into case_page_checks (case_number, last_checked_at, last_http_status, consecutive_failures, last_error)
          values (${n}, now(), ${status}, 1, ${status ? `HTTP ${status}` : body.slice(0, 200)})
          on conflict (case_number) do update set last_checked_at = now(), last_http_status = excluded.last_http_status,
            consecutive_failures = case_page_checks.consecutive_failures + 1, last_error = excluded.last_error`;
        if (status === 429 || status >= 500 || status === 0) await sleep(delay * 5); // back off on a struggling site
        continue;
      }
      const page = parseCasePage(body, n); // CasePageDriftError aborts the run (handled below)
      const hash = createHash("sha256").update(JSON.stringify(page)).digest("hex");
      await sql.begin(async (tx) => { await writePage(tx, page, now(), rep, merged); await tx`
        insert into case_page_checks (case_number, last_checked_at, last_http_status, page_hash, consecutive_failures, last_error)
        values (${n}, now(), 200, ${hash}, 0, null)
        on conflict (case_number) do update set last_checked_at = now(), last_http_status = 200, page_hash = excluded.page_hash,
          consecutive_failures = 0, last_error = null`; });
      rep.ok++;
    }
  } catch (e) {
    error = e instanceof CasePageDriftError ? `Page layout drift: ${e.message}` : (e as Error).message;
    if (e instanceof CasePageDriftError) rep.drift = e.message;
  } finally {
    const ok = !error;
    await sql`update ingestion_runs set status = ${ok ? "succeeded" : "failed"}, finished_at = now(), rows_in = ${rep.checked}, inserted = ${rep.newCounsel},
      updated = ${rep.ok}, review_count = 0, report = ${sql.json(rep as never)}, error = ${error} where id = ${runId}`;
    if (ok) {
      await sql`update sources set state = 'active', last_succeeded_at = now(), data_as_of = now() where id = ${CP_SOURCE_ID}`;
      await refreshFirmCandidates(sql).catch(() => 0); // suggestions only; never fails the crawl
    }
    else await sql`update sources set state = 'failing' where id = ${CP_SOURCE_ID}`;
    await lease.release();
  }
  return { status: error ? "failed" : "succeeded", runId, report: rep, error };
}

async function writePage(tx: postgres.TransactionSql, page: ParsedCasePage, now: Date, rep: CrawlReport, merged: Map<string, { id: string; name: string }> = new Map()) {
  const n = page.caseNumber, today = now.toISOString().slice(0, 10);

  // Participants: upsert what's listed; mark the rest as no longer listed (never delete).
  const roles = sideRoles(page.participants);
  const conflicts = conflictingSides(page.participants);
  if (conflicts.size) {
    await tx`insert into review_items (kind, ref, reason, payload) values ('case_page_side_conflict', ${n}, 'side_heading_conflict',
      ${tx.json({ sides: [...conflicts], participants: page.participants.filter((p) => conflicts.has(p.side)).map((p) => ({ side: p.side, type: p.ptype, name: p.name, firm: p.firm })) } as never)})
      on conflict (kind, ref) do update set payload = excluded.payload, status = case when review_items.status = 'dismissed' then 'dismissed' else 'open' end`;
  }
  const contactIds: number[] = [];
  for (const p of page.participants) {
    const [row] = await tx<{ id: number }[]>`insert into case_participants (case_number, side, ptype, name, firm, city, state, first_seen_at, last_seen_at, still_listed)
      values (${n}, ${p.side}, ${p.ptype}, ${p.name}, ${p.firm}, ${p.city}, ${p.state}, ${now}, ${now}, true)
      on conflict (case_number, side, ptype, name, firm) do update set city = excluded.city, state = excluded.state, last_seen_at = excluded.last_seen_at, still_listed = true
      returning id`;
    // Phone numbers: employer side only (employer, its additional-service contacts, its counsel). Staff-only table.
    if (p.phone && isEmployerContact(p, roles.get(p.side) ?? "other")) {
      const [c] = await tx<{ id: number }[]>`insert into employer_contacts (case_number, participant_id, phone, first_seen_at, last_seen_at, still_listed)
        values (${n}, ${row.id}, ${p.phone}, ${now}, ${now}, true)
        on conflict (participant_id, phone) do update set last_seen_at = excluded.last_seen_at, still_listed = true returning id`;
      contactIds.push(c.id);
    }
  }
  await tx`update employer_contacts set still_listed = false where case_number = ${n} and still_listed and not (id = any(${contactIds}))`;
  const listed = page.participants.map((p) => `${p.side}|${p.ptype}|${p.name}|${p.firm}`);
  await tx`update case_participants set still_listed = false
    where case_number = ${n} and still_listed and not ((side || '|' || ptype || '|' || name || '|' || firm) = any(${listed}))`;

  // Counsel: open an appearance on first sight; close it (withdrew_on) when no longer listed.
  const counsel = page.participants.filter((p) => p.ptype.toLowerCase().includes("legal"));
  const current = new Set<string>();
  for (const p of counsel) {
    if (conflicts.has(p.side)) {
      // Held for review: don't create, and don't mark anything stored as withdrawn.
      const t = p.firm ? merged.get(firmId(p.firm)) : undefined;
      const atty = attorneyId(p.name, t ? t.name : p.firm);
      for (const r of ["employer", "union"]) current.add(`${atty}|${r}`);
      continue;
    }
    const role = roles.get(p.side) ?? "other";
    if (role === "other") continue; // e.g. counsel for an individual decertification petitioner
    // Follow owner-approved merges: a spelling that belongs to a merged firm lands on the kept firm.
    const target = p.firm ? merged.get(firmId(p.firm)) : undefined;
    const firm = target ? target.id : p.firm ? firmId(p.firm) : null;
    const atty = attorneyId(p.name, target ? target.name : p.firm);
    current.add(`${atty}|${role}`);
    if (firm && !target) await tx`insert into organizations (id, kind, name) values (${firm}, 'law_firm', ${p.firm}) on conflict (id) do nothing`;
    const [open] = await tx`select id from representation_assignments where case_number = ${n} and attorney_id = ${atty} and party_role = ${role} and withdrew_on is null`;
    if (!open) {
      await tx`insert into representation_assignments (case_number, attorney_id, attorney_name, firm_org_id, party_role, appeared_on, verified, source)
        values (${n}, ${atty}, ${p.name}, ${firm}, ${role}, ${today}, true, ${`NLRB case page (first observed ${today})`})
        on conflict do nothing`;
      rep.newCounsel++;
    }
  }
  const ended = await tx<{ id: number; attorney_id: string; party_role: string }[]>`
    select id, attorney_id, party_role::text from representation_assignments
    where case_number = ${n} and withdrew_on is null and source like 'NLRB case page%'`;
  for (const a of ended) {
    if (!current.has(`${a.attorney_id}|${a.party_role}`)) {
      await tx`update representation_assignments set withdrew_on = greatest(appeared_on, ${today}::date) where id = ${a.id}`;
      rep.withdrawn++;
    }
  }

  // Unions named on the case: only fill cases that have none (election data stays authoritative).
  const unions = page.participants.filter((p) => p.ptype === "Union");
  const [{ has }] = await tx<{ has: boolean }[]>`select exists (select 1 from case_unions where case_number = ${n}) as has`;
  if (!has && unions.length) {
    for (const [pos, u] of unions.entries()) {
      const party = unionFromName(u.name);
      for (const o of [party.local, party.parent]) if (o) await tx`insert into organizations (id, kind, name) values (${o.id}, ${o.kind}, ${o.name}) on conflict (id) do nothing`;
      await tx`insert into case_unions (case_number, position, local_org_id, parent_org_id, verified)
        values (${n}, ${pos}, ${party.local?.id ?? null}, ${party.parent?.id ?? null}, false) on conflict do nothing`;
      rep.unionsAdded++;
    }
  }

  // Latest docket rows (the page shows the 10 most recent).
  for (const d of page.docket) {
    const r = await tx`insert into docket_events (case_number, event_date, kind, description, filed_by, source_url)
      values (${n}, ${d.date}, ${docketKind(d.document)}, ${d.document}, ${d.filedBy}, ${caseUrl(n)}) on conflict do nothing returning 1`;
    rep.docketRows += r.length;
  }
}
