import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { supabaseServer } from "@/lib/supabase/server";
import { JOB_ROLES } from "@/lib/validation/profile";
import { startConversation, startNeoConversation } from "../actions";

// Private, per-visitor pages: never pre-rendered or cached.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New message", robots: { index: false } };

type Member = { user_id: string; full_name: string; title: string | null; organization: string | null; job_role: string | null; state: string | null };

export default async function NewMessagePage(props: PageProps<"/messages/new">) {
  await requireUser("/messages/new");
  const sp = await props.searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  const { data } = await (await supabaseServer()).rpc("member_directory", { q });
  const members = (data ?? []) as Member[];
  return (
    <div className="stack" style={{ maxWidth: 820 }}>
      <nav className="breadcrumbs"><Link href="/messages">← Messages</Link></nav>
      <h1>New message</h1>
      {sp.error && <p className="notice warn" role="alert">{String(sp.error)}</p>}
      <form action={startNeoConversation} className="card row spread">
        <span><strong>NEO Consulting Group</strong><span className="cell-sub">Questions about a case, the portal or our services</span></span>
        <button className="btn secondary" type="submit">Message the NEO team</button>
      </form>
      <section className="card stack" aria-labelledby="find">
        <h2 id="find">Members</h2>
        <p className="muted">Only members who chose to be findable are listed. You see their name, title, organization, role and state, never their email.</p>
        <form method="get" className="row" role="search">
          <label className="sr-only" htmlFor="q">Search members</label>
          <input id="q" name="q" type="search" defaultValue={q} placeholder="Name, title or organization" />
          <button className="btn secondary" type="submit">Search</button>
        </form>
        {members.length === 0 ? <p className="muted">No members found{q ? ` for “${q}”` : ""}.</p> : (
          <form action={startConversation} className="stack">
            <fieldset className="stack">
              <legend>Choose one person, or several for a group (up to 19)</legend>
              {members.map((m) => (
                <label key={m.user_id} className="check" style={{ alignItems: "flex-start" }}>
                  <input type="checkbox" name="member" value={m.user_id} />
                  <span><strong>{m.full_name}</strong>
                    <span className="cell-sub">{[m.title, m.organization, m.job_role ? JOB_ROLES[m.job_role as keyof typeof JOB_ROLES] : null, m.state].filter(Boolean).join(" · ")}</span></span>
                </label>
              ))}
            </fieldset>
            <div><label htmlFor="title">Group name (only used when you choose several people)</label><input id="title" name="title" maxLength={80} /></div>
            <button className="btn" type="submit">Start conversation</button>
          </form>
        )}
      </section>
    </div>
  );
}
