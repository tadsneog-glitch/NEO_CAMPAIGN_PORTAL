import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { ImportForm } from "@/components/admin/ImportForm";

export const metadata: Metadata = { title: "Import CSV", robots: { index: false } };

export default async function ImportPage() {
  await requireStaff();
  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <nav className="breadcrumbs"><Link href="/admin">← Admin</Link></nav>
      <h1>Import NLRB Election Results CSV</h1>
      <p>Download from <a href="https://www.nlrb.gov/advanced-search" rel="noopener">NLRB Advanced Search</a> → Election Results → Download. Preview first: nothing is written until you import the previewed file.</p>
      <ImportForm />
    </div>
  );
}
