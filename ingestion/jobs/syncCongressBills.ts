/**
 * Incremental Congress.gov bill sync (one partition per Congress).
 *
 * Pipeline per page: list bills updated in [from, to] sorted by updateDate →
 * fetch each bill → classify relevance → fetch text versions for relevant
 * bills → upsert in one transaction per page → advance the checkpoint.
 *
 * Guarantees:
 *  - One run at a time (expiring lease, see lease.ts); the lease is checked
 *    before every commit, so a run that lost it stops instead of overlapping.
 *  - Windows overlap the previous one by OVERLAP_MS, and consecutive pages
 *    overlap by PAGE_OVERLAP items, so a shifting list cannot skip a bill.
 *  - Idempotent upserts keyed on the official bill identity; replay adds nothing.
 *  - Nothing is ever deleted or unpublished because the source stopped listing it.
 *  - Schema drift or a failed page stops the run; pages already written stay
 *    and the checkpoint points at the first unfinished page.
 *  - The request budget stops a run cleanly; the next run resumes the window.
 *  - Editor-locked fields are not overwritten; keyword-only matches stay
 *    unpublished and go to the review queue.
 */
import type postgres from "postgres";
import { acquireLease, LeaseHeldError, LeaseLostError, type Lease, type LeaseOptions } from "@/ingestion/jobs/lease";
import { BudgetExhaustedError, CongressApiError, CongressClient, MissingCredentialsError, type ClientOptions } from "@/ingestion/connectors/congress/client";
import {
  BillDetailSchema, BillListSchema, CongressSchemaDriftError, TextVersionsSchema, billKey, currentCongress,
  normalizeBill, normalizeVersions, parse, relevance, type NormalizedBill,
} from "@/ingestion/connectors/congress/bills";

export const SOURCE_ID = "congress-api";
const LEASE = "sync:congress-bills";
const PAGE_SIZE = 250;
const PAGE_OVERLAP = 10;
const BATCH_SIZE = 25;
const FETCH_CONCURRENCY = 5;

/** Run fn over items with at most `limit` in flight; results keep input order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const lane = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return out;
}
const OVERLAP_MS = 2 * 3_600_000;

/** Bills skipped after repeated transient errors are retried first on the next run. */
export const MAX_DEFERRED_PER_RUN = 25;

export interface Cursor {
  from: string | null; to: string; offset: number; completedThrough: string | null;
  /** API paths of bills whose fetch failed transiently; retried at the start of the next run. */
  deferred?: string[];
}

export interface SyncOptions {
  congresses?: number[];          // default: current and previous Congress
  client?: CongressClient;
  clientOptions?: ClientOptions;
  now?: Date;
  jobId?: string | null;
  kind?: "scheduled" | "manual";
  lease?: LeaseOptions;            // tests shorten the lease timings
}

export interface PartitionReport {
  congress: number; window: { from: string | null; to: string }; listed: number | null; seen: number;
  detailFetched: number; included: number; inserted: number; updated: number; unchanged: number;
  queuedForReview: number; noLongerMatching: number; complete: boolean; warnings: string[];
  deferred: number; deferredRecovered: number;
}
export interface SyncOutcome {
  status: "succeeded" | "failed" | "partial" | "skipped";
  runId: number | null; requests: number; partitions: PartitionReport[]; error: string | null;
}

export class SyncLockedError extends Error { constructor() { super("A Congress.gov sync is already running."); } }

