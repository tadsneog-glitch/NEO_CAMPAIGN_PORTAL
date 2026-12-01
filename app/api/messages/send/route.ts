import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getSessionUser } from "@/lib/auth/session";
import { sameOrigin } from "@/lib/auth/sameOrigin";
import { supabaseServer } from "@/lib/supabase/server";
import { authConfigured } from "@/lib/supabase/config";
import { allow } from "@/lib/rateLimit";
import { AttachmentError, checkAttachment, MAX_ATTACHMENT_BYTES, safeFileName } from "@/lib/messages/files";
import { friendly, MESSAGE_BUCKET } from "@/lib/messages/errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Send a message (optionally with one file). Runs as the signed-in user, so the
 * database functions enforce membership, blocks, suspension and rate limits, and
 * storage rules allow writes only inside the conversation's own folder.
 */
export async function POST(req: Request) {
  if (!authConfigured()) return NextResponse.json({ error: "Messaging is not available yet." }, { status: 503 });
  if (!sameOrigin(req)) return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_ATTACHMENT_BYTES + 64 * 1024) return NextResponse.json({ error: "Files can be at most 10 MB." }, { status: 413 });

  const form = await req.formData().catch(() => null);
  const conv = String(form?.get("conversation_id") ?? "");
  if (!UUID.test(conv)) return NextResponse.json({ error: "Conversation not found." }, { status: 400 });
  const file = form?.get("file");
  const hasFile = file instanceof File && file.size > 0;
  let body = String(form?.get("body") ?? "").trim();
  if (!body && hasFile) body = `Shared a file: ${safeFileName((file as File).name, "file").replace(/\.file$/, "")}`;

  let checked: Awaited<ReturnType<typeof checkAttachment>> | null = null;
  if (hasFile) {
    if (!(await allow("message-upload", 30, 60 * 60_000))) return NextResponse.json({ error: "Too many files sent. Try again later." }, { status: 429 });
    try { checked = await checkAttachment(new Uint8Array(await (file as File).arrayBuffer())); }
    catch (e) { return NextResponse.json({ error: e instanceof AttachmentError ? e.message : "The file could not be checked." }, { status: 400 }); }
  }

  const supabase = await supabaseServer();
  const { data: messageId, error } = await supabase.rpc("send_message", { conv, msg: body });
  if (error || !messageId) return NextResponse.json({ error: friendly(error, "The message could not be sent.") }, { status: 400 });

  if (checked) {
    const name = safeFileName((file as File).name, checked.ext);
    const path = `${conv}/${randomUUID()}/${name}`;
    const up = await supabase.storage.from(MESSAGE_BUCKET).upload(path, checked.data, { contentType: checked.mime, upsert: false });
    if (up.error) return NextResponse.json({ error: "Your message was sent, but the file could not be uploaded. Please try attaching it again." }, { status: 500 });
    const reg = await supabase.rpc("add_message_attachment", { msg_id: messageId, path, name, mime_type: checked.mime, size_bytes: checked.data.length });
    if (reg.error) {
      await supabase.storage.from(MESSAGE_BUCKET).remove([path]);
      return NextResponse.json({ error: "Your message was sent, but the file could not be attached." }, { status: 500 });
    }
  }
  return NextResponse.json({ ok: true, id: messageId });
}
