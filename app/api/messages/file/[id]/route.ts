import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { supabaseServer } from "@/lib/supabase/server";
import { MESSAGE_BUCKET } from "@/lib/messages/errors";

/**
 * Download an attachment: the row is read as the signed-in user (only conversation
 * members can see it), then a 60-second signed link is issued that forces download.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^\d{1,18}$/.test(id)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (!(await getSessionUser())) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const supabase = await supabaseServer();
  const { data: a } = await supabase.from("message_attachments").select("storage_path, file_name").eq("id", Number(id)).maybeSingle();
  if (!a) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const { data, error } = await supabase.storage.from(MESSAGE_BUCKET).createSignedUrl(a.storage_path, 60, { download: a.file_name });
  if (error || !data?.signedUrl) return NextResponse.json({ error: "The file is not available." }, { status: 404 });
  return NextResponse.redirect(data.signedUrl, { status: 302, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
