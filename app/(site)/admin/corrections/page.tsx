import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { CorrectionForm } from "@/components/admin/CorrectionForm";
import { fmtDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Correct a case", robots: { index: false } };

export default async function CorrectionsPage() {
  await requireStaff();
  const recent = await db()<Record<string, unknown>[]>`select * from corrections order by id desc limit 20`;
  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <nav className="breadcrumbs"><Link href="/admin">← Admin</Link></nav>
      <h1>Correct a published case</h1>
      <p>Corrections keep the previous value and your reason, and lock the field so official-source refreshes don&apos;t silently overwrite it.</p>
      <CorrectionForm />
      <section className="card"><h2>Recent corrections</h2>
        {recent.length === 0 ? <p className="muted">None yet.</p> : <ul className="list-plain">{recent.map((c) => (
          <li key={String(c.id)}><Link href={`/cases/${c.item_id}`}>{String(c.item_id)}</Link> · {String(c.field)}: {JSON.stringify(c.old_value)} → {JSON.stringify(c.new_value)}
            <span className="cell-sub">{String(c.reason)} · {fmtDateTime((c.created_at as Date).toISOString())}</span></li>
        ))}</ul>}
      </section>
    </div>
  );
}
