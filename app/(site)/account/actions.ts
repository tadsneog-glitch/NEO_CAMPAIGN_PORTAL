"use server";
/**
 * Account server actions. Next.js checks the Origin of every server action
 * (CSRF protection). Member data is written through the user's own Supabase
 * session, so database row-level security is enforced on every write.
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { authConfigured, AVATAR_BUCKET } from "@/lib/supabase/config";
import { requireUser, safeNext } from "@/lib/auth/session";
import { emailSchema, passwordSchema, profileFromForm } from "@/lib/validation/profile";
import { allow } from "@/lib/rateLimit";
import { parseCaseQuery, toSearchParams } from "@/lib/data/query";

export interface FormState { ok?: boolean; message?: string; errors?: Record<string, string>; values?: Record<string, unknown> }

const GENERIC = "Something went wrong. Please try again.";

async function origin() {
  const h = await headers();
  return process.env.NEXT_PUBLIC_SITE_URL ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
}

export async function signUp(_: FormState, f: FormData): Promise<FormState> {
  if (!authConfigured()) return { message: "Accounts are not available yet." };
  if (!(await allow("signup", 5, 60 * 60_000))) return { message: "Too many attempts. Please try again later." };
  const email = emailSchema.safeParse(f.get("email"));
  const password = passwordSchema.safeParse(f.get("password"));
  if (!email.success || !password.success) {
    return { values: { email: f.get("email") }, errors: { ...(email.success ? {} : { email: email.error.issues[0].message }), ...(password.success ? {} : { password: password.error.issues[0].message }) } };
  }
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signUp({
    email: email.data, password: password.data,
    options: { emailRedirectTo: `${await origin()}/auth/confirm?next=/account/profile` },
  });
  // Same response whether or not the address already has an account (no account enumeration).
  if (error && !/already registered/i.test(error.message)) return { message: GENERIC };
  return { ok: true, message: "Check your email for a link to verify your address. You can keep browsing as a guest meanwhile." };
}

export async function signIn(_: FormState, f: FormData): Promise<FormState> {
  if (!authConfigured()) return { message: "Accounts are not available yet." };
  if (!(await allow("signin", 10, 15 * 60_000))) return { message: "Too many attempts. Please wait 15 minutes." };
  const email = emailSchema.safeParse(f.get("email"));
  const password = typeof f.get("password") === "string" ? (f.get("password") as string) : "";
  if (!email.success || !password) return { values: { email: f.get("email") }, message: "Enter your email and password." };
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithPassword({ email: email.data, password });
  if (error) return { values: { email: email.data }, message: /confirm/i.test(error.message) ? "Please verify your email first (check your inbox)." : "Email or password is incorrect." };
  redirect(safeNext(f.get("next")));
}

export async function signOut() {
  if (authConfigured()) await (await supabaseServer()).auth.signOut();
  redirect("/");
}

export async function requestPasswordReset(_: FormState, f: FormData): Promise<FormState> {
  if (!authConfigured()) return { message: "Accounts are not available yet." };
  if (!(await allow("reset", 5, 60 * 60_000))) return { message: "Too many attempts. Please try again later." };
  const email = emailSchema.safeParse(f.get("email"));
  if (!email.success) return { errors: { email: email.error.issues[0].message } };
  await (await supabaseServer()).auth.resetPasswordForEmail(email.data, { redirectTo: `${await origin()}/auth/confirm?next=/account/update-password` });
  return { ok: true, message: "If that address has an account, a reset link is on its way." };
}

export async function updatePassword(_: FormState, f: FormData): Promise<FormState> {
  await requireUser("/account/update-password");
  const pw = passwordSchema.safeParse(f.get("password"));
  if (!pw.success) return { errors: { password: pw.error.issues[0].message } };
  if (f.get("password") !== f.get("confirm")) return { errors: { confirm: "Passwords do not match." } };
  const { error } = await (await supabaseServer()).auth.updateUser({ password: pw.data });
  if (error) return { message: GENERIC };
  return { ok: true, message: "Password updated." };
}

export async function saveProfile(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireUser("/account/profile");
  const parsed = profileFromForm(f);
  // Echo submitted values so the form re-renders with what the user typed.
  const values = { full_name: f.get("full_name"), job_role: f.get("job_role"), organization: f.get("organization"), independent: f.get("independent") === "on",
    country: f.get("country"), state: f.get("state"), interests: f.getAll("interests"), title: f.get("title"), website: f.get("website"),
    bio: f.get("bio"), public_opt_in: f.get("public_opt_in") === "on", messaging_discoverable: f.get("messaging_discoverable") === "on" };
  if (!parsed.success) {
    return { values, errors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? "form"), i.message])) };
  }
  const v = parsed.data;
  const { error } = await (await supabaseServer()).from("profiles").upsert({
    user_id: user.id, ...v, organization: v.independent ? null : v.organization, state: v.country === "US" ? v.state : v.state,
  });
  if (error) return { values, message: GENERIC };
  revalidatePath("/account");
  return { ok: true, values, message: "Profile saved." };
}

export async function savePrefs(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireUser();
  const { error } = await (await supabaseServer()).from("notification_prefs").upsert({
    user_id: user.id, case_alerts: f.get("case_alerts") === "on", marketing: f.get("marketing") === "on",
    message_emails: f.get("message_emails") === "on", updated_at: new Date().toISOString(),
  });
  return error ? { message: GENERIC } : { ok: true, message: "Preferences saved." };
}

export async function saveSearch(f: FormData) {
  const user = await requireUser();
  // Store only re-validated public filter criteria.
  const query = toSearchParams(parseCaseQuery(Object.fromEntries(new URLSearchParams(String(f.get("query") ?? ""))))).toString();
  const name = String(f.get("name") ?? "").trim().slice(0, 80) || "Saved search";
  await (await supabaseServer()).from("saved_searches").insert({ user_id: user.id, name, query });
  revalidatePath("/account");
  redirect("/account#saved");
}

export async function deleteSavedSearch(f: FormData) {
  await requireUser();
  await (await supabaseServer()).from("saved_searches").delete().eq("id", Number(f.get("id")));
  revalidatePath("/account");
}

export async function toggleBookmark(f: FormData) {
  const user = await requireUser();
  const itemType = String(f.get("item_type"));
  const itemId = String(f.get("item_id"));
  if (!["case", "news", "legal"].includes(itemType) || !/^[A-Za-z0-9-]{1,60}$/.test(itemId)) return;
  const supabase = await supabaseServer();
  const { data } = await supabase.from("bookmarks").select("id").eq("item_type", itemType).eq("item_id", itemId).maybeSingle();
  if (data) await supabase.from("bookmarks").delete().eq("id", data.id);
  else await supabase.from("bookmarks").insert({ user_id: user.id, item_type: itemType, item_id: itemId });
  revalidatePath(itemType === "case" ? `/cases/${itemId}` : "/account");
}

export async function deletePhoto() {
  const user = await requireUser();
  const supabase = await supabaseServer();
  const { data: files } = await supabase.storage.from(AVATAR_BUCKET).list(user.id);
  if (files?.length) await supabase.storage.from(AVATAR_BUCKET).remove(files.map((x) => `${user.id}/${x.name}`));
  await supabase.from("profiles").update({ photo_path: null }).eq("user_id", user.id);
  revalidatePath("/account");
}

export async function deleteAccount(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireUser();
  if (f.get("confirm") !== "DELETE") return { errors: { confirm: "Type DELETE to confirm." } };
  const admin = supabaseAdmin();
  // Remove stored files first, then the auth user (database rows cascade).
  const { data: files } = await admin.storage.from(AVATAR_BUCKET).list(user.id);
  if (files?.length) await admin.storage.from(AVATAR_BUCKET).remove(files.map((x) => `${user.id}/${x.name}`));
  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) return { message: GENERIC };
  await (await supabaseServer()).auth.signOut();
  redirect("/?account_deleted=1");
}
