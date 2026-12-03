/**
 * Postgres-backed public read model. Same shapes as the fixture repository.
 * Filtering, sorting and paging happen in SQL; records come from the cached
 * record_aggregates table (rebuilt after every import).
 */
import "server-only";
import { db } from "@/lib/db/client";
import type { Article, ElectionResult, LegalItem, NlrbCase, Organization, RepresentationAssignment, UnionParty } from "@/lib/domain/types";
import { CASE_TYPE_GROUPS, CaseQuery } from "@/lib/data/query";
import { BASIS_LABEL, coversElection, currentRecordYear, RecordSummary } from "@/lib/records/methodology";
import type { CasePage, CaseRow } from "@/lib/data/repository";
import { chargeWorkers } from "@/lib/data/chargeWorkers";

type Row = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : s(v));

const SORT_SQL: Record<CaseQuery["sort"], string> = {
  employer: "lower(c.employer_legal_name)",
  union: "(select lower(coalesce(lo.name, po.name)) from case_unions cu left join organizations lo on lo.id = cu.local_org_id left join organizations po on po.id = cu.parent_org_id where cu.case_number = c.case_number order by cu.position limit 1)",
  // The petitioned unit's size (case search export) when known; otherwise the sum across units if all are reported.
  employees: "coalesce((select proposed_count from bargaining_units b where b.case_number = c.case_number and b.unit_id = 'petition'), (select case when bool_and(proposed_count is not null) then sum(proposed_count) end from bargaining_units b where b.case_number = c.case_number))",
  location: "lower(c.state || ' ' || coalesce(c.city, ''))",
  counsel: "(select lower(o.name) from representation_assignments ra join organizations o on o.id = ra.firm_org_id where ra.case_number = c.case_number and ra.party_role = 'employer' and ra.verified and ra.withdrew_on is null limit 1)",
  unionRecord: "(select ra.win_pct from case_unions cu join record_aggregates ra on ra.subject_id = coalesce(cu.local_org_id, cu.parent_org_id) and ra.subject_kind = case when cu.local_org_id is null then 'parent' else 'local' end and ra.year = $YEAR where cu.case_number = c.case_number and ra.denominator > 0 order by cu.position limit 1)",
  counselRecord: "(select ag.win_pct from representation_assignments ra join record_aggregates ag on ag.subject_kind = 'attorney' and ag.subject_id = ra.attorney_id and ag.year = $YEAR where ra.case_number = c.case_number and ra.party_role = 'employer' and ra.verified and ra.withdrew_on is null and ag.denominator > 0 limit 1)",
  filed: "c.filing_date",
};

