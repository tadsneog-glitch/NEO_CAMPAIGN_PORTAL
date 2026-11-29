import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getSessionUser } from "@/lib/auth/session";
import { sameOrigin } from "@/lib/auth/sameOrigin";
import { supabaseServer } from "@/lib/supabase/server";
import { authConfigured, AVATAR_BUCKET } from "@/lib/supabase/config";
import { AvatarError, MAX_UPLOAD_BYTES, processAvatar } from "@/lib/images/avatar";
import { allow } from "@/lib/rateLimit";

/** Upload a profile photo: validated, re-encoded server-side, stored under the user's own folder. */
export async function POST(req: Request) {
  if (!authConfigured()) return NextResponse.json({ error: "Accounts are not available yet." }, { status: 503 });
  if (!sameOrigin(req)) return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!(await allow("upload", 10, 60 * 60_000))) return NextResponse.json({ error: "Too many uploads. Try again later." }, { status: 429 });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_UPLOAD_BYTES + 64 * 1024) return NextResponse.json({ error: "The photo must be 5 MB or smaller." }, { status: 413 });

  const form = await req.formData().catch(() => null);
  const file = form?.get("photo");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a photo to upload." }, { status: 400 });
  let out;
  try { out = await processAvatar(new Uint8Array(await file.arrayBuffer())); }
  catch (e) { return NextResponse.json({ error: e instanceof AvatarError ? e.message : "The image could not be processed." }, { status: 400 }); }

  // The user's own session uploads, so storage RLS limits writes to <user-id>/...
  const supabase = await supabaseServer();
  const id = randomUUID();
  const main = `${user.id}/${id}.webp`, thumb = `${user.id}/${id}_thumb.webp`;
  const up1 = await supabase.storage.from(AVATAR_BUCKET).upload(main, out.main, { contentType: "image/webp", upsert: false });
  const up2 = await supabase.storage.from(AVATAR_BUCKET).upload(thumb, out.thumb, { contentType: "image/webp", upsert: false });
  if (up1.error || up2.error) return NextResponse.json({ error: "Upload failed. Please try again." }, { status: 500 });

  const { data: prev } = await supabase.from("profiles").select("photo_path").eq("user_id", user.id).maybeSingle();
  await supabase.from("profiles").upsert({ user_id: user.id, photo_path: main });
  // Clean up the replaced files.
  if (prev?.photo_path && prev.photo_path !== main) {
    await supabase.storage.from(AVATAR_BUCKET).remove([prev.photo_path, prev.photo_path.replace(/\.webp$/, "_thumb.webp")]);
  }
  return NextResponse.json({ ok: true });
}
