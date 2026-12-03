import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { approveAlias, resolveReviewItem } from "../actions";

export const metadata: Metadata = { title: "Review queue", robots: { index: false } };
const KINDS = {
  election_result: "Election results", alias_candidate: "Union name duplicates", case_search_row: "Case-search rows",
  legal_item_relevance: "Legislation relevance", correction_report: "Correction reports",
  case_page_side_conflict: "NLRB side mix-ups",
} as const;

export default async function ReviewPage(props: PageProps<"/admin/review">) {
  await requireStaff();
  const sp = await props.searchParams;
  const kind = typeof sp.kind === "string" && sp.kind in KINDS ? sp.kind : "election_result";
  const page = Math.max(1, Number(sp.page) || 1);
  const items = await db()<Record<string, unknown>[]>`select * from review_items where status = 'open' and kind = ${kind} order by id limit 50 offset ${(page - 1) * 50}`;
  const [{ n }] = await db()<{ n: number }[]>`select count(*)::int as n from review_items where status = 'open' and kind = ${kind}`;
  return (
    <div className="stack">
      <nav className="breadcrumbs"><Link href="/admin">← Admin</Link></nav>
      <h1>Review queue</h1>
      <nav className="row" aria-label="Item types">{Object.entries(KINDS).map(([k, v]) => <Link key={k} className={`btn ${k === kind ? "" : "secondary"}`} href={`/admin/review?kind=${k}`}>{v}</Link>)}</nav>
      <p className="muted">{n.toLocaleString()} open · page {page} · Law-firm duplicates are reviewed on <Link href="/admin/firms">Law firms</Link>.</p>
      {items.length === 0 ? <p className="card">Nothing to review.</p> : items.map((it) => {
        const p = it.payload as Record<string, unknown>;
        return (
          <article key={String(it.id)} className="card stack">
            <div className="row spread"><strong>{String(it.reason).replaceAll("_", " ")}</strong><code>#{String(it.id)}</code></div>
            {kind === "case_search_row" && <p><Link href={`/cases/${encodeURIComponent(String(it.ref))}`}>{String(it.ref)}</Link> <span className="cell-sub">{JSON.stringify(p).slice(0, 300)}</span></p>}
            {kind === "case_page_side_conflict" && (
              <p><Link href={`/cases/${encodeURIComponent(String(it.ref))}`}>{String(it.ref)}</Link>{" "}
                <span className="cell-sub">The NLRB case page lists these parties under a heading that doesn&apos;t match them, so their counsel wasn&apos;t assigned to either side: {((p.participants as { side: string; type: string; name: string; firm: string }[]) ?? []).map((x) => `${x.name}${x.firm ? ` (${x.firm})` : ""}: ${x.type} under "${x.side}"`).join("; ")}. Check the NLRB page, then correct the case and mark this resolved.</span></p>
            )}
            {kind === "legal_item_relevance" && <p><Link href={`/legislation/${encodeURIComponent(String(it.ref))}`}>{String(p.officialId ?? it.ref)}</Link>{p.title ? ` · ${String(p.title)}` : ""}</p>}
            {kind === "election_result" && (
              <p><Link href={`/cases/${p.caseNumber}`}>{String(p.caseNumber)}</Link> unit {String(p.unitId)} · closed {String(p.dateClosed ?? "—")} ({String(p.reasonClosed ?? "no reason")}) · tally {String(p.tallyDate ?? "—")} · Union to Certify: {String(p.unionToCertify || "blank")}
                <span className="cell-sub">Votes: {JSON.stringify(p.votes)}</span></p>
            )}
            {kind === "alias_candidate" ? (
              <form action={approveAlias} className="stack">
                <input type="hidden" name="id" value={String(it.id)} />
                <fieldset><legend>Are these the same organization? Choose the name to keep.</legend>
                  <label className="check"><input type="radio" name="canonical" value={String(p.a)} required /> Keep “{String(p.a)}”</label>
                  <label className="check"><input type="radio" name="canonical" value={String(p.b)} /> Keep “{String(p.b)}”</label>
                </fieldset>
                <AliasHidden a={String(p.a)} b={String(p.b)} />
                <button className="btn" type="submit">Merge</button>
              </form>
            ) : null}
            <form action={resolveReviewItem} className="row">
              <input type="hidden" name="id" value={String(it.id)} />
              <label className="sr-only" htmlFor={`note-${it.id}`}>Note</label>
              <input id={`note-${it.id}`} name="note" type="text" placeholder="Note (optional)" style={{ maxWidth: 360 }} />
              <button className="btn secondary" type="submit" name="status" value="resolved">{kind === "alias_candidate" ? "Different organizations" : "Mark resolved"}</button>
              <button className="btn secondary" type="submit" name="status" value="dismissed">Dismiss</button>
            </form>
          </article>
        );
      })}
      <nav className="pager" aria-label="Pagination">
        {page > 1 ? <Link className="btn secondary" href={`/admin/review?kind=${kind}&page=${page - 1}`}>← Previous</Link> : <span />}
        {page * 50 < n ? <Link className="btn secondary" href={`/admin/review?kind=${kind}&page=${page + 1}`}>Next →</Link> : <span />}
      </nav>
    </div>
  );
}

/** The alias is whichever name was not chosen as canonical; the action receives both. */
function AliasHidden({ a, b }: { a: string; b: string }) {
  return <><input type="hidden" name="pair_a" value={a} /><input type="hidden" name="pair_b" value={b} /></>;
}
