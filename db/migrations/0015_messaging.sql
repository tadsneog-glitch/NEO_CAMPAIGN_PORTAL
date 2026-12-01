-- Member messaging (owner decisions 2026-12-01):
--  * Members can message other members who opted in ("Let other members find and
--    message me", off by default) and can always message the NEO team.
--  * 1-to-1 and group conversations (up to 20 people), attachments, live updates,
--    opt-in email alerts (no message content in emails).
--  * Member-to-member conversations are private: staff can't read them. Staff see
--    NEO-team conversations, and the snapshot of a message someone reports.
-- All writes go through SECURITY DEFINER functions that enforce these rules; the
-- tables grant only SELECT (row-level security) to signed-in users.

alter table profiles add column messaging_discoverable boolean not null default false;
alter table notification_prefs add column message_emails boolean not null default false;

create table conversations (
  id uuid primary key default gen_random_uuid(),
  title text check (title is null or length(title) between 1 and 80),
  is_group boolean not null default false,
  with_neo boolean not null default false,          -- a member's conversation with the NEO team
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_message_at timestamptz
);
create table conversation_members (
  conversation_id uuid not null references conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  last_read_at timestamptz,
  last_emailed_at timestamptz,
  primary key (conversation_id, user_id)
);
create index conversation_members_user_idx on conversation_members (user_id) where left_at is null;
create table messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete set null,
  sender_is_staff boolean not null default false,  -- shown as "NEO Consulting Group"
  body text not null check (length(body) <= 4000),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,                          -- deleted by its sender (body cleared)
  hidden_at timestamptz                            -- hidden by a moderator (body cleared; kept in the report)
);
create index messages_conversation_idx on messages (conversation_id, id);
create index messages_sender_time_idx on messages (sender_id, created_at);
create table message_attachments (
  id bigint generated always as identity primary key,
  message_id bigint not null references messages(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  storage_path text not null unique,
  file_name text not null check (length(file_name) between 1 and 200),
  mime text not null,
  bytes integer not null check (bytes > 0 and bytes <= 10485760),
  created_at timestamptz not null default now()
);
create table member_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create table message_reports (
  id bigint generated always as identity primary key,
  message_id bigint references messages(id) on delete set null,
  conversation_id uuid references conversations(id) on delete set null,
  reporter_id uuid references auth.users(id) on delete set null,
  reason text not null check (length(reason) between 3 and 1000),
  snapshot jsonb not null,                         -- the reported message as it was (sender, time, text)
  status text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  created_at timestamptz not null default now(),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  note text
);
create table messaging_suspensions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reason text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- helpers
create or replace function public.is_conversation_member(conv uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from conversation_members m where m.conversation_id = conv and m.user_id = auth.uid() and m.left_at is null)
      or (has_role('editor') and exists (select 1 from conversations c where c.id = conv and c.with_neo));
$$;

create or replace function public.messaging_ready(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles p where p.user_id = uid and p.completed_at is not null)
     and not exists (select 1 from messaging_suspensions s where s.user_id = uid);
$$;

create or replace function public.blocked_between(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from member_blocks where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a));
$$;

-- ---------------------------------------------------------------- reads
/** Members who opted in to be found (never email). Requires a completed profile. */
create or replace function public.member_directory(q text default '') returns table
  (user_id uuid, full_name text, title text, organization text, job_role text, state text)
language sql stable security definer set search_path = public as $$
  select p.user_id, p.full_name, p.title, case when p.independent then 'Independent' else p.organization end, p.job_role, p.state
  from profiles p
  where auth.uid() is not null and messaging_ready(auth.uid())
    and p.user_id <> auth.uid() and p.messaging_discoverable and p.completed_at is not null
    and not exists (select 1 from messaging_suspensions s where s.user_id = p.user_id)
    and not blocked_between(auth.uid(), p.user_id)
    and (coalesce(q, '') = '' or p.full_name ilike '%' || q || '%' or p.organization ilike '%' || q || '%' or p.title ilike '%' || q || '%')
  order by p.full_name limit 50;
$$;

