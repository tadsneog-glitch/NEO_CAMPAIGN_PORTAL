import Link from "next/link";
import { authConfigured } from "@/lib/supabase/config";
import { getSessionUser } from "@/lib/auth/session";
import { supabaseServer } from "@/lib/supabase/server";
import { saveSearch, toggleBookmark } from "@/app/(site)/account/actions";

/** Member-only controls. Guests see a quiet sign-in link; nothing private is rendered into public HTML for guests. */
export async function BookmarkButton({ itemType, itemId }: { itemType: "case" | "news" | "legal"; itemId: string }) {
  if (!authConfigured()) return null;
  const user = await getSessionUser();
  if (!user) return <Link className="btn secondary no-print" href={`/account/login?next=/cases/${itemId}`}>Sign in to bookmark</Link>;
  const supabase = await supabaseServer();
  const [{ data: prof }, { data: bm }] = await Promise.all([
    supabase.from("profiles").select("completed_at").maybeSingle(),
    supabase.from("bookmarks").select("id").eq("item_type", itemType).eq("item_id", itemId).maybeSingle(),
  ]);
  if (!prof?.completed_at) return <Link className="btn secondary no-print" href="/account/profile">Complete your profile to bookmark</Link>;
  return (
    <form action={toggleBookmark} className="no-print">
      <input type="hidden" name="item_type" value={itemType} /><input type="hidden" name="item_id" value={itemId} />
      <button className="btn secondary" type="submit" aria-pressed={Boolean(bm)}>{bm ? "★ Bookmarked" : "☆ Bookmark"}</button>
    </form>
  );
}

export async function SaveSearchForm({ query }: { query: string }) {
  if (!authConfigured()) return null;
  const user = await getSessionUser();
  if (!user) return null;
  const { data: prof } = await (await supabaseServer()).from("profiles").select("completed_at").maybeSingle();
  if (!prof?.completed_at) return null;
  return (
    <form action={saveSearch} className="row no-print" aria-label="Save this search">
      <input type="hidden" name="query" value={query} />
      <label className="sr-only" htmlFor="ss-name">Name for this search</label>
      <input id="ss-name" name="name" type="text" placeholder="Name this search" maxLength={80} style={{ maxWidth: 260 }} />
      <button className="btn secondary" type="submit">Save this search</button>
    </form>
  );
}
