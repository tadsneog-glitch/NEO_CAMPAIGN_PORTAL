import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser, isStaff } from "@/lib/auth/session";
import { supabaseServer } from "@/lib/supabase/server";
import { fmtDateTime } from "@/lib/format";
import { Composer } from "@/components/messages/Composer";
import { LiveUpdates } from "@/components/messages/LiveUpdates";
import { blockMember, deleteMessage, leaveConversation, reportMessage } from "../actions";
import { LinkifiedText } from "@/components/ContactLinks";

// Private, per-visitor pages: never pre-rendered or cached.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Conversation", robots: { index: false } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Person = { user_id: string; display_name: string; title: string | null; organization: string | null; is_staff: boolean; left_at: string | null };
type Msg = { id: number; sender_id: string | null; sender_is_staff: boolean; body: string; created_at: string; deleted_at: string | null; hidden_at: string | null };
type Att = { id: number; message_id: number; file_name: string; mime: string; bytes: number };

export default async function ConversationPage(props: PageProps<"/messages/[id]">) {
  const user = await requireUser("/messages");
  const { id } = await props.params;
  if (!UUID.test(id)) notFound();
  const sp = await props.searchParams;
  const supabase = await supabaseServer();
  const { data: conv } = await supabase.from("conversations").select("id, title, is_group, with_neo, created_at").eq("id", id).maybeSingle();
  if (!conv) notFound(); // not a member (row-level security) or doesn't exist
  const [{ data: people }, { data: msgs }, { data: atts }, { data: blocks }] = await Promise.all([
    supabase.rpc("conversation_people", { conv: id }),
    supabase.from("messages").select("id, sender_id, sender_is_staff, body, created_at, deleted_at, hidden_at").eq("conversation_id", id).order("id", { ascending: false }).limit(200),
    supabase.from("message_attachments").select("id, message_id, file_name, mime, bytes").eq("conversation_id", id),
    supabase.from("member_blocks").select("blocked_id"),
  ]);
  await supabase.rpc("mark_conversation_read", { conv: id });

  const P = new Map(((people ?? []) as Person[]).map((p) => [p.user_id, p]));
  const staff = isStaff(user);
  const others = ((people ?? []) as Person[]).filter((p) => p.user_id !== user.id && !p.left_at);
  const blocked = new Set(((blocks ?? []) as { blocked_id: string }[]).map((b) => b.blocked_id));
  const A = new Map<number, Att[]>();
  for (const a of (atts ?? []) as Att[]) A.set(a.message_id, [...(A.get(a.message_id) ?? []), a]);
  const messages = ((msgs ?? []) as Msg[]).reverse();
  const heading = conv.title ?? (conv.with_neo && !staff ? "NEO Consulting Group" : others.map((o) => o.display_name).join(", ") || "Conversation");
  const other1 = !conv.is_group && !conv.with_neo ? others[0] : undefined;
  const senderName = (m: Msg) => m.sender_is_staff ? "NEO Consulting Group" : m.sender_id === user.id ? "You" : P.get(m.sender_id ?? "")?.display_name ?? "Former member";
  const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);

  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <LiveUpdates conversationId={id} />
      <nav className="breadcrumbs"><Link href="/messages">← Messages</Link></nav>
      <div className="row spread">
        <div>
          <h1>{heading}</h1>
          <p className="muted">{conv.with_neo ? "Conversation with the NEO team." : conv.is_group ? `Group · ${others.length + 1} people: ${others.map((o) => o.display_name).join(", ")}` :
            other1 ? [other1.title, other1.organization].filter(Boolean).join(" · ") : ""}</p>
        </div>
        <div className="row">
          {other1 && (
            <form action={blockMember}>
              <input type="hidden" name="conversation_id" value={id} /><input type="hidden" name="user_id" value={other1.user_id} />
              {blocked.has(other1.user_id)
                ? <><input type="hidden" name="unblock" value="1" /><button className="btn secondary" type="submit">Unblock</button></>
                : <button className="btn secondary" type="submit">Block</button>}
            </form>
          )}
          {conv.is_group && <form action={leaveConversation}><input type="hidden" name="conversation_id" value={id} /><button className="btn secondary" type="submit">Leave group</button></form>}
        </div>
      </div>
      {sp.error && <p className="notice warn" role="alert">{String(sp.error)}</p>}
      {sp.reported && <p className="notice" role="status">Thanks. The NEO team will review the message you reported.</p>}
      {sp.blocked && <p className="notice" role="status">Blocked. Neither of you can message the other, and they won&apos;t find you in member search.</p>}
      {sp.unblocked && <p className="notice" role="status">Unblocked.</p>}
      <p className="muted">Messages here are private to the people in this conversation{conv.with_neo ? " and the NEO team" : ""}. NEO staff see a message only if someone reports it.</p>

      <ol className="list-plain stack" aria-label="Messages">
        {messages.length === 0 && <li className="muted">No messages yet.</li>}
        {messages.map((m) => (
          <li key={m.id} className="card" style={m.sender_id === user.id ? { borderLeft: "4px solid var(--blue, #134074)" } : undefined}>
            <div className="row spread"><strong>{senderName(m)}</strong><span className="cell-sub">{fmtDateTime(m.created_at)}</span></div>
            {m.deleted_at ? <p className="muted">Message deleted.</p> : m.hidden_at ? <p className="muted">Removed by a moderator.</p> : (
              <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}><LinkifiedText text={m.body} /></p>
            )}
            {(A.get(m.id) ?? []).map((a) => (
              <p key={a.id}><a href={`/api/messages/file/${a.id}`} rel="noopener">📎 {a.file_name}</a> <span className="cell-sub">{kb(a.bytes)}</span></p>
            ))}
            {!m.deleted_at && !m.hidden_at && (
              <details>
                <summary className="cell-sub">More</summary>
                {m.sender_id === user.id ? (
                  <form action={deleteMessage}><input type="hidden" name="conversation_id" value={id} /><input type="hidden" name="message_id" value={m.id} />
                    <button className="btn secondary" type="submit">Delete this message</button></form>
                ) : (
                  <form action={reportMessage} className="row"><input type="hidden" name="conversation_id" value={id} /><input type="hidden" name="message_id" value={m.id} />
                    <label className="sr-only" htmlFor={`r-${m.id}`}>What is wrong with this message?</label>
                    <input id={`r-${m.id}`} name="reason" required minLength={3} maxLength={1000} placeholder="What's wrong (spam, harassment…)?" />
                    <button className="btn secondary" type="submit">Report</button></form>
                )}
              </details>
            )}
          </li>
        ))}
      </ol>
      {other1 && blocked.has(other1.user_id) ? <p className="notice warn">You blocked this member. Unblock to send messages.</p> : <Composer conversationId={id} />}
    </div>
  );
}
