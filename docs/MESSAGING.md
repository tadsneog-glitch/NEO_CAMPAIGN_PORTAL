# Member messaging

Owner decisions (2026-12-01):
- **Who can talk:** members can message any member who opted in, and can always message the NEO team.
- **Features:** 1-to-1 and group conversations, file attachments, live updates, and opt-in email alerts.

## Privacy model
- **Findability.** "Let other members find and message me" (`profiles.messaging_discoverable`) is **off by default**.
  - Only opted-in members appear in member search (`member_directory()`), and only to signed-in members with a completed profile.
  - Search shows name, title, organization, role and state, **never email**.
  - There is no public member directory.
- **Private conversations.** Member-to-member conversations can be read only by their members. **NEO staff cannot read them.**
  - Staff see conversations with the NEO team.
  - For anything else, staff see only the **snapshot** of a message someone reported.
- **NEO team conversations.** Every member can start a conversation with the NEO team. Staff replies show as "NEO Consulting Group".
- **Database-enforced rules.** Every write goes through `SECURITY DEFINER` database functions: `start_conversation`, `send_message`, `add_message_attachment`, `delete_my_message`, `block_member`, `report_message` and the moderation functions. The tables grant signed-in users **read only**, under row-level security, so the rules can't be bypassed from the browser.
- **Email alerts** say only how many new messages are waiting, with a link. They never include message text, sender or files.

## Safety
- **Blocking:** stops 1-to-1 messages both ways and hides each member from the other's search.
- **Rate limits:** 20 messages a minute and 500 a day per member; 20 reports a day; 30 file uploads an hour.
- **Deleting:** members delete their own messages; the text and files are removed.
- **Reports and moderation** (Admin → Message reports): staff can hide a message (text cleared for everyone) or suspend a member's messaging. Every action is logged in `audit_events`.
- **Suspended members** can't send messages and don't appear in search.

## Attachments (`lib/messages/files.ts`)
- **What's accepted:** PDF, Word (.docx), Excel (.xlsx), JPEG/PNG/WebP and text/CSV, **up to 10 MB**. The type is decided from the file's **contents**, never its name.
- **Checks:**
  - images are fully re-encoded to WebP, which drops EXIF/GPS;
  - Office files must be real OOXML packages, and **macros are refused**;
  - text must be valid UTF-8 without control bytes.
- **Refused:** everything else, including executables, HTML, SVG, zip archives and disguised files.
- **No antivirus scanning** is done. Downloads always come through a 60-second, members-only signed link that forces a download.
- **Storage:** the private bucket `message-files`, path `<conversation-id>/<random>/<name>`. Storage rules allow reading and uploading only for members of that conversation.

## Live updates
Supabase Realtime streams new rows in `messages` (migration 0015 adds the table to the `supabase_realtime` publication). Realtime applies the same read rules, so members only receive their own conversations. Pages refresh when a message arrives.

## Email alerts: setup needed
- **Job:** `message-email-alerts` runs on the worker every 10 minutes.
  - It covers only members who turned on "Email me when I have new messages".
  - It sends at most one email per member per hour, never twice for the same message, and waits 5 minutes after a message arrives.
- **It stays inactive until outgoing email is configured.** Set both variables on the **worker** service in Render:
  - `SMTP_URL`, for example `smtps://USER:PASSWORD@smtp.example.com:465`. Use the same SMTP account you set up as Supabase's custom email sender; you'll need one anyway before launch.
  - `MAIL_FROM`, for example `NEO Campaign Portal <notifications@neoconsultinggroup.org>`.

## Tests
- **`tests/db/messaging.test.ts`:** search opt-in and no email; 1-to-1 reuse; outsiders and staff can't read member conversations; no direct writes; NEO conversations; blocking; groups and leaving; the rate limit; delete, report, hide and suspend; attachment and storage rules; the inbox; email alerts (opt-in, no content, once, hourly).
- **`tests/message-files.test.ts`:** accepted types, image re-encoding with EXIF removed, refusal of executables, HTML, SVG, archives, macros and disguised files, and safe file names.
