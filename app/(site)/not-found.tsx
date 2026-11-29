import Link from "next/link";
export default function NotFound() {
  return (
    <div className="card">
      <h1>Not found</h1>
      <p>We couldn&apos;t find that page or case. A case number looks like <code>05-RC-123456</code>.</p>
      <p><Link href="/cases">Browse cases</Link></p>
    </div>
  );
}
