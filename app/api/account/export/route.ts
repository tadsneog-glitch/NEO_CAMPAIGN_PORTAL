import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { supabaseServer } from "@/lib/supabase/server";
import { allow } from "@/lib/rateLimit";

/** Download everything the portal stores about the signed-in member (JSON). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!(await allow("export", 5, 60 * 60_000))) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  const supabase = await supabaseServer();
  const [profile, prefs, bookmarks, searches] = await Promise.all([
    supabase.from("profiles").select("*").maybeSingle(),
    supabase.from("notification_prefs").select("*").maybeSingle(),
    supabase.from("bookmarks").select("item_type,item_id,created_at"),
    supabase.from("saved_searches").select("name,query,created_at"),
  ]);
  const body = { exported_at: new Date().toISOString(), account: { id: user.id, email: user.email }, profile: profile.data,
    notification_prefs: prefs.data, bookmarks: bookmarks.data ?? [], saved_searches: searches.data ?? [] };
  return new NextResponse(JSON.stringify(body, null, 2), {
    headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="neo-portal-my-data.json"', "Cache-Control": "private, no-store" },
  });
}
