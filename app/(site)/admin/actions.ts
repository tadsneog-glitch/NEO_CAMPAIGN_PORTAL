"use server";
/** Staff actions. Each re-checks the staff role server-side and writes an audit event. */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db/client";
import { requireStaff } from "@/lib/auth/session";
import { normName } from "@/ingestion/connectors/nlrb/electionResultsCsv";

async function audit(actor: string, action: string, target: string, detail: unknown) {
  await db()`insert into audit_events (actor, action, target, detail) values (${actor}, ${action}, ${target}, ${db().json(detail as never)})`;
}

export async function resolveReviewItem(f: FormData) {
  const u = await requireStaff();
  const id = Number(f.get("id"));
  const status = f.get("status") === "dismissed" ? "dismissed" : "resolved";
  const note = String(f.get("note") ?? "").trim().slice(0, 1000) || null;
  await db()`update review_items set status = ${status}, resolved_by = ${u.id}, resolved_at = now(), resolution_note = ${note} where id = ${id}`;
  await audit(u.id, `review.${status}`, `review_item:${id}`, { note });
  revalidatePath("/admin/review");
}

/** Approve a union-name alias: the "alias" name will map to the canonical organization on the next reprocess. */
export async function approveAlias(f: FormData) {
  const u = await requireStaff();
  const id = Number(f.get("id"));
  const canonical = String(f.get("canonical") ?? "");
  const pair = [String(f.get("pair_a") ?? ""), String(f.get("pair_b") ?? "")];
  if (!pair.includes(canonical)) return;
  const alias = pair.find((n) => n !== canonical) ?? "";
  if (!canonical || !alias || canonical === alias) return;
  const [org] = await db()<{ id: string }[]>`select id from organizations where upper(name) = upper(${canonical}) limit 1`;
  if (!org) return;
  await db()`insert into organization_aliases (alias_norm, org_id, status, reviewed_by, reviewed_at)
    values (${normName(alias)}, ${org.id}, 'approved', ${u.id}, now())
    on conflict (alias_norm) do update set org_id = excluded.org_id, status = 'approved', reviewed_by = excluded.reviewed_by, reviewed_at = now()`;
  await db()`update review_items set status = 'resolved', resolved_by = ${u.id}, resolved_at = now(), resolution_note = ${`Merged into ${canonical}`} where id = ${id}`;
  await audit(u.id, "alias.approve", `org:${org.id}`, { alias, canonical });
  revalidatePath("/admin/review");
}

// Reprocess and recompute load every stored result; they run on the background
// worker (queued here) because they exceed the web instance's memory.
export async function reprocess() {
  const u = await requireStaff();
  const { enqueueManualRun } = await import("@/jobs/worker");
  const id = await enqueueManualRun(process.env.DATABASE_URL!, "reprocess-elections", u.id);
  await audit(u.id, "reprocess.queued", "election_results", { queuedJobId: id });
  redirect(`/admin?queued=${id ? "ok" : "duplicate"}`);
}

export async function recompute() {
  const u = await requireStaff();
  const { enqueueManualRun } = await import("@/jobs/worker");
  const id = await enqueueManualRun(process.env.DATABASE_URL!, "recompute-records", u.id);
  await audit(u.id, "recompute.queued", "record_aggregates", { queuedJobId: id });
  redirect(`/admin?queued=${id ? "ok" : "duplicate"}`);
}

const CORRECTABLE = { name: "text", status: "case_status", employer_legal_name: "text", employer_dba: "text", closed_date: "date", summary: "text" } as const;

