/**
 * Apply db/migrations/*.sql in order, once each, recording them in schema_migrations.
 *   DATABASE_URL=... npx tsx scripts/migrate.mts [--with-local-shim]
 * --with-local-shim applies db/test/supabase_shim.sql first (plain Postgres only, never Supabase).
 */
import postgres from "postgres";
import { describeDatabaseUrl, formatDbUrlDescription } from "../lib/db/describeUrl";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is required"); process.exit(2); }
console.log(formatDbUrlDescription(describeDatabaseUrl(url)));
const sql = postgres(url, { max: 1, onnotice: () => {} });
const root = path.resolve(import.meta.dirname, "..");

if (process.argv.includes("--with-local-shim")) await sql.unsafe(readFileSync(path.join(root, "db/test/supabase_shim.sql"), "utf8"));
// Web and worker deploys may migrate at the same time: serialize them. Wait at most
// 2 minutes: through a pooler a killed migrator's session can keep the lock, and a
// deploy should fail with instructions rather than hang.
let gotLock = false;
for (let i = 0; i < 60 && !gotLock; i++) {
  [{ gotLock }] = await sql<{ gotLock: boolean }[]>`select pg_try_advisory_lock(72610000) as "gotLock"`;
  if (!gotLock) await new Promise((r) => setTimeout(r, 2000));
}
if (!gotLock) {
  console.error("Another migration holds the migration lock (72610000). If none is running, end the stale session: " +
    "select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and objid = 72610000;  then redeploy.");
  await sql.end(); process.exit(1);
}
await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
const done = new Set((await sql<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
for (const f of readdirSync(path.join(root, "db/migrations")).filter((f) => f.endsWith(".sql")).sort()) {
  if (done.has(f)) continue;
  await sql.begin(async (tx) => {
    await tx.unsafe(readFileSync(path.join(root, "db/migrations", f), "utf8"));
    await tx`insert into schema_migrations (name) values (${f})`;
  });
  console.log(`applied ${f}`);
}
await sql`select pg_advisory_unlock(72610000)`;
await sql.end();
