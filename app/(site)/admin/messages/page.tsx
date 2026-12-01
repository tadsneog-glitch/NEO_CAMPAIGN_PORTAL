import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { supabaseServer } from "@/lib/supabase/server";
import { fmtDateTime } from "@/lib/format";
import { dismissReport, hideReported, suspendSender, unsuspend } from "./actions";

// Private, per-visitor pages: never pre-rendered or cached.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Message reports", robots: { index: false } };

type Report = { id: number; message_id: number | null; reason: string; created_at: string; snapshot: { sender_id: string | null; sender_name: string | null; sent_at: string; body: string; attachments: { file_name: string }[] } };

export default async function MessageReportsPage(props: PageProps<"/admin/messages">) {
  await requireStaff();
  const sp = await props.searchParams;
  const supabase = await supabaseServer(); // staff session: reports and suspensions are readable by editors only
  const [{ data: reports }, { data: suspended }] = await Promise.all([
    supabase.from("message_reports").select("id, message_id, reason, created_at, snapshot").eq("status", "open").order("id").limit(100),
    supabase.from("messaging_suspensions").select("user_id, reason, created_at").order("created_at", { ascending: false }),
  ]);
  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <nav className="breadcrumbs"><Link href="/admin">← Admin</Link></nav>
      <h1>Message reports</h1>
      <p>Members&apos; conversations are private. You see only the copy of a message someone reported, as it was when reported. Hiding clears the text for everyone in the conversation; the report keeps its copy. Every action is logged.</p>
      {sp.error && <p className="notice warn" role="alert">{String(sp.error)}</p>}
      {(sp.hidden || sp.dismissed || sp.suspended || sp.unsuspended) && <p className="notice" role="status">Done.</p>}
      {!(reports ?? []).length ? <p className="card">No open reports.</p> : (reports as Report[]).map((r) => (
        <article key={r.id} className="card stack">
          <div className="row spread"><strong>Reported: “{r.reason}”</strong><span className="cell-sub">{fmtDateTime(r.created_at)}</span></div>
          <blockquote style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r.snapshot.body || "(no text)"}</blockquote>
          <p className="cell-sub">From {r.snapshot.sender_name ?? "a member"} · sent {fmtDateTime(r.snapshot.sent_at)}{r.snapshot.attachments?.length ? ` · files: ${r.snapshot.attachments.map((a) => a.file_name).join(", ")}` : ""}</p>
          <div className="row">
            {r.message_id && <form action={hideReported} className="row"><input type="hidden" name="message_id" value={r.message_id} />
              <input name="note" placeholder="Note (optional)" aria-label="Note" /><button className="btn" type="submit">Hide message</button></form>}
            <form action={dismissReport} className="row"><input type="hidden" name="report_id" value={r.id} />
              <button className="btn secondary" type="submit">No action needed</button></form>
          </div>
          {r.snapshot.sender_id && (
            <details><summary>Suspend this member from messaging</summary>
              <form action={suspendSender} className="row"><input type="hidden" name="user_id" value={r.snapshot.sender_id} />
                <input name="note" required minLength={3} placeholder="Reason (required)" aria-label="Reason" /><button className="btn secondary" type="submit">Suspend</button></form>
            </details>
          )}
        </article>
      ))}
      <section className="card" aria-labelledby="susp">
        <h2 id="susp">Suspended from messaging</h2>
        {!(suspended ?? []).length ? <p className="muted">Nobody.</p> : (
          <ul>{(suspended as { user_id: string; reason: string; created_at: string }[]).map((s) => (
            <li key={s.user_id} className="row spread"><span>{s.reason} <span className="cell-sub">since {fmtDateTime(s.created_at)}</span></span>
              <form action={unsuspend}><input type="hidden" name="user_id" value={s.user_id} /><button className="btn secondary" type="submit">Lift suspension</button></form></li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}
