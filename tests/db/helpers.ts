import postgres from "postgres";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/** Admin URL for a throwaway Postgres (superuser). Tests skip when unset. */
export const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL;

export async function freshDatabase(): Promise<{ url: string; sql: postgres.Sql; drop: () => Promise<void> }> {
  const admin = postgres(ADMIN_URL!, { max: 1, onnotice: () => {} });
  const name = `neo_t_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  await admin.unsafe(`create database ${name}`);
  const url = ADMIN_URL!.replace(/\/[^/?]*(\?|$)/, `/${name}$1`);
  const sql = postgres(url, { max: 4, onnotice: () => {} });
  const root = path.resolve(import.meta.dirname, "../..");
  await sql.unsafe(readFileSync(path.join(root, "db/test/supabase_shim.sql"), "utf8"));
  for (const f of readdirSync(path.join(root, "db/migrations")).filter((f) => f.endsWith(".sql")).sort()) {
    await sql.unsafe(readFileSync(path.join(root, "db/migrations", f), "utf8"));
  }
  return {
    url, sql,
    drop: async () => { await sql.end(); await admin.unsafe(`drop database ${name} with (force)`); await admin.end(); },
  };
}

/** Run fn as a Supabase API role (anon/authenticated) with the given user id, inside a rolled-back transaction. */
export async function as<T>(sql: postgres.Sql, role: "anon" | "authenticated", uid: string | null, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  let out: T;
  try {
    await sql.begin(async (tx) => {
      await tx.unsafe(`set local role ${role}`);
      if (uid) await tx`select set_config('request.jwt.claim.sub', ${uid}, true)`;
      out = await fn(tx);
      throw new Rollback();
    });
  } catch (e) { if (!(e instanceof Rollback)) throw e; }
  return out!;
}
class Rollback extends Error {}