export interface CorrectionState { ok?: boolean; message?: string }
export async function correctCase(_: CorrectionState, f: FormData): Promise<CorrectionState> {
  const u = await requireStaff();
  const caseNumber = String(f.get("case_number") ?? "").trim().toUpperCase();
  const field = String(f.get("field") ?? "") as keyof typeof CORRECTABLE;
  const value = String(f.get("value") ?? "").trim();
  const reason = String(f.get("reason") ?? "").trim();
  if (!(field in CORRECTABLE)) return { message: "Choose a field." };
  if (reason.length < 5) return { message: "Give a reason (at least 5 characters)." };
  if (field === "status" && !["open", "closed", "unknown"].includes(value)) return { message: "Status must be open, closed or unknown." };
  if (field === "closed_date" && value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return { message: "Date must be YYYY-MM-DD." };
  const sql = db();
  const done = await sql.begin(async (tx) => {
    const [c] = await tx.unsafe<Record<string, unknown>[]>(`select ${field} as v from cases where case_number = $1 for update`, [caseNumber]);
    if (!c) return false;
    await tx.unsafe(`update cases set ${field} = $1::${CORRECTABLE[field]}, locked_fields = array(select distinct unnest(locked_fields || $2::text[])) where case_number = $3`,
      [value || null, [field], caseNumber] as never[]);
    await tx`insert into corrections (item_type, item_id, field, old_value, new_value, reason, created_by)
      values ('case', ${caseNumber}, ${field}, ${tx.json((c.v ?? null) as never)}, ${tx.json((value || null) as never)}, ${reason}, ${u.id})`;
    await tx`insert into audit_events (actor, action, target, detail) values (${u.id}, 'case.correct', ${`case:${caseNumber}`}, ${tx.json({ field, reason } as never)})`;
    return true;
  });
  if (!done) return { message: "No case with that number." };
  revalidatePath(`/cases/${caseNumber}`);
  return { ok: true, message: `Corrected ${field} on ${caseNumber}. Future source refreshes will not overwrite it.` };
}

export async function markReport(f: FormData) {
  const u = await requireStaff();
  const id = Number(f.get("id"));
  const status = f.get("status") === "dismissed" ? "dismissed" : "reviewed";
  await db()`update correction_reports set status = ${status} where id = ${id}`;
  await audit(u.id, `report.${status}`, `correction_report:${id}`, {});
  revalidatePath("/admin/reports");
}

/** Queue a one-off run of a scheduled job; the background worker executes it (no long work in the request). */
export async function runJobNow(f: FormData) {
  const u = await requireStaff();
  const { jobByName } = await import("@/jobs/registry");
  const { enqueueManualRun } = await import("@/jobs/worker");
  const name = String(f.get("job") ?? "");
  const job = jobByName(name);
  // Runnable if a live worker has this job loaded (its prerequisites live on the worker host).
  const [hb] = await db()<{ ok: boolean }[]>`select exists (select 1 from worker_heartbeats
    where last_beat_at > now() - interval '5 minutes' and ${name} = any(jobs)) as ok`;
  if (!job || !hb.ok) redirect(`/admin?queued=unavailable`);
  const id = await enqueueManualRun(process.env.DATABASE_URL!, name, u.id);
  await audit(u.id, "job.run_now", `job:${name}`, { queuedJobId: id });
  redirect(`/admin?queued=${id ? "ok" : "duplicate"}`);
}

/** Merge two law firms (owner-reviewed). Picks the kept firm from a suggestion pair, or from the manual form. */
export async function mergeFirmsAction(f: FormData) {
  const u = await requireStaff();
  const { mergeFirms, FirmMergeError } = await import("@/ingestion/jobs/firms");
  const keep = String(f.get("keep") ?? "").trim();
  const pair = [String(f.get("pair_a") ?? ""), String(f.get("pair_b") ?? "")].filter(Boolean);
  const merge = pair.length === 2 ? pair.find((x) => x !== keep) ?? "" : String(f.get("merge") ?? "").trim();
  if (pair.length === 2 && !pair.includes(keep)) redirect(`/admin/firms?error=${encodeURIComponent("Choose one of the two names to keep.")}`);
  try {
    await mergeFirms(db(), keep, merge, u.id);
  } catch (e) {
    if (e instanceof FirmMergeError) redirect(`/admin/firms?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  const { enqueueManualRun } = await import("@/jobs/worker");
  await enqueueManualRun(process.env.DATABASE_URL!, "recompute-records", u.id).catch(() => null);
  revalidatePath("/admin/firms");
  redirect("/admin/firms?merged=1");
}

/** Record that a suggested pair are different firms (never suggested again). */
export async function rejectFirmPair(f: FormData) {
  const u = await requireStaff();
  const id = Number(f.get("review_id"));
  await db()`update review_items set status = 'resolved', resolved_by = ${u.id}, resolved_at = now(), resolution_note = 'Different firms'
    where id = ${id} and kind = 'firm_merge'`;
  await audit(u.id, "firm.not_same", `review_item:${id}`, {});
  redirect("/admin/firms?rejected=1");
}