const isoSecond = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export async function syncCongressBills(sql: postgres.Sql, opts: SyncOptions = {}): Promise<SyncOutcome> {
  const now = opts.now ?? new Date();
  let client: CongressClient;
  try { client = opts.client ?? new CongressClient(opts.clientOptions); }
  catch (e) {
    if (e instanceof MissingCredentialsError) {
      // Not a run: nothing was attempted. Say so on the source register instead.
      await sql`update sources set state = 'inactive_no_credentials' where id = ${SOURCE_ID}`;
      return { status: "skipped", runId: null, requests: 0, partitions: [], error: e.message };
    }
    throw e;
  }

  let lease: Lease;
  try { lease = await acquireLease(sql, LEASE, opts.lease); }
  catch (e) { if (e instanceof LeaseHeldError) throw new SyncLockedError(); throw e; }
  const assertHeld = () => lease.assertHeld();

  const cur = currentCongress(now);
  const congresses = opts.congresses ?? [cur, cur - 1];
  const [{ id: runId }] = await sql<{ id: number }[]>`
    insert into ingestion_runs (source_id, kind, status, job_id) values (${SOURCE_ID}, ${opts.kind ?? "scheduled"}, 'running', ${opts.jobId ?? null}) returning id`;
  await sql`update sources set last_attempted_at = ${now} where id = ${SOURCE_ID}`;

  const partitions: PartitionReport[] = [];
  let error: string | null = null, status: SyncOutcome["status"] = "succeeded";
  try {
    for (const congress of congresses) {
      const rep = await syncPartition(sql, client, congress, runId, now, partitions, assertHeld);
      if (!rep.complete) { status = "partial"; break; } // budget exhausted: resume next run
    }
  } catch (e) {
    status = "failed";
    error = e instanceof CongressSchemaDriftError || e instanceof CongressApiError || e instanceof LeaseLostError ? e.message : `Unexpected error: ${(e as Error).message}`;
  } finally {
    const tot = (k: keyof PartitionReport) => partitions.reduce((s, p) => s + (p[k] as number), 0);
    const runStatus = status === "failed" ? "failed" : "succeeded"; // a partial run succeeded at what it did
    await sql`update ingestion_runs set status = ${runStatus}, finished_at = now(), rows_in = ${tot("seen")}, inserted = ${tot("inserted")},
      updated = ${tot("updated")}, unchanged = ${tot("unchanged")}, review_count = ${tot("queuedForReview")},
      report = ${sql.json({ requests: client.requests, partial: status === "partial", partitions } as never)}, error = ${error} where id = ${runId}`;
    if (status === "failed") {
      await sql`update sources set state = 'failing' where id = ${SOURCE_ID}`;
    } else {
      await sql`update sources set state = 'active', last_succeeded_at = ${now}, data_as_of = ${now} where id = ${SOURCE_ID}`;
    }
    await sql`insert into audit_events (actor, action, target, detail) values (null, ${`sync.${status}`}, ${`ingestion_run:${runId}`},
      ${sql.json({ source: SOURCE_ID, requests: client.requests, error } as never)})`;
    await lease.release();
  }
  return { status, runId, requests: client.requests, partitions, error };
}

async function loadCursor(sql: postgres.Sql, congress: number): Promise<Cursor | null> {
  const [row] = await sql<{ cursor: Cursor }[]>`select cursor from connector_checkpoints where source_id = ${SOURCE_ID} and partition = ${String(congress)}`;
  return row?.cursor ?? null;
}
async function saveCursor(sql: postgres.Sql | postgres.TransactionSql, congress: number, c: Cursor, runId: number) {
  await sql`insert into connector_checkpoints (source_id, partition, cursor, updated_by_run) values (${SOURCE_ID}, ${String(congress)}, ${sql.json(c as never)}, ${runId})
    on conflict (source_id, partition) do update set cursor = excluded.cursor, updated_at = now(), updated_by_run = excluded.updated_by_run`;
}

/** Network errors, timeouts, 429 and 5xx: worth retrying later rather than failing the run. */
const isTransient = (e: unknown) => e instanceof CongressApiError && (e.status === null || e.status === 429 || e.status >= 500);

type Fetched = { n: NormalizedBill; versions: ReturnType<typeof normalizeVersions> } | { notMatching: string };

async function fetchBill(client: CongressClient, apiPath: string, id: string, now: Date): Promise<Fetched> {
  const detail = parse(BillDetailSchema, await client.get(apiPath), `bill ${apiPath}`).bill;
  const rel = relevance(detail);
  if (!rel.include) return { notMatching: id };
  let versions: ReturnType<typeof normalizeVersions> = [];
  if ((detail.textVersions?.count ?? 0) > 0) {
    versions = normalizeVersions(parse(TextVersionsSchema, await client.get(`${apiPath}/text`), `text ${apiPath}`).textVersions);
  }
  return { n: normalizeBill(detail, rel, now), versions };
}

