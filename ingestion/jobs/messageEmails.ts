/**
 * Opt-in email alerts for new messages (every 10 minutes on the worker).
 *  - Only members who turned on "Email me when I have new messages".
 *  - The email says how many new messages are waiting and links to /messages.
 *    It never includes message text, sender names or attachments.
 *  - At most one email per member per hour; each message triggers at most one alert.
 *  - Messages younger than 5 minutes wait (the member may read them in the app).
 *  - Inactive until SMTP is configured (SMTP_URL, MAIL_FROM); nothing is faked.
 */
import type postgres from "postgres";
import nodemailer from "nodemailer";

export type Mailer = (to: string, subject: string, text: string) => Promise<void>;

export function smtpMailer(): Mailer | null {
  const url = process.env.SMTP_URL, from = process.env.MAIL_FROM;
  if (!url || !from) return null;
  const transport = nodemailer.createTransport(url);
  return async (to, subject, text) => { await transport.sendMail({ from, to, subject, text }); };
}

export async function sendMessageAlerts(sql: postgres.Sql, opts: { mailer?: Mailer | null; siteUrl?: string } = {}) {
  const mailer = opts.mailer === undefined ? smtpMailer() : opts.mailer;
  if (!mailer) return { sent: 0, skipped: "SMTP not configured" };
  const site = (opts.siteUrl ?? process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const due = await sql<{ user_id: string; email: string; n: number }[]>`
    select u.id user_id, u.email, count(m.id)::int n
    from conversation_members cm
    join notification_prefs np on np.user_id = cm.user_id and np.message_emails
    join auth.users u on u.id = cm.user_id and u.email is not null
    join messages m on m.conversation_id = cm.conversation_id and m.sender_id is distinct from cm.user_id
      and m.deleted_at is null and m.hidden_at is null
      and m.created_at > coalesce(cm.last_read_at, cm.joined_at)
      and m.created_at > coalesce(cm.last_emailed_at, '-infinity'::timestamptz)
      and m.created_at < now() - interval '5 minutes'
    where cm.left_at is null
      and not exists (select 1 from conversation_members x where x.user_id = cm.user_id and x.last_emailed_at > now() - interval '1 hour')
    group by u.id, u.email`;
  let sent = 0;
  for (const d of due) {
    const text = `You have ${d.n} new message${d.n === 1 ? "" : "s"} on the NEO Campaign Portal.\n\nRead ${d.n === 1 ? "it" : "them"}: ${site}/messages\n\nYou're getting this because you turned on message emails. Turn them off any time in your account preferences: ${site}/account\n`;
    await mailer(d.email, `You have ${d.n} new message${d.n === 1 ? "" : "s"}`, text);
    await sql`update conversation_members set last_emailed_at = now() where user_id = ${d.user_id} and left_at is null`;
    sent++;
  }
  return { sent };
}
