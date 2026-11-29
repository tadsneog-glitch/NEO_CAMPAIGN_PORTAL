/**
 * Liveness check for the hosting platform. Returns 200 while the web process is up,
 * so a database outage doesn't make the platform restart the site; the database
 * state is reported separately. Exposes no configuration or secrets.
 */
import { db, hasDatabase } from "@/lib/db/client";

export const dynamic = "force-dynamic";

export async function GET() {
  let database: "ok" | "unavailable" | "not_configured" = "not_configured";
  if (hasDatabase()) {
    try {
      await Promise.race([db()`select 1`, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3000))]);
      database = "ok";
    } catch { database = "unavailable"; }
  }
  return Response.json({ ok: true, database }, { headers: { "Cache-Control": "no-store" } });
}