const idFromApiPath = (p: string) => { const [, c, t, n] = p.split("/"); return billKey(Number(c), t, n).id; };

async function syncPartition(sql: postgres.Sql, client: CongressClient, congress: number, runId: number, now: Date, reports: PartitionReport[], assertHeld: () => void): Promise<PartitionReport> {
  const prev = await loadCursor(sql, congress);
  // Resume an unfinished window, or open a new one overlapping the last completed window.
  let cursor: Cursor;
  if (prev && prev.offset > 0) cursor = prev;
  else {
    const from = prev?.completedThrough ? isoSecond(new Date(new Date(prev.completedThrough).getTime() - OVERLAP_MS)) : null;
    cursor = { from, to: isoSecond(now), offset: 0, completedThrough: prev?.completedThrough ?? null, deferred: prev?.deferred ?? [] };
  }
  const rep: PartitionReport = {
    congress, window: { from: cursor.from, to: cursor.to }, listed: null, seen: 0, detailFetched: 0, included: 0,
    inserted: 0, updated: 0, unchanged: 0, queuedForReview: 0, noLongerMatching: 0, complete: false, warnings: [],
    deferred: 0, deferredRecovered: 0,
  };
  reports.push(rep); // pushed up front so a failed run still reports what it committed
  const done = new Set<string>();
  let offset = Math.max(0, cursor.offset - (cursor.offset > 0 ? PAGE_OVERLAP : 0));
  let deferred = [...(cursor.deferred ?? [])];
  let newlyDeferred = 0;
  const defer = (apiPath: string, e: unknown) => {
    newlyDeferred++; rep.deferred++;
    if (!deferred.includes(apiPath)) deferred.push(apiPath);
    rep.warnings.push(`Deferred ${apiPath} after repeated errors: ${(e as Error).message}`);
    if (newlyDeferred > MAX_DEFERRED_PER_RUN) {
      throw new CongressApiError(`More than ${MAX_DEFERRED_PER_RUN} bills failed transiently in one run; treating Congress.gov as unavailable.`, null, "TOO_MANY_DEFERRED");
    }
  };

  try {
    // 1. Retry bills deferred by earlier runs.
    if (deferred.length) {
      const recovered: Fetched[] = [];
      const still: string[] = [];
      for (const apiPath of deferred) {
        try { recovered.push(await fetchBill(client, apiPath, idFromApiPath(apiPath), now)); }
        catch (e) {
          if (e instanceof BudgetExhaustedError) { still.push(...deferred.slice(deferred.indexOf(apiPath))); break; }
          if (e instanceof CongressApiError && e.status === 404) {
            // Gone or renumbered at the source: stop retrying it (the listing will surface any replacement).
            rep.warnings.push(`Dropped deferred ${apiPath}: no longer found at Congress.gov (404).`);
            continue;
          }
          if (!isTransient(e)) throw e;
          still.push(apiPath);
        }
      }
      await sql.begin(async (tx) => {
        await writeFetched(tx, recovered, rep, runId, now, done);
        cursor = { ...cursor, deferred: still };
        await saveCursor(tx, congress, { ...(prev ?? cursor), deferred: still }, runId);
      });
      rep.deferredRecovered = recovered.length;
      deferred = still;
    }

    // 2. Page through the window.
    for (;;) {
      const page = parse(BillListSchema, await client.get(`bill/${congress}`, {
        offset, limit: PAGE_SIZE, sort: "updateDate asc", fromDateTime: cursor.from ?? undefined, toDateTime: cursor.to,
      }), `bill list ${congress} offset ${offset}`);
      if (rep.listed === null) {
        rep.listed = page.pagination.count;
        if (!cursor.from && page.pagination.count === 0) {
          throw new CongressApiError(`Bootstrap of the ${congress}th Congress returned 0 bills; refusing to treat that as a complete inventory.`, 200, "EMPTY_BOOTSTRAP");
        }
      } else if (page.pagination.count !== rep.listed) {
        rep.warnings.push(`Listed count changed during paging: ${rep.listed} → ${page.pagination.count}`);
      }

      // Bills are fetched BATCH_SIZE at a time with up to FETCH_CONCURRENCY requests in
      // flight (Congress.gov can take 10+ s per request), and each batch is committed with
      // the checkpoint, so a slow source or an interrupted job loses at most one batch.
      // Outcomes are consumed in list order: `processed` counts the finished prefix, so a
      // budget stop or failure commits exactly the bills before it. A bill failing
      // transiently after retries is deferred (retried next run) instead of failing the run.
      let processed = 0, exhausted: BudgetExhaustedError | null = null, failure: unknown = null;
      const pageDone = (next: number) => page.bills.length === 0 || !page.pagination.next || next >= page.pagination.count;
      if (page.bills.length === 0) {
        await saveCursor(sql, congress, { from: cursor.from, to: cursor.to, offset: 0, completedThrough: cursor.to, deferred }, runId);
      }
      for (let b = 0; b < page.bills.length && !exhausted && !failure; b += BATCH_SIZE) {
        const keys = page.bills.slice(b, b + BATCH_SIZE).map((item) => billKey(item.congress, item.type, item.number));
        type Outcome = { skip: true } | { ok: Fetched } | { err: unknown };
        const outcomes = await mapLimit(keys, FETCH_CONCURRENCY, async (key): Promise<Outcome> => {
          if (done.has(key.id)) return { skip: true };
          try { return { ok: await fetchBill(client, key.apiPath, key.id, now) }; }
          catch (err) { return { err }; }
        });
        const fetched: Fetched[] = [];
        for (let i = 0; i < keys.length; i++) {
          const o = outcomes[i];
          if ("skip" in o) { processed++; continue; }
          if ("ok" in o) { fetched.push(o.ok); rep.seen++; rep.detailFetched++; processed++; continue; }
          if (o.err instanceof BudgetExhaustedError) { exhausted = o.err; break; }
          if (isTransient(o.err)) {
            try { defer(keys[i].apiPath, o.err); processed++; continue; }
            catch (tooMany) { failure = tooMany; break; }
          }
          failure = o.err; break;
        }
        const lastBatch = b + BATCH_SIZE >= page.bills.length;
        assertHeld(); // never commit after another run may have taken over
        await sql.begin(async (tx) => {
          await writeFetched(tx, fetched, rep, runId, now, done);
          const next = offset + processed;
          const finished = lastBatch && !exhausted && !failure && pageDone(offset + page.bills.length);
          // Never move the cursor backwards past already-committed work.
          await saveCursor(tx, congress, finished
            ? { from: cursor.from, to: cursor.to, offset: 0, completedThrough: cursor.to, deferred }
            : { ...cursor, offset: Math.max(next, cursor.offset), deferred }, runId);
        });
      }
      if (failure) throw failure;
      if (exhausted) throw exhausted;

      const next = offset + page.bills.length;
      if (page.bills.length === 0 || !page.pagination.next || next >= page.pagination.count) {
        rep.complete = true;
        if (rep.listed !== null && done.size < Math.min(rep.listed, page.pagination.count)) {
          rep.warnings.push(`Reconciliation: processed ${done.size} distinct bills, source listed ${page.pagination.count}.`);
        }
        return rep;
      }
      offset = next - PAGE_OVERLAP;
    }
  } catch (e) {
    if (e instanceof BudgetExhaustedError) { rep.warnings.push(e.message + " Resuming next run."); return rep; }
    throw e;
  }
}

