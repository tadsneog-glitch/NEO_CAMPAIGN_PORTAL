import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { db, hasDatabase } from "@/lib/db/client";
import { fmtDateTime } from "@/lib/format";
import { recompute, reprocess, runJobNow } from "./actions";
import { JOBS, PLANNED_JOBS } from "@/jobs/registry";

export const metadata: Metadata = { title: "Admin", robots: { index: false } };

export default async function AdminHome(props: PageProps<"/admin">) {
  await requireStaff();
  const sp = await props.searchParams;
  if (!hasDatabase()) return <p className="notice warn">The database is not configured.</p>;
  const sql = db();
  const [sources, runs, [counts], workers, schedules] = await Promise.all([
    sql`select * from sources order by id`,
    sql`select id, source_id, kind, status, started_at, finished_at, rows_in, inserted, unchanged, review_count, error from ingestion_runs order by id desc limit 15`,
    sql`select (select count(*) from review_items where status = 'open')::int as open_review,
               (select count(*) from correction_reports where status = 'new')::int as new_reports,
               (select count(*) from review_items where status = 'open' and kind = 'firm_merge')::int as firm_merges,
               (select count(*) from message_reports where status = 'open')::int as message_reports,
               (select count(*) from cases)::int as cases, (select count(*) from election_results)::int as results`,
    sql`select worker_id, started_at, last_beat_at, jobs, (last_beat_at > now() - interval '5 minutes') as live from worker_heartbeats order by last_beat_at desc`,
    sql`select job, cron, tz, enabled from job_schedules order by job`,
  ]);
  const live = workers.filter((w) => w.live === true);
  return (
    <div className="stack">
      <h1>Admin workspace</h1>
      {sp.reprocessed && <p className="notice" role="status">Reprocess finished: {String(sp.reprocessed)}.</p>}
      {sp.recomputed && <p className="notice" role="status">Records recomputed.</p>}
      {sp.queued === "ok" && <p className="notice" role="status">Run queued. {live.length ? "The worker will pick it up shortly." : "No worker is running, so it will wait until one starts."}</p>}
      {sp.queued === "duplicate" && <p className="notice warn" role="status">A manual run of that job was queued in the last 5 minutes.</p>}
      {sp.queued === "unavailable" && <p className="notice warn" role="status">That job is not runnable (see Scheduled jobs).</p>}
      <nav className="row" aria-label="Admin sections">
        <Link className="btn" href="/admin/import">Import CSV</Link>
        <Link className="btn secondary" href="/admin/review">Review queue ({counts.open_review})</Link>
        <Link className="btn secondary" href="/admin/corrections">Correct a case</Link>
        <Link className="btn secondary" href="/admin/reports">Correction reports ({counts.new_reports})</Link>
        <Link className="btn secondary" href="/admin/firms">Law firms ({counts.firm_merges} to review)</Link>
        <Link className="btn secondary" href="/widget">Website widget code</Link>
        <Link className="btn secondary" href="/admin/messages">Message reports ({counts.message_reports})</Link>
      </nav>
      <p className="muted">{counts.cases.toLocaleString()} cases · {counts.results.toLocaleString()} election results stored.</p>
      <div className="row">
        <form action={reprocess}><button className="btn secondary" type="submit">Reprocess stored rows (apply approved aliases)</button></form>
        <form action={recompute}><button className="btn secondary" type="submit">Recompute records</button></form>
      </div>
      <section className="card"><h2>Scheduled jobs</h2>
        <p className={live.length ? "" : "notice warn"} role="status">
          {live.length ? `Worker running: ${live.map((w) => w.worker_id as string).join(", ")} (last check-in ${fmtDateTime(iso(live[0].last_beat_at))}).`
            : `No worker has checked in during the last 5 minutes${workers[0] ? ` (last: ${fmtDateTime(iso(workers[0].last_beat_at))})` : ""}. Scheduled updates are not running.`}
        </p>
        <div className="table-wrap"><table className="cases" style={{ minWidth: 700 }}>
          <thead><tr><th>Job</th><th>Schedule (cron, time zone)</th><th>State</th><th>Action</th></tr></thead>
          <tbody>
            {JOBS.map((j) => {
              const s = schedules.find((x) => x.job === j.name);
              // A job's prerequisites (e.g. CONGRESS_API_KEY) live on the worker host, so its state
              // comes from what a live worker reports running, not from this web server's settings.
              const onWorker = live.some((w) => (w.jobs as string[]).includes(j.name));
              const reason = onWorker ? null : live.length ? "not active on the running worker (check its settings, e.g. CONGRESS_API_KEY)" : "no worker is running";
              return (
                <tr key={j.name}><td>{j.name}<span className="cell-sub">{j.description}</span></td>
                  <td>{s ? `${s.cron as string} (${s.tz as string})${s.enabled ? "" : " — disabled"}` : "—"}</td>
                  <td>{reason ? `Inactive: ${reason}` : "Active on worker"}</td>
                  <td>{!reason && <form action={runJobNow}><input type="hidden" name="job" value={j.name} /><button className="btn secondary" type="submit">Run now</button></form>}</td></tr>
              );
            })}
            {PLANNED_JOBS.map((j) => (
              <tr key={j.name}><td>{j.name}</td><td>Goal: {j.cadence}</td><td>Not built: {j.reason}</td><td /></tr>
            ))}
          </tbody>
        </table></div>
        <p className="muted">States come from the running worker&apos;s last check-in (jobs it has loaded).</p>
      </section>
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
