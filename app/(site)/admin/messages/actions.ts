"use server";
/** Moderation actions. They run as the staff member's own session; the database checks the editor role. */
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth/session";
import { supabaseServer } from "@/lib/supabase/server";
import { friendly } from "@/lib/messages/errors";

const done = (q: string) => redirect(`/admin/messages?${q}`);

export async function hideReported(f: FormData) {
  await requireStaff();
  const { error } = await (await supabaseServer()).rpc("moderate_hide_message", { msg_id: Number(f.get("message_id")), why: String(f.get("note") ?? "").slice(0, 1000) || "Hidden after report" });
  done(error ? `error=${encodeURIComponent(friendly(error))}` : "hidden=1");
}
export async function dismissReport(f: FormData) {
  await requireStaff();
  const { error } = await (await supabaseServer()).rpc("moderate_dismiss_report", { report_id: Number(f.get("report_id")), why: String(f.get("note") ?? "").slice(0, 1000) || "No action needed" });
  done(error ? `error=${encodeURIComponent(friendly(error))}` : "dismissed=1");
}
export async function suspendSender(f: FormData) {
  await requireStaff();
  const reason = String(f.get("note") ?? "").trim();
  if (reason.length < 3) done(`error=${encodeURIComponent("Give a reason for the suspension.")}`);
  const { error } = await (await supabaseServer()).rpc("moderate_suspend_member", { target: String(f.get("user_id")), why: reason });
  done(error ? `error=${encodeURIComponent(friendly(error))}` : "suspended=1");
}
export async function unsuspend(f: FormData) {
  await requireStaff();
  const { error } = await (await supabaseServer()).rpc("moderate_unsuspend_member", { target: String(f.get("user_id")) });
  done(error ? `error=${encodeURIComponent(friendly(error))}` : "unsuspended=1");
}
