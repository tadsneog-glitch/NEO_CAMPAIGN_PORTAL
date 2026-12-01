/**
 * Import an NLRB Election Results CSV into Postgres.
 *
 * Guarantees:
 *  - One import at a time (expiring lease, see lease.ts); a concurrent attempt fails fast.
 *  - Schema drift, empty files and malformed CSV abort before any write.
 *  - A large volume drop versus the last successful run is held for admin
 *    confirmation instead of being applied.
 *  - Idempotent: rows are keyed by a hash of their source content; replaying
 *    a file inserts nothing new. Nothing is ever deleted because it is absent.
 *  - Editor corrections (cases.locked_fields) are not overwritten.
 *  - Everything is written in one transaction; failure leaves the previous
 *    verified data untouched.
 */
import { createHash } from "node:crypto";
import type postgres from "postgres";
import { acquireLease, LeaseHeldError, type Lease } from "@/ingestion/jobs/lease";
import { aliasCandidates, normalize, normName, SchemaDriftError, type AliasMap, type NormalizedElection } from "@/ingestion/connectors/nlrb/electionResultsCsv";
import { computeAllRecords } from "@/lib/records/aggregate";
import type { ElectionResult, RepresentationAssignment } from "@/lib/domain/types";

export const SOURCE_ID = "nlrb-election-results";
const LEASE = "import:nlrb-election-results";

export interface ImportOptions {
  triggeredBy?: string | null;
  allowVolumeDrop?: boolean;
  now?: Date;
  /**
   * Recompute record aggregates in this process (default true). The web route passes
   * false and queues the recompute on the background worker instead, keeping the
   * request within the web instance's memory.
   */
  recompute?: boolean;
  /** When the file was exported (from NLRB's file name); guards case status against older files. Defaults to now. */
  exportedAt?: string | null;
}

export interface ImportOutcome {
  runId: number | null;
  status: "succeeded" | "failed" | "held";
  fileSha256: string;
  rowsIn: number;
  inserted: number;
  unchanged: number;
  reviewItems: number;
  report: ReturnType<typeof normalize>["report"] | null;
  error: string | null;
  /** True when the caller must arrange the record recompute (recompute: false). */
  recomputePending?: boolean;
}

export const fileSha256 = (text: string) => sha256(text);

