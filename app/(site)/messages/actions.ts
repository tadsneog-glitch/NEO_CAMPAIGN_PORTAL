"use server";
/**
 * Messaging actions. Every one runs as the signed-in user through the database's
 * checked functions (membership, opt-in, blocks, suspensions, rate limits).
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/session";
import { supabaseServer } from "@/lib/supabase/server";
import { friendly, MESSAGE_BUCKET } from "@/lib/messages/errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const back = (path: string, err?: string) => redirect(err ? `${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(err)}` : path);

export async function startConversation(f: FormData) {
  await requireUser("/messages");
  const ids = f.getAll("member").map(String).filter((x) => UUID.test(x)).slice(0, 19);
  const title = String(f.get("title") ?? "").trim().slice(0, 80) || null;
  const { data, error } = await (await supabaseServer()).rpc("start_conversation", { member_ids: ids, conv_title: ids.length > 1 ? title : null, with_neo: false });
  if (error || !data) back("/messages/new", friendly(error, "The conversation could not be started."));
  redirect(`/messages/${data}`);
}

export async function startNeoConversation() {
  await requireUser("/messages");
  const { data, error } = await (await supabaseServer()).rpc("start_conversation", { member_ids: [], conv_title: null, with_neo: true });
  if (error || !data) back("/messages", friendly(error, "The conversation could not be started."));
  redirect(`/messages/${data}`);
}

export async function deleteMessage(f: FormData) {
  await requireUser("/messages");
  const conv = String(f.get("conversation_id") ?? ""), id = Number(f.get("message_id"));
  const supabase = await supabaseServer();
  const { data: paths, error } = await supabase.rpc("delete_my_message", { msg_id: id });
  if (error) back(`/messages/${conv}`, friendly(error));
  if (Array.isArray(paths) && paths.length) await supabase.storage.from(MESSAGE_BUCKET).remove(paths as string[]);
  revalidatePath(`/messages/${conv}`);
  back(`/messages/${conv}`);
}

export async function reportMessage(f: FormData) {
  await requireUser("/messages");
  const conv = String(f.get("conversation_id") ?? ""), id = Number(f.get("message_id"));
  const { error } = await (await supabaseServer()).rpc("report_message", { msg_id: id, why: String(f.get("reason") ?? "") });
  back(`/messages/${conv}${error ? "" : "?reported=1"}`, error ? friendly(error) : undefined);
}

export async function leaveConversation(f: FormData) {
  await requireUser("/messages");
  const conv = String(f.get("conversation_id") ?? "");
  const { error } = await (await supabaseServer()).rpc("leave_conversation", { conv });
  if (error) back(`/messages/${conv}`, friendly(error));
  back("/messages?left=1");
}

export async function blockMember(f: FormData) {
  await requireUser("/messages");
  const conv = String(f.get("conversation_id") ?? ""), target = String(f.get("user_id") ?? "");
  if (!UUID.test(target)) back(`/messages/${conv}`, "Member not found.");
  const unblock = f.get("unblock") === "1";
  const { error } = await (await supabaseServer()).rpc(unblock ? "unblock_member" : "block_member", { target });
  back(`/messages/${conv}${error ? "" : unblock ? "?unblocked=1" : "?blocked=1"}`, error ? friendly(error) : undefined);
}
