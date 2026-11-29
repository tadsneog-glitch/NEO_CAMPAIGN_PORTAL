"use server";
import { db, hasDatabase } from "@/lib/db/client";
import { allow, clientKey } from "@/lib/rateLimit";

export interface ReportState { ok?: boolean; message?: string }

/** Public correction report. Spam controls: honeypot field, minimum fill time, per-client rate limit, length limits. */
export async function submitCorrection(_: ReportState, f: FormData): Promise<ReportState> {
  if (!hasDatabase()) return { message: "Online reports are not available yet. Please email us instead." };
  if (String(f.get("website") ?? "") !== "") return { ok: true, message: "Thanks. Your report was received." }; // honeypot: silently drop
  const started = Number(f.get("t") ?? 0);
  if (!started || Date.now() - started < 3000) return { message: "Please take a moment to describe the correction, then submit again." };
  if (!(await allow("correction", 5, 60 * 60_000))) return { message: "Too many reports from this connection. Please try again later." };
  const item = String(f.get("item") ?? "");
  const message = String(f.get("message") ?? "").trim();
  const email = String(f.get("email") ?? "").trim() || null;
  if (!/^(case|news|legal):[A-Za-z0-9-]{1,40}$/.test(item)) return { message: "This report isn't linked to a valid item. Open it from the item's page." };
  if (message.length < 10 || message.length > 4000) return { message: "Describe the correction in 10 to 4,000 characters." };
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { message: "Enter a valid email or leave it blank." };
  await db()`insert into correction_reports (item, message, contact_email, client_hash) values (${item}, ${message}, ${email}, ${await clientKey()})`;
  return { ok: true, message: "Thanks. Editors will review your report. Accepted corrections are logged with their source." };
}