export class ImportLockedError extends Error {
  constructor() { super("Another import is already running. Try again when it finishes."); }
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function loadApprovedAliases(sql: postgres.Sql): Promise<AliasMap> {
  const rows = await sql<{ alias_norm: string; name: string }[]>`
    select a.alias_norm, o.name from organization_aliases a join organizations o on o.id = a.org_id where a.status = 'approved'`;
  return Object.fromEntries(rows.map((r) => [r.alias_norm, r.name]));
}

/** Parse and compare against the database without writing anything. */
export async function previewImport(sql: postgres.Sql, text: string) {
  const aliases = await loadApprovedAliases(sql);
  const { elections, report } = normalize(text, new Date(), aliases);
  if (report.rows === 0) throw new Error("The file has no data rows.");
  const ids = elections.map((e) => e.resultId);
  const [{ existing }] = await sql<{ existing: number }[]>`select count(*)::int as existing from election_results where result_id = any(${ids})`;
  const [prev] = await sql<{ rows_in: number }[]>`select rows_in from ingestion_runs where source_id = ${SOURCE_ID} and status = 'succeeded' order by id desc limit 1`;
  return {
    report, fileSha256: sha256(text), newRows: ids.length - existing, existingRows: existing,
    previousRowsIn: prev?.rows_in ?? null,
    volumeDrop: prev ? report.rows < prev.rows_in * 0.5 : false,
    sample: elections.filter((e) => e.resultType === "certified_representative").slice(0, 5)
      .map((e) => ({ caseNumber: e.caseNumber, unit: e.unitId, union: e.unionsOnBallot[0]?.local?.name ?? e.unionsOnBallot[0]?.parent?.name, closed: e.dateClosed })),
  };
}

export async function importElectionResults(sql: postgres.Sql, text: string, opts: ImportOptions = {}): Promise<ImportOutcome> {
  const now = opts.now ?? new Date();
  const fileSha256 = sha256(text);
  let lease: Lease;
  try { lease = await acquireLease(sql, LEASE); }
  catch (e) { if (e instanceof LeaseHeldError) throw new ImportLockedError(); throw e; }

  const [{ id: runId }] = await sql<{ id: number }[]>`
    insert into ingestion_runs (source_id, kind, status, file_sha256, triggered_by)
    values (${SOURCE_ID}, 'csv_import', 'running', ${fileSha256}, ${opts.triggeredBy ?? null}) returning id`;
  await sql`update sources set last_attempted_at = ${now} where id = ${SOURCE_ID}`;

  const finish = async (o: Omit<ImportOutcome, "runId" | "fileSha256">): Promise<ImportOutcome> => {
    await sql`update ingestion_runs set status = ${o.status}, finished_at = now(), rows_in = ${o.rowsIn}, inserted = ${o.inserted},
      unchanged = ${o.unchanged}, updated = 0, review_count = ${o.reviewItems}, report = ${o.report ? sql.json(o.report as never) : null}, error = ${o.error}
      where id = ${runId}`;
    await sql`insert into audit_events (actor, action, target, detail) values (${opts.triggeredBy ?? null}, ${`import.${o.status}`},
      ${`ingestion_run:${runId}`}, ${sql.json({ fileSha256, rowsIn: o.rowsIn, inserted: o.inserted, error: o.error })})`;
    return { runId, fileSha256, ...o };
  };

  try {
    const aliases = await loadApprovedAliases(sql);
    let parsed;
    try { parsed = normalize(text, now, aliases); }
    catch (e) {
      const msg = e instanceof SchemaDriftError ? e.message : `Could not parse file: ${(e as Error).message}`;
      return await finish({ status: "failed", rowsIn: 0, inserted: 0, unchanged: 0, reviewItems: 0, report: null, error: msg });
    }
    const { elections, report } = parsed;
    if (report.rows === 0) {
      return await finish({ status: "failed", rowsIn: 0, inserted: 0, unchanged: 0, reviewItems: 0, report, error: "Empty file: nothing was changed." });
    }
    const [prev] = await sql<{ rows_in: number }[]>`select rows_in from ingestion_runs where source_id = ${SOURCE_ID} and status = 'succeeded' order by id desc limit 1`;
    if (prev && report.rows < prev.rows_in * 0.5 && !opts.allowVolumeDrop) {
      return await finish({ status: "held", rowsIn: report.rows, inserted: 0, unchanged: 0, reviewItems: 0, report,
        error: `Volume drop: ${report.rows} rows vs ${prev.rows_in} in the last successful import. Held for admin confirmation.` });
    }

    let inserted = 0, reviewItems = 0;
    await sql.begin(async (tx) => {
      await writeOrganizations(tx, elections);
      await writeCases(tx, elections, runId, now, opts.exportedAt ?? now.toISOString());
      inserted = await writeElections(tx, elections, runId);
      reviewItems = await writeReviewItems(tx, elections);
    });
    const recompute = opts.recompute !== false;
    if (recompute) await recomputeAggregates(sql);
    await sql`update sources set state = 'active', last_succeeded_at = ${now}, data_as_of = ${now} where id = ${SOURCE_ID}`;
    const out = await finish({ status: "succeeded", rowsIn: report.rows, inserted, unchanged: elections.length - inserted, reviewItems, report, error: null });
    return recompute ? out : { ...out, recomputePending: true };
  } catch (e) {
    return await finish({ status: "failed", rowsIn: 0, inserted: 0, unchanged: 0, reviewItems: 0, report: null, error: (e as Error).message });
  } finally {
    await lease.release();
  }
}

function chunks<T>(xs: T[], n = 1000): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

async function writeOrganizations(tx: postgres.TransactionSql, els: NormalizedElection[]) {
  const orgs = new Map<string, { id: string; kind: string; name: string }>();
  for (const e of els) for (const u of e.unionsOnBallot) {
    if (u.local) orgs.set(u.local.id, { id: u.local.id, kind: "union_local", name: u.local.name });
    if (u.parent) orgs.set(u.parent.id, { id: u.parent.id, kind: "union_parent", name: u.parent.name });
  }
  for (const c of chunks([...orgs.values()])) {
    await tx`insert into organizations ${tx(c, "id", "kind", "name")} on conflict (id) do nothing`;
  }
}

const CATEGORY = (t: string) => (/^[RU][CMDA]?$|^(RC|RM|RD|UD|UC|AC)$/.test(t) ? "representation" : t.startsWith("C") ? "ulp" : "other");

async function writeCases(tx: postgres.TransactionSql, els: NormalizedElection[], runId: number, now: Date, asOf: string) {
  // Latest row per case carries case-level fields.
  const byCase = new Map<string, NormalizedElection>();
  for (const e of els) {
    const p = byCase.get(e.caseNumber);
    if (!p || (e.electionDate ?? "") >= (p.electionDate ?? "")) byCase.set(e.caseNumber, e);
  }
  const rows = [...byCase.values()].map((e) => {
    const m = /^Region\s+(\d+)[,\s]*(.*)$/i.exec(e.region);
    const latest = [e.dateClosed, e.electionDate, e.dateFiled].filter(Boolean).sort().at(-1) ?? null;
    return {
      case_number: e.caseNumber, name: e.caseName, case_type: e.caseType, category: CATEGORY(e.caseType), status: e.caseStatus,
      // The export's "Case Name" is the source-reported employer name for R cases.
      employer_legal_name: e.caseName,
      region_number: m ? m[1].padStart(2, "0") : null, region_name: m ? m[2] || null : e.region || null,
      city: e.city, state: e.state, filing_date: e.dateFiled, closed_date: e.dateClosed, reason_closed: e.reasonClosed,
      election_date: e.electionDate, latest_activity: latest, source_url: e.sourceUrl, source_verified_at: now,
      portal_refreshed_at: now, last_seen_run: runId, raw: e.raw, status_as_of: asOf,
    };
  });
  for (const c of chunks(rows, 500)) {
    await tx`
      insert into cases ${tx(c.map((r) => ({ ...r, raw: tx.json(r.raw as never) })))}
      on conflict (case_number) do update set
        name = case when 'name' = any(cases.locked_fields) then cases.name else excluded.name end,
        status = case when 'status' = any(cases.locked_fields) or excluded.status_as_of < cases.status_as_of then cases.status else excluded.status end,
        status_detail = case when excluded.status_as_of < cases.status_as_of then cases.status_detail else null end,
        employer_legal_name = case when 'employer_legal_name' = any(cases.locked_fields) then cases.employer_legal_name else excluded.employer_legal_name end,
        closed_date = case when 'closed_date' = any(cases.locked_fields) or excluded.status_as_of < cases.status_as_of then cases.closed_date else excluded.closed_date end,
        reason_closed = case when excluded.status_as_of < cases.status_as_of then cases.reason_closed else excluded.reason_closed end,
        status_as_of = greatest(cases.status_as_of, excluded.status_as_of), region_number = excluded.region_number, region_name = excluded.region_name,
        city = excluded.city, state = excluded.state, filing_date = excluded.filing_date,
        election_date = excluded.election_date, latest_activity = excluded.latest_activity,
        source_url = excluded.source_url, source_verified_at = excluded.source_verified_at,
        portal_refreshed_at = excluded.portal_refreshed_at, last_seen_run = excluded.last_seen_run, raw = excluded.raw`;
  }
  const locs = [...byCase.values()].filter((e) => e.city || e.state).map((e) => ({ case_number: e.caseNumber, facility: null, city: e.city, state: e.state }));
  for (const c of chunks(locs)) await tx`insert into case_locations ${tx(c)} on conflict do nothing`;

  const units = new Map<string, { case_number: string; unit_id: string; description: string | null; eligible_voters: number | null }>();
  for (const e of els) units.set(`${e.caseNumber}|${e.unitId}`, { case_number: e.caseNumber, unit_id: e.unitId, description: e.unitDescription, eligible_voters: e.eligibleVoters });
  for (const c of chunks([...units.values()])) {
    await tx`insert into bargaining_units ${tx(c)} on conflict (case_number, unit_id) do update set
      description = excluded.description, eligible_voters = excluded.eligible_voters`;
  }

  // Unions per case are derived data: rebuild them for the cases in this file.
  const unions = new Map<string, { case_number: string; position: number; local_org_id: string | null; parent_org_id: string | null; verified: boolean }>();
  const nextPos = new Map<string, number>();
  for (const e of els) for (const u of e.unionsOnBallot) {
    const key = `${e.caseNumber}|${u.local?.id ?? ""}|${u.parent?.id ?? ""}`;
    if (unions.has(key)) continue;
    const pos = nextPos.get(e.caseNumber) ?? 0;
    nextPos.set(e.caseNumber, pos + 1);
    unions.set(key, { case_number: e.caseNumber, position: pos, local_org_id: u.local?.id ?? null, parent_org_id: u.parent?.id ?? null, verified: false });
  }
  const caseNumbers = [...byCase.keys()];
  for (const c of chunks(caseNumbers)) await tx`delete from case_unions where case_number = any(${c})`;
  for (const c of chunks([...unions.values()])) await tx`insert into case_unions ${tx(c)}`;
}

async function writeElections(tx: postgres.TransactionSql, els: NormalizedElection[], runId: number): Promise<number> {
  let inserted = 0;
  for (const c of chunks(els, 500)) {
    const rows = c.map((e) => ({
      result_id: e.resultId, election_key: e.electionKey, case_number: e.caseNumber, case_type: e.caseType, unit_id: e.unitId,
      election_date: e.electionDate, certification_date: e.certificationDate, result_type: e.resultType, review_reason: e.reviewReason,
      unions_on_ballot: tx.json(e.unionsOnBallot as never), certified_local_org_id: e.certifiedUnionLocalId, certified_parent_org_id: e.certifiedUnionParentId,
      supersedes_result_id: e.supersedesResultId, identity_disputed: e.identityDisputed, tally_type: e.tallyType,
      votes: tx.json(e.votes as never), row_hash: e.rowHash, source_url: e.sourceUrl, recorded_at: e.recordedAt,
      first_seen_run: runId, last_seen_run: runId, raw: tx.json(e.raw as never),
    }));
    const res = await tx<{ inserted: boolean }[]>`
      insert into election_results ${tx(rows)}
      on conflict (result_id) do update set
        result_type = excluded.result_type, review_reason = excluded.review_reason,
        certification_date = excluded.certification_date, unions_on_ballot = excluded.unions_on_ballot,
        certified_local_org_id = excluded.certified_local_org_id, certified_parent_org_id = excluded.certified_parent_org_id,
        supersedes_result_id = excluded.supersedes_result_id, last_seen_run = excluded.last_seen_run
      returning (xmax = 0) as inserted`;
    inserted += res.filter((r) => r.inserted).length;
  }
  return inserted;
}

async function writeReviewItems(tx: postgres.TransactionSql, els: NormalizedElection[]): Promise<number> {
  const items: { kind: string; ref: string; reason: string; payload: ReturnType<typeof tx.json> }[] = els.filter((e) => e.reviewReason).map((e) => ({
    kind: "election_result", ref: e.resultId, reason: e.reviewReason!,
    payload: tx.json({ caseNumber: e.caseNumber, unitId: e.unitId, reasonClosed: e.reasonClosed, unionToCertify: e.raw["Union to Certify"],
      votes: e.votes, tallyDate: e.electionDate, dateClosed: e.dateClosed } as never),
  }));
  for (const c of aliasCandidates(els, 5)) {
    items.push({ kind: "alias_candidate", ref: `${normName(c.a)} <-> ${normName(c.b)}`.slice(0, 500), reason: "similar_union_names", payload: tx.json(c as never) });
  }
  let n = 0;
  for (const c of chunks(items)) {
    const r = await tx`insert into review_items ${tx(c)} on conflict (kind, ref) do nothing returning 1`;
    n += r.length;
  }
  return n;
}

/** Rebuild the cached record aggregates from all stored results. */
export async function recomputeAggregates(sql: postgres.Sql) {
  const rows = await sql<Record<string, unknown>[]>`
    select result_id, election_key, case_number, case_type, unit_id, election_date::text, certification_date, result_type,
           unions_on_ballot, certified_local_org_id, certified_parent_org_id, supersedes_result_id, recorded_at, identity_disputed
    from election_results`;
  const results: ElectionResult[] = rows.map((r) => ({
    resultId: r.result_id as string, electionKey: r.election_key as string, caseNumber: r.case_number as string, caseType: r.case_type as string,
    unitId: r.unit_id as string, electionDate: (r.election_date as string) ?? null,
    certificationDate: r.certification_date ? (r.certification_date as Date).toISOString() : null,
    resultType: r.result_type as ElectionResult["resultType"], unionsOnBallot: r.unions_on_ballot as ElectionResult["unionsOnBallot"],
    certifiedUnionLocalId: (r.certified_local_org_id as string) ?? null, certifiedUnionParentId: (r.certified_parent_org_id as string) ?? null,
    supersedesResultId: (r.supersedes_result_id as string) ?? null, recordedAt: (r.recorded_at as Date).toISOString(),
    sourceUrl: null, identityDisputed: r.identity_disputed as boolean,
  }));
  const reps = await sql<Record<string, unknown>[]>`
    select ra.case_number, ra.attorney_id, ra.attorney_name, ra.party_role, ra.appeared_on::text, ra.withdrew_on::text, ra.verified, ra.source,
           o.id as firm_id, o.name as firm_name
    from representation_assignments ra left join organizations o on o.id = ra.firm_org_id`;
  const byCase = new Map<string, RepresentationAssignment[]>();
  for (const r of reps) {
    const a: RepresentationAssignment = {
      attorneyId: (r.attorney_id as string) ?? null, attorneyName: (r.attorney_name as string) ?? null,
      firm: r.firm_id ? { id: r.firm_id as string, name: r.firm_name as string, kind: "law_firm" } : null,
      partyRole: r.party_role as RepresentationAssignment["partyRole"], appearedOn: r.appeared_on as string,
      withdrewOn: (r.withdrew_on as string) ?? null, verified: r.verified as boolean, source: r.source as string,
    };
    byCase.set(r.case_number as string, [...(byCase.get(r.case_number as string) ?? []), a]);
  }
  const aggs = computeAllRecords(results, byCase);
  await sql.begin(async (tx) => {
    await tx`delete from record_aggregates`;
    for (const c of chunks(aggs, 1000)) {
      await tx`insert into record_aggregates ${tx(c.map((a) => ({
        subject_kind: a.kind, subject_id: a.subjectId, year: a.year, subject_label: a.subjectLabel, wins: a.wins, losses: a.losses,
        denominator: a.denominator, win_pct: a.winPct, entries: tx.json(a.entries as never), excluded: tx.json(a.excluded as never), basis: a.basis,
      })))}`;
    }
  });
  return aggs.length;
}
