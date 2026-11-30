/**
 * Privileged server-side Postgres connection (DATABASE_URL). Bypasses RLS:
 * use only for public read models and server jobs, never with user-chosen
 * row filters on private tables. Member data goes through the user's
 * Supabase session so RLS applies (lib/supabase/server.ts).
 */
import postgres from "postgres";

let client: postgres.Sql | null = null;

export function hasDatabase(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export function db(): postgres.Sql {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  client ??= postgres(process.env.DATABASE_URL, {
    // Kept small: Supabase's session pooler limits all clients together (see docs/OPERATIONS.md).
    max: Number(process.env.DATABASE_POOL_MAX ?? 3),
    idle_timeout: 20,
    prepare: process.env.DATABASE_PREPARE !== "false", // set false behind Supabase's transaction pooler
    onnotice: () => {},
  });
  return client;
}
