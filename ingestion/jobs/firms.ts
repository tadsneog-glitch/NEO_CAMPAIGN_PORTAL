/**
 * Law-firm review: generate merge suggestions and apply owner-approved merges.
 * Merges are audited, never delete a firm, and move counsel appearances (and the
 * attorney identities built from the firm) to the kept firm so records aren't split.
 */
import type postgres from "postgres";
import { firmMergeCandidates, pairRef, type FirmInfo } from "@/lib/firms/candidates";

export const REVIEW_KIND = "firm_merge";

/** Load active (not merged) law firms with the attorney names listed under them. */
export async function loadFirms(sql: postgres.Sql | postgres.TransactionSql): Promise<FirmInfo[]> {
  const rows = await sql<{ id: string; name: string; attorneys: string[] | null }[]>`
    select o.id, o.name, array_remove(array_agg(distinct ra.attorney_name), null) attorneys
    from organizations o left join representation_assignments ra on ra.firm_org_id = o.id
    where o.kind = 'law_firm' and o.merged_into is null group by o.id, o.name order by o.id`;
  return rows.map((r) => ({ id: r.id, name: r.name, attorneys: r.attorneys ?? [] }));
}

/** Add new suggestions to the review queue; pairs already reviewed (either way) are never re-suggested. */
export async function refreshFirmCandidates(sql: postgres.Sql): Promise<number> {
  const cands = firmMergeCandidates(await loadFirms(sql));
  let added = 0;
  for (const c of cands) {
    const r = await sql`insert into review_items (kind, ref, reason, payload)
      values (${REVIEW_KIND}, ${pairRef(c.a.id, c.b.id)}, ${c.reasons.join(",")},
        ${sql.json({ a: { id: c.a.id, name: c.a.name }, b: { id: c.b.id, name: c.b.name }, reasons: c.reasons } as never)})
      on conflict (kind, ref) do nothing returning 1`;
    added += r.length;
  }
  return added;
}

export class FirmMergeError extends Error {}

/** Merge `mergeId` into `keepId`. Returns counts of moved and collapsed appearances. */
export async function mergeFirms(sql: postgres.Sql, keepId: string, mergeId: string, actor: string | null) {
  if (!keepId || !mergeId || keepId === mergeId) throw new FirmMergeError("Choose two different firms.");
  return sql.begin(async (tx) => {
    const firms = await tx<{ id: string; name: string; kind: string; merged_into: string | null }[]>`
      select id, name, kind::text, merged_into from organizations where id = any(${[keepId, mergeId]}) for update`;
    const keep = firms.find((f) => f.id === keepId), merge = firms.find((f) => f.id === mergeId);
    if (!keep || !merge || keep.kind !== "law_firm" || merge.kind !== "law_firm") throw new FirmMergeError("Both must be law firms.");
    if (keep.merged_into || merge.merged_into) throw new FirmMergeError("One of these firms was already merged.");
    const keepKey = keepId.replace(/^firm-/, ""), mergeKey = mergeId.replace(/^firm-/, "");

    // Attorney identities embed the firm key: rewrite them to the kept firm. An appearance that
    // would become identical to one already recorded under the kept firm is collapsed (same case,
    // attorney, side and date) instead of duplicated.
    const collapsed = await tx`delete from representation_assignments m
      where m.firm_org_id = ${mergeId} and exists (select 1 from representation_assignments k
        where k.firm_org_id = ${keepId} and k.case_number = m.case_number and k.party_role = m.party_role and k.appeared_on = m.appeared_on
          and k.attorney_id = regexp_replace(m.attorney_id, ${`--${mergeKey}$`}, ${`--${keepKey}`}))
      returning m.id`;
    const moved = await tx`update representation_assignments
      set firm_org_id = ${keepId}, attorney_id = regexp_replace(attorney_id, ${`--${mergeKey}$`}, ${`--${keepKey}`})
      where firm_org_id = ${mergeId} returning id`;
    await tx`update organizations set merged_into = ${keepId} where merged_into = ${mergeId}`; // earlier merges follow along
    await tx`update organizations set merged_into = ${keepId} where id = ${mergeId}`;
    await tx`update review_items set status = 'resolved', resolved_by = ${actor}, resolved_at = now(), resolution_note = ${`Merged "${merge.name}" into "${keep.name}"`}
      where kind = ${REVIEW_KIND} and ref = ${pairRef(keepId, mergeId)}`;
    await tx`update review_items set status = 'dismissed', resolved_by = ${actor}, resolved_at = now(), resolution_note = ${`Superseded: "${merge.name}" merged into "${keep.name}"`}
      where kind = ${REVIEW_KIND} and status = 'open' and (ref like ${`${mergeId}|%`} or ref like ${`%|${mergeId}`})`;
    await tx`insert into audit_events (actor, action, target, detail) values (${actor}, 'firm.merge', ${`org:${keepId}`},
      ${tx.json({ kept: { id: keepId, name: keep.name }, merged: { id: mergeId, name: merge.name }, moved: moved.length, collapsed: collapsed.length } as never)})`;
    return { moved: moved.length, collapsed: collapsed.length, kept: keep.name, merged: merge.name };
  });
}

