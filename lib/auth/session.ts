import "server-only";
import { redirect } from "next/navigation";
import { authConfigured } from "@/lib/supabase/config";
import { supabaseServer } from "@/lib/supabase/server";
import { db, hasDatabase } from "@/lib/db/client";

export type Role = "member" | "editor" | "admin";
export interface SessionUser { id: string; email: string | null; roles: Role[]; aal: "aal1" | "aal2" | null }

/** The verified signed-in user, or null. Identity comes from a verified JWT (getClaims), never from unverified cookies. */
export async function getSessionUser(): Promise<SessionUser | null> {
  if (!authConfigured()) return null;
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) return null;
  const roles = hasDatabase()
    ? (await db()<{ role: Role }[]>`select role from user_roles where user_id = ${claims.sub}`).map((r) => r.role)
    : [];
  return { id: claims.sub, email: (claims.email as string) ?? null, roles, aal: (claims.aal as "aal1" | "aal2") ?? null };
}

export const isStaff = (u: SessionUser | null) => !!u && (u.roles.includes("editor") || u.roles.includes("admin"));
export const isAdmin = (u: SessionUser | null) => !!u && u.roles.includes("admin");

/** Server-side gate for staff pages and actions. Admins must have completed MFA (aal2). */
export async function requireStaff(): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) redirect("/account/login?next=/admin");
  if (!isStaff(u)) redirect("/account?denied=1");
  if (isAdmin(u) && u.aal !== "aal2") redirect("/account/mfa?next=/admin");
  return u;
}

export async function requireUser(next = "/account"): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) redirect(`/account/login?next=${encodeURIComponent(next)}`);
  return u;
}

export { safeNext } from "@/lib/auth/safeNext";
