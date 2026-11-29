import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Account", robots: { index: false } };

/**
 * Accounts are provided by a managed auth provider (Supabase Auth planned).
 * Until it is configured, this page states that plainly rather than showing
 * controls that do nothing.
 */
export default function AccountPage() {
  const configured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <h1>Account</h1>
      <p>You don&apos;t need an account. Every public case, news item and legislation entry is open to guests.</p>
      {configured ? (
        <p className="notice">Sign-in is configured. The sign-up and profile flow is being connected.</p>
      ) : (
        <div className="notice warn" role="status">
          <strong>Member accounts are not available yet.</strong> Sign-up, email verification, profile completion and saved searches arrive when
          the authentication provider is connected (see <code>docs/DEPLOYMENT.md</code>). No personal data is collected in the meantime.
        </div>
      )}
      <section className="card">
        <h2>What members will get</h2>
        <ul>
          <li>Saved case filters and bookmarks (private to you)</li>
          <li>A personalized dashboard based on your areas of interest</li>
          <li>Optional email alerts (opt-in only, separate from account emails)</li>
        </ul>
        <p className="muted">Profiles are private by default. There is no public member directory.</p>
      </section>
      <p><Link href="/cases">Browse cases as a guest →</Link></p>
    </div>
  );
}