/** Map every merged firm id to the firm it ultimately points at (follows chains). */
export async function mergedFirmTargets(sql: postgres.Sql | postgres.TransactionSql): Promise<Map<string, { id: string; name: string }>> {
  const rows = await sql<{ id: string; merged_into: string | null; name: string }[]>`select id, merged_into, name from organizations where kind = 'law_firm'`;
  const by = new Map(rows.map((r) => [r.id, r]));
  const out = new Map<string, { id: string; name: string }>();
  for (const r of rows) {
    if (!r.merged_into) continue;
    let t = by.get(r.merged_into), hops = 0;
    while (t?.merged_into && hops++ < 20) t = by.get(t.merged_into);
    if (t) out.set(r.id, { id: t.id, name: t.name });
  }
  return out;
}

export type FirmStat = { id: string; name: string; appearances: number; cases: number; attorneys: string[]; cities: string[] };
export type FirmReviewItem = { id: number; reason: string; payload: { a: { id: string; name: string }; b: { id: string; name: string } } };

/** Everything the Admin → Law firms page shows (refreshes suggestions first). */
export async function loadFirmReview(sql: postgres.Sql) {
  await refreshFirmCandidates(sql);
  const items = await sql<FirmReviewItem[]>`
    select id, reason, payload from review_items where kind = ${REVIEW_KIND} and status = 'open' order by id limit 100`;
  const [{ open }] = await sql<{ open: number }[]>`select count(*)::int open from review_items where kind = ${REVIEW_KIND} and status = 'open'`;
  const ids = items.flatMap((i) => [i.payload.a.id, i.payload.b.id]);
  const stats = await sql<FirmStat[]>`
    select o.id, o.name, count(ra.id)::int appearances, count(distinct ra.case_number)::int cases,
      coalesce(array_remove(array_agg(distinct ra.attorney_name), null), '{}') attorneys,
      coalesce(array_remove(array_agg(distinct cp.city || ', ' || cp.state), null), '{}') cities
    from organizations o
    left join representation_assignments ra on ra.firm_org_id = o.id
    left join case_participants cp on cp.case_number = ra.case_number and cp.name = ra.attorney_name and cp.ptype ilike '%legal%'
    where o.id = any(${ids}) group by o.id, o.name`;
  const firms = await sql<{ id: string; name: string; n: number }[]>`
    select o.id, o.name, count(ra.id)::int n from organizations o left join representation_assignments ra on ra.firm_org_id = o.id
    where o.kind = 'law_firm' and o.merged_into is null group by o.id, o.name order by o.name`;
  const recent = await sql<{ at: Date; detail: { kept: { name: string }; merged: { name: string }; moved: number } }[]>`
    select at, detail from audit_events where action = 'firm.merge' order by id desc limit 10`;
  return { items, open, stats: new Map(stats.map((s) => [s.id, s])), firms, recent };
}