export async function pgListCases(q: CaseQuery): Promise<CasePage> {
  const sql = db();
  const year = q.year ?? currentRecordYear();
  const types = CASE_TYPE_GROUPS[q.group].types as readonly string[] | null;
  const where: string[] = [];
  const params: unknown[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (types) where.push(`c.case_type = any(${p(types)}::text[])`);
  if (q.status !== "all") where.push(`c.status = ${p(q.status)}::case_status`);
  if (q.state) where.push(`(c.state = ${p(q.state)} or exists (select 1 from case_locations l where l.case_number = c.case_number and l.state = $${params.length}))`);
  if (q.q) {
    const like = p(`%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    where.push(`(c.case_number ilike ${like} or c.name ilike ${like} or c.employer_legal_name ilike ${like} or c.city ilike ${like}
      or exists (select 1 from case_unions cu join organizations o on o.id in (cu.local_org_id, cu.parent_org_id) where cu.case_number = c.case_number and o.name ilike ${like})
      or exists (select 1 from representation_assignments ra left join organizations o on o.id = ra.firm_org_id where ra.case_number = c.case_number and (ra.attorney_name ilike ${like} or o.name ilike ${like})))`);
  }
  const whereSql = where.length ? `where ${where.join(" and ")}` : "";
  const [{ total }] = await sql.unsafe<{ total: number }[]>(`select count(*)::int as total from cases c ${whereSql}`, params as never[]);
  const pages = Math.max(1, Math.ceil(total / q.pageSize));
  const page = Math.min(q.page, pages);
  // Only bind the year when the chosen sort uses it (unused parameters have no type).
  const order = SORT_SQL[q.sort].includes("$YEAR") ? SORT_SQL[q.sort].replaceAll("$YEAR", `${p(year)}::int`) : SORT_SQL[q.sort];
  const dir = q.dir === "asc" ? "asc" : "desc";
  const rows = await sql.unsafe<Row[]>(
    `select c.case_number from cases c ${whereSql} order by ${order} ${dir} nulls last, c.case_number limit ${q.pageSize} offset ${(page - 1) * q.pageSize}`,
    params as never[],
  );
  const cases = await loadCases(rows.map((r) => r.case_number as string));
  const built = await buildRows(cases, year);
  const [{ as_of }] = await sql<{ as_of: Date | null }[]>`select max(data_as_of) as as_of from sources`;
  return { rows: built, total, page, pageSize: q.pageSize, pages, year, asOf: iso(as_of) };
}

async function loadCases(numbers: string[]): Promise<NlrbCase[]> {
  if (!numbers.length) return [];
  const sql = db();
  const [cases, units, unions, locs, reps, docket, docs, checks] = await Promise.all([
    sql<Row[]>`select * from cases where case_number = any(${numbers})`,
    sql<Row[]>`select * from bargaining_units where case_number = any(${numbers}) order by unit_id`,
    sql<Row[]>`select cu.*, lo.name as local_name, po.name as parent_name from case_unions cu
               left join organizations lo on lo.id = cu.local_org_id left join organizations po on po.id = cu.parent_org_id
               where cu.case_number = any(${numbers}) order by cu.position`,
    sql<Row[]>`select * from case_locations where case_number = any(${numbers}) order by id`,
    sql<Row[]>`select ra.*, o.name as firm_name from representation_assignments ra left join organizations o on o.id = ra.firm_org_id
               where ra.case_number = any(${numbers}) order by ra.appeared_on`,
    sql<Row[]>`select * from docket_events where case_number = any(${numbers}) order by event_date`,
    sql<Row[]>`select * from documents where case_number = any(${numbers}) order by doc_date`,
    sql<Row[]>`select case_number, last_ok_at from (select case_number, case when last_http_status = 200 then last_checked_at end as last_ok_at
               from case_page_checks where case_number = any(${numbers})) k`,
  ]);
  const checkedAt = new Map(checks.map((k) => [k.case_number as string, k.last_ok_at ? iso(k.last_ok_at) : null]));
  const by = <T extends Row>(xs: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of xs) m.set(x.case_number as string, [...(m.get(x.case_number as string) ?? []), x]);
    return m;
  };
  const U = by(units), N = by(unions), L = by(locs), R = by(reps), D = by(docket), X = by(docs);
  const org = (id: unknown, name: unknown, kind: Organization["kind"]): Organization | null => (id ? { id: id as string, name: name as string, kind } : null);
  const map = new Map(cases.map((c): [string, NlrbCase] => {
    const n = c.case_number as string;
    const locations = (L.get(n) ?? []).map((l) => ({ facility: s(l.facility), city: s(l.city), state: s(l.state) }));
    return [n, {
      caseNumber: n, name: c.name as string, caseType: c.case_type as string, category: c.category as NlrbCase["category"],
      status: c.status as NlrbCase["status"],
      statusDetail: s(c.status_detail),
      employer: { legalName: s(c.employer_legal_name), dba: s(c.employer_dba), orgId: s(c.employer_org_id) },
      unions: (N.get(n) ?? []).map((u): UnionParty => ({ local: org(u.local_org_id, u.local_name, "union_local"), parent: org(u.parent_org_id, u.parent_name, "union_parent"), verified: u.verified as boolean })),
      unionNotApplicable: (N.get(n) ?? []).length ? null : c.category === "ulp"
        ? "Unfair labor practice charge: the case-search export names no union; charging and charged parties are listed on the case page"
        : "No union named in the source record",
      units: (U.get(n) ?? []).map((u) => ({ id: u.unit_id as string, description: s(u.description), proposedCount: (u.proposed_count as number) ?? null,
        countSource: s(u.count_source), countAsOf: s(u.count_as_of), eligibleVoters: (u.eligible_voters as number) ?? null })),
      companyHeadcount: null,
      chargeWorkersEmployed: chargeWorkers(c),
      casePageCheckedAt: checkedAt.get(n) ?? null,
      locations: locations.length ? locations : c.city || c.state ? [{ facility: null, city: s(c.city), state: s(c.state) }] : [],
      region: c.region_number ? { number: c.region_number as string, name: (c.region_name as string) ?? "" } : null,
      representatives: (R.get(n) ?? []).map(toAssignment),
      filingDate: s(c.filing_date), electionDate: s(c.election_date), closedDate: s(c.closed_date), latestActivity: s(c.latest_activity),
      sourceUrl: s(c.source_url), sourceVerifiedAt: iso(c.source_verified_at), portalRefreshedAt: iso(c.portal_refreshed_at),
      summary: s(c.summary) ?? (c.reason_closed ? `Source closing reason: ${c.reason_closed}.` : null),
      docket: (D.get(n) ?? []).map((d) => ({ date: s(d.event_date)!, kind: d.kind as NlrbCase["docket"][number]["kind"], description: d.description as string, sourceUrl: s(d.source_url) })),
      documents: (X.get(n) ?? []).map((d) => ({ title: d.title as string, date: s(d.doc_date), url: d.url as string })),
      relatedArticleIds: [], isDemo: c.is_demo as boolean,
    }];
  }));
  return numbers.map((n) => map.get(n)!).filter(Boolean);
}

function toAssignment(r: Row): RepresentationAssignment {
  return {
    attorneyId: s(r.attorney_id), attorneyName: s(r.attorney_name),
    firm: r.firm_org_id ? { id: r.firm_org_id as string, name: r.firm_name as string, kind: "law_firm" } : null,
    partyRole: r.party_role as RepresentationAssignment["partyRole"], appearedOn: s(r.appeared_on)!, withdrewOn: s(r.withdrew_on),
    verified: r.verified as boolean, source: r.source as string,
  };
}

function emptySummary(id: string, label: string, year: number): RecordSummary {
  return { subjectId: id, subjectLabel: label, year, basis: BASIS_LABEL(year), wins: 0, losses: 0, denominator: 0, winPct: null, entries: [], excluded: {}, overlapNote: null };
}
function toSummary(r: Row): RecordSummary {
  return {
    subjectId: r.subject_id as string, subjectLabel: r.subject_label as string, year: r.year as number, basis: r.basis as string,
    wins: r.wins as number, losses: r.losses as number, denominator: r.denominator as number,
    winPct: r.win_pct === null ? null : Number(r.win_pct), entries: r.entries as RecordSummary["entries"],
    excluded: r.excluded as RecordSummary["excluded"],
    overlapNote: r.subject_kind === "attorney" ? "Attorney totals are appearance-based and overlap with co-counsel; do not add them together." : null,
  };
}

async function buildRows(cases: NlrbCase[], year: number): Promise<CaseRow[]> {
  const keys: { kind: string; id: string }[] = [];
  for (const c of cases) {
    for (const u of c.unions) { if (u.local) keys.push({ kind: "local", id: u.local.id }); if (u.parent) keys.push({ kind: "parent", id: u.parent.id }); }
    for (const a of c.representatives) { if (a.attorneyId) keys.push({ kind: "attorney", id: a.attorneyId }); if (a.firm) keys.push({ kind: "firm", id: a.firm.id }); }
  }
  const aggs = keys.length ? await db()<Row[]>`select * from record_aggregates where year = ${year}
    and (subject_kind, subject_id) in (select * from unnest(${keys.map((k) => k.kind)}::text[], ${keys.map((k) => k.id)}::text[]))` : [];
  const A = new Map(aggs.map((a) => [`${a.subject_kind}|${a.subject_id}`, toSummary(a)]));
  const get = (kind: string, id: string, label: string) => A.get(`${kind}|${id}`) ?? emptySummary(id, label, year);
  return cases.map((c) => {
    const counts = c.units.map((u) => u.proposedCount);
    return {
      c,
      unionRecords: c.unions.map((u) => ({
        local: u.local ? get("local", u.local.id, u.local.name) : null,
        parent: u.parent ? get("parent", u.parent.id, u.parent.name) : null,
      })),
      counselRecords: c.representatives.filter((r) => r.partyRole === "employer" && r.verified && r.withdrewOn === null).map((a) => ({
        assignment: a,
        attorney: a.attorneyId ? get("attorney", a.attorneyId, a.attorneyName ?? a.attorneyId) : null,
        firm: a.firm ? get("firm", a.firm.id, a.firm.name) : null,
      })),
      totalProposed: counts.length && counts.every((n) => n !== null) ? (counts as number[]).reduce((x, y) => x + y, 0) : null,
    };
  });
}

export async function pgGetCase(caseNumber: string, year?: number) {
  const [c] = await loadCases([caseNumber]);
  if (!c) return null;
  const y = year ?? currentRecordYear();
  const [row] = await buildRows([c], y);
  const res = await db()<Row[]>`select * from election_results where case_number = ${caseNumber} order by election_date nulls first, recorded_at`;
  const results: ElectionResult[] = res.map((r) => ({
    resultId: r.result_id as string, electionKey: r.election_key as string, caseNumber, caseType: r.case_type as string, unitId: r.unit_id as string,
    electionDate: s(r.election_date), certificationDate: iso(r.certification_date), resultType: r.result_type as ElectionResult["resultType"],
    unionsOnBallot: r.unions_on_ballot as UnionParty[], certifiedUnionLocalId: s(r.certified_local_org_id), certifiedUnionParentId: s(r.certified_parent_org_id),
    supersedesResultId: s(r.supersedes_result_id), recordedAt: iso(r.recorded_at)!, sourceUrl: s(r.source_url), identityDisputed: r.identity_disputed as boolean,
  }));
  const related = (await db()<Row[]>`select * from articles where published and ${caseNumber} = any(related_case_numbers) order by published_at desc limit 10`).map(toArticle);
  const employerCounselHistory = c.representatives.filter((r) => r.partyRole === "employer");
  return {
    row, results, related, year: y,
    unionCounsel: c.representatives.filter((r) => r.partyRole === "union"),
    employerCounselHistory,
    counselAtElection: (d: string | null) => employerCounselHistory.filter((a) => coversElection(a, d)),
  };
}

export async function pgDashboardStats() {
  const sql = db();
  const [counts] = await sql<Row[]>`select
    count(*) filter (where status = 'open' and case_type = 'RC')::int as open_rc,
    count(*) filter (where status = 'open' and category = 'representation')::int as open_rep,
    count(*) filter (where status = 'open' and category = 'ulp')::int as open_ulp,
    count(*) filter (where status = 'unknown')::int as unknown from cases`;
  const nums = async (q: Promise<Row[]>) => loadCases((await q).map((r) => r.case_number as string));
  const [newFilings30d, upcomingElections, latestChanges] = await Promise.all([
    nums(sql<Row[]>`select case_number from cases where filing_date >= (now() at time zone 'America/New_York')::date - 30 order by filing_date desc limit 5`),
    nums(sql<Row[]>`select case_number from cases where status = 'open' and election_date >= (now() at time zone 'America/New_York')::date order by election_date limit 5`),
    nums(sql<Row[]>`select case_number from cases where latest_activity is not null order by latest_activity desc limit 5`),
  ]);
  const [{ as_of }] = await sql<{ as_of: Date | null }[]>`select max(data_as_of) as as_of from sources`;
  return {
    openRc: counts.open_rc as number, openRepresentation: counts.open_rep as number, openUlp: counts.open_ulp as number,
    statusUnknown: counts.unknown as number, newFilings30d, upcomingElections, latestChanges, asOf: iso(as_of),
  };
}

function toArticle(a: Row): Article {
  return {
    id: a.id as string, title: a.title as string, summary: a.summary as string, category: a.category as Article["category"],
    jurisdiction: a.jurisdiction as string, eventDate: s(a.event_date), publishedAt: s(a.published_at), verifiedAt: iso(a.verified_at),
    sources: a.sources as Article["sources"], relevance: a.relevance as string, relatedCaseNumbers: a.related_case_numbers as string[],
    verification: a.verification as Article["verification"], corrections: [], isDemo: a.is_demo as boolean,
  };
}

export async function pgListArticles(search = "", category?: string): Promise<Article[]> {
  const like = `%${search}%`;
  const rows = await db()<Row[]>`select * from articles where published and (${category ?? null}::text is null or category = ${category ?? null})
    and (title ilike ${like} or summary ilike ${like}) order by published_at desc nulls last limit 100`;
  return rows.map(toArticle);
}
export async function pgGetArticle(id: string) {
  const [a] = await db()<Row[]>`select * from articles where id = ${id} and published`;
  return a ? toArticle(a) : null;
}

function toLegal(l: Row, versions: Row[] = []): LegalItem {
  return {
    id: l.id as string, kind: l.kind as LegalItem["kind"], officialId: l.official_id as string, title: l.title as string,
    jurisdiction: l.jurisdiction as string, subjects: l.subjects as string[], sponsor: s(l.sponsor),
    introducedOn: s(l.introduced_on), enactedOn: s(l.enacted_on), effectiveOn: s(l.effective_on), status: l.status as string,
    latestAction: l.latest_action as LegalItem["latestAction"], officialTextUrl: s(l.official_text_url),
    versions: versions.map((v) => ({ label: v.label as string, date: s(v.version_date)!, url: v.url as string, current: v.is_current as boolean })),
    citations: l.citations as string[], audiences: l.audiences as string[], impact: s(l.impact), related: l.related as string[],
    statusEvents: l.status_events as LegalItem["statusEvents"], verifiedAt: iso(l.verified_at), isDemo: l.is_demo as boolean,
  };
}
export async function pgListLegal(search = "", kind?: string, jurisdiction?: string): Promise<LegalItem[]> {
  const like = `%${search}%`;
  const rows = await db()<Row[]>`select * from legal_items where published and (${kind ?? null}::text is null or kind = ${kind ?? null})
    and (${jurisdiction ?? null}::text is null or jurisdiction = ${jurisdiction ?? null}) and (official_id ilike ${like} or title ilike ${like}) order by official_id limit 200`;
  return rows.map((r) => toLegal(r));
}
export async function pgGetLegal(id: string) {
  const [l] = await db()<Row[]>`select * from legal_items where id = ${id} and published`;
  if (!l) return null;
  return toLegal(l, await db()<Row[]>`select * from legal_versions where legal_item_id = ${id} order by version_date`);
}

export async function pgRecordDrilldown(kind: string, id: string, year: number): Promise<RecordSummary | null> {
  const [r] = await db()<Row[]>`select * from record_aggregates where subject_kind = ${kind} and subject_id = ${id} and year = ${year}`;
  if (r) return toSummary(r);
  const [o] = await db()<Row[]>`select name from organizations where id = ${id}`;
  return o ? emptySummary(id, o.name as string, year) : null;
}

export async function pgUpdateStatus(base: import("@/lib/domain/types").SourceHealth[]) {
  const sql = db();
  const rows = await sql<Row[]>`select id, state, last_attempted_at, last_succeeded_at, data_as_of from sources`;
  const [hb] = await sql<{ last: Date | null; live: boolean }[]>`
    select max(last_beat_at) as last, coalesce(bool_or(last_beat_at > now() - interval '5 minutes'), false) as live from worker_heartbeats`;
  const byId = new Map(rows.map((r) => [r.id as string, r]));
  const sources = base.map((s) => {
    const r = byId.get(s.id);
    return r ? { ...s, state: r.state as typeof s.state, lastAttemptedAt: iso(r.last_attempted_at), lastSucceededAt: iso(r.last_succeeded_at), dataAsOf: iso(r.data_as_of) } : s;
  });
  const last = hb?.last ?? null;
  return { sources, workerLastBeat: last ? last.toISOString() : null, workerRunning: hb?.live ?? false };
}
