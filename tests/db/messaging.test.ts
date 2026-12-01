import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { ADMIN_URL, as, freshDatabase } from "./helpers";
import { sendMessageAlerts } from "@/ingestion/jobs/messageEmails";

describe.skipIf(!ADMIN_URL)("member messaging: privacy and safety rules", () => {
  let sql: postgres.Sql; let drop: () => Promise<void>;
  const ana = randomUUID(), ben = randomUUID(), cal = randomUUID(), dee = randomUUID(), staff = randomUUID(), newbie = randomUUID();
  // Runs as a signed-in user (Supabase 'authenticated' role) and COMMITS, so later steps see the result.
  const user = (id: string) => ({
    rpc: <T = unknown>(q: (tx: postgres.TransactionSql) => Promise<T>) => sql.begin(async (tx) => {
      await tx.unsafe("set local role authenticated");
      await tx`select set_config('request.jwt.claim.sub', ${id}, true)`;
      return q(tx);
    }) as Promise<T>,
  });

  beforeAll(async () => {
    ({ sql, drop } = await freshDatabase());
    for (const [id, name, findable] of [[ana, "Ana Adams", true], [ben, "Ben Brown", true], [cal, "Cal Cruz", false], [dee, "Dee Diaz", true], [staff, "Sam Staff", false]] as const) {
      await sql`insert into auth.users (id, email) values (${id}, ${name.toLowerCase().replace(" ", ".") + "@example.test"})`;
      await sql`insert into profiles (user_id, full_name, job_role, organization, country, state, interests, messaging_discoverable)
        values (${id}, ${name}, 'hr', 'Demo Org', 'US', 'OH', '{organizing}', ${findable})`;
    }
    await sql`insert into auth.users (id, email) values (${newbie}, 'newbie@example.test')`; // no completed profile
    await sql`insert into user_roles (user_id, role) values (${staff}, 'editor')`;
  });
  afterAll(async () => { await drop?.(); });

  let ab: string;
  it("the directory lists only members who opted in (never email), and only to members with a profile", async () => {
    const dir = await user(ana).rpc((tx) => tx`select * from member_directory('')`);
    expect(dir.map((r) => r.full_name)).toEqual(["Ben Brown", "Dee Diaz"]); // Cal didn't opt in; Ana isn't listed to herself
    expect(Object.keys(dir[0])).not.toContain("email");
    expect(await user(newbie).rpc((tx) => tx`select * from member_directory('')`)).toEqual([]);
    await expect(as(sql, "anon", null, (tx) => tx`select * from member_directory('')`)).rejects.toThrow();
  });

  it("starts a 1-to-1 conversation only with an opted-in member, and reuses it", async () => {
    [{ id: ab }] = await user(ana).rpc((tx) => tx`select start_conversation(array[${ben}]::uuid[]) id`);
    const [{ id: again }] = await user(ana).rpc((tx) => tx`select start_conversation(array[${ben}]::uuid[]) id`);
    expect(again).toBe(ab);
    await expect(user(ana).rpc((tx) => tx`select start_conversation(array[${cal}]::uuid[])`)).rejects.toThrow(/can't be messaged/);
    await expect(user(newbie).rpc((tx) => tx`select start_conversation(array[${ben}]::uuid[])`)).rejects.toThrow(/Complete your profile/);
  });

  it("only conversation members can read it; staff can't read member-to-member conversations", async () => {
    await user(ana).rpc((tx) => tx`select send_message(${ab}, 'Hello Ben')`);
    expect((await user(ben).rpc((tx) => tx`select body from messages where conversation_id = ${ab}`)).map((r) => r.body)).toEqual(["Hello Ben"]);
    expect(await user(dee).rpc((tx) => tx`select * from messages where conversation_id = ${ab}`)).toEqual([]);
    expect(await user(staff).rpc((tx) => tx`select * from messages where conversation_id = ${ab}`)).toEqual([]);
    expect(await user(staff).rpc((tx) => tx`select * from conversations where id = ${ab}`)).toEqual([]);
    await expect(user(dee).rpc((tx) => tx`select send_message(${ab}, 'intruding')`)).rejects.toThrow(/not found/);
    // No direct writes, even for members.
    await expect(user(ana).rpc((tx) => tx`insert into messages (conversation_id, sender_id, body) values (${ab}, ${ana}, 'x')`)).rejects.toThrow();
    await expect(user(ana).rpc((tx) => tx`update messages set body = 'edited' where conversation_id = ${ab}`)).rejects.toThrow();
  });

  it("people in a conversation see names (not emails); outsiders see nothing", async () => {
    const ppl = await user(ben).rpc((tx) => tx`select display_name from conversation_people(${ab}) order by 1`);
    expect(ppl.map((p) => p.display_name)).toEqual(["Ana Adams", "Ben Brown"]);
    expect(await user(dee).rpc((tx) => tx`select * from conversation_people(${ab})`)).toEqual([]);
  });

  it("every member can talk to the NEO team; staff see and answer as 'NEO Consulting Group'", async () => {
    const [{ id: neo }] = await user(cal).rpc((tx) => tx`select start_conversation('{}'::uuid[], null, true) id`); // Cal isn't findable, but can reach NEO
    await user(cal).rpc((tx) => tx`select send_message(${neo}, 'Question about a petition')`);
    expect((await user(staff).rpc((tx) => tx`select body from messages where conversation_id = ${neo}`)).map((r) => r.body)).toEqual(["Question about a petition"]);
    await user(staff).rpc((tx) => tx`select send_message(${neo}, 'Happy to help')`);
    const [m] = await user(cal).rpc((tx) => tx`select sender_is_staff from messages where conversation_id = ${neo} and body = 'Happy to help'`);
    expect(m.sender_is_staff).toBe(true);
    const ppl = await user(cal).rpc((tx) => tx`select display_name from conversation_people(${neo}) where is_staff`);
    expect(ppl.map((p) => p.display_name)).toEqual(["NEO Consulting Group"]);
    expect(await user(ana).rpc((tx) => tx`select * from messages where conversation_id = ${neo}`)).toEqual([]);
  });

  it("blocking stops 1-to-1 messages both ways and hides the member from the directory", async () => {
    await user(ben).rpc((tx) => tx`select block_member(${ana})`);
    await expect(user(ana).rpc((tx) => tx`select send_message(${ab}, 'still there?')`)).rejects.toThrow(/can't message/);
    await expect(user(ben).rpc((tx) => tx`select send_message(${ab}, 'bye')`)).rejects.toThrow(/can't message/);
    expect((await user(ana).rpc((tx) => tx`select full_name from member_directory('')`)).map((r) => r.full_name)).toEqual(["Dee Diaz"]);
    await user(ben).rpc((tx) => tx`select unblock_member(${ana})`);
    await user(ana).rpc((tx) => tx`select send_message(${ab}, 'thanks')`);
  });

  it("groups: up to 20 people; leaving stops access", async () => {
    const [{ id: g }] = await user(ana).rpc((tx) => tx`select start_conversation(array[${ben}, ${dee}]::uuid[], 'Ohio HR') id`);
    await user(dee).rpc((tx) => tx`select send_message(${g}, 'hi all')`);
    expect((await user(ben).rpc((tx) => tx`select count(*)::int n from messages where conversation_id = ${g}`))[0].n).toBe(1);
    await user(dee).rpc((tx) => tx`select leave_conversation(${g})`);
    expect(await user(dee).rpc((tx) => tx`select * from messages where conversation_id = ${g}`)).toEqual([]);
    await expect(user(ana).rpc((tx) => tx`select leave_conversation(${ab})`)).rejects.toThrow(/Only group/);
    const many = Array.from({ length: 20 }, () => randomUUID());
    await expect(user(ana).rpc((tx) => tx`select start_conversation(${many}::uuid[])`)).rejects.toThrow(/at most 20/);
  });

  it("rate limit: 20 messages a minute", async () => {
    const [{ id: ad }] = await user(ana).rpc((tx) => tx`select start_conversation(array[${dee}]::uuid[]) id`);
    const [{ n: already }] = await sql`select count(*)::int n from messages where sender_id = ${ana} and created_at > now() - interval '1 minute'`;
    for (let i = already; i < 20; i++) await user(ana).rpc((tx) => tx`select send_message(${ad}, ${`m${i}`})`);
    await expect(user(ana).rpc((tx) => tx`select send_message(${ad}, 'one too many')`)).rejects.toThrow(/too quickly/);
    await sql`update messages set created_at = created_at - interval '2 minutes' where sender_id = ${ana}`; // let later tests send again
  });

  it("members delete their own messages; reports give staff a snapshot; moderators hide and suspend", async () => {
    const [{ id }] = await user(ana).rpc((tx) => tx`select id from messages where conversation_id = ${ab} and body = 'thanks'`);
    await expect(user(ben).rpc((tx) => tx`select delete_my_message(${id})`)).rejects.toThrow(/not found/);
    const [{ id: rid }] = await user(ben).rpc((tx) => tx`select report_message(${id}, 'Spam') id`);
    expect(await user(ana).rpc((tx) => tx`select * from message_reports`)).toEqual([]);
    const [rep] = await user(staff).rpc((tx) => tx`select snapshot from message_reports where id = ${rid}`);
    expect(rep.snapshot).toMatchObject({ body: "thanks", sender_name: "Ana Adams" });
    await expect(user(ben).rpc((tx) => tx`select moderate_hide_message(${id}, 'x')`)).rejects.toThrow(/Staff only/);
    await user(staff).rpc((tx) => tx`select moderate_hide_message(${id}, 'Spam confirmed')`);
    const [m] = await sql`select body, hidden_at from messages where id = ${id}`;
    expect(m.body).toBe(""); expect(m.hidden_at).not.toBeNull();
    await user(staff).rpc((tx) => tx`select moderate_suspend_member(${ana}, 'Repeated spam')`);
    await expect(user(ana).rpc((tx) => tx`select send_message(${ab}, 'again')`)).rejects.toThrow(/not available/);
    expect((await user(ben).rpc((tx) => tx`select full_name from member_directory('')`)).map((r) => r.full_name)).toEqual(["Dee Diaz"]); // suspended members aren't listed
    await user(staff).rpc((tx) => tx`select moderate_unsuspend_member(${ana})`);
    const [{ id: own }] = await user(ana).rpc((tx) => tx`select send_message(${ab}, 'oops') id`);
    await user(ana).rpc((tx) => tx`select delete_my_message(${own})`);
    const [d] = await sql`select body, deleted_at from messages where id = ${own}`;
    expect(d.body).toBe(""); expect(d.deleted_at).not.toBeNull();
  });

  it("attachments: only registered by the sender, only inside the conversation's folder; storage is members-only", async () => {
    const [{ id: mid }] = await user(ana).rpc((tx) => tx`select send_message(${ab}, 'see attached') id`);
    await expect(user(ben).rpc((tx) => tx`select add_message_attachment(${mid}, ${`${ab}/x/a.pdf`}, 'a.pdf', 'application/pdf', 10)`)).rejects.toThrow(/not found/);
    await expect(user(ana).rpc((tx) => tx`select add_message_attachment(${mid}, ${`${randomUUID()}/x/a.pdf`}, 'a.pdf', 'application/pdf', 10)`)).rejects.toThrow(/Bad file path/);
    await user(ana).rpc((tx) => tx`select add_message_attachment(${mid}, ${`${ab}/f1/a.pdf`}, 'a.pdf', 'application/pdf', 10)`);
    expect((await user(ben).rpc((tx) => tx`select file_name from message_attachments where conversation_id = ${ab}`)).map((r) => r.file_name)).toEqual(["a.pdf"]);
    expect(await user(dee).rpc((tx) => tx`select * from message_attachments where conversation_id = ${ab}`)).toEqual([]);
    // Storage policies (the bucket checks conversation membership from the path).
    await sql`insert into storage.objects (bucket_id, name, owner) values ('message-files', ${`${ab}/f1/a.pdf`}, ${ana})`;
    expect((await user(ben).rpc((tx) => tx`select name from storage.objects where bucket_id = 'message-files'`)).length).toBe(1);
    expect(await user(dee).rpc((tx) => tx`select name from storage.objects where bucket_id = 'message-files'`)).toEqual([]);
    await expect(user(dee).rpc((tx) => tx`insert into storage.objects (bucket_id, name, owner) values ('message-files', ${`${ab}/evil/x.pdf`}, ${dee})`)).rejects.toThrow(/row-level security/);
  });

  it("the inbox lists the caller's conversations with unread counts; staff also see the NEO inbox", async () => {
    const ben_inbox = await user(ben).rpc((tx) => tx`select * from my_inbox()`);
    const one = ben_inbox.find((r) => r.conversation_id === ab)!;
    expect(one.people).toBe("Ana Adams");
    expect(one.unread).toBeGreaterThan(0);
    await user(ben).rpc((tx) => tx`select mark_conversation_read(${ab})`);
    expect((await user(ben).rpc((tx) => tx`select unread from my_inbox() where conversation_id = ${ab}`))[0].unread).toBe(0);
    const staffInbox = await user(staff).rpc((tx) => tx`select with_neo, people from my_inbox()`);
    expect(staffInbox.every((r) => r.with_neo)).toBe(true); // staff never see member-to-member conversations
    expect(staffInbox.map((r) => r.people)).toContain("Cal Cruz");
    expect((await user(dee).rpc((tx) => tx`select * from my_inbox() where conversation_id = ${ab}`))).toEqual([]);
  });

  it("email alerts: opt-in only, no message content, once per message, at most hourly", async () => {
    const sent: { to: string; subject: string; text: string }[] = [];
    const mailer = async (to: string, subject: string, text: string) => { sent.push({ to, subject, text }); };
    const [{ id: bd }] = await user(ben).rpc((tx) => tx`select start_conversation(array[${dee}]::uuid[]) id`);
    await user(ben).rpc((tx) => tx`select send_message(${bd}, 'Confidential: our counter-proposal is 3%')`);
    await sql`update messages set created_at = now() - interval '10 minutes' where conversation_id = ${bd}`;
    await sql`update conversation_members set joined_at = now() - interval '20 minutes' where conversation_id = ${bd}`;
    expect((await sendMessageAlerts(sql, { mailer, siteUrl: "https://portal.example" })).sent).toBe(0); // Dee hasn't opted in
    await sql`insert into notification_prefs (user_id, message_emails) values (${dee}, true) on conflict (user_id) do update set message_emails = true`;
    expect((await sendMessageAlerts(sql, { mailer, siteUrl: "https://portal.example" })).sent).toBe(1);
    expect(sent[0].to).toBe("dee.diaz@example.test");
    expect(sent[0].text).toContain("https://portal.example/messages");
    expect(sent[0].text + sent[0].subject).not.toMatch(/counter-proposal|3%|Ben/); // never message text or sender
    expect((await sendMessageAlerts(sql, { mailer })).sent).toBe(0); // not again for the same message, and not within the hour
    expect((await sendMessageAlerts(sql, { mailer: null })).skipped).toMatch(/SMTP not configured/);
  });
});
