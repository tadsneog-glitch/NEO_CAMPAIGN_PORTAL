import type { Metadata } from "next";
import Link from "next/link";
import { requireUser, isStaff } from "@/lib/auth/session";
import { supabaseServer } from "@/lib/supabase/server";
import { fmtDateTime } from "@/lib/format";
import { LiveUpdates } from "@/components/messages/LiveUpdates";
import { startNeoConversation } from "./actions";

// Private, per-visitor pages: never pre-rendered or cached.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Messages", robots: { index: false } };

type InboxRow = { conversation_id: string; title: string | null; is_group: boolean; with_neo: boolean; last_message_at: string | null; created_at: string; unread: number; preview: string | null; people: string | null; i_am_member: boolean };

export default async function MessagesPage(props: PageProps<"/messages">) {
  const user = await requireUser("/messages");
  const sp = await props.searchParams;
  const supabase = await supabaseServer();
  const [{ data: profile }, { data: inbox }] = await Promise.all([
    supabase.from("profiles").select("completed_at, messaging_discoverable").maybeSingle(),
    supabase.rpc("my_inbox"),
  ]);
  const rows = (inbox ?? []) as InboxRow[];
  const staff = isStaff(user);
  const neoInbox = staff ? rows.filter((r) => r.with_neo && !r.i_am_member) : [];
  const mine = rows.filter((r) => !(staff && r.with_neo && !r.i_am_member));

  if (!profile?.completed_at && !staff) {
    return (
      <div className="stack">
        <h1>Messages</h1>
        <p className="card">Complete your <Link href="/account/profile">profile</Link> to use messages.</p>
      </div>
    );
  }
  return (
    <div className="stack">
      <LiveUpdates />
      <div className="row spread"><h1>Messages</h1>
        <div className="row">
          <Link className="btn" href="/messages/new">New message</Link>
          {!staff && <form action={startNeoConversation}><button className="btn secondary" type="submit">Message the NEO team</button></form>}
        </div>
      </div>
      {sp.error && <p className="notice warn" role="alert">{String(sp.error)}</p>}
      {sp.left && <p className="notice" role="status">You left the conversation.</p>}
      {!profile?.messaging_discoverable && !staff && (
        <p className="muted">Other members can&apos;t find you to start a conversation. You can turn on “Let other members find and message me” in your <Link href="/account/profile">profile</Link>.</p>
      )}
      {staff && (
        <section aria-labelledby="neo-inbox" className="stack">
          <h2 id="neo-inbox">NEO team inbox</h2>
          {neoInbox.length ? <List items={neoInbox} staff={staff} /> : <p className="muted">No member conversations waiting for the NEO team.</p>}
        </section>
      )}
      <section aria-labelledby="my-conv" className="stack">
        <h2 id="my-conv">{staff ? "Your conversations" : "Conversations"}</h2>
        {mine.length ? <List items={mine} staff={staff} /> : <p className="card muted">No conversations yet.</p>}
      </section>
    </div>
  );
}

const convName = (r: InboxRow, staff: boolean) => r.title ?? (r.with_neo && !staff ? "NEO Consulting Group" : r.people ?? "Conversation");

function List({ items, staff }: { items: InboxRow[]; staff: boolean }) {
  return (
    <ul className="list-plain stack" aria-label="Conversations">
      {items.map((r) => (
        <li key={r.conversation_id} className="card">
          <Link href={`/messages/${r.conversation_id}`} className="row spread" style={{ textDecoration: "none" }}>
            <span>
              <strong>{convName(r, staff)}</strong>{r.is_group && <span className="badge">Group</span>}{r.with_neo && <span className="badge">NEO team</span>}
              <span className="cell-sub">{r.preview ?? "No messages yet"}</span>
            </span>
            <span className="cell-sub" style={{ textAlign: "right" }}>
              {fmtDateTime(r.last_message_at ?? r.created_at)}
              {r.unread > 0 && <span className="badge priority" aria-label={`${r.unread} unread`}>{r.unread} new</span>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
