import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { markReport } from "../actions";
import { fmtDateTime } from "@/lib/format";
import { EmailLink } from "@/components/ContactLinks";

export const metadata: Metadata = { title: "Correction reports", robots: { index: false } };

export default async function ReportsPage() {
  await requireStaff();
  const rows = await db()<Record<string, unknown>[]>`select id, item, message, contact_email, status, created_at from correction_reports order by (status = 'new') desc, id desc limit 100`;
  return (
    <div className="stack">
      <nav className="breadcrumbs"><Link href="/admin">← Admin</Link></nav>
      <h1>Correction reports</h1>
      {rows.length === 0 ? <p className="card">No reports.</p> : rows.map((r) => {
        const [type, id] = String(r.item).split(":");
        const href = type === "case" ? `/cases/${id}` : type === "news" ? `/news/${id}` : `/legislation/${id}`;
        return (
          <article key={String(r.id)} className="card stack">
            <div className="row spread"><Link href={href}>{String(r.item)}</Link><span className="badge">{String(r.status)}</span></div>
            {/* Rendered as text: React escapes it, so submitted HTML cannot run. */}
            <p style={{ whiteSpace: "pre-wrap" }}>{String(r.message)}</p>
            <small className="muted">{fmtDateTime((r.created_at as Date).toISOString())}{r.contact_email ? <> · <EmailLink email={r.contact_email as string} subject={`Your correction report #${r.id}`} /></> : null}</small>
            {r.status === "new" && (
              <form action={markReport} className="row"><input type="hidden" name="id" value={String(r.id)} />
                <button className="btn secondary" name="status" value="reviewed" type="submit">Mark reviewed</button>
                <button className="btn secondary" name="status" value="dismissed" type="submit">Dismiss</button></form>
            )}
          </article>
        );
      })}
    </div>
  );
}
