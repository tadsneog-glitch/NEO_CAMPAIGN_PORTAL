import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { db, hasDatabase } from "@/lib/db/client";
import { fmtDateTime } from "@/lib/format";
import { recompute, reprocess } from "./actions";

export const metadata: Metadata = { title: "Admin", robots: { index: false } };

export default async function AdminHome(props: PageProps<"/admin">) {
  await requireStaff();
  const sp = await props.searchParams;
  if (!hasDatabase()) return <p className="notice warn">The database is not configured.</p>;
  const sql = db();
  const [sources, runs, [counts]] = await Promise.all([
    sql`select * from sources order by id`,
    sql`select id, source_id, kind, status, started_at, finished_at, rows_in, inserted, unchanged, review_count, error from ingestion_runs order by id desc limit 15`,
    sql`select (select count(*) from review_items where status = 'open')::int as open_review,
               (select count(*) from correction_reports where status = 'new')::int as new_reports,
               (select count(*) from cases)::int as cases, (select count(*) from election_results)::int as results`,
  ]);
  return (
    <div className="stack">
      <h1>Admin workspace</h1>
      {sp.reprocessed && <p className="notice" role="status">Reprocess finished: {String(sp.reprocessed)}.</p>}
      {sp.recomputed && <p className="notice" role="status">Records recomputed.</p>}
      <nav className="row" aria-label="Admin sections">
        <Link className="btn" href="/admin/import">Import CSV</Link>
        <Link className="btn secondary" href="/admin/review">Review queue ({counts.open_review})</Link>
        <Link className="btn secondary" href="/admin/corrections">Correct a case</Link>
        <Link className="btn secondary" href="/admin/reports">Correction reports ({counts.new_reports})</Link>
      </nav>
      <p className="muted">{counts.cases.toLocaleString()} cases · {counts.results.toLocaleString()} election results stored.</p>
      <div className="row">
        <form action={reprocess}><button className="btn secondary" type="submit">Reprocess stored rows (apply approved aliases)</button></form>
        <form action={recompute}><button className="btn secondary" type="submit">Recompute records</button></form>
      </div>
      <section className="card"><h2>Source health</h2>
        <div className="table-wrap"><table className="cases" style={{ minWidth: 700 }}>
          <thead><tr><th>Source</th><th>State</th><th>Last attempted</th><th>Last succeeded</th><th>Data as of</th></tr></thead>
          <tbody>{sources.map((s) => (
            <tr key={s.id as string}><td>{s.name as string}</td><td>{s.state as string}</td><td>{fmtDateTime(iso(s.last_attempted_at))}</td><td>{fmtDateTime(iso(s.last_succeeded_at))}</td><td>{fmtDateTime(iso(s.data_as_of))}</td></tr>
          ))}</tbody>
        </table></div>
      </section>
      <section className="card"><h2>Recent ingestion runs</h2>
        {runs.length === 0 ? <p className="muted">No runs yet.</p> : (
          <div className="table-wrap"><table className="cases" style={{ minWidth: 800 }}>
            <thead><tr><th>Run</th><th>Status</th><th>Started</th><th>Rows</th><th>New</th><th>Unchanged</th><th>New review items</th><th>Error</th></tr></thead>
            <tbody>{runs.map((r) => (
              <tr key={String(r.id)}><td>#{String(r.id)} {r.kind as string}</td><td><span className={`badge ${r.status === "succeeded" ? "open" : "unknown"}`}>{r.status as string}</span></td>
                <td>{fmtDateTime(iso(r.started_at))}</td><td>{fmt(r.rows_in)}</td><td>{fmt(r.inserted)}</td><td>{fmt(r.unchanged)}</td><td>{fmt(r.review_count)}</td><td>{(r.error as string) ?? ""}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </div>
  );
}
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : null);
const fmt = (v: unknown) => (v === null || v === undefined ? "—" : Number(v).toLocaleString());