/** People in a conversation the caller can see (names only; staff shown as the NEO team). */
create or replace function public.conversation_people(conv uuid) returns table
  (user_id uuid, display_name text, title text, organization text, is_staff boolean, left_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.user_id,
         case when exists (select 1 from user_roles r where r.user_id = m.user_id and r.role in ('editor', 'admin')) and c.with_neo
              then 'NEO Consulting Group' else coalesce(p.full_name, 'Member') end,
         p.title, case when p.independent then 'Independent' else p.organization end,
         exists (select 1 from user_roles r where r.user_id = m.user_id and r.role in ('editor', 'admin')),
         m.left_at
  from conversation_members m join conversations c on c.id = m.conversation_id left join profiles p on p.user_id = m.user_id
  where m.conversation_id = conv and is_conversation_member(conv);
$$;

/** The caller's conversations (staff also see every NEO-team conversation), newest first. */
create or replace function public.my_inbox() returns table
  (conversation_id uuid, title text, is_group boolean, with_neo boolean, last_message_at timestamptz, created_at timestamptz,
   unread integer, preview text, people text, i_am_member boolean)
language sql stable security definer set search_path = public as $$
  with mine as (
    select c.id, c.title, c.is_group, c.with_neo, c.last_message_at, c.created_at, m.last_read_at, true as member
    from conversations c join conversation_members m on m.conversation_id = c.id and m.user_id = auth.uid() and m.left_at is null
    union all
    select c.id, c.title, c.is_group, c.with_neo, c.last_message_at, c.created_at, null::timestamptz, false
    from conversations c
    where c.with_neo and has_role('editor')
      and not exists (select 1 from conversation_members m where m.conversation_id = c.id and m.user_id = auth.uid() and m.left_at is null)
  )
  select x.id, x.title, x.is_group, x.with_neo, x.last_message_at, x.created_at,
    (select count(*)::int from messages mm where mm.conversation_id = x.id and mm.sender_id is distinct from auth.uid()
       and mm.created_at > coalesce(x.last_read_at, '-infinity'::timestamptz)),
    (select case when mm.deleted_at is not null then '(message deleted)' when mm.hidden_at is not null then '(removed by a moderator)'
            else left(mm.body, 140) end from messages mm where mm.conversation_id = x.id order by mm.id desc limit 1),
    (select string_agg(distinct case when x.with_neo and exists (select 1 from user_roles r where r.user_id = m.user_id and r.role in ('editor', 'admin'))
                                 then 'NEO Consulting Group' else coalesce(p.full_name, 'Member') end, ', ')
       from conversation_members m left join profiles p on p.user_id = m.user_id
       where m.conversation_id = x.id and m.user_id <> auth.uid() and m.left_at is null),
    x.member
  from mine x
  where auth.uid() is not null
  order by coalesce(x.last_message_at, x.created_at) desc
  limit 200;
$$;

-- ---------------------------------------------------------------- writes
/**
 * Start (or reuse) a conversation. with_neo: the caller and the NEO team (no other
 * members). Otherwise 1–19 other members, each of whom opted in to messaging and
 * hasn't blocked (or been blocked by) the caller. A 1-to-1 conversation with the
 * same person, or the caller's NEO conversation, is reused.
 */
create or replace function public.start_conversation(member_ids uuid[], conv_title text default null, with_neo boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); others uuid[]; conv uuid; t uuid;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not messaging_ready(me) then raise exception 'Complete your profile to use messages.'; end if;
  others := array(select distinct x from unnest(coalesce(member_ids, '{}')) x where x is not null and x <> me);
  if with_neo then
    if cardinality(others) > 0 then raise exception 'A conversation with the NEO team is just you and the team.'; end if;
    select c.id into conv from conversations c join conversation_members m on m.conversation_id = c.id
      where c.with_neo and m.user_id = me and m.left_at is null order by c.created_at limit 1;
    if conv is not null then return conv; end if;
    insert into conversations (title, is_group, with_neo, created_by) values (null, false, true, me) returning id into conv;
    insert into conversation_members (conversation_id, user_id, last_read_at) values (conv, me, now());
    return conv;
  end if;
  if cardinality(others) < 1 then raise exception 'Choose at least one member.'; end if;
  if cardinality(others) > 19 then raise exception 'A group can have at most 20 people.'; end if;
  foreach t in array others loop
    if not exists (select 1 from profiles p where p.user_id = t and p.messaging_discoverable and p.completed_at is not null)
       or exists (select 1 from messaging_suspensions s where s.user_id = t)
       or blocked_between(me, t) then
      raise exception 'One or more of these members can''t be messaged.';
    end if;
  end loop;
  if cardinality(others) = 1 and conv_title is null then
    select c.id into conv from conversations c
      where not c.is_group and not c.with_neo
        and exists (select 1 from conversation_members m where m.conversation_id = c.id and m.user_id = me and m.left_at is null)
        and exists (select 1 from conversation_members m where m.conversation_id = c.id and m.user_id = others[1] and m.left_at is null)
      limit 1;
    if conv is not null then return conv; end if;
  end if;
  insert into conversations (title, is_group, with_neo, created_by)
    values (nullif(trim(conv_title), ''), cardinality(others) > 1 or nullif(trim(conv_title), '') is not null, false, me) returning id into conv;
  insert into conversation_members (conversation_id, user_id, last_read_at) values (conv, me, now());
  insert into conversation_members (conversation_id, user_id) select conv, x from unnest(others) x;
  return conv;
end $$;

/** Send a message. Enforces membership, suspension, blocks (1-to-1) and rate limits. */
create or replace function public.send_message(conv uuid, msg text) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c conversations; staff boolean; body text := trim(coalesce(msg, '')); id bigint; other uuid;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select * into c from conversations where conversations.id = conv;
  if c.id is null or not is_conversation_member(conv) then raise exception 'Conversation not found.'; end if;
  staff := c.with_neo and has_role('editor');
  if not staff and not messaging_ready(me) then raise exception 'Messaging is not available for your account.'; end if;
  if length(body) = 0 then raise exception 'Write a message.'; end if;
  if length(body) > 4000 then raise exception 'Messages can be at most 4,000 characters.'; end if;
  if not c.is_group and not c.with_neo then
    select m.user_id into other from conversation_members m where m.conversation_id = conv and m.user_id <> me limit 1;
    if other is not null and blocked_between(me, other) then raise exception 'You can''t message this member.'; end if;
  end if;
  if (select count(*) from messages where sender_id = me and created_at > now() - interval '1 minute') >= 20
     or (select count(*) from messages where sender_id = me and created_at > now() - interval '1 day') >= 500 then
    raise exception 'You''re sending messages too quickly. Please wait a moment.';
  end if;
  if staff then
    insert into conversation_members (conversation_id, user_id, last_read_at) values (conv, me, now())
      on conflict (conversation_id, user_id) do update set left_at = null;
  end if;
  insert into messages (conversation_id, sender_id, sender_is_staff, body) values (conv, me, staff, body) returning messages.id into id;
  update conversations set last_message_at = now() where conversations.id = conv;
  update conversation_members set last_read_at = now() where conversation_id = conv and user_id = me;
  return id;
end $$;

/** Register an uploaded file on the caller's own recent message (path must be inside the conversation's folder). */
create or replace function public.add_message_attachment(msg_id bigint, path text, name text, mime_type text, size_bytes integer)
returns bigint language plpgsql security definer set search_path = public as $$
declare m messages; id bigint;
begin
  select * into m from messages where messages.id = msg_id;
  if m.id is null or m.sender_id is distinct from auth.uid() or m.created_at < now() - interval '10 minutes' or m.deleted_at is not null then
    raise exception 'Message not found.';
  end if;
  if split_part(path, '/', 1) <> m.conversation_id::text then raise exception 'Bad file path.'; end if;
  insert into message_attachments (message_id, conversation_id, storage_path, file_name, mime, bytes)
    values (msg_id, m.conversation_id, path, name, mime_type, size_bytes) returning message_attachments.id into id;
  return id;
end $$;

create or replace function public.mark_conversation_read(conv uuid) returns void
language sql security definer set search_path = public as $$
  update conversation_members set last_read_at = now() where conversation_id = conv and user_id = auth.uid();
$$;

create or replace function public.leave_conversation(conv uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from conversations where id = conv and is_group) then raise exception 'Only group conversations can be left.'; end if;
  update conversation_members set left_at = now() where conversation_id = conv and user_id = auth.uid() and left_at is null;
end $$;

/** The sender deletes their own message: text and attachments are removed (the row remains as "deleted"). */
create or replace function public.delete_my_message(msg_id bigint) returns text[]
language plpgsql security definer set search_path = public as $$
declare paths text[];
begin
  if not exists (select 1 from messages where id = msg_id and sender_id = auth.uid() and deleted_at is null) then raise exception 'Message not found.'; end if;
  select coalesce(array_agg(storage_path), '{}') into paths from message_attachments where message_id = msg_id;
  delete from message_attachments where message_id = msg_id;
  update messages set body = '', deleted_at = now() where id = msg_id;
  return paths;  -- the server removes these files from storage
end $$;

create or replace function public.block_member(target uuid) returns void
language sql security definer set search_path = public as $$
  insert into member_blocks (blocker_id, blocked_id) select auth.uid(), target where auth.uid() is not null and target <> auth.uid()
  on conflict do nothing;
$$;
create or replace function public.unblock_member(target uuid) returns void
language sql security definer set search_path = public as $$
  delete from member_blocks where blocker_id = auth.uid() and blocked_id = target;
$$;

/** Report a message: staff receive a snapshot of it (they can't otherwise read member conversations). */
create or replace function public.report_message(msg_id bigint, why text) returns bigint
language plpgsql security definer set search_path = public as $$
declare m messages; id bigint;
begin
  select * into m from messages where messages.id = msg_id;
  if m.id is null or not is_conversation_member(m.conversation_id) then raise exception 'Message not found.'; end if;
  if length(trim(coalesce(why, ''))) < 3 then raise exception 'Say briefly what is wrong.'; end if;
  if (select count(*) from message_reports where reporter_id = auth.uid() and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many reports today.';
  end if;
  insert into message_reports (message_id, conversation_id, reporter_id, reason, snapshot)
  values (msg_id, m.conversation_id, auth.uid(), left(trim(why), 1000), jsonb_build_object(
    'sender_id', m.sender_id, 'sender_name', (select full_name from profiles where user_id = m.sender_id),
    'sent_at', m.created_at, 'body', m.body,
    'attachments', (select coalesce(jsonb_agg(jsonb_build_object('file_name', a.file_name, 'mime', a.mime, 'bytes', a.bytes)), '[]') from message_attachments a where a.message_id = msg_id)))
  returning message_reports.id into id;
  return id;
end $$;

/** Moderation (editors/admins): hide a message (text cleared; the report keeps its snapshot). */
create or replace function public.moderate_hide_message(msg_id bigint, why text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('editor') then raise exception 'Staff only.'; end if;
  update messages set body = '', hidden_at = now() where id = msg_id;
  update message_reports set status = 'actioned', resolved_by = auth.uid(), resolved_at = now(), note = left(why, 1000)
    where message_id = msg_id and status = 'open';
  insert into audit_events (actor, action, target, detail) values (auth.uid(), 'message.hide', 'message:' || msg_id, jsonb_build_object('reason', why));
end $$;
create or replace function public.moderate_suspend_member(target uuid, why text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('editor') then raise exception 'Staff only.'; end if;
  insert into messaging_suspensions (user_id, reason, created_by) values (target, left(why, 1000), auth.uid())
    on conflict (user_id) do update set reason = excluded.reason, created_by = excluded.created_by, created_at = now();
  insert into audit_events (actor, action, target, detail) values (auth.uid(), 'messaging.suspend', 'user:' || target, jsonb_build_object('reason', why));
end $$;
create or replace function public.moderate_unsuspend_member(target uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('editor') then raise exception 'Staff only.'; end if;
  delete from messaging_suspensions where user_id = target;
  insert into audit_events (actor, action, target, detail) values (auth.uid(), 'messaging.unsuspend', 'user:' || target, '{}');
end $$;
create or replace function public.moderate_dismiss_report(report_id bigint, why text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('editor') then raise exception 'Staff only.'; end if;
  update message_reports set status = 'dismissed', resolved_by = auth.uid(), resolved_at = now(), note = left(why, 1000) where id = report_id;
end $$;

-- ---------------------------------------------------------------- access control
do $$
declare t text;
begin
  foreach t in array array['conversations','conversation_members','messages','message_attachments','member_blocks','message_reports','messaging_suspensions']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;
create policy member_read on conversations for select to authenticated using (is_conversation_member(id));
create policy member_read on conversation_members for select to authenticated using (is_conversation_member(conversation_id));
create policy member_read on messages for select to authenticated using (is_conversation_member(conversation_id));
create policy member_read on message_attachments for select to authenticated using (is_conversation_member(conversation_id));
create policy own_blocks on member_blocks for select to authenticated using (blocker_id = auth.uid());
create policy staff_read on message_reports for select to authenticated using (has_role('editor'));
create policy staff_read on messaging_suspensions for select to authenticated using (has_role('editor') or user_id = auth.uid());
grant select on conversations, conversation_members, messages, message_attachments, member_blocks, message_reports, messaging_suspensions to authenticated;

do $$
declare f text;
begin
  foreach f in array array['is_conversation_member(uuid)','messaging_ready(uuid)','blocked_between(uuid,uuid)','member_directory(text)','my_inbox()',
    'conversation_people(uuid)','start_conversation(uuid[],text,boolean)','send_message(uuid,text)',
    'add_message_attachment(bigint,text,text,text,integer)','mark_conversation_read(uuid)','leave_conversation(uuid)',
    'delete_my_message(bigint)','block_member(uuid)','unblock_member(uuid)','report_message(bigint,text)',
    'moderate_hide_message(bigint,text)','moderate_suspend_member(uuid,text)','moderate_unsuspend_member(uuid)','moderate_dismiss_report(bigint,text)']
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Attachments: private bucket; members of a conversation can read/write under <conversation-id>/…
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('message-files', 'message-files', false, 10485760, array[
  'application/pdf', 'image/webp', 'image/png', 'image/jpeg', 'text/plain', 'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create policy message_files_read on storage.objects for select to authenticated
  using (bucket_id = 'message-files' and is_conversation_member(((storage.foldername(name))[1])::uuid));
create policy message_files_write on storage.objects for insert to authenticated
  with check (bucket_id = 'message-files' and is_conversation_member(((storage.foldername(name))[1])::uuid));
create policy message_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'message-files' and (owner = auth.uid() or owner_id = auth.uid()::text));

-- Live updates (Supabase Realtime respects the read policies above).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    execute 'alter publication supabase_realtime add table messages';
  end if;
end $$;

insert into job_schedules (job, cron) values ('message-email-alerts', '*/10 * * * *') on conflict (job) do nothing;