async function writeFetched(tx: postgres.TransactionSql, items: Fetched[], rep: PartitionReport, runId: number, now: Date, done: Set<string>) {
  const notMatching: string[] = [];
  for (const f of items) {
    if ("notMatching" in f) { notMatching.push(f.notMatching); continue; }
    rep.included++;
    const r = await upsertBill(tx, f.n, f.versions, runId, now);
    rep[r.result]++;
    if (r.queued) rep.queuedForReview++;
    done.add(f.n.id);
  }
  if (notMatching.length) {
    // Previously included bills that no longer match are kept as they are and flagged.
    const stale = await tx<{ id: string }[]>`select id from legal_items where id = any(${notMatching}) and source_id = ${SOURCE_ID}`;
    for (const s of stale) {
      await tx`insert into review_items (kind, ref, reason) values ('legal_item_relevance', ${s.id},
        'No longer matches the labor relevance rule at the source; kept unchanged pending review') on conflict (kind, ref) do nothing`;
    }
    rep.noLongerMatching += stale.length;
    for (const id of notMatching) done.add(id);
  }
}

async function upsertBill(tx: postgres.TransactionSql, n: NormalizedBill, versions: ReturnType<typeof normalizeVersions>, runId: number, now: Date) {
  const [old] = await tx<{ source_hash: string | null; status: string; locked_fields: string[] }[]>`
    select source_hash, status, locked_fields from legal_items where id = ${n.id} for update`;
  let result: "inserted" | "updated" | "unchanged";
  let queued = false;
  if (!old) {
    await tx`insert into legal_items (id, kind, official_id, title, jurisdiction, subjects, sponsor, introduced_on, status, latest_action,
        official_text_url, citations, verified_at, published, is_demo, source_id, source_url, source_updated_at, source_hash, raw, inclusion_reason, last_seen_run)
      values (${n.id}, 'bill', ${n.official_id}, ${n.title}, 'US', ${n.subjects}, ${n.sponsor}, ${n.introduced_on}, ${n.status},
        ${n.latest_action ? tx.json(n.latest_action) : null}, ${n.official_text_url}, ${n.citations}, ${now}, ${n.publish}, false,
        ${SOURCE_ID}, ${n.source_url}, ${n.source_updated_at}, ${n.source_hash}, ${tx.json(n.raw as never)}, ${n.inclusion_reason}, ${runId})`;
    result = "inserted";
    if (!n.publish) {
      await tx`insert into review_items (kind, ref, reason, payload) values ('legal_item_relevance', ${n.id}, ${n.inclusion_reason},
        ${tx.json({ title: n.title, officialId: n.official_id })}) on conflict (kind, ref) do nothing`;
      queued = true;
    }
  } else {
    const lock = (f: string) => old.locked_fields.includes(f);
    await tx`update legal_items set
        title = ${lock("title") ? tx`title` : n.title}, sponsor = ${lock("sponsor") ? tx`sponsor` : n.sponsor},
        subjects = ${lock("subjects") ? tx`subjects` : n.subjects}, introduced_on = ${lock("introduced_on") ? tx`introduced_on` : n.introduced_on},
        status = ${lock("status") ? tx`status` : n.status},
        latest_action = ${lock("latest_action") ? tx`latest_action` : n.latest_action ? tx.json(n.latest_action) : null},
        citations = ${lock("citations") ? tx`citations` : n.citations},
        official_text_url = ${n.official_text_url}, source_url = ${n.source_url}, source_updated_at = ${n.source_updated_at},
        source_hash = ${n.source_hash}, raw = ${tx.json(n.raw as never)}, verified_at = ${now}, last_seen_run = ${runId}
      where id = ${n.id}`;
    result = old.source_hash === n.source_hash ? "unchanged" : "updated";
    if (result === "updated") {
      await tx`insert into audit_events (actor, action, target, detail) values (null, 'legal_item.source_update', ${`legal_item:${n.id}`},
        ${tx.json({ run: runId, oldStatus: old.status, newStatus: n.status, lockedFields: old.locked_fields })})`;
    }
  }
  for (const v of versions) {
    await tx`insert into legal_versions (legal_item_id, label, version_date, url, is_current, source_type)
      values (${n.id}, ${v.label}, ${v.version_date}, ${v.url}, false, ${v.source_type})
      on conflict (legal_item_id, label, version_date) do update set url = excluded.url, source_type = excluded.source_type`;
  }
  if (versions.length) {
    const cur = versions.find((v) => v.is_current)!;
    await tx`update legal_versions set is_current = (label = ${cur.label} and version_date = ${cur.version_date}) where legal_item_id = ${n.id}`;
  }
  return { result, queued };
}
